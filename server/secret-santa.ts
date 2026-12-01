import type {Store} from './api.ts';
import type {Row,State} from '../shared/model.ts';
import {authorizedMember} from '../shared/team.ts';
import type {VerifiedIdentity} from '../shared/team.ts';
import {DomainError} from '../shared/domain.ts';
import {secretSantaEventId,secretSantaPrivateKey} from '../shared/secret-santa.ts';
import type {SecretSantaAction,SecretSantaReply,SecretSantaHealth,SecretSantaHealthCode,SecretSantaFailureCode} from '../shared/secret-santa.ts';

export type SecretSantaConfig={enabled:boolean;key:string;eventId:string};
type Envelope={ownerId:string;accountHash:string;iv:string;ciphertext:string};
type Draw={version:1;eventId:string;drawId:string;createdAt:string;envelopes:Envelope[];seenOwnerIds:string[]};
type Recipient={recipientId:string;recipientName:string};
const headers={'cache-control':'private, no-store, max-age=0','vary':'Cookie','x-content-type-options':'nosniff','referrer-policy':'same-origin'};
const json=(value:unknown,status=200,extra:Record<string,string>={})=>Response.json(value,{status,headers:{...headers,...extra}});
const unavailable=()=>new DomainError('No se pudo consultar el amigo invisible. El sorteo se conserva; intentá nuevamente o consultá a quien administra la app.',503);
const object=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);
const exact=(value:Record<string,unknown>,keys:string[])=>Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
const validId=(value:unknown):value is string=>typeof value==='string'&&value.length>0&&value.length<=100;
function rewriteQueryMatches(url:URL){
 const entries=[...url.searchParams.entries()];if(entries.length===0)return true;
 // Vercel forwards named rewrite captures as query values. Accept only an exact copy of this route.
 if(entries.some(([name])=>name!=='path')||!url.pathname.startsWith('/api/'))return false;
 const values=entries.map(([,value])=>value),path=url.pathname.slice('/api/'.length),segments=path.split('/');
 return values.length===1&&values[0]===path||values.length===segments.length&&values.every((value,index)=>value===segments[index]);
}
function base64(bytes:Uint8Array){return btoa(String.fromCharCode(...bytes));}
function decode(value:unknown,length?:number){
 if(typeof value!=='string'||value.length>2000||!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value))throw unavailable();
 let bytes:Uint8Array;try{bytes=Uint8Array.from(atob(value),character=>character.charCodeAt(0));}catch{throw unavailable();}
 if(base64(bytes)!==value||length!==undefined&&bytes.length!==length)throw unavailable();return bytes;
}
async function encryptionKey(config:SecretSantaConfig){
 if(!config.enabled||config.eventId!==secretSantaEventId)throw unavailable();
 const bytes=decode(config.key,32);try{return await crypto.subtle.importKey('raw',new Uint8Array(bytes),{name:'AES-GCM'},false,['encrypt','decrypt']);}catch{throw unavailable();}
}
async function accountHash(email:string){
 const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(email.trim().toLowerCase()));
 return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
}
const aad=(workspace:string,draw:Pick<Draw,'eventId'|'drawId'>,ownerId:string,hash:string)=>new TextEncoder().encode(JSON.stringify(['du-secret-santa',1,workspace,draw.eventId,draw.drawId,ownerId,hash]));
function randomBelow(bound:number){
 // Rejection sampling avoids modulo bias in Fisher-Yates swaps.
 const maximum=2**32-(2**32%bound),buffer=new Uint32Array(1);
 do{crypto.getRandomValues(buffer);}while(buffer[0]>=maximum);
 return buffer[0]%bound;
}
/** Uniform rejection of Fisher-Yates permutations; no fixed points or repeated recipients. */
export function secretSantaPairs(ids:readonly string[]):{ownerId:string;recipientId:string}[]{
 if(ids.length<3||ids.length>100||ids.some(id=>!validId(id))||new Set(ids).size!==ids.length)throw new DomainError('El sorteo necesita entre 3 y 100 integrantes activos distintos.',422);
 for(let attempt=0;attempt<128;attempt++){
  const shuffled=[...ids];for(let index=shuffled.length-1;index>0;index--){const other=randomBelow(index+1);[shuffled[index],shuffled[other]]=[shuffled[other],shuffled[index]];}
  if(shuffled.every((id,index)=>id!==ids[index]))return ids.map((ownerId,index)=>({ownerId,recipientId:shuffled[index]}));
 }
 throw unavailable();
}
function roster(state:State){
 const members=state.data.members.filter(member=>member.active===true&&member.accessSuspended!==true);
 if(members.length<3||members.length>100||members.some(member=>!validId(member.id))||new Set(members.map(member=>member.id)).size!==members.length)throw new DomainError('El sorteo necesita entre 3 y 100 integrantes activos distintos.',422);
 const emails=members.map(member=>typeof member.email==='string'?member.email.trim().toLowerCase():'');
 if(emails.some(email=>!/^[^\s@]+@bue\.edu\.ar$/.test(email))||new Set(emails).size!==emails.length)throw new DomainError('Revisá la nómina institucional antes de iniciar el sorteo.',422);
 if(members.some(member=>typeof member.name!=='string'||!member.name.trim()||member.name.length>200))throw unavailable();
 const names=members.map(member=>member.name.trim().toLocaleLowerCase('es').replace(/\s+/gu,' '));
 if(new Set(names).size!==names.length)throw new DomainError('Revisá los nombres de la nómina antes de iniciar el sorteo.',422);
 return members;
}
async function createDraw(state:State,key:CryptoKey,eventId:string):Promise<Draw>{
 const members=roster(state),pairs=secretSantaPairs(members.map(member=>member.id));
 const draw:Draw={version:1,eventId,drawId:crypto.randomUUID(),createdAt:new Date().toISOString(),envelopes:[],seenOwnerIds:[]};
 for(const pair of pairs){
  const recipient=members.find(member=>member.id===pair.recipientId)!,owner=members.find(member=>member.id===pair.ownerId)!;
  const hash=await accountHash(owner.email);
  const iv=crypto.getRandomValues(new Uint8Array(12)),payload:Recipient={recipientId:recipient.id,recipientName:recipient.name.trim()};
  const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad(state.workspaceId,draw,pair.ownerId,hash),tagLength:128},key,new TextEncoder().encode(JSON.stringify(payload)));
  draw.envelopes.push({ownerId:pair.ownerId,accountHash:hash,iv:base64(iv),ciphertext:base64(new Uint8Array(encrypted))});
 }
 return draw;
}
function storedDraw(row:Row,config:SecretSantaConfig):Draw{
 const value:unknown=row.definition;
 if(!object(value)||!exact(value,['version','eventId','drawId','createdAt','envelopes','seenOwnerIds'])||value.version!==1||value.eventId!==config.eventId||typeof value.drawId!=='string'||!/^[-a-f0-9]{36}$/.test(value.drawId)||typeof value.createdAt!=='string'||!Number.isFinite(Date.parse(value.createdAt))||!Array.isArray(value.envelopes)||value.envelopes.length<3||value.envelopes.length>100||!Array.isArray(value.seenOwnerIds))throw unavailable();
 const ownerIds=new Set<string>(),ivs=new Set<string>();
 for(const envelope of value.envelopes){
  if(!object(envelope)||!exact(envelope,['ownerId','accountHash','iv','ciphertext'])||!validId(envelope.ownerId)||ownerIds.has(envelope.ownerId)||typeof envelope.accountHash!=='string'||!/^[a-f0-9]{64}$/.test(envelope.accountHash))throw unavailable();
  ownerIds.add(envelope.ownerId);decode(envelope.iv,12);const ciphertext=decode(envelope.ciphertext);if(ciphertext.length<17||ivs.has(envelope.iv as string))throw unavailable();ivs.add(envelope.iv as string);
 }
 if(new Set(value.seenOwnerIds).size!==value.seenOwnerIds.length||value.seenOwnerIds.some(id=>typeof id!=='string'||!ownerIds.has(id)))throw unavailable();
 return value as Draw;
}
async function recipientFor(state:State,draw:Draw,ownerId:string,email:string,key:CryptoKey):Promise<Recipient>{
 const envelope=draw.envelopes.find(item=>item.ownerId===ownerId);
 if(!envelope)throw new DomainError('No participaste en el sorteo inicial. El sorteo ya realizado no se modifica.',403);
 if(envelope.accountHash!==await accountHash(email))throw new DomainError('La cuenta de acceso cambió desde el sorteo. La asignación original se conserva.',403);
 try{
  const plaintext=await crypto.subtle.decrypt({name:'AES-GCM',iv:new Uint8Array(decode(envelope.iv,12)),additionalData:aad(state.workspaceId,draw,ownerId,envelope.accountHash),tagLength:128},key,new Uint8Array(decode(envelope.ciphertext)));
  const value:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(plaintext));
  if(!object(value)||!exact(value,['recipientId','recipientName'])||!validId(value.recipientId)||value.recipientId===ownerId||!draw.envelopes.some(item=>item.ownerId===value.recipientId)||typeof value.recipientName!=='string'||!value.recipientName.trim()||value.recipientName.length>200)throw unavailable();
  return value as Recipient;
 }catch{throw unavailable();}
}
async function actionBody(request:Request):Promise<SecretSantaAction>{
 if(!request.headers.get('content-type')?.startsWith('application/json'))throw new DomainError('Se requiere JSON.',400);
 if(Number(request.headers.get('content-length')??0)>1024)throw new DomainError('La solicitud es demasiado grande.',413);
 const reader=request.body?.getReader();if(!reader)throw new DomainError('La solicitud no es válida.',400);
 const chunks:Uint8Array[]=[];let size=0;
 while(true){const chunk=await reader.read();if(chunk.done)break;size+=chunk.value.length;if(size>1024){await reader.cancel();throw new DomainError('La solicitud es demasiado grande.',413);}chunks.push(chunk.value);}
 const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
 let value:unknown;try{value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}catch{throw new DomainError('La solicitud no es válida.',400);}
 if(!object(value)||!exact(value,['action'])||!['mine','seen'].includes(value.action as string))throw new DomainError('La acción no es válida.',400);
 return value.action as SecretSantaAction;
}

/** Metadata-only readiness: never decrypt a recipient, create a draw or write state. */
async function health(state:State,config:SecretSantaConfig):Promise<SecretSantaHealth>{
 const rows=state.data.preferences.filter(row=>row.key===secretSantaPrivateKey),drawStored=rows.length>0;
 const encryptionConfigured=typeof config.key==='string'&&config.key.length>0;let encryptionValid=false;
 if(encryptionConfigured)try{await encryptionKey({...config,enabled:true});encryptionValid=true;}catch{/* Report only the finite validation code, never key material or exception text. */}
 let rosterValid:boolean|undefined,storedValid=rows.length<=1;
 if(!drawStored){try{roster(state);rosterValid=true;}catch{rosterValid=false;}}
 else if(rows.length===1)try{storedDraw(rows[0],config);}catch{storedValid=false;}
 const code:SecretSantaHealthCode=!config.enabled?'DISABLED':!encryptionConfigured?'KEY_MISSING':!encryptionValid?'KEY_INVALID':rows.length>1?'DRAW_RECORD_CONFLICT':!storedValid?'DRAW_RECORD_INVALID':rosterValid===false?'ROSTER_INVALID':'READY';
 return {enabled:config.enabled,encryptionConfigured,encryptionValid,storageReadable:true,drawStored,...(rosterValid===undefined?{}:{rosterValid}),activeMembers:state.data.members.filter(member=>member.active===true&&member.accessSuspended!==true).length,ready:code==='READY',code};
}

/** No list, admin override, reset or redraw path exists, including for Coordinación. */
export async function secretSantaRequest(request:Request,store:Store,workspaceId:string,identity:VerifiedIdentity|null,config:SecretSantaConfig):Promise<Response>{
 let code:SecretSantaFailureCode='SS_ROUTE',isHealth=false;
 try{
  const url=new URL(request.url);
  isHealth=url.pathname==='/api/secret-santa/health';
  if((url.pathname!=='/api/secret-santa'&&!isHealth)||!rewriteQueryMatches(url))return json({error:'Ruta no permitida.',code},404);
  code='SS_METHOD';const method=isHealth?'GET':'POST';
  if(request.method!==method)return json({error:isHealth?'Usá GET para comprobar la disponibilidad.':'Usá POST para consultar tu amigo invisible.',code},405,{allow:method});
  code='SS_ORIGIN';const origin=request.headers.get('origin');
  if(isHealth?origin!==null&&origin!==url.origin:origin!==url.origin)throw new DomainError('Origen no permitido.',403);
  code='SS_AUTH';if(!identity)throw new DomainError('Ingresá con tu cuenta institucional de Google.',401);
  const load=async()=>{
   code='SS_STORAGE_READ';
   const loaded=await store.load(workspaceId,{history:false,receiptIds:[]});if(!loaded||loaded.workspaceId!==workspaceId)throw unavailable();const state=structuredClone(loaded);
   code='SS_MEMBERSHIP';const member=authorizedMember(state,identity);
   code='SS_OWNERSHIP';if(!isHealth&&request.headers.get('x-du-secret-santa-owner')!==member.id)throw new DomainError('Tu sesión cambió. Volvé a ingresar.',403);
   return {state,member};
  };
  let current=await load();if(isHealth)return json(await health(current.state,config));
  code='SS_REQUEST_BODY';const action=await actionBody(request);if(!config.enabled)return new Response(null,{status:204,headers});
  code='SS_KEY_VALIDATION';const key=await encryptionKey(config);
  for(let attempt=0;attempt<8;attempt++){
   if(attempt)current=await load();const {state,member}=current,rows=state.data.preferences.filter(row=>row.key===secretSantaPrivateKey);
   code='SS_STORED_DRAW';if(rows.length>1)throw unavailable();const existing=rows[0];
   if(!existing){
    code='SS_REQUEST_BODY';
    if(action==='seen')throw new DomainError('Primero consultá tu amigo invisible.',409);
    code='SS_ROSTER_VALIDATION';roster(state);
    code='SS_DRAW_ENCRYPTION';
    const draw=await createDraw(state,key,config.eventId),next=structuredClone(state),time=new Date().toISOString();
    next.data.preferences.push({id:crypto.randomUUID(),version:1,ownerId:member.id,key:secretSantaPrivateKey,definition:draw,createdAt:time,updatedAt:time,updatedBy:member.id});next.revision++;
    // Exactly one candidate becomes durable. Losers discard theirs and read the winning draw.
    code='SS_DRAW_WRITE';
    await store.save(workspaceId,state.revision,next,member.id);continue;
   }
   code='SS_STORED_DRAW';const draw=storedDraw(existing,config);
   code='SS_RECIPIENT_DECRYPT';const recipient=await recipientFor(state,draw,member.id,identity.email,key),seen=draw.seenOwnerIds.includes(member.id);
   if(action==='seen'&&!seen){
    const next=structuredClone(state),row=next.data.preferences.find(row=>row.id===existing.id)!;
    row.definition={...draw,seenOwnerIds:[...draw.seenOwnerIds,member.id]};row.version=existing.version+1;row.updatedAt=new Date().toISOString();row.updatedBy=member.id;next.revision++;
    code='SS_SEEN_WRITE';
    if(!await store.save(workspaceId,state.revision,next,member.id))continue;
    continue;
   }
   // Recheck membership and revision after asynchronous decryption before revealing a name.
   const latest=await load();if(latest.state.revision!==state.revision)continue;
   const reply:SecretSantaReply={name:recipient.recipientName,drawId:draw.drawId,seen};return json(reply);
  }
  code='SS_CONCURRENT_UPDATE';
  throw new DomainError('Hubo una actualización simultánea. Reintentá; el sorteo guardado se conserva.',409);
 }catch(error){
  // load() updates the stage across an await; retain the complete declared union here.
  const failedAt=code as SecretSantaFailureCode;
  return json({error:error instanceof DomainError?error.message:unavailable().message,code:failedAt,...(isHealth&&failedAt==='SS_STORAGE_READ'?{storageReadable:false}:{})},error instanceof DomainError?error.status:503);
 }
}
