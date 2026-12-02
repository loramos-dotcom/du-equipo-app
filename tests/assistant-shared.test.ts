import {test} from 'node:test';
import assert from 'node:assert/strict';
import {assistantRequest} from '../server/assistant.ts';
import type {AssistantProvider,AssistantRuntime} from '../server/openai-assistant.ts';
import type {createAssistantManagement,AssistantManagementCommand,AssistantManagementUpdateType} from '../server/assistant-management.ts';
import {legacyInstitutionalState} from './helpers/legacy-team.ts';
import {DomainError,publicState} from '../shared/domain.ts';
import {assistantPrivateKey} from '../shared/assistant.ts';
import type {State} from '../shared/model.ts';
import type {VerifiedIdentity} from '../shared/team.ts';

const origin='https://du.example.edu',key='assistant-shared-fixture';
const projectId='f1000000-0000-4000-8000-000000000001',boardActorId='f1000000-0000-4000-8000-000000000002';
const identity:VerifiedIdentity={id:'google-shared-fixture',email:'persona01@example.edu',provider:'google',verified:true};
const projectTitle='Proyecto compartido de prueba',detail='Terminamos el análisis ficticio del proyecto.';
type Bridge=ReturnType<typeof createAssistantManagement>;
function fixture(){
 let state=legacyInstitutionalState(key,{persona01:identity.email,persona02:'persona02@example.edu'},identity.email);
 let failAfterRemote=false;
 const remote={canEdit:true,version:4,prepareCalls:0,readCalls:0,confirmCalls:[] as AssistantManagementCommand[],writes:[] as AssistantManagementCommand[],afterCommit:()=>{}};
 const bridge:Bridge={
  async readProject(id){
   assert.equal(id,projectId);remote.readCalls++;
   return {label:projectTitle,version:remote.version,canEdit:remote.canEdit,updates:{available:true,records:[{date:'2026-12-01',type:'Avance',detail:'Avance nativo ficticio del Tablero.',resolved:false}],total:1,truncated:false}};
  },
  async prepare(intent){
   assert.equal(intent.projectId,projectId);remote.prepareCalls++;
   if(!remote.canEdit)throw new DomainError('Tu cuenta no tiene permiso para registrar actualizaciones en este proyecto del Tablero.',403);
   const id=crypto.randomUUID(),command:AssistantManagementCommand={source:'management',id,projectId,projectVersion:remote.version,actorId:boardActorId,actorEmail:identity.email,detail:intent.detail,reportDate:intent.reportDate??'2026-12-02',updateType:(intent.updateType??'Avance') as AssistantManagementUpdateType};
   return {command,preview:{id,title:'Registrar avance en «'+projectTitle+'»',changes:[{label:'Proyecto compartido',before:projectTitle,after:projectTitle},{label:'Fecha',before:'',after:command.reportDate},{label:'Tipo',before:'',after:command.updateType},{label:'Actualización',before:'',after:command.detail}],sensitive:false,expiresAt:new Date(Date.now()+600000).toISOString()}};
  },
  async confirm(command){
   remote.confirmCalls.push(structuredClone(command));
   if(!remote.canEdit)throw new DomainError('Ya no tenés permiso para registrar actualizaciones en este proyecto del Tablero.',403);
   const existing=remote.writes.find(row=>row.id===command.id);
   if(existing){assert.deepEqual(command,existing);return {alreadyApplied:true};}
   if(command.projectVersion!==remote.version)throw new DomainError('El proyecto cambió desde la vista previa. Pedí una nueva para revisarlo.',409);
   remote.writes.push(structuredClone(command));remote.version++;remote.afterCommit();return {alreadyApplied:false};
  },
  finish:response=>response
 };
 const store={
  async load(){return state;},
  async create(){throw Error('No creation expected in this fixture');},
  async save(_key:string,revision:number,next:State){if(state.revision!==revision||failAfterRemote&&remote.writes.length>0)return false;state=structuredClone(next);return true;}
 };
 const catalog=()=>[{id:'gestion:'+projectId,sourceId:projectId,external:true,version:1,sourceVersion:remote.version,title:projectTitle,outcome:'Resultado de prueba',status:'Activo'}];
 return {store,remote,bridge,catalog,get state(){return state;},replace(next:State){state=next;},failLocalAfterRemote(value:boolean){failAfterRemote=value;}};
}
const search={entity:'projects',query:projectTitle,includeArchived:false,offset:0,ownerRef:null,projectRef:null,areaRef:null,status:null};
const tool=(name:string,args:unknown)=>({output:[{type:'function_call',call_id:crypto.randomUUID(),name,arguments:JSON.stringify(args)}],text:''});
function provider(mode:'prepare'|'read'='prepare'):AssistantProvider&{calls:number;inputs:any[][];readOutput?:any}{
 return {calls:0,inputs:[],async respond(input){
  this.calls++;this.inputs.push(structuredClone(input));const results=input.filter(item=>item.type==='function_call_output');
  if(!results.length)return tool('search_records',search);
  const last=JSON.parse(results.at(-1).output);
  if(last.error)return {output:[],text:'No se guardó ningún cambio. '+last.error};
  if(last.records){assert.equal(last.records.length,1);const project=last.records[0];assert.equal(project.external,true);assert.equal(project.updateAction,'record_project_update');assert.match(project.ref,/^ref_/);
   return mode==='read'?tool('get_record',{ref:project.ref}):tool('prepare_action',{action:'record_project_update',targetRef:project.ref,changes:[{field:'detail',text:detail,references:null}],reason:'Pedido ficticio de avance compartido'});
  }
  assert.equal(mode,'read');this.readOutput=last;assert.equal(last.canRecordUpdate,true);assert.equal(last.updates.records[0].detail,'Avance nativo ficticio del Tablero.');
  return {output:[],text:'El proyecto tiene un avance nativo ficticio del Tablero.'};
 },async transcribe(){throw Error('No audio expected');}};
}
const runtime=(p:AssistantProvider):AssistantRuntime=>({enabled:true,audioEnabled:false,provider:p,dailyLimit:100,userDailyLimit:30});
function request(path:string,data?:unknown,options:{owner?:string;origin?:string}={}){
 return new Request(origin+path,{method:data===undefined?'GET':'POST',headers:{origin:options.origin??origin,'content-type':'application/json','x-du-assistant-owner':options.owner??'persona01'},body:data===undefined?undefined:JSON.stringify(data)});
}
function invoke(f:ReturnType<typeof fixture>,p:AssistantProvider,path:string,data?:unknown,options:{owner?:string;origin?:string;withoutBridge?:boolean}={}){
 return assistantRequest(request(path,data,options),f.store,key,identity,runtime(p),f.catalog(),{...(options.withoutBridge?{}:{management:f.bridge})});
}
async function propose(f:ReturnType<typeof fixture>,p:AssistantProvider){
 const response=await invoke(f,p,'/api/assistant/message',{id:crypto.randomUUID(),message:'Agregá este avance al proyecto compartido: '+detail}),data=await response.json();
 assert.equal(response.status,200,JSON.stringify(data));assert.ok(data.pending);return data;
}
const privateSession=(f:ReturnType<typeof fixture>)=>f.state.data.preferences.find(row=>row.ownerId==='persona01'&&row.key===assistantPrivateKey)?.definition;
const businessData=(state:State)=>({...state.data,preferences:[]});

test('shared advances follow search, preview and explicit confirmation, with one native write and private history',async()=>{
 const f=fixture(),p=provider(),before=structuredClone(f.state),data=await propose(f,p);
 assert.equal(p.calls,2);assert.equal(f.remote.prepareCalls,1);assert.equal(f.remote.writes.length,0);assert.equal(f.remote.confirmCalls.length,0);assert.equal(data.changed,false);
 assert.equal(privateSession(f).pending.destination,'management');assert.equal(privateSession(f).pending.command.id,data.pending.id);
 assert.equal(privateSession(f).pending.command.actorId,boardActorId);assert.ok(data.pending.changes.some((change:any)=>change.after===detail));
 assert.deepEqual(businessData(f.state),businessData(before));assert.deepEqual(f.state.audit,before.audit);
 assert.doesNotMatch(JSON.stringify(data.pending),new RegExp(projectId+'|'+boardActorId+'|'+identity.email));
 assert.doesNotMatch(JSON.stringify(p.inputs),new RegExp(projectId+'|'+boardActorId+'|'+identity.email+'|access_token|service_role'));
 const response=await invoke(f,p,'/api/assistant/confirm',{proposalId:data.pending.id}),saved=await response.json();
 assert.equal(response.status,200,JSON.stringify(saved));assert.equal(saved.changed,true);assert.equal(saved.sharedChanged,true);assert.equal(saved.pending,null);
 assert.equal(f.remote.writes.length,1);assert.equal(f.remote.writes[0].id,data.pending.id);assert.equal(f.remote.writes[0].projectId,projectId);assert.equal(f.remote.writes[0].detail,detail);
 assert.deepEqual(businessData(f.state),businessData(before));assert.deepEqual(f.state.audit,before.audit);
 assert.ok(privateSession(f).operations.some((operation:any)=>operation.id===data.pending.id&&operation.kind==='confirmed'));
 const otherView=publicState(f.state,'persona02');assert.equal(otherView.data.preferences.some(row=>row.key===assistantPrivateKey),false);assert.ok(!JSON.stringify(otherView).includes(detail));
 const replay=await invoke(f,p,'/api/assistant/confirm',{proposalId:data.pending.id}),again=await replay.json();assert.equal(replay.status,200);assert.equal(again.changed,false);assert.equal(f.remote.writes.length,1);assert.equal(f.remote.confirmCalls.length,1);
});

test('get_record reads native updates and edit capability without native IDs or credentials in provider context',async()=>{
 const f=fixture(),p=provider('read'),before=structuredClone(f.state),response=await invoke(f,p,'/api/assistant/message',{id:crypto.randomUUID(),message:'¿Qué avances tiene el proyecto compartido?'}),data=await response.json();
 assert.equal(response.status,200,JSON.stringify(data));assert.equal(data.pending,null);assert.equal(data.changed,false);assert.equal(f.remote.readCalls,2);assert.equal(f.remote.prepareCalls,0);assert.equal(f.remote.writes.length,0);
 assert.equal(p.readOutput.canRecordUpdate,true);assert.deepEqual(p.readOutput.updates,{source:'management',available:true,records:[{date:'2026-12-01',type:'Avance',detail:'Avance nativo ficticio del Tablero.',resolved:false}],total:1,truncated:false});
 const serialized=JSON.stringify(p.readOutput);for(const hidden of [projectId,boardActorId,identity.email,'access_token','refresh_token','service_role','sourceId'])assert.ok(!serialized.includes(hidden),hidden);
 assert.deepEqual(businessData(f.state),businessData(before));
});

test('native permission revocation after preview blocks confirmation without writes or successful history',async()=>{
 const f=fixture(),p=provider(),data=await propose(f,p);f.remote.canEdit=false;
 const response=await invoke(f,p,'/api/assistant/confirm',{proposalId:data.pending.id});assert.equal(response.status,403,await response.clone().text());assert.equal(f.remote.writes.length,0);assert.equal(f.remote.confirmCalls.length,1);
 assert.equal(privateSession(f).pending.preview.id,data.pending.id);assert.ok(!privateSession(f).operations.some((operation:any)=>operation.kind==='confirmed'));assert.equal(privateSession(f).busy,undefined);
});

test('suspended DU access, forged owner and forged origin cannot confirm a shared preview',async()=>{
 for(const denied of ['suspended','owner','origin'] as const){
  const f=fixture(),p=provider(),data=await propose(f,p),options:{owner?:string;origin?:string}={};
  if(denied==='suspended'){const next=structuredClone(f.state);next.data.members.find(row=>row.id==='persona01')!.accessSuspended=true;f.replace(next);}
  if(denied==='owner')options.owner='persona02';if(denied==='origin')options.origin='https://forged.example';
  const response=await invoke(f,p,'/api/assistant/confirm',{proposalId:data.pending.id},options);assert.equal(response.status,403,await response.clone().text());assert.equal(f.remote.writes.length,0);assert.equal(f.remote.confirmCalls.length,0);
 }
});

test('a remote commit followed by failed local receipts recovers with the same UUID despite a newer catalog sourceVersion',async()=>{
 const f=fixture(),p=provider(),before=structuredClone(f.state),data=await propose(f,p),versionBefore=f.catalog()[0].sourceVersion;f.failLocalAfterRemote(true);
 const response=await invoke(f,p,'/api/assistant/confirm',{proposalId:data.pending.id}),failed=await response.json();
 assert.equal(response.status,503,JSON.stringify(failed));assert.match(failed.error,/quedó guardada.*historial/);assert.match(failed.error,/no se duplicará/);assert.equal(f.remote.writes.length,1);assert.equal(f.remote.writes[0].id,data.pending.id);
 assert.equal(privateSession(f).pending.preview.id,data.pending.id);assert.equal(f.catalog()[0].sourceVersion,versionBefore+1);assert.ok(!privateSession(f).operations.some((operation:any)=>operation.kind==='confirmed'));
 f.failLocalAfterRemote(false);
 const busy=await invoke(f,p,'/api/assistant/confirm',{proposalId:data.pending.id});assert.equal(busy.status,409,await busy.clone().text());assert.equal(f.remote.confirmCalls.length,1);assert.equal(f.remote.writes.length,1);
 const elapsed=structuredClone(f.state);elapsed.data.preferences.find(row=>row.ownerId==='persona01'&&row.key===assistantPrivateKey)!.definition.busy.until=Date.now()-1;f.replace(elapsed);
 const retried=await invoke(f,p,'/api/assistant/confirm',{proposalId:data.pending.id}),saved=await retried.json();assert.equal(retried.status,200,JSON.stringify(saved));assert.equal(saved.sharedChanged,true);assert.equal(saved.pending,null);
 assert.equal(f.remote.writes.length,1);assert.equal(f.remote.confirmCalls.length,2);assert.equal(new Set(f.remote.confirmCalls.map(command=>command.id)).size,1);assert.deepEqual(f.remote.confirmCalls[0],f.remote.confirmCalls[1]);
 assert.equal(privateSession(f).operations.filter((operation:any)=>operation.kind==='confirmed').length,1);assert.deepEqual(businessData(f.state),businessData(before));
});

test('a shared confirmation in flight executes its bridge once and blocks another confirm, cancel and reset',async()=>{
 const f=fixture(),p=provider(),data=await propose(f,p),confirm=f.bridge.confirm;
 let release!:()=>void,arrive!:()=>void,executions=0;
 const held=new Promise<void>(resolve=>release=resolve),entered=new Promise<void>(resolve=>arrive=resolve);
 f.bridge.confirm=async command=>{executions++;arrive();await held;return confirm(command);};
 const first=invoke(f,p,'/api/assistant/confirm',{proposalId:data.pending.id});await entered;
 try{
  assert.equal(privateSession(f).pending.confirmationAttempted,true);assert.equal(privateSession(f).busy.id,data.pending.id);assert.ok(privateSession(f).busy.until>Date.now());
  for(const action of ['confirm','cancel','reset']){
   const response=await invoke(f,p,'/api/assistant/'+action,action==='reset'?{}:{proposalId:data.pending.id});assert.equal(response.status,409,await response.clone().text());
   assert.equal(privateSession(f).pending.preview.id,data.pending.id);assert.equal(executions,1);assert.equal(f.remote.writes.length,0);
  }
 }finally{release();}
 const response=await first,saved=await response.json();assert.equal(response.status,200,JSON.stringify(saved));assert.equal(saved.sharedChanged,true);assert.equal(executions,1);assert.equal(f.remote.confirmCalls.length,1);assert.equal(f.remote.writes.length,1);
 assert.equal(privateSession(f).pending,null);assert.equal(privateSession(f).busy,undefined);assert.equal(privateSession(f).operations.filter((operation:any)=>operation.kind==='confirmed').length,1);
});

test('closing a proposal after an ambiguous remote result warns that a prior save may have happened',async()=>{
 for(const action of ['cancel','reset']){
  const f=fixture(),p=provider(),data=await propose(f,p),confirm=f.bridge.confirm;
  f.bridge.confirm=async command=>{await confirm(command);throw new DomainError('No pudimos confirmar si el avance se guardó. Verificá el proyecto compartido.',503);};
  const ambiguous=await invoke(f,p,'/api/assistant/confirm',{proposalId:data.pending.id});assert.equal(ambiguous.status,503);assert.equal(f.remote.writes.length,1);assert.equal(privateSession(f).pending.confirmationAttempted,true);assert.equal(privateSession(f).busy,undefined);
  const response=await invoke(f,p,'/api/assistant/'+action,action==='reset'?{}:{proposalId:data.pending.id}),closed=await response.json();assert.equal(response.status,200,JSON.stringify(closed));assert.equal(closed.pending,null);assert.equal(f.remote.writes.length,1);assert.equal(f.remote.confirmCalls.length,1);
  const closure=closed.operations.findLast((operation:any)=>operation.kind==='cancelled');assert.ok(closure);assert.match(closure.summary,/intento de guardado/);assert.doesNotMatch(JSON.stringify(closed),/No se hicieron cambios/);
  if(action==='cancel')assert.match(closed.messages.at(-1).text,/no revierte un guardado/);else assert.deepEqual(closed.messages,[]);
  const stale=await invoke(f,p,'/api/assistant/confirm',{proposalId:data.pending.id});assert.equal(stale.status,409);assert.equal(f.remote.confirmCalls.length,1);
 }
});

test('native access or edit permission withdrawn during model generation is revalidated before returning or persisting its answer',async()=>{
 for(const revocation of ['access','edit']){
  const f=fixture(),p=provider('read'),read=f.bridge.readProject,respond=p.respond,unreleasedAnswer='RESPUESTA_PRIVADA_QUE_NO_DEBE_GUARDARSE';let revoked=false,reads=0;
  f.bridge.readProject=async id=>{reads++;if(revoked&&revocation==='access')throw new DomainError('El acceso a este proyecto del Tablero fue retirado.',403);return read(id);};
  p.respond=async(...args)=>{const reply=await respond.apply(p,args);if(p.readOutput){revoked=true;if(revocation==='edit')f.remote.canEdit=false;return {...reply,text:unreleasedAnswer};}return reply;};
  const response=await invoke(f,p,'/api/assistant/message',{id:crypto.randomUUID(),message:'Consultá las novedades nativas del proyecto.'}),data=await response.json();
  assert.equal(response.status,revocation==='access'?403:409,JSON.stringify(data));assert.equal(reads,2);assert.equal(f.remote.writes.length,0);assert.equal(f.remote.prepareCalls,0);
  assert.ok(!JSON.stringify(data).includes(unreleasedAnswer));assert.ok(!JSON.stringify(f.state).includes(unreleasedAnswer));assert.ok(!JSON.stringify(data).includes('Avance nativo ficticio del Tablero.'));
  assert.equal(privateSession(f).messages.filter((message:any)=>message.role==='assistant').length,0);assert.ok(!privateSession(f).operations.some((operation:any)=>operation.kind==='query'));assert.ok(privateSession(f).operations.some((operation:any)=>operation.kind==='failed'));assert.equal(privateSession(f).busy,undefined);
 }
});

test('cancel and reset never insert a shared advance and invalidate its preview',async()=>{
 for(const action of ['cancel','reset']){
  const f=fixture(),p=provider(),before=structuredClone(f.state),data=await propose(f,p),response=await invoke(f,p,'/api/assistant/'+action,action==='cancel'?{proposalId:data.pending.id}:{}),saved=await response.json();
  assert.equal(response.status,200,JSON.stringify(saved));assert.equal(saved.pending,null);assert.equal(f.remote.writes.length,0);assert.equal(f.remote.confirmCalls.length,0);assert.deepEqual(businessData(f.state),businessData(before));
  const confirm=await invoke(f,p,'/api/assistant/confirm',{proposalId:data.pending.id});assert.equal(confirm.status,409);assert.equal(f.remote.confirmCalls.length,0);
 }
});

test('without a management bridge, native reads and preparations return a safe connection error and never claim a write',async()=>{
 for(const mode of ['prepare','read'] as const){
  const f=fixture(),p=provider(mode),before=structuredClone(f.state),response=await invoke(f,p,'/api/assistant/message',{id:crypto.randomUUID(),message:'Consultá o prepará un avance compartido.'},{withoutBridge:true}),data=await response.json();
  assert.equal(response.status,200,JSON.stringify(data));assert.equal(data.pending,null);assert.equal(data.changed,false);assert.notEqual(data.sharedChanged,true);assert.match(data.messages.at(-1).text,/No se guardó ningún cambio.*Conectá el Tablero/);
  assert.equal(f.remote.readCalls,0);assert.equal(f.remote.prepareCalls,0);assert.equal(f.remote.writes.length,0);assert.deepEqual(businessData(f.state),businessData(before));
 }
});
