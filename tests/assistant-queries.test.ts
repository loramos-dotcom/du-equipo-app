import {test} from 'node:test';
import assert from 'node:assert/strict';
import {assistantRequest} from '../server/assistant.ts';
import {assistantAgendaHashes} from '../server/assistant-context.ts';
import type {AssistantAgendaSnapshot,AssistantContextOptions} from '../server/assistant-context.ts';
import type {AssistantProvider,AssistantRuntime} from '../server/openai-assistant.ts';
import {legacyInstitutionalState} from './helpers/legacy-team.ts';
import {assistantPrivateKey,assistantBudgetKey} from '../shared/assistant.ts';
import type {State} from '../shared/model.ts';
import type {VerifiedIdentity} from '../shared/team.ts';

const now=new Date('2026-12-02T03:35:00Z'); // 00:35 on December 2 in Buenos Aires.
const identity:VerifiedIdentity={id:'fixture-google-five',email:'persona05@bue.edu.ar',provider:'google',verified:true};
function fixture(){
 let state=legacyInstitutionalState('assistant-query-fixture',{persona01:'persona01@bue.edu.ar',persona05:identity.email},'persona01@bue.edu.ar');
 state.data.tasks.push({id:'fixture-due-task',version:1,title:'Preparar informe ficticio',ownerId:'persona05',status:'Pendiente',dueDate:'2026-12-03',collaborators:[]});
 let snapshot:AssistantAgendaSnapshot={available:true,connections:[{memberId:'persona05',selectedCount:1,syncedAt:now.toISOString(),syncError:false}],events:[
  {id:'fixture-board',title:'Tablero de revisión ficticio',start:'2026-12-03T13:00:00Z',end:'2026-12-03T14:00:00Z',allDay:false,memberIds:['persona05'],location:'',url:'',meetUrl:'',updated:''},
  {id:'fixture-followup',title:'Seguimiento de convenio ficticio',start:'2026-12-03T16:00:00Z',end:'2026-12-03T17:00:00Z',allDay:false,memberIds:['persona05'],location:'',url:'',meetUrl:'',updated:''}
 ],boardEvents:[]};
 let sourceReads=0;const before=structuredClone(state);
 const store={async load(){return structuredClone(state);},async create(){throw Error('No creation');},async save(_key:string,revision:number,next:State){if(state.revision!==revision)return false;state=structuredClone(next);return true;}};
 const options:AssistantContextOptions={now,loadAgenda:async()=>{sourceReads++;return structuredClone(snapshot);}};
 return {store,options,before,get state(){return state;},get sourceReads(){return sourceReads;},get snapshot(){return snapshot;},snapshotAs(next:AssistantAgendaSnapshot){snapshot=structuredClone(next);}};
}
const runtime=(provider:AssistantProvider):AssistantRuntime=>({enabled:true,audioEnabled:false,dailyLimit:100,userDailyLimit:30,provider});
const call=(name:string,args:unknown)=>({text:'',output:[{type:'function_call',name,arguments:JSON.stringify(args),call_id:crypto.randomUUID()}]});
const args=(period='tomorrow')=>({period,fromDay:null,toDay:null,personRef:null,offset:0});
const request=(message?:string)=>new Request('https://du.example.test/api/assistant'+(message===undefined?'':'/message'),{method:message===undefined?'GET':'POST',headers:{origin:'https://du.example.test','content-type':'application/json','x-du-assistant-owner':'persona05'},...(message===undefined?{}:{body:JSON.stringify({id:crypto.randomUUID(),message})})});
const send=(f:ReturnType<typeof fixture>,p:AssistantProvider,message?:string)=>assistantRequest(request(message),f.store,'assistant-query-fixture',identity,runtime(p),[],f.options);
const transcribe=async()=>{throw Error('No audio in these queries');};
function assertReadOnly(f:ReturnType<typeof fixture>){
 for(const key of Object.keys(f.before.data) as (keyof State['data'])[])if(key!=='preferences')assert.deepEqual(f.state.data[key],f.before.data[key],key);
 assert.deepEqual(f.state.audit,f.before.audit);assert.deepEqual(f.state.snapshots,f.before.snapshots);
 assert.ok(f.state.data.preferences.every(row=>[assistantPrivateKey,assistantBudgetKey].includes(row.key)));
}

test('general agenda questions use one read and answer with dates without requesting a record',async()=>{
 for(const question of ['Tengo algun seguimiento/tablero mañana¿','¿Qué reuniones tengo mañana?','mañana tengo algo agendado','qué tengo esta semana','Mostrame los seguimientos de la próxima semana']){
  const f=fixture();let calls=0;const selected=question.includes('próxima')?'next_week':question.includes('esta semana')?'this_week':'tomorrow';
  const p:AssistantProvider={transcribe,async respond(input,tools,instructions){calls++;assert.ok(tools.some((tool:any)=>tool.name==='get_agenda'));assert.match(instructions,/no requieren elegir un registro/);assert.match(instructions,/2026-12-02/);assert.match(instructions,/00:35/);
   if(calls===1){assert.ok(JSON.stringify(input).includes(question));return call('get_agenda',args(selected));}
   const result=JSON.parse(input.filter(item=>item.type==='function_call_output').at(-1).output);assert.equal(result.resolvedPeriod.timezone,'America/Argentina/Buenos_Aires');
   if(selected==='tomorrow'){assert.deepEqual(result.records.map((row:any)=>row.label),['Tablero de revisión ficticio','Seguimiento de convenio ficticio']);assert.equal(result.records[0].time,'10:00');assert.equal(result.records[0].day,'2026-12-03');}
   return {output:[],text:result.records.length?'En la agenda compartida encontré: '+result.records.map((row:any)=>row.label+' · '+row.day+' '+row.time).join('; '):'No encuentro eventos en la agenda compartida para ese período.'};
  }};
  const response=await send(f,p,question);assert.equal(response.status,200,await response.clone().text());const value=await response.json();assert.equal(value.changed,false);assert.equal(value.pending,null);assert.equal(calls,2);assert.equal(f.sourceReads,2);assertReadOnly(f);
  assert.equal(f.state.data.preferences.find(row=>row.key===assistantBudgetKey)!.definition.used,1);
 }
});

test('work questions can summarize pending items and dates in one read',async()=>{
 const f=fixture();let calls=0;const p:AssistantProvider={transcribe,async respond(input){if(++calls===1)return call('get_work_summary',{...args(),category:'tasks'});const result=JSON.parse(input.filter(item=>item.type==='function_call_output').at(-1).output);assert.ok(result.records.some((row:any)=>row.label==='Preparar informe ficticio'));return {output:[],text:'Tenés pendiente Preparar informe ficticio, con fecha 03/12/2026.'};}};
 const response=await send(f,p,'¿Qué pendientes me vencen mañana?');assert.equal(response.status,200);assert.equal(calls,2);assertReadOnly(f);
});

test('repeated reads end with a tool-free answer without raising the five-call budget',async()=>{
 const f=fixture();let calls=0;const p:AssistantProvider={transcribe,async respond(input,tools,instructions){calls++;if(tools.length)return call('get_agenda',args());assert.match(instructions,/Cerrá ahora/);assert.ok(input.some(item=>item.type==='function_call_output'));return {output:[],text:'Mañana aparecen dos actividades en tu agenda compartida.'};}};
 const response=await send(f,p,'¿Tengo algún tablero o seguimiento mañana?');assert.equal(response.status,200);assert.equal(calls,3);assert.match((await response.json()).messages.at(-1).text,/dos actividades/);assertReadOnly(f);
});

test('a provider ignoring the closing turn gets a sourced summary, never more tools or writes',async()=>{
 const f=fixture();let calls=0;f.snapshotAs({...f.snapshot,connections:[]});
 const p:AssistantProvider={transcribe,async respond(_input,tools){calls++;return call('get_work_summary',{...args('all'),category:'tasks',offset:(calls-1)*20});}};
 const response=await send(f,p,'Mostrame mis pendientes');assert.equal(response.status,200);const reply=(await response.json()).messages.at(-1).text;assert.equal(calls,5);assert.match(reply,/Preparar informe ficticio/);assert.ok(!reply.includes('No pude completar la consulta en un solo paso'));assertReadOnly(f);
});

test('incomplete sources remain qualified in the deterministic fallback',async()=>{
 const f=fixture();f.snapshotAs({available:false,events:[],boardEvents:[],connections:[]});let calls=0;
 const p:AssistantProvider={transcribe,async respond(){calls++;return call('get_agenda',args());}};
 const response=await send(f,p,'Qué reuniones tengo mañana');assert.equal(response.status,200);const answer=(await response.json()).messages.at(-1).text;assert.equal(calls,3);assert.match(answer,/No pude consultar la agenda compartida/);assert.ok(!answer.includes('CALENDAR_UNAVAILABLE'));assert.ok(!answer.includes('no tenés nada'));assertReadOnly(f);
});

test('source limitations are visible even when the model leaves them out of the final text',async()=>{
 const f=fixture();f.snapshotAs({available:false,events:[],boardEvents:[],connections:[]});let calls=0;
 const p:AssistantProvider={transcribe,async respond(){if(++calls===1)return call('get_agenda',args());return {output:[],text:'No encontré reuniones para ese período.'};}};
 const response=await send(f,p,'¿Tengo reuniones mañana?');assert.equal(response.status,200);const answer=(await response.json()).messages.at(-1).text;assert.match(answer,/No encontré reuniones/);assert.match(answer,/No pude consultar la agenda compartida/);assertReadOnly(f);
});

test('a closing fallback keeps both agenda and pending work when the question combined them',async()=>{
 const f=fixture();let calls=0;const p:AssistantProvider={transcribe,async respond(){calls++;return calls===1?call('get_agenda',args()):call('get_work_summary',{...args(),category:'tasks'});}};
 const response=await send(f,p,'Qué reuniones tengo mañana y qué pendientes me vencen');assert.equal(response.status,200);const answer=(await response.json()).messages.at(-1).text;assert.match(answer,/Agenda compartida/);assert.match(answer,/Trabajo pendiente/);assert.match(answer,/Tablero de revisión ficticio/);assert.match(answer,/Preparar informe ficticio/);assert.equal(calls,4);assertReadOnly(f);
});

test('withdrawn calendar data is removed from the visible and provider conversation',async()=>{
 const f=fixture();let calls=0;const p:AssistantProvider={transcribe,async respond(input){if(++calls===1)return call('get_agenda',args());return {output:[],text:'Tablero de revisión ficticio es mañana.'};}};
 assert.equal((await send(f,p,'Mi agenda de mañana')).status,200);
 f.snapshotAs({...f.snapshot,events:[]});const current=await send(f,p);assert.equal(current.status,200);assert.ok(!(await current.text()).includes('Tablero de revisión ficticio'));
 const q:AssistantProvider={transcribe,async respond(input){assert.ok(!JSON.stringify(input).includes('Tablero de revisión ficticio'));return {output:[],text:'Podés consultar el período que necesites.'};}};
 assert.equal((await send(f,q,'Ahora mis pendientes')).status,200);
});

test('a calendar withdrawal while the model answers blocks stale disclosure at the final save',async()=>{
 const f=fixture();let calls=0;const p:AssistantProvider={transcribe,async respond(){if(++calls===1)return call('get_agenda',args());f.snapshotAs({...f.snapshot,events:[]});return {output:[],text:'PRIVATE_STALE_AGENDA_RESPONSE'};}};
 const response=await send(f,p,'Mi agenda de mañana');assert.equal(response.status,409);assert.ok(!(await response.text()).includes('PRIVATE_STALE_AGENDA_RESPONSE'));const session=await send(f,p);assert.ok(!(await session.text()).includes('PRIVATE_STALE_AGENDA_RESPONSE'));assertReadOnly(f);
});

test('refreshing timestamps alone does not invalidate a conversation with unchanged calendar content',async()=>{
 const f=fixture(),first=await assistantAgendaHashes(f.snapshot,now),second=await assistantAgendaHashes({...f.snapshot,connections:f.snapshot.connections.map(connection=>({...connection,syncedAt:'2026-12-02T03:39:00Z'}))},new Date('2026-12-02T03:40:00Z'));
 assert.deepEqual(first,second);
 const concurrent=await assistantAgendaHashes({...f.snapshot,connections:f.snapshot.connections.map(connection=>({...connection,syncedAt:'2026-12-02T03:35:03Z'}))},now);assert.deepEqual(first,concurrent);
});

test('a replacement account cannot inherit the prior account conversation through the same member id',async()=>{
 const f=fixture();const p:AssistantProvider={transcribe,async respond(){return {output:[],text:'PRIVATE_ORIGINAL_ACCOUNT_CONVERSATION'};}};
 assert.equal((await send(f,p,'Consulta ficticia de la primera cuenta')).status,200);
 const member=f.state.data.members.find(row=>row.id==='persona05')!;member.email='new-fixture-account@bue.edu.ar';delete member.authUserId;f.state.revision++;
 const replacement={...identity,id:'new-fixture-google-id',email:member.email};
 const response=await assistantRequest(request(),f.store,'assistant-query-fixture',replacement,runtime(p),[],f.options);
 assert.equal(response.status,200);assert.ok(!(await response.text()).includes('PRIVATE_ORIGINAL_ACCOUNT_CONVERSATION'));
});
