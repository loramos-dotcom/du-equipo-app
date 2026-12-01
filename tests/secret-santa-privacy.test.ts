import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {api} from '../server/api.ts';
import type {Access,Store} from '../server/api.ts';
import {readQuery} from '../server/read-queries.ts';
import {encryptBackup,decryptBackup} from '../server/backups.ts';
import {assistantRequest} from '../server/assistant.ts';
import {assistantContextReferences,runAssistantTool} from '../server/assistant-tools.ts';
import type {AssistantRecordRef} from '../server/assistant-tools.ts';
import type {AssistantRuntime} from '../server/openai-assistant.ts';
import {execute,publicState} from '../shared/domain.ts';
import {isPrivatePreferenceKey,withoutPrivatePreferenceData} from '../shared/private-preferences.ts';
import {assistantPrivateKey,assistantBudgetKey,isAssistantPrivateKey} from '../shared/assistant.ts';
import {secretSantaPrivateKey,secretSantaEventId} from '../shared/secret-santa.ts';
import {collections} from '../shared/model.ts';
import type {State,Row,Audit} from '../shared/model.ts';

// Synthetic ciphertext markers only: no real participants, assignments, keys or services.
const now='2027-01-18T13:00:00.000Z',workspace='santa-privacy-fixture';
const admin='fixture-coordinator',member='fixture-member';
const visible='VISIBLE_SANTA_BUSINESS_FIXTURE';
const sentinels=[secretSantaPrivateKey,'SANTA_PRIVATE_ROW_FIXTURE','SANTA_DRAW_FIXTURE','SANTA_IV_A_FIXTURE','SANTA_CIPHERTEXT_A_FIXTURE','SANTA_IV_B_FIXTURE','SANTA_CIPHERTEXT_B_FIXTURE'];

function fixture():State{
 const data=Object.fromEntries(collections.map(key=>[key,[]])) as unknown as State['data'];
 data.members=[
  {id:admin,version:1,name:'Coordinación sintética',email:'coordinator@example.test',authUserId:'auth-'+admin,active:true,role:'Coordinación'},
  {id:member,version:1,name:'Integrante sintético',email:'member@example.test',authUserId:'auth-'+member,active:true,role:'Integrante'}
 ];
 data.projects=[{id:'fixture-project',version:1,title:visible,outcome:'Resultado sintético',status:'Activo',leadId:admin,members:[admin,member],areaIds:[]}];
 data.tasks=[{id:'fixture-task',version:1,code:'T101',title:visible,description:'Trabajo sintético',status:'Pendiente',ownerId:member,projectId:'fixture-project',collaborators:[],dependsOnIds:[]}];
 const privateRow:Row={id:sentinels[1],version:1,key:secretSantaPrivateKey,ownerId:admin,definition:{version:1,eventId:secretSantaEventId,drawId:sentinels[2],createdAt:now,
  envelopes:[{ownerId:admin,iv:sentinels[3],ciphertext:sentinels[4]},{ownerId:member,iv:sentinels[5],ciphertext:sentinels[6]}],seenOwnerIds:[member]}};
 data.preferences=[{id:'fixture-view',version:1,ownerId:admin,key:'initialView',definition:{page:'Mi panel'}},privateRow];
 const ordinary:Audit={id:'fixture-business-audit',at:now,actorId:admin,actorName:'Coordinación sintética',actorEmail:null,entity:'tasks',entityId:'fixture-task',action:'modificar',before:null,after:structuredClone(data.tasks[0]),fields:['title'],reason:visible,operationId:'fixture-business-operation',source:'fixture'};
 const legacy:Audit={...ordinary,id:'fixture-private-audit',entity:'preferences',entityId:privateRow.id,before:structuredClone(privateRow),after:structuredClone(privateRow),fields:['definition']};
 return {revision:10,schemaVersion:1,workspaceId:workspace,accessMode:'institutional',data,
  settings:{requireTaskProject:false,staleDays:7,dueDays:3,priorityLimit:3,timezone:'America/Argentina/Buenos_Aires'},audit:[legacy,ordinary],
  snapshots:[{id:'fixture-snapshot',kind:'week',targetId:'2027-01-18',version:1,at:now,actorId:admin,reason:'Fixture',payload:{title:visible,data:{preferences:structuredClone(data.preferences)},nested:{privateCopy:structuredClone(privateRow),privateEvent:structuredClone(legacy)}}}],receipts:{}};
}

function access(state:State,actorId=admin):Extract<Access,{mode:'team'}>{
 const actor=state.data.members.find(row=>row.id===actorId)!;
 return {mode:'team',identity:{id:actor.authUserId,email:actor.email,provider:'google',verified:true}};
}

function memoryStore(initial:State){
 let state=structuredClone(initial);
 const store:Store={async load(){return structuredClone(state);},async create(_key,next){state=structuredClone(next);},
  async save(_key,revision,next){if(revision!==state.revision)return false;state=structuredClone(next);return true;}};
 return {store,get state(){return state;}};
}

function privateAbsent(value:unknown){
 const text=typeof value==='string'?value:JSON.stringify(value);
 for(const sentinel of sentinels)assert.ok(!text.includes(sentinel),'Global draw metadata must never reach this output');
 assert.ok(!text.includes('seenOwnerIds'),'Do not disclose which other participants have opened their assignment');
 assert.ok(!text.includes('ciphertext'),'Clients and providers must not receive the global encrypted envelopes');
}

test('the generic private-data projection removes the draw and historical copies without changing its server record',()=>{
 const state=fixture(),before=JSON.stringify(state),output=withoutPrivatePreferenceData(state);
 privateAbsent(output);assert.ok(JSON.stringify(output).includes(visible));assert.equal(JSON.stringify(state),before);
 const assistantRows=[assistantPrivateKey,assistantBudgetKey].map((key,i)=>({id:'fixture-assistant-'+i,key,version:1,ownerId:admin}));
 assert.deepEqual(withoutPrivatePreferenceData([...assistantRows,...state.data.preferences]),[state.data.preferences[0]]);
 assert.equal(isAssistantPrivateKey(secretSantaPrivateKey),false,'Legacy assistant-key classification must stay specific to assistant sessions');
});

test('even Coordination cannot create, edit, delete or restore the draw using generic preference commands',()=>{
 const state=fixture(),before=JSON.stringify(state),draw=state.data.preferences[1];
 for(const kind of ['create','update','delete','purge_deleted','restore_deleted','archive','restore','save_preference']){
  assert.throws(()=>execute(state,admin,{id:'fixture-private-command-'+kind,kind,entity:'preferences',entityId:draw.id,expectedVersion:draw.version,
   data:{key:secretSantaPrivateKey,definition:{replaced:true},confirmDeletion:true,confirmPermanentDeletion:true}}),'The private record must not be writable through '+kind);
 }
 assert.equal(JSON.stringify(state),before,'Rejected attempts must leave both assignments and seen metadata intact');
});

test('a legitimate business command preserves the draw and both assistant-private records exactly without auditing them',()=>{
 const state=fixture();state.audit=[];state.snapshots=[];
 for(const key of [assistantPrivateKey,assistantBudgetKey])state.data.preferences.push({id:'fixture-'+key,key,ownerId:admin,version:3,definition:{fixture:'SERVER_ONLY_FIXTURE'}});
 const privateBefore=structuredClone(state.data.preferences.filter(row=>isPrivatePreferenceKey(row.key))),before=JSON.stringify(state);
 const {state:changed}=execute(state,admin,{id:'fixture-update-title',kind:'update',entity:'tasks',entityId:'fixture-task',expectedVersion:1,data:{title:'UPDATED_SANTA_BUSINESS_FIXTURE'}});
 assert.equal(changed.data.tasks[0].title,'UPDATED_SANTA_BUSINESS_FIXTURE');assert.equal(changed.revision,state.revision+1);
 assert.deepEqual(changed.data.preferences.filter(row=>isPrivatePreferenceKey(row.key)),privateBefore);
 assert.ok(changed.audit.some(event=>event.entity==='tasks'));assert.ok(changed.audit.every(event=>event.entity!=='preferences'));
 assert.equal(JSON.stringify(state),before,'A valid command also must not mutate its input state');
});

test('neither the row-owning coordinator nor another member receives the global draw from publicState or normal state API',async()=>{
 for(const actorId of [admin,member]){
  const state=fixture(),before=JSON.stringify(state),projected=publicState(state,actorId);privateAbsent(projected);
  assert.ok(projected.data.tasks.some(row=>row.title===visible));
  const memory=memoryStore(state),response=await api(new Request('https://du.example.test/api/state'),memory.store,workspace,access(state,actorId));
  assert.equal(response.status,200);assert.match(response.headers.get('cache-control')??'',/no-store/);privateAbsent(await response.text());
  assert.equal(JSON.stringify(state),before);assert.ok(memory.state.data.preferences.some(row=>row.key===secretSantaPrivateKey));
 }
});

test('coordinator JSON, audit and CSV preference exports omit all draw metadata and preserve manifest consistency',async()=>{
 for(const query of ['format=json','format=audit','format=csv&entity=preferences']){
  const state=fixture(),memory=memoryStore(state),response=await api(new Request('https://du.example.test/api/export?'+query),memory.store,workspace,access(state));
  assert.equal(response.status,200);const body=await response.text();privateAbsent(body);
  if(query==='format=json'){
   const exported=JSON.parse(body);assert.ok(exported.data.tasks.some((row:Row)=>row.title===visible));
   assert.equal(exported.manifest.preferences,exported.data.preferences.length);assert.equal(exported.manifest.preferences,1);
  }
  if(query==='format=audit')assert.ok(body.includes('fixture-business-audit'));
  assert.ok(memory.state.data.preferences.some(row=>row.key===secretSantaPrivateKey));
 }
});

test('history fallback and paginated adapters omit legacy private preference audit events, even for Coordination',async()=>{
 for(const paginated of [false,true]){
  const state=fixture(),memory=memoryStore(state),actor=state.data.members[0];
  const store:Store=paginated?{...memory.store,async history(){return {rows:structuredClone(state.audit),total:state.audit.length};}}:memory.store;
  const response=await readQuery(new Request('https://du.example.test/api/history?limit=50'),store,workspace,actor,state);
  assert.ok(response);assert.equal(response.status,200);const body=await response.json() as any;privateAbsent(body);
  assert.deepEqual(body.rows.map((row:Audit)=>row.id),['fixture-business-audit']);
 }
});

test('record adapters, task search and receipt results also sanitize nested copies of a private preference',async()=>{
 const state=fixture(),privateRow=state.data.preferences[1];state.data.tasks[0].legacy={privateCopy:structuredClone(privateRow),business:visible};
 state.receipts['fixture-receipt']={actorId:admin,hash:'fixture-hash',result:{copied:structuredClone(privateRow),business:visible}};
 for(const mode of ['records','search','receipt']){
  const memory=memoryStore(state),store:Store=mode==='records'?{...memory.store,async records(){return {rows:structuredClone(state.data.tasks),total:1};}}:memory.store;
  const path=mode==='receipt'?'/api/command-status?id=fixture-receipt':'/api/records?entity=tasks'+(mode==='search'?'&filters='+encodeURIComponent(JSON.stringify({q:visible})):'' );
  const response=await api(new Request('https://du.example.test'+path),store,workspace,access(state));
  assert.equal(response.status,200);const body=await response.text();privateAbsent(body);assert.ok(body.includes(visible));
 }
});

test('encrypted backup round-trip excludes the draw and historical copies before manifest creation',()=>{
 const state=fixture(),before=JSON.stringify(state),keys=generateKeyPairSync('rsa',{modulusLength:2048,publicKeyEncoding:{type:'spki',format:'pem'},privateKeyEncoding:{type:'pkcs8',format:'pem'}});
 const recovered=decryptBackup(encryptBackup(state,keys.publicKey,'fixture-recovery-key',new Date(now)),keys.privateKey);
 privateAbsent(recovered);assert.ok(recovered.data.tasks.some(row=>row.title===visible));assert.equal(recovered.data.preferences.length,1);
 assert.ok(recovered.audit.some(row=>row.id==='fixture-business-audit'));assert.equal(JSON.stringify(state),before);
});

test('assistant tools reject preference references and never project the encrypted draw into tool or follow-up context',()=>{
 const state=fixture(),refs:Record<string,AssistantRecordRef>={private_fixture:{entity:'preferences',id:state.data.preferences[1].id,version:1}};
 const args={entity:'tasks',query:visible,includeArchived:false,offset:0,ownerRef:null,projectRef:null,areaRef:null,status:null};
 const search=runAssistantTool(state,admin,'search_records',args,refs);privateAbsent(search.output);
 const emitted=(search.output as any).records[0].ref;
 privateAbsent(runAssistantTool(state,admin,'get_record',{ref:emitted},refs));
 assert.throws(()=>runAssistantTool(state,admin,'search_records',{...args,entity:'preferences'},refs));
 assert.throws(()=>runAssistantTool(state,admin,'get_record',{ref:'private_fixture'},refs));
 const context=assistantContextReferences(state,admin,refs);privateAbsent(context);assert.ok(context.every(ref=>ref.entity!=='preferences'));
});

test('the real assistant orchestration sends no draw material to a fake provider and a seen change does not invalidate a business preview',async()=>{
 const state=fixture();state.audit=[];state.snapshots=[];const memory=memoryStore(state);let calls=0;
 const runtime:AssistantRuntime={enabled:true,audioEnabled:false,dailyLimit:5,userDailyLimit:3,provider:{
  async respond(input,tools,instructions){
   calls++;privateAbsent({input,tools,instructions});
   if(calls===1)return {text:'',output:[{type:'function_call',call_id:'fixture-search-call',name:'search_records',arguments:JSON.stringify({entity:'tasks',query:visible,includeArchived:false,offset:0,ownerRef:null,projectRef:null,areaRef:null,status:null})}]};
   const result=[...input].reverse().find(item=>item.type==='function_call_output');assert.ok(result);
   const ref=JSON.parse(result.output).records[0].ref;
   return {text:'',output:[{type:'function_call',call_id:'fixture-prepare-call',name:'prepare_action',arguments:JSON.stringify({action:'update_task',targetRef:ref,changes:[{field:'title',text:'UPDATED_SANTA_BUSINESS_FIXTURE',references:null}],reason:''})}]};
  },async transcribe(){throw Error('No audio or external provider in this privacy fixture');}
 }};
 const request=(path:string,body:unknown)=>new Request('https://du.example.test'+path,{method:'POST',headers:{origin:'https://du.example.test','content-type':'application/json','x-du-assistant-owner':admin},body:JSON.stringify(body)});
 const planned=await assistantRequest(request('/api/assistant/message',{id:'fixture-message',message:'Actualizar esta tarea sintética'}),memory.store,workspace,access(state).identity,runtime);
 assert.equal(planned.status,200);const preview=await planned.json() as any;privateAbsent(preview);assert.ok(preview.pending?.id);
 const draw=memory.state.data.preferences.find(row=>row.key===secretSantaPrivateKey)!;draw.definition.seenOwnerIds.push(admin);draw.version++;memory.state.revision++;
 const confirmed=await assistantRequest(request('/api/assistant/confirm',{proposalId:preview.pending.id}),memory.store,workspace,access(state).identity,runtime);
 assert.equal(confirmed.status,200);privateAbsent(await confirmed.json());assert.equal(calls,2,'Confirmation must not send another provider request');
 assert.equal(memory.state.data.tasks[0].title,'UPDATED_SANTA_BUSINESS_FIXTURE');assert.ok(memory.state.data.preferences.some(row=>row.key===secretSantaPrivateKey));
 assert.ok(memory.state.audit.every(event=>event.entity!=='preferences'),'Neither assignment nor seen events belong in the business audit');
});
