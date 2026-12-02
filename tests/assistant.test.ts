import {test} from 'node:test';
import assert from 'node:assert/strict';
import {assistantRequest} from '../server/assistant.ts';
import {assistantRuntime} from '../server/openai-assistant.ts';
import type {AssistantProvider,AssistantRuntime} from '../server/openai-assistant.ts';
import {legacyInstitutionalState} from './helpers/legacy-team.ts';
import {execute} from '../shared/domain.ts';
import {assistantPrivateKey,assistantBudgetKey} from '../shared/assistant.ts';
import type {State} from '../shared/model.ts';
import type {VerifiedIdentity} from '../shared/team.ts';
import {stateDelta} from '../server/relational.ts';

const identity:VerifiedIdentity={id:'google-test-one',email:'persona01@example.edu',provider:'google',verified:true};
function fixture(){
 let state=legacyInstitutionalState('assistant-test',{persona01:identity.email,persona02:'persona02@example.edu',persona05:'persona05@example.edu'},identity.email);
 state=execute(state,'persona01',{id:'test-task',kind:'create',entity:'tasks',data:{title:'Informe de prueba',ownerId:'persona01'}}).state;
 let failSave=false;const deltas:any[]=[];
 const store={async load(){return state;},async create(){throw Error('not allowed');},async save(_key:string,revision:number,next:State,actorId?:string){if(failSave||state.revision!==revision)return false;deltas.push(stateDelta(state,next,actorId));state=structuredClone(next);return true;}};
 return {store,get state(){return state;},replace(next:State){state=next;},fail(){failSave=true;},deltas};
}
const search={entity:'tasks',query:'Informe',includeArchived:false,offset:0,ownerRef:null,projectRef:null,areaRef:null,status:null};
const call=(name:string,args:unknown)=>({output:[{type:'function_call',call_id:crypto.randomUUID(),name,arguments:JSON.stringify(args)}],text:''});
function provider(mode:'query'|'proposal'|'error'='query'):AssistantProvider&{calls:number}{
 return {calls:0,async respond(input){this.calls++;if(mode==='error')throw Error('provider secret must stay private');const results=input.filter(item=>item.type==='function_call_output');if(!results.length)return call('search_records',search);
  if(mode==='proposal'&&results.length===1){const found=JSON.parse(results[0].output);return call('prepare_action',{action:'update_task',targetRef:found.records[0].ref,changes:[{field:'title',text:'Informe actualizado',references:null}],reason:''});}
  return {output:[],text:'Encontré el informe de prueba.'};},async transcribe(){this.calls++;return 'Actualizar el informe de prueba';}};
}
const externalProject={id:'gestion:assistant-external-test',sourceId:'assistant-external-test',version:1,sourceVersion:3,title:'Proyecto compartido ficticio',outcome:'Resultado compartido de prueba',status:'Activo',external:true};
function externalTaskProvider():AssistantProvider&{calls:number}{
 return {calls:0,async respond(input){
  this.calls++;const results=input.filter(item=>item.type==='function_call_output');
  if(!results.length)return call('search_records',{...search,entity:'projects',query:externalProject.title});
  assert.equal(results.length,1);const found=JSON.parse(results[0].output);assert.equal(found.records.length,1);const project=found.records[0];assert.equal(project.external,true);assert.equal(project.label,externalProject.title);assert.match(project.ref,/^ref_/);assert.deepEqual(project.taskLink,{action:'create_task',field:'project'});
  return call('prepare_action',{action:'create_task',targetRef:null,changes:[{field:'title',text:'Preparar insumo DU de prueba',references:null},{field:'project',text:null,references:[project.ref]},{field:'executionType',text:'du',references:null}],reason:''});
 },async transcribe(){throw Error('No audio expected');}};
}
const runtime=(p:AssistantProvider):AssistantRuntime=>({enabled:true,audioEnabled:true,provider:p,dailyLimit:20,userDailyLimit:10});
const request=(path='/api/assistant',data?:unknown,owner='persona01')=>new Request('https://du.example.edu'+path,{method:data===undefined?'GET':'POST',headers:{origin:'https://du.example.edu','content-type':'application/json','x-du-assistant-owner':owner},body:data===undefined?undefined:JSON.stringify(data)});
const send=(f:ReturnType<typeof fixture>,p:AssistantProvider,path:string,data?:unknown,who=identity,owner='persona01',config=runtime(p))=>assistantRequest(request(path,data,owner),f.store,'assistant-test',who,config);
const ask=(f:ReturnType<typeof fixture>,p:AssistantProvider,id=crypto.randomUUID())=>send(f,p,'/api/assistant/message',{id,message:'Cambiá el título del informe.'});

test('assistant is disabled unless key, enable flag and explicit daily limits are present',()=>{
 let calls=0;const transport=async()=>{calls++;throw Error('no network');};
 for(const env of [{},{OPENAI_API_KEY:'fake'},{OPENAI_API_KEY:'fake',OPENAI_ASSISTANT_ENABLED:'true'},{OPENAI_API_KEY:'fake',OPENAI_ASSISTANT_ENABLED:'true',DU_ASSISTANT_DAILY_LIMIT:'0',DU_ASSISTANT_USER_DAILY_LIMIT:'2'}])assert.equal(assistantRuntime(env,transport).enabled,false);
 assert.equal(calls,0);
});
test('queries require real membership, exact owner and same origin, including with a forged identity payload',async()=>{
 const f=fixture(),p=provider();const tests=[
  await send(f,p,'/api/assistant',undefined,{...identity,email:'unknown@example.edu'}),
  await send(f,p,'/api/assistant',undefined,identity,'persona02'),
  await assistantRequest(new Request('https://du.example.edu/api/assistant/message',{method:'POST',headers:{origin:'https://external.example','content-type':'application/json','x-du-assistant-owner':'persona01'},body:'{}'}),f.store,'assistant-test',identity,runtime(p)),
  await send(f,p,'/api/assistant/message',{id:'request-test',message:'hola',actorId:'persona02'})
 ];assert.deepEqual(tests.map(r=>r.status),[403,403,403,400]);assert.equal(p.calls,0);
});
test('disabled feature makes no provider calls or data writes',async()=>{
 const f=fixture(),p=provider(),before=structuredClone(f.state);
 const result=await send(f,p,'/api/assistant/message',{id:'request-test',message:'hola'},identity,'persona01',{...runtime(p),enabled:false});assert.equal(result.status,503);assert.equal(p.calls,0);assert.deepEqual(f.state,before);
});
test('query reserves durable per-user and global quota with versioned preferences and no raw audit trace',async()=>{
 const f=fixture(),p=provider();const result=await ask(f,p);assert.equal(result.status,200,await result.clone().text());const data=await result.json();assert.match(data.messages.at(-1).text,/informe/);assert.equal(data.changed,false);
 assert.equal(f.state.data.preferences.find(r=>r.key===assistantBudgetKey)?.definition.used,1);assert.equal(f.state.data.preferences.find(r=>r.key===assistantPrivateKey)?.definition.used,1);
 assert.ok(f.deltas.some(delta=>delta.p_changes.preferences?.some((change:any)=>change.record.key===assistantBudgetKey)));assert.ok(f.deltas.every(delta=>delta.p_actor==='persona01'));
 assert.equal(f.state.audit.some(event=>JSON.stringify(event).includes('Cambiá el título')),false);
});
test('proposal does not mutate domain; explicit confirm saves once and identifies source and actor',async()=>{
 const f=fixture(),p=provider('proposal'),result=await ask(f,p),data=await result.json();assert.equal(result.status,200,JSON.stringify(data));assert.ok(data.pending);assert.equal(f.state.data.tasks[0].title,'Informe de prueba');
 const id=data.pending.id,confirmed=await send(f,p,'/api/assistant/confirm',{proposalId:id});assert.equal(confirmed.status,200,await confirmed.clone().text());assert.equal((await confirmed.json()).changed,true);assert.equal(f.state.data.tasks[0].title,'Informe actualizado');
 const count=f.state.audit.length,again=await send(f,p,'/api/assistant/confirm',{proposalId:id});assert.equal(again.status,200);assert.equal(f.state.audit.length,count);assert.equal(f.state.audit.at(-1)?.source,'asistente');assert.equal(f.state.audit.at(-1)?.actorId,'persona01');
});
test('an external project search can prepare and confirm a DU task without modifying the shared project',async()=>{
 const f=fixture(),p=externalTaskProvider(),externalProjects=[structuredClone(externalProject)],before=structuredClone(f.state),sourceBefore=structuredClone(externalProjects);
 const invoke=(path:string,data:unknown)=>assistantRequest(request(path,data),f.store,'assistant-test',identity,runtime(p),externalProjects);
 const response=await invoke('/api/assistant/message',{id:crypto.randomUUID(),message:'Creá una tarea DU para el proyecto compartido ficticio.'}),data=await response.json();
 assert.equal(response.status,200,JSON.stringify(data));assert.equal(p.calls,2);assert.ok(data.pending);assert.equal(data.changed,false);assert.ok(data.pending.changes.some((change:any)=>change.label==='Proyecto'&&change.after===externalProject.title));
 assert.deepEqual({...f.state.data,preferences:[]},{...before.data,preferences:[]});assert.deepEqual(f.state.audit,before.audit);assert.deepEqual(externalProjects,sourceBefore);
 const confirmed=await invoke('/api/assistant/confirm',{proposalId:data.pending.id});assert.equal(confirmed.status,200,await confirmed.clone().text());const result=await confirmed.json();assert.equal(result.changed,true);assert.equal(result.pending,null);
 const created=f.state.data.tasks.find(task=>task.title==='Preparar insumo DU de prueba');assert.ok(created);assert.equal(created.projectId,externalProject.id);assert.equal(created.ownerId,'persona01');assert.equal(created.executionType,'du');assert.equal(f.state.data.tasks.length,before.data.tasks.length+1);
 assert.deepEqual(f.state.data.projects,before.data.projects);assert.deepEqual(f.state.data.projectLinks,before.data.projectLinks);assert.deepEqual(externalProjects,sourceBefore);assert.equal(f.state.data.projects.some(project=>project.id===externalProject.id),false);assert.equal(f.state.audit.at(-1)?.source,'asistente');assert.equal(f.state.audit.at(-1)?.actorId,'persona01');
});
test('a prepared task cannot be confirmed after its external project disappears from the authorized catalog',async()=>{
 const f=fixture(),p=externalTaskProvider(),before=structuredClone(f.state);
 const response=await assistantRequest(request('/api/assistant/message',{id:crypto.randomUUID(),message:'Prepará una tarea DU para el proyecto compartido ficticio.'}),f.store,'assistant-test',identity,runtime(p),[structuredClone(externalProject)]),data=await response.json();assert.equal(response.status,200,JSON.stringify(data));assert.ok(data.pending);
 const confirmed=await assistantRequest(request('/api/assistant/confirm',{proposalId:data.pending.id}),f.store,'assistant-test',identity,runtime(p),[]);assert.equal(confirmed.status,409,await confirmed.clone().text());assert.equal(p.calls,2);
 assert.deepEqual({...f.state.data,preferences:[]},{...before.data,preferences:[]});assert.deepEqual(f.state.audit,before.audit);
});
test('confirmation cannot be forged, transferred or expanded with client commands',async()=>{
 const f=fixture(),p=provider('proposal'),data=await (await ask(f,p)).json();
 assert.equal((await send(f,p,'/api/assistant/confirm',{proposalId:data.pending.id},identity,'persona02')).status,403);
 assert.equal((await send(f,p,'/api/assistant/confirm',{proposalId:crypto.randomUUID()})).status,409);
 assert.equal((await send(f,p,'/api/assistant/confirm',{proposalId:data.pending.id,command:{kind:'settings'}})).status,400);
 assert.equal(f.state.data.tasks[0].title,'Informe de prueba');
});
test('changed task or assignment and expired proposals fail closed',async()=>{
 for(const change of ['task','area','expire']){
  const f=fixture(),p=provider('proposal'),data=await (await ask(f,p)).json(),next=structuredClone(f.state);
  if(change==='task')next.data.tasks[0].title='Otro cambio';if(change==='area')next.data.areas[0].leadId='persona02';if(change==='expire')next.data.preferences.find(r=>r.key===assistantPrivateKey)!.definition.pending.preview.expiresAt='2000-01-01T00:00:00Z';f.replace(next);
  const result=await send(f,p,'/api/assistant/confirm',{proposalId:data.pending.id});assert.equal(result.status,409,await result.text());assert.notEqual(f.state.data.tasks[0].title,'Informe actualizado');
 }
});
test('suspended user cannot confirm a previously prepared proposal',async()=>{
 const f=fixture(),p=provider('proposal'),data=await (await ask(f,p)).json(),next=structuredClone(f.state);next.data.members[0].accessSuspended=true;f.replace(next);assert.equal((await send(f,p,'/api/assistant/confirm',{proposalId:data.pending.id})).status,403);assert.equal(f.state.data.tasks[0].title,'Informe de prueba');
});
test('cancel/reset leave domain unchanged and preserve operation history privately',async()=>{
 const f=fixture(),p=provider('proposal'),data=await (await ask(f,p)).json();const cancelled=await send(f,p,'/api/assistant/cancel',{proposalId:data.pending.id});assert.equal(cancelled.status,200);const reset=await send(f,p,'/api/assistant/reset',{}),session=await reset.json();assert.equal(reset.status,200);assert.deepEqual(session.messages,[]);assert.equal(session.pending,null);assert.ok(session.operations.some((op:any)=>op.kind==='cancelled'));assert.equal(f.state.data.tasks[0].title,'Informe de prueba');
});
test('replayed message IDs and exhausted quotas spend no additional calls',async()=>{
 const f=fixture(),p=provider(),id=crypto.randomUUID();assert.equal((await ask(f,p,id)).status,200);const calls=p.calls;assert.equal((await ask(f,p,id)).status,409);assert.equal(p.calls,calls);
 const result=await send(f,p,'/api/assistant/message',{id:crypto.randomUUID(),message:'Otra consulta'},identity,'persona01',{...runtime(p),dailyLimit:1});assert.equal(result.status,429);assert.equal(p.calls,calls);
});
test('provider errors and failed persistence never claim a domain change',async()=>{
 const f=fixture(),p=provider('error'),result=await ask(f,p);assert.equal(result.status,503);assert.equal((await result.text()).includes('provider secret'),false);assert.equal(f.state.data.tasks[0].title,'Informe de prueba');
 const g=fixture(),q=provider('proposal');g.fail();assert.equal((await ask(g,q)).status,409);assert.equal(q.calls,0);
});
test('oversized chunked messages and invalid audio never reach OpenAI',async()=>{
 const f=fixture(),p=provider();const big=request('/api/assistant/message',{id:'request-big',message:'x'.repeat(17000)});assert.equal((await assistantRequest(big,f.store,'assistant-test',identity,runtime(p))).status,413);
 const audio=new Request('https://du.example.edu/api/assistant/transcribe',{method:'POST',headers:{origin:'https://du.example.edu','x-du-assistant-owner':'persona01','content-type':'application/pdf'},body:new Uint8Array(1000)});assert.equal((await assistantRequest(audio,f.store,'assistant-test',identity,runtime(p))).status,415);assert.equal(p.calls,0);
});
test('OpenAI adapter sends only server credentials, store false and strict tools, with bounded output',async()=>{
 const calls:{url:string;options:RequestInit}[]=[];const transport:typeof fetch=async(input,options)=>{calls.push({url:String(input),options:options!});return Response.json({status:'completed',output:[{type:'message',role:'assistant',content:[{type:'output_text',text:'Respuesta'}]}]});};
 const configured=assistantRuntime({OPENAI_API_KEY:'fake-server-key',OPENAI_ASSISTANT_ENABLED:'true',DU_ASSISTANT_DAILY_LIMIT:'2',DU_ASSISTANT_USER_DAILY_LIMIT:'1'},transport);const reply=await configured.provider!.respond([{role:'user',content:'Consulta ficticia'}],[],'Instrucciones',new AbortController().signal);assert.equal(reply.text,'Respuesta');assert.equal(calls[0].url,'https://api.openai.com/v1/responses');const payload=JSON.parse(calls[0].options.body as string);assert.equal(payload.store,false);assert.equal(payload.parallel_tool_calls,false);assert.equal(payload.model,'gpt-6.1-terra');assert.equal(payload.max_output_tokens,1600);assert.equal(payload.reasoning.effort,'none');assert.equal(payload.tool_choice,'none');assert.equal(JSON.stringify(payload).includes('fake-server-key'),false);
 await configured.provider!.respond([], [{type:'function',name:'fixture_tool',parameters:{type:'object',properties:{},required:[],additionalProperties:false},strict:true}], 'Instrucciones',new AbortController().signal);assert.equal(JSON.parse(calls[1].options.body as string).tool_choice,'auto');
});
test('audio headers are validated before spending quota; transcription returns an editable draft without writes or retained audio',async()=>{
 const f=fixture(),p=provider(),bytes=new Uint8Array(1000),audio=()=>new Request('https://du.example.edu/api/assistant/transcribe',{method:'POST',headers:{origin:'https://du.example.edu','x-du-assistant-owner':'persona01','content-type':'audio/webm'},body:bytes});
 assert.equal((await assistantRequest(audio(),f.store,'assistant-test',identity,runtime(p))).status,415);assert.equal(p.calls,0);assert.equal(f.state.data.preferences.length,0);
 bytes.set([0x1a,0x45,0xdf,0xa3]);const result=await assistantRequest(audio(),f.store,'assistant-test',identity,runtime(p));assert.equal(result.status,200);assert.equal((await result.json()).text,'Actualizar el informe de prueba');assert.equal(f.state.data.tasks[0].title,'Informe de prueba');
 const saved=f.state.data.preferences.find(row=>row.key===assistantPrivateKey)!.definition;assert.deepEqual(saved.messages,[]);assert.equal(saved.operations[0].kind,'transcription');assert.equal(JSON.stringify(saved).includes('Actualizar el informe'),false);
});
test('provider diagnostics retain only reviewed metadata and never raw errors, keys or prompts',async()=>{
 const logs:any[]=[],warn=console.warn;console.warn=(...args:unknown[])=>{logs.push(args);};
 try{const config=assistantRuntime({OPENAI_API_KEY:'fixture-key-private',OPENAI_ASSISTANT_ENABLED:'true',DU_ASSISTANT_DAILY_LIMIT:'2',DU_ASSISTANT_USER_DAILY_LIMIT:'1'},async()=>Response.json({error:{code:'invalid_api_key',param:'model',message:'PRIVATE_PROVIDER_BODY'}},{status:401}));await assert.rejects(config.provider!.respond([{role:'user',content:'PRIVATE_USER_PROMPT'}],[],'instructions',new AbortController().signal));assert.equal(logs[0][1].status,401);assert.equal(logs[0][1].code,'invalid_api_key');for(const secret of ['fixture-key-private','PRIVATE_PROVIDER_BODY','PRIVATE_USER_PROMPT'])assert.equal(JSON.stringify(logs).includes(secret),false);}finally{console.warn=warn;}
});
