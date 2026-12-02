import type {AssistantPreview} from '../shared/assistant.ts';
import {DomainError} from '../shared/domain.ts';
import type {VerifiedIdentity} from '../shared/team.ts';
import {normalizeEmail} from '../shared/team.ts';
import type {TeamConfig} from './auth.ts';
import {managementAuth,managementRequest} from './management.ts';

export type AssistantManagementUpdateIntent={projectId:string;detail:string;reportDate?:string;updateType?:string};
export type AssistantManagementUpdateType='Avance'|'Información'|'Alerta/Bloqueo'|'Pendiente';
export type AssistantManagementCommand={source:'management';id:string;projectId:string;projectVersion:number;actorId:string;actorEmail:string;detail:string;reportDate:string;updateType:AssistantManagementUpdateType};
export type AssistantManagementProject={label:string;version:number;canEdit:boolean;updates:{available:boolean;records:{date:string;type:AssistantManagementUpdateType;detail:string;resolved:boolean;detailTruncated?:boolean}[];total:number;truncated:boolean}};
type ManagementAuth=ReturnType<typeof managementAuth>;
type Options={transport?:typeof fetch;makeAuth?:(request:Request,config:TeamConfig)=>ManagementAuth;now?:()=>Date};
type Project={id:string;name:string;version:number;primaryAreaKey:string|null};
type Access={actorId:string;actorEmail:string;root:boolean;areaKeys:string[]};
type Update={id:string;project_id:string;report_date:string;update_type:AssistantManagementUpdateType;detail:string;resolved:boolean};
type Operation={signal:AbortSignal;transport:typeof fetch};
const operationTimeout=30000;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const updateTypes=new Set<AssistantManagementUpdateType>(['Avance','Información','Alerta/Bloqueo','Pendiente']);
function fail(message:string,status=422):never{throw new DomainError(message,status);}
const object=(value:unknown):value is Record<string,any>=>!!value&&typeof value==='object'&&!Array.isArray(value);
const array=(value:unknown):Record<string,any>[]=>Array.isArray(value)&&value.every(object)?value:fail('No pudimos verificar los datos del Tablero.',503);
const relation=(value:unknown):Record<string,any>[]=>value==null?[]:Array.isArray(value)?array(value):object(value)?[value]:fail('No pudimos verificar las áreas del proyecto.',503);
const sourceId=(value:unknown)=>typeof value==='string'&&uuid.test(value)?value.toLowerCase():fail('Elegí un proyecto válido del Tablero.');
function validDate(value:unknown):value is string{
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
 const parsed=new Date(value+'T00:00:00Z');return Number.isFinite(parsed.getTime())&&parsed.toISOString().slice(0,10)===value;
}
function intentValues(intent:AssistantManagementUpdateIntent,now:Date){
 if(!object(intent)||Object.keys(intent).some(key=>!['projectId','detail','reportDate','updateType'].includes(key)))fail('La propuesta de actualización no es válida.');
 const projectId=sourceId(intent.projectId),detail=typeof intent.detail==='string'?intent.detail.trim():'';
 if(!detail||detail.length>8000)fail('Escribí el detalle del avance, de hasta 8000 caracteres.');
 const reportDate=intent.reportDate===undefined?new Intl.DateTimeFormat('en-CA',{timeZone:'America/Argentina/Buenos_Aires',year:'numeric',month:'2-digit',day:'2-digit'}).format(now):intent.reportDate;
 if(!validDate(reportDate))fail('Indicá una fecha válida con formato AAAA-MM-DD.');
 const updateType=intent.updateType===undefined?'Avance':intent.updateType;
 if(!updateTypes.has(updateType as AssistantManagementUpdateType))fail('Elegí Avance, Información, Alerta/Bloqueo o Pendiente.');
 return {projectId,detail,reportDate,updateType:updateType as AssistantManagementUpdateType};
}
function updateRow(value:unknown):Update{
 if(!object(value)||!uuid.test(value.id)||!uuid.test(value.project_id)||!validDate(value.report_date)||!updateTypes.has(value.update_type)||typeof value.detail!=='string'||typeof value.resolved!=='boolean')fail('No pudimos verificar la actualización del Tablero.',503);
 return {id:value.id.toLowerCase(),project_id:value.project_id.toLowerCase(),report_date:value.report_date,update_type:value.update_type,detail:value.detail,resolved:value.resolved};
}

/** The caller supplies an already verified DU identity and revalidates DU membership before confirmation. */
export function createAssistantManagement(request:Request,config:TeamConfig,identity:VerifiedIdentity,options:Options={}){
 const rawTransport=options.transport??fetch,now=options.now??(()=>new Date());
 const signalTransport=(signal:AbortSignal):typeof fetch=>async(input,init)=>{
  const active=AbortSignal.any([signal,...(input instanceof Request?[input.signal]:[]),...(init?.signal?[init.signal]:[])]);
  active.throwIfAborted();const response=await rawTransport(input,{...init,signal:active});active.throwIfAborted();return response;
 };
 const authTransport:typeof fetch=(input,init)=>signalTransport(AbortSignal.any([request.signal,AbortSignal.timeout(operationTimeout)]))(input,init);
 const auth=(options.makeAuth??managementAuth)(request,config,authTransport);
 const finish=(response:Response)=>auth.finish(response);
 async function withDeadline<T>(run:(context:Operation)=>Promise<T>,confirming=false):Promise<T>{
  const deadline=new AbortController(),signal=AbortSignal.any([request.signal,deadline.signal]);
  const interrupted=()=>new DomainError(confirming?'No pudimos confirmar si el avance se guardó. Volvé a confirmar esta misma propuesta; no se duplicará.':'La consulta al Tablero se interrumpió. Volvé a intentar.',503);
  if(signal.aborted)throw interrupted();
  const timer=setTimeout(()=>deadline.abort(),operationTimeout);let stop:()=>void=()=>{};
  const aborted=new Promise<never>((_resolve,reject)=>{stop=()=>reject(interrupted());signal.addEventListener('abort',stop,{once:true});});
  try{return await Promise.race([Promise.resolve().then(()=>run({signal,transport:signalTransport(signal)})),aborted]);}
  catch(error){if(signal.aborted)throw interrupted();throw error;}
  finally{clearTimeout(timer);signal.removeEventListener('abort',stop);}
 }
 async function gateway(context:Operation,path:string,method='GET',body?:unknown,prefer?:string){
  context.signal.throwIfAborted();
  const url=new URL('/api/gestion/proxy',config.origin);url.searchParams.set('route',path);
  const headers=new Headers({'content-type':'application/json'});if(prefer)headers.set('prefer',prefer);
  try{return await managementRequest(new Request(url,{method,headers,signal:context.signal,...(body===undefined?{}:{body:JSON.stringify(body)})}),config,identity,()=>auth,context.transport);}
  catch{throw new DomainError('No pudimos verificar la operación del Tablero. Reintentá.',503);}
 }
 const route=(table:string,params:Record<string,string>)=>'/rest/v1/'+table+'?'+new URLSearchParams(params);
 async function read(context:Operation,path:string,prefer?:string){
  const response=await gateway(context,path,'GET',undefined,prefer);
  if(!response.ok)fail(response.status===401?'Volvé a ingresar al Tablero con tu cuenta institucional.':response.status===403?'Tu cuenta no tiene permiso para consultar este proyecto del Tablero.':'No pudimos consultar el Tablero. Reintentá.',response.status===401||response.status===403?response.status:503);
  try{return {rows:array(await response.json()),response};}catch(error){if(error instanceof DomainError)throw error;return fail('No pudimos verificar los datos del Tablero.',503);}
 }
 async function access(context:Operation):Promise<Access>{
  context.signal.throwIfAborted();
  let response:Response;try{response=await managementRequest(new Request(config.origin+'/api/gestion/session',{signal:context.signal}),config,identity,()=>auth,context.transport);}catch{return fail('No pudimos verificar tu acceso al Tablero.',503);}
  if(!response.ok)fail('Conectá el Tablero con la misma cuenta institucional que usás en DU Equipo.',response.status===401||response.status===403?response.status:503);
  let session:any;try{session=await response.json();}catch{return fail('No pudimos verificar tu cuenta del Tablero.',503);}
  if(!session?.connected||typeof session.user?.id!=='string'||!uuid.test(session.user.id)||typeof session.user.email!=='string'||normalizeEmail(session.user.email)!==normalizeEmail(identity.email))fail('Conectá el Tablero con la misma cuenta institucional que usás en DU Equipo.',403);
  const actorId=session.user.id.toLowerCase(),actorEmail=normalizeEmail(session.user.email);
  const [{rows:profiles},{rows:permissions}]=await Promise.all([
   read(context,route('profiles',{select:'id,email,role',id:'eq.'+actorId,limit:'2'})),
   read(context,route('area_permissions',{select:'can_edit,areas(area_key)',user_id:'eq.'+actorId,can_edit:'eq.true'}))
  ]);
  if(profiles.length!==1||typeof profiles[0].id!=='string'||profiles[0].id.toLowerCase()!==actorId||typeof profiles[0].email!=='string'||normalizeEmail(profiles[0].email)!==actorEmail||!['root','editor','viewer'].includes(profiles[0].role))fail('Tu perfil del Tablero no tiene acceso activo.',403);
  const areaKeys=permissions.flatMap(permission=>permission.can_edit===true?relation(permission.areas).map(area=>area.area_key):[]);
  if(areaKeys.some(key=>typeof key!=='string'||!key))fail('No pudimos verificar tus permisos del Tablero.',503);
  return {actorId,actorEmail,root:profiles[0].role==='root',areaKeys:[...new Set(areaKeys)]};
 }
 async function project(context:Operation,id:string):Promise<Project>{
  const {rows}=await read(context,route('projects',{select:'id,name,version,primary_area:areas!projects_primary_area_id_fkey(area_key)',id:'eq.'+id,limit:'2'}));
  if(rows.length!==1||typeof rows[0].id!=='string'||rows[0].id.toLowerCase()!==id)fail('No encontramos ese proyecto del Tablero con tu acceso actual.',404);
  const row=rows[0],version=Number(row.version),areas=relation(row.primary_area);
  if(typeof row.name!=='string'||!row.name.trim()||!Number.isSafeInteger(version)||version<1||areas.length>1||areas.some(area=>typeof area.area_key!=='string'||!area.area_key))fail('No pudimos verificar el proyecto del Tablero.',503);
  return {id,name:row.name,version,primaryAreaKey:areas[0]?.area_key??null};
 }
 const canEdit=(actor:Access,target:Project)=>actor.root||target.primaryAreaKey!==null&&actor.areaKeys.includes(target.primaryAreaKey);
 async function readProject(context:Operation,id:string):Promise<AssistantManagementProject>{
  const key=sourceId(id),actor=await access(context),target=await project(context,key);
  let updates:AssistantManagementProject['updates']={available:false,records:[],total:0,truncated:false};
  try{
   const {rows,response}=await read(context,route('project_updates',{select:'id,project_id,report_date,update_type,detail,resolved',project_id:'eq.'+key,order:'report_date.desc,created_at.desc,id.asc',limit:'10'}),'count=exact');
   if(rows.length>10)fail('Respuesta de actualizaciones no válida.',503);
   const entries=rows.map(updateRow);if(entries.some(entry=>entry.project_id!==key))fail('Respuesta de actualizaciones no válida.',503);
   const count=response.headers.get('content-range')?.match(/\/(\d+)$/)?.[1],total=count===undefined?entries.length:Number(count);
   if(!Number.isSafeInteger(total)||total<entries.length)fail('Respuesta de actualizaciones no válida.',503);
   updates={available:true,records:entries.map(entry=>({date:entry.report_date,type:entry.update_type,detail:entry.detail.slice(0,800),resolved:entry.resolved,...(entry.detail.length>800?{detailTruncated:true}:{})})),total,truncated:total>entries.length||entries.some(entry=>entry.detail.length>800)||count===undefined&&entries.length>=10};
  }catch(error){if(error instanceof DomainError&&(error.status===401||error.status===403))throw error;}
  return {label:target.name.slice(0,180),version:target.version,canEdit:canEdit(actor,target),updates};
 }
 async function prepare(context:Operation,intent:AssistantManagementUpdateIntent):Promise<{command:AssistantManagementCommand;preview:AssistantPreview}>{
  const values=intentValues(intent,now()),actor=await access(context),target=await project(context,values.projectId);
  if(!canEdit(actor,target))fail('Tu cuenta no tiene permiso para registrar actualizaciones en este proyecto del Tablero.',403);
  const id=crypto.randomUUID(),command:AssistantManagementCommand={source:'management',id,...values,projectVersion:target.version,actorId:actor.actorId,actorEmail:actor.actorEmail};
  return {command,preview:{id,title:('Registrar '+values.updateType.toLocaleLowerCase('es')+' en «'+target.name+'»').slice(0,180),changes:[{label:'Proyecto compartido',before:target.name.slice(0,180),after:target.name.slice(0,180)},{label:'Fecha',before:'',after:values.reportDate},{label:'Tipo',before:'',after:values.updateType},{label:'Actualización',before:'',after:values.detail}],sensitive:values.updateType==='Alerta/Bloqueo',expiresAt:new Date(now().getTime()+10*60000).toISOString()}};
 }
 async function existing(context:Operation,command:AssistantManagementCommand){
  const {rows}=await read(context,route('project_updates',{select:'id,project_id,report_date,update_type,detail,resolved',id:'eq.'+command.id,limit:'2'}));
  if(!rows.length)return false;if(rows.length!==1)fail('No pudimos verificar la actualización guardada.',409);
  const row=updateRow(rows[0]);
  if(row.id!==command.id||row.project_id!==command.projectId||row.report_date!==command.reportDate||row.update_type!==command.updateType||row.detail!==command.detail)fail('La referencia de esta propuesta ya tiene otro contenido. Pedí una nueva vista previa.',409);
  return true;
 }
 async function confirm(context:Operation,command:AssistantManagementCommand):Promise<{alreadyApplied:boolean}>{
  if(!object(command)||Object.keys(command).some(key=>!['source','id','projectId','projectVersion','actorId','actorEmail','detail','reportDate','updateType'].includes(key))||command.source!=='management'||!uuid.test(command.id)||!uuid.test(command.actorId)||!Number.isSafeInteger(command.projectVersion)||command.projectVersion<1||typeof command.actorEmail!=='string')fail('La propuesta de actualización no es válida.');
  const values=intentValues({projectId:command.projectId,detail:command.detail,reportDate:command.reportDate,updateType:command.updateType},now());
  if(values.detail!==command.detail||values.projectId!==command.projectId||command.id!==command.id.toLowerCase())fail('La propuesta de actualización no es válida.');
  const verify=async()=>{const actor=await access(context);if(actor.actorId!==command.actorId||actor.actorEmail!==command.actorEmail||actor.actorEmail!==normalizeEmail(identity.email))fail('La cuenta del Tablero cambió. Pedí una nueva vista previa.',403);const target=await project(context,command.projectId);if(!canEdit(actor,target))fail('Ya no tenés permiso para registrar actualizaciones en este proyecto del Tablero.',403);return target;};
  const target=await verify();
  // Recover an upstream commit even if the DU receipt failed or the project version advanced.
  if(await existing(context,command))return {alreadyApplied:true};
  if(target.version!==command.projectVersion)fail('El proyecto cambió desde la vista previa. Pedí una nueva para revisarlo.',409);
  const row={id:command.id,project_id:command.projectId,report_date:command.reportDate,update_type:command.updateType,detail:command.detail,resolved:false};
  let response:Response;
  try{response=await gateway(context,route('project_updates',{select:'id,project_id,report_date,update_type,detail,resolved'}),'POST',row,'return=representation');}
  catch(error){if(error instanceof DomainError&&(error.status===401||error.status===403))throw error;response=new Response(null,{status:503});}
  if(response.status===401||response.status===403)fail('Tu cuenta no tiene permiso para guardar esta actualización del Tablero.',response.status);
  if(response.ok){try{const rows=array(await response.json());if(rows.length===1){const result=updateRow(rows[0]);if(JSON.stringify(result)===JSON.stringify(row))return {alreadyApplied:false};}}catch{/* A successful write still needs a verified canonical record. */}}
  await verify();if(await existing(context,command))return {alreadyApplied:!response.ok};
  return fail('No pudimos confirmar si el avance se guardó. Volvé a confirmar esta misma propuesta; no se duplicará.',503);
 }
 return {readProject:(id:string)=>withDeadline(context=>readProject(context,id)),prepare:(intent:AssistantManagementUpdateIntent)=>withDeadline(context=>prepare(context,intent)),confirm:(command:AssistantManagementCommand)=>withDeadline(context=>confirm(context,command),true),finish};
}
