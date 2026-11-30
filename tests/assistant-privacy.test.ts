import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {api} from '../server/api.ts';
import type {Access,Store} from '../server/api.ts';
import {readQuery} from '../server/read-queries.ts';
import {stateDelta} from '../server/relational.ts';
import {encryptBackup,decryptBackup} from '../server/backups.ts';
import {assistantRequest} from '../server/assistant.ts';
import type {AssistantRuntime} from '../server/openai-assistant.ts';
import {publicState} from '../shared/domain.ts';
import {assistantPrivateKey,assistantBudgetKey} from '../shared/assistant.ts';
import {collections} from '../shared/model.ts';
import type {State,Row,Audit} from '../shared/model.ts';

// Entirely synthetic fixtures; no provider, network, live database or real audio.
const now='2027-01-18T13:00:00.000Z';
const workspace='assistant-privacy-fixture';
const admin='fixture-coordinator',owner='fixture-member';
const visible='VISIBLE_BUSINESS_FIXTURE';
const sentinels=['PRIVATE_CHAT_FIXTURE','PRIVATE_TRANSCRIPT_FIXTURE','PRIVATE_PLAN_FIXTURE','PRIVATE_REFERENCE_FIXTURE','PRIVATE_BUDGET_FIXTURE'];

function privatePreference(id:string,ownerId:string,key:string):Row{
 return {id,ownerId,key,version:1,createdAt:now,updatedAt:now,updatedBy:ownerId,
  messages:[{role:'user',text:sentinels[0]}],transcript:sentinels[1],
  pending:{command:{kind:'update',data:{title:sentinels[2]}},references:[{id:sentinels[3]}]},
  counters:{reservation:sentinels[4],requests:2}};
}

function auditFor(row:Row,id:string):Audit{
 return {id,at:now,actorId:row.ownerId??owner,actorName:'Persona de prueba',actorEmail:null,
  entity:'preferences',entityId:row.id,action:'modificar',before:structuredClone(row),after:structuredClone(row),
  fields:['messages','pending'],reason:'',operationId:'fixture-operation-'+id,source:'fixture'};
}

function fixture():State{
 const data=Object.fromEntries(collections.map(key=>[key,[]])) as unknown as State['data'];
 data.members=[{id:admin,version:1,name:'Coordinación de prueba',email:'coordinator@example.test',authUserId:'auth-'+admin,active:true,role:'Coordinación'},
  {id:owner,version:1,name:'Integrante de prueba',email:'member@example.test',authUserId:'auth-'+owner,active:true,role:'Integrante'}];
 data.projects=[{id:'fixture-project',version:1,title:visible,outcome:'Resultado de prueba',status:'Activo',leadId:admin,members:[admin,owner],areaIds:[]}];
 data.tasks=[{id:'fixture-task',version:1,code:'T101',title:visible,description:'Trabajo sintético',status:'Pendiente',ownerId:owner,projectId:'fixture-project',collaborators:[],dependsOnIds:[]}];
 data.preferences=[{id:'fixture-view',version:1,ownerId:owner,key:'initialView',definition:{page:'Mi panel'}},
  privatePreference('fixture-private-own',owner,assistantPrivateKey),
  privatePreference('fixture-private-other',admin,assistantPrivateKey),
  privatePreference('fixture-budget-own',owner,assistantBudgetKey)];
 const ordinary:Audit={id:'fixture-business-audit',at:now,actorId:owner,actorName:'Persona de prueba',actorEmail:null,
  entity:'tasks',entityId:'fixture-task',action:'modificar',before:null,after:structuredClone(data.tasks[0]),
  fields:['title'],reason:visible,operationId:'fixture-business-operation',source:'interfaz'};
 return {revision:10,schemaVersion:1,workspaceId:workspace,accessMode:'institutional',data,
  settings:{requireTaskProject:false,staleDays:7,dueDays:3,priorityLimit:3,timezone:'America/Argentina/Buenos_Aires'},
  audit:[auditFor(data.preferences[1],'fixture-private-audit'),auditFor(data.preferences[3],'fixture-budget-audit'),ordinary],
  snapshots:[{id:'fixture-snapshot',kind:'week',targetId:'2027-01-18',version:1,at:now,actorId:admin,reason:'Fixture',
   payload:{title:visible,data:{preferences:structuredClone(data.preferences)},nested:{oldPreference:structuredClone(data.preferences[1])}}}],
  receipts:{}};
}

function access(state:State,actorId=owner):Access{
 const member=state.data.members.find(row=>row.id===actorId)!;
 return {mode:'team',identity:{id:member.authUserId,email:member.email,provider:'google',verified:true}};
}

function memoryStore(initial:State){
 let state=structuredClone(initial);
 const store:Store={async load(){return structuredClone(state);},async create(_key,value){state=structuredClone(value);},
  async save(_key,revision,value){if(revision!==state.revision)return false;state=structuredClone(value);return true;}};
 return {store,get state(){return state;}};
}

function privateAbsent(value:unknown){
 const text=typeof value==='string'?value:JSON.stringify(value);
 for(const sentinel of sentinels)assert.ok(!text.includes(sentinel),'Private assistant material must not reach this output');
}

test('publicState hides both private assistant keys from owner and Coordination, including historical nested copies',()=>{
 const state=fixture(),before=JSON.stringify(state);
 for(const actor of [owner,admin]){
  const output=publicState(state,actor);privateAbsent(output);
  assert.ok(output.data.preferences.every(pref=>pref.key!==assistantPrivateKey&&pref.key!==assistantBudgetKey));
  assert.ok(JSON.stringify(output.snapshots).includes(visible),'Keep ordinary historical business data');
  assert.ok(output.audit.some(event=>event.id==='fixture-business-audit'));
 }
 assert.ok(publicState(state,owner).data.preferences.some(pref=>pref.key==='initialView'));
 assert.equal(JSON.stringify(state),before,'Projection must not mutate persisted private preferences');
});

test('normal institutional state responses never contain assistant chats, pending actions, refs or budget state',async()=>{
 for(const actor of [owner,admin]){
  const state=fixture(),store=memoryStore(state),response=await api(new Request('https://du.example.test/api/state'),store.store,workspace,access(state,actor));
  assert.equal(response.status,200);assert.match(response.headers.get('cache-control')??'',/no-store/);
  const output=await response.json() as any;privateAbsent(output);assert.equal(output.actorId,actor);
  assert.ok(output.state.data.tasks.some((row:Row)=>row.title===visible));
  assert.ok(store.state.data.preferences.some(row=>row.key===assistantPrivateKey),'Server state is retained privately');
 }
});

test('JSON, audit and preference CSV exports omit assistant state while retaining ordinary records',async()=>{
 for(const query of ['format=json','format=audit','format=csv&entity=preferences']){
  const state=fixture(),store=memoryStore(state),response=await api(new Request('https://du.example.test/api/export?'+query),store.store,workspace,access(state,admin));
  assert.equal(response.status,200);const text=await response.text();privateAbsent(text);
  if(query==='format=json'){
   const payload=JSON.parse(text);assert.ok(payload.data.tasks.some((row:Row)=>row.title===visible));
   assert.equal(payload.manifest.preferences,payload.data.preferences.length,'Manifest describes only the exported preferences');
  }
  if(query==='format=audit')assert.ok(text.includes('fixture-business-audit'));
  assert.ok(store.state.data.preferences.some(row=>row.key===assistantPrivateKey));
 }
});

test('fallback history and snapshot views do not reintroduce private preference copies for Coordination',async()=>{
 const state=fixture(),store=memoryStore(state),actor=state.data.members.find(row=>row.id===admin)!;
 const response=await readQuery(new Request('https://du.example.test/api/history?limit=50'),store.store,workspace,actor,state);
 assert.ok(response);assert.equal(response.status,200);const result=await response.json() as any;privateAbsent(result);
 assert.ok(result.rows.some((row:Audit)=>row.id==='fixture-business-audit'));
 assert.ok(!result.rows.some((row:Audit)=>row.entity==='preferences'),'Do not expose private preference activity as audit events');
});

test('the paginated history adapter sanitizes private preferences supplied by a legacy store',async()=>{
 const state=fixture(),store=memoryStore(state),actor=state.data.members.find(row=>row.id===admin)!;
 const legacy:Store={...store.store,async history(){return {rows:structuredClone(state.audit),total:state.audit.length};}};
 const response=await readQuery(new Request('https://du.example.test/api/history?limit=50'),legacy,workspace,actor);
 assert.ok(response);assert.equal(response.status,200);const output=await response.json() as any;privateAbsent(output);
 assert.ok(output.rows.some((row:Audit)=>row.id==='fixture-business-audit'));
});

test('encrypted backup recovery excludes assistant conversations and pending proposals, not business records',()=>{
 const state=fixture(),before=JSON.stringify(state),keys=generateKeyPairSync('rsa',{modulusLength:2048,
  publicKeyEncoding:{type:'spki',format:'pem'},privateKeyEncoding:{type:'pkcs8',format:'pem'}});
 const recovered=decryptBackup(encryptBackup(state,keys.publicKey,'fixture-key',new Date(now)),keys.privateKey);
 privateAbsent(recovered);assert.ok(recovered.data.tasks.some(row=>row.title===visible));
 assert.ok(recovered.data.preferences.some(row=>row.key==='initialView'));
 assert.ok(recovered.audit.some(row=>row.id==='fixture-business-audit'));
 assert.equal(JSON.stringify(state),before,'Creating a sanitized backup must not delete live private sessions');
});

test('a private preference delta persists owner-bound rows without chat-bearing audit, snapshots or metadata',()=>{
 const before=fixture();before.data.preferences=before.data.preferences.filter(row=>row.key==='initialView');before.audit=[];before.snapshots=[];
 const after=structuredClone(before);after.revision++;
 after.data.preferences.push(privatePreference('fixture-new-private',owner,assistantPrivateKey),privatePreference('fixture-new-budget',owner,assistantBudgetKey));
 const delta=stateDelta(before,after,owner);assert.equal(delta.p_actor,owner);
 assert.deepEqual(delta.p_changes.preferences.map(row=>[row.record.ownerId,row.record.key]),[[owner,assistantPrivateKey],[owner,assistantBudgetKey]]);
 assert.deepEqual(delta.p_audit,[]);assert.deepEqual(delta.p_snapshots,[]);assert.deepEqual(delta.p_receipts,{});privateAbsent(delta.p_metadata);
});

test('isolated relational commit supports private preference CAS with an explicit active actor and denies raw clients',async()=>{
 const db=new PGlite();try{
  await db.exec('create role anon;create role authenticated;create role service_role bypassrls;create role supabase_auth_admin;');
  await db.exec(await readFile(new URL('../supabase/schemas/du_equipo.sql',import.meta.url),'utf8'));
  const before=fixture();before.data.preferences=before.data.preferences.filter(row=>row.key==='initialView');before.audit=[];before.snapshots=[];
  await db.query('insert into public.du_workspaces(id,revision,payload) values($1,$2,$3)',[workspace,before.revision,before]);
  await db.exec('begin;'+await readFile(new URL('../deploy/du-relational-migration.sql',import.meta.url),'utf8')+'commit;');
  const after=structuredClone(before);after.revision++;after.data.preferences.push(privatePreference('fixture-relational-private',owner,assistantPrivateKey));
  const delta=stateDelta(before,after,owner),args=[delta.p_workspace,delta.p_revision,delta.p_next,delta.p_metadata,delta.p_changes,delta.p_audit,delta.p_snapshots,delta.p_receipts,delta.p_refs,delta.p_actor];
  const call=(values:unknown[])=>db.query<{saved:boolean}>('select public.du_commit_state($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) saved',values);
  await db.exec('set role service_role');await assert.rejects(()=>call([...args.slice(0,9),'']),/Inactive actor/);
  assert.equal((await call(args)).rows[0].saved,true);assert.equal((await call(args)).rows[0].saved,false,'A stale workspace revision must not commit twice');
  const stored=(await db.query<{record:Row}>('select record from public.du_preferences where workspace_id=$1 and id=$2',[workspace,'fixture-relational-private'])).rows[0].record;
  assert.equal(stored.ownerId,owner);assert.equal(stored.key,assistantPrivateKey);
  for(const role of ['anon','authenticated']){
   await db.exec('reset role;set role '+role);await assert.rejects(()=>db.query('select record from public.du_preferences'),/permission denied/);
   await assert.rejects(()=>call(args),/permission denied/);
  }
 }finally{await db.close();}
});

test('real assistant orchestration reserves a valid global budget and confirms exactly once through relational CAS',async()=>{
 const db=new PGlite();try{
  await db.exec('create role anon;create role authenticated;create role service_role bypassrls;create role supabase_auth_admin;');
  await db.exec(await readFile(new URL('../supabase/schemas/du_equipo.sql',import.meta.url),'utf8'));
  const initial=fixture();initial.data.preferences=initial.data.preferences.filter(row=>row.key==='initialView');initial.audit=[];initial.snapshots=[];
  await db.query('insert into public.du_workspaces(id,revision,payload)values($1,$2,$3)',[workspace,initial.revision,initial]);
  await db.exec('begin;'+await readFile(new URL('../deploy/du-relational-migration.sql',import.meta.url),'utf8')+'commit;set role service_role;');
  const load=async()=>((await db.query<{state:State}>('select public.du_read_state($1,false,null) state',[workspace])).rows[0].state);
  const commit=async(before:State,after:State,actorId:string)=>{
   const d=stateDelta(before,after,actorId);
   return (await db.query<{saved:boolean}>('select public.du_commit_state($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) saved',
    [d.p_workspace,d.p_revision,d.p_next,d.p_metadata,d.p_changes,d.p_audit,d.p_snapshots,d.p_receipts,d.p_refs,d.p_actor])).rows[0].saved;
  };
  let contention=true,saveAttempts=0;
  const store:Store={load,async create(){throw Error('Unexpected bootstrap');},async save(_key,revision,next,actorId){
   assert.equal(actorId,owner,'Private writes must carry the authenticated actor explicitly');saveAttempts++;
   const before=await load();if(before.revision!==revision)return false;
   if(contention){contention=false;const concurrent=structuredClone(before);concurrent.revision++;assert.equal(await commit(before,concurrent,owner),true);return false;}
   return commit(before,next,actorId!);
  }};
  let providerCalls=0;
  const runtime:AssistantRuntime={enabled:true,audioEnabled:false,dailyLimit:5,userDailyLimit:3,provider:{
   async respond(input){providerCalls++;if(providerCalls===1)return {text:'',output:[{type:'function_call',call_id:'fixture-search-call',name:'search_records',
    arguments:JSON.stringify({entity:'tasks',query:visible,includeArchived:false,offset:0,ownerRef:null,projectRef:null,areaRef:null,status:null})}]};
    const output=[...input].reverse().find(item=>item.type==='function_call_output');assert.ok(output);
    const reference=JSON.parse(output.output).records[0].ref;
    return {text:'',output:[{type:'function_call',call_id:'fixture-prepare-call',name:'prepare_action',arguments:JSON.stringify({action:'update_task',targetRef:reference,
     changes:[{field:'title',text:'UPDATED_VISIBLE_BUSINESS_FIXTURE',references:null}],reason:''})}]};
   },async transcribe(){throw Error('Audio must not be invoked by this text fixture');}
  }};
  const identity=(access(initial,owner) as Extract<Access,{mode:'team'}>).identity;
  const request=(path:string,body:unknown)=>new Request('https://du.example.test'+path,{method:'POST',headers:{origin:'https://du.example.test','content-type':'application/json','x-du-assistant-owner':owner},body:JSON.stringify(body)});
  const planned=await assistantRequest(request('/api/assistant/message',{id:'fixture-assistant-message',message:'Cambiar el título de esta tarea sintética'}),store,workspace,identity,runtime);
  assert.equal(planned.status,200);const preview=await planned.json() as any;assert.ok(preview.pending?.id,'The fake model must only produce a pending preview');
  assert.equal((await load()).data.tasks[0].title,visible,'Planning never mutates the task');
  const budget=(await load()).data.preferences.find(row=>row.key===assistantBudgetKey)!;
  assert.ok(budget);assert.equal(budget.ownerId,owner,'The global budget must satisfy the members foreign key');assert.equal(budget.definition.used,1);
  assert.ok(saveAttempts>=3,'A failed CAS is retried without double-counting the budget');
  const responses=await Promise.all([0,1].map(()=>assistantRequest(request('/api/assistant/confirm',{proposalId:preview.pending.id}),store,workspace,identity,runtime)));
  assert.ok(responses.every(response=>response.status===200));
  const saved=await load();assert.equal(saved.data.tasks[0].title,'UPDATED_VISIBLE_BUSINESS_FIXTURE');assert.equal(saved.data.tasks[0].version,2);
  const audit=(await db.query<{record:Audit}>('select record from public.du_audit where workspace_id=$1',[workspace])).rows.map(row=>row.record);
  assert.equal(audit.filter(event=>event.entity==='tasks'&&event.entityId==='fixture-task').length,1);
  assert.ok(audit.every(event=>event.entity!=='preferences'),'Chats and budget leases are not business audit events');
  assert.equal(providerCalls,2,'Confirming or replaying a confirmation never invokes the provider');
  const replay=await assistantRequest(request('/api/assistant/confirm',{proposalId:preview.pending.id}),store,workspace,identity,runtime);
  assert.equal(replay.status,200);assert.equal((await replay.json() as any).changed,false);
  assert.equal((await load()).data.tasks[0].version,2);
 }finally{await db.close();}
});

function sensitiveQuery(demoteDuringReply=false){
 const initial=fixture(),secret='VISIBLE_ONLY_TO_COORDINATION_FIXTURE';
 initial.data.preferences=initial.data.preferences.filter(row=>row.key==='initialView');initial.audit=[];initial.snapshots=[];
 initial.data.issues=[{id:'fixture-other-issue',version:1,title:secret,ownerId:owner,type:'Riesgo',status:'Abierta',projectId:'fixture-project',impact:'Impacto sintético',nextAction:'Acción sintética',followUpDate:'2027-01-20'}];
 const memory=memoryStore(initial);let calls=0;
 const demote=()=>{const row=memory.state.data.members.find(member=>member.id===admin)!;row.role='Integrante';row.version++;memory.state.revision++;};
 const runtime:AssistantRuntime={enabled:true,audioEnabled:false,dailyLimit:5,userDailyLimit:3,provider:{
  async respond(input){calls++;if(calls===1)return {text:'',output:[{type:'function_call',call_id:'fixture-sensitive-query',name:'search_records',arguments:JSON.stringify({entity:'issues',query:'',includeArchived:false,offset:0,ownerRef:null,projectRef:null,areaRef:null,status:null})}]};
   const output=[...input].reverse().find(item=>item.type==='function_call_output');assert.ok(output);assert.ok(output.output.includes(secret),'The coordinator legitimately read the issue before the access change');
   if(demoteDuringReply)demote();return {text:secret,output:[]};
  },async transcribe(){throw Error('No audio provider is used by these privacy fixtures');}
 }};
 const identity=(access(initial,admin) as Extract<Access,{mode:'team'}>).identity;
 const query=()=>assistantRequest(new Request('https://du.example.test/api/assistant/message',{method:'POST',headers:{origin:'https://du.example.test','content-type':'application/json','x-du-assistant-owner':admin},body:JSON.stringify({id:'fixture-sensitive-message',message:'Consultar las incidencias del equipo'})}),memory.store,workspace,identity,runtime);
 const read=()=>assistantRequest(new Request('https://du.example.test/api/assistant',{headers:{'x-du-assistant-owner':admin}}),memory.store,workspace,identity,runtime);
 return {memory,secret,demote,query,read,get calls(){return calls;}};
}

test('assistant session no longer serves previously visible issue text or references after Coordination is demoted',async()=>{
 const f=sensitiveQuery();const response=await f.query();assert.equal(response.status,200);
 assert.ok((await response.text()).includes(f.secret));assert.equal(f.calls,2);
 f.demote();const refreshed=await f.read();assert.equal(refreshed.status,200);
 assert.ok(!(await refreshed.text()).includes(f.secret),'Private conversation history must respect current access scope');
 assert.equal(f.calls,2,'Reading or clearing an inaccessible conversation never calls the provider');
 const privateRow=f.memory.state.data.preferences.find(row=>row.ownerId===admin&&row.key===assistantPrivateKey)!;
 assert.equal(privateRow.definition.used,1,'Changing scope must not reset the consumed request quota');
});

test('a provider result is not delivered or persisted after permissions change while the response is in flight',async()=>{
 const f=sensitiveQuery(true),response=await f.query();assert.equal(response.status,409);
 assert.ok(!(await response.text()).includes(f.secret));assert.equal(f.calls,2);
 const privateRow=f.memory.state.data.preferences.find(row=>row.ownerId===admin&&row.key===assistantPrivateKey)!;
 assert.ok(!JSON.stringify(privateRow.definition.messages).includes(f.secret),'The late model answer must not be saved to the private conversation');
 const refreshed=await f.read();assert.equal(refreshed.status,200);assert.ok(!(await refreshed.text()).includes(f.secret));
 assert.equal(privateRow.definition.used,1,'An interrupted provider request still consumes its reservation');
});
