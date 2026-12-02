import test from 'node:test';
import assert from 'node:assert/strict';
import {collections} from '../shared/model.ts';
import type {Row,State} from '../shared/model.ts';
import type {TeamEvent} from '../shared/calendar.ts';
import type {CalendarConnection,CalendarStore} from '../server/calendar.ts';
import {loadAssistantAgenda} from '../server/assistant-agenda-source.ts';

const instant='2027-03-01T12:00:00Z',secret='PRIVATE_CREDENTIAL_SOURCE_FIXTURE';
const member=(id:string,patch:Record<string,unknown>={}):Row=>({id,version:1,name:'Persona ficticia '+id,email:id+'@bue.edu.ar',active:true,...patch});
function fixture():State{
 const data=Object.fromEntries(collections.map(collection=>[collection,[] as Row[]])) as State['data'];
 data.members=[member('fixture-one'),member('fixture-two'),member('fixture-three')];
 return {workspaceId:'agenda-source-fixture',revision:1,schemaVersion:1,accessMode:'institutional',data,audit:[],snapshots:[],receipts:{},settings:{staleDays:7,dueDays:3,priorityLimit:5,timezone:'America/Argentina/Buenos_Aires'}};
}
const event=(id:string,patch:Partial<TeamEvent>={}):TeamEvent=>({id,title:'Reunión ficticia',start:'2027-03-02T13:00:00Z',end:'2027-03-02T14:00:00Z',allDay:false,location:'Sala ficticia',url:'https://calendar.google.com/calendar/event?eid=fixture',meetUrl:'https://meet.google.com/aaa-bbbb-ccc',updated:instant,memberIds:['fixture-two'],primaryCalendar:true,...patch});
const connection=(id='fixture-one',patch:Partial<CalendarConnection>={}):CalendarConnection=>({memberId:id,email:id+'@bue.edu.ar',sealed:secret,selected:[{id:'primary',name:'Agenda ficticia',primary:true}],events:[event('fixture-event')],syncedAt:instant,syncError:null,revision:'fixture-revision',...patch});
const source=(connections:CalendarConnection[])=>({listCalendars:async(workspace:string)=>{assert.equal(workspace,'agenda-source-fixture');return connections;}});

test('agenda source reads only shared cache, projects known fields and never reads credentials or writes',async()=>{
 const state=fixture(),calendar=connection(),calls:string[]=[];
 Object.defineProperty(calendar,'sealed',{get(){throw Error('credential access is forbidden');}});
 Object.assign(calendar,{refreshToken:secret,accessToken:secret,internal:{email:secret}});
 Object.assign(calendar.events[0],{credential:secret,attendees:[{email:secret}],description:secret,unknown:{secret}});
 const store={listCalendars:async(workspace:string)=>{calls.push(workspace);return [calendar];},save:async()=>{throw Error('unexpected write');},saveCalendar:async()=>{throw Error('unexpected write');},readCalendar:async()=>{throw Error('unexpected credential read');}};
 const result=await loadAssistantAgenda(state,store);
 assert.equal(result.available,true);assert.equal(result.events.length,1);assert.deepEqual(calls,['agenda-source-fixture']);
 assert.deepEqual(Object.keys(result.events[0]).sort(),['id','title','start','end','allDay','location','url','meetUrl','updated','memberIds','primaryCalendar'].sort());
 assert.deepEqual(Object.keys(result.connections[0]).sort(),['memberId','syncedAt','syncError','selectedCount'].sort());
 assert.equal(JSON.stringify(result).includes(secret),false);assert.equal(JSON.stringify(result).includes('@bue.edu.ar'),false);
 assert.deepEqual(result.events[0].memberIds,['fixture-one','fixture-two']);
});

test('agenda source excludes inactive, suspended, deleted, unknown and mismatched account connections',async()=>{
 const state=fixture();state.data.members.push(member('inactive',{active:false}),member('suspended',{accessSuspended:true}),member('deleted',{deletedAt:instant}));
 const connections=[connection('inactive'),connection('suspended'),connection('deleted'),connection('missing'),connection('fixture-two',{email:'another@bue.edu.ar'}),connection('fixture-three',{email:''}),connection('fixture-one',{email:' FIXTURE-ONE@BUE.EDU.AR '})];
 const result=await loadAssistantAgenda(state,source(connections));
 assert.deepEqual(result.connections.map(row=>row.memberId),['fixture-one']);assert.equal(result.events.length,1);
 const other=fixture();other.data.members[0].email='changed@bue.edu.ar';assert.deepEqual((await loadAssistantAgenda(other,source([connection()]))).events,[]);
});

test('unselected calendars share no events or boards while coverage records the empty selection',async()=>{
 const state=fixture(),result=await loadAssistantAgenda(state,source([connection('fixture-one',{selected:[],events:[event('unselected',{title:secret})],syncError:'PRIVATE_ERROR_'+secret})]));
 assert.equal(result.available,true);assert.deepEqual(result.events,[]);assert.deepEqual(result.boardEvents,[]);
 assert.deepEqual(result.connections,[{memberId:'fixture-one',syncedAt:instant,syncError:true,selectedCount:0}]);assert.equal(JSON.stringify(result).includes(secret),false);
});

test('cached event copies merge participants once and keep distinct occurrences with the same title',async()=>{
 const state=fixture(),shared=event('shared',{memberIds:['fixture-three','missing']});
 const result=await loadAssistantAgenda(state,source([connection('fixture-one',{events:[shared,event('separate')]}),connection('fixture-two',{events:[{...shared,updated:'2027-03-01T13:00:00Z',location:'Sala actualizada ficticia'}]})]));
 assert.equal(result.events.length,2);assert.deepEqual(new Set(result.events.find(row=>row.id==='shared')!.memberIds),new Set(['fixture-one','fixture-two','fixture-three']));
 assert.equal(result.events.find(row=>row.id==='shared')!.location,'Sala actualizada ficticia');assert.equal(result.connections.length,2);
});

test('primary board cache remains available across periods and does not promote a secondary calendar',async()=>{
 const state=fixture(),board=event('next-month-board',{title:'Tablero SSTEDU - Seg. quincenal',start:'2027-04-12T13:00:00Z',end:'2027-04-12T14:00:00Z'});
 const primary=connection('fixture-one',{events:[board,event('ordinary')]}),secondary=connection('fixture-two',{selected:[{id:'secondary-fixture',name:'Otra agenda ficticia'}],events:[{...board,id:'secondary-board'}]});
 const result=await loadAssistantAgenda(state,source([primary,secondary]));
 assert.deepEqual(result.boardEvents.map(row=>({owner:row.calendarOwnerId,id:row.event.id})),[{owner:'fixture-one',id:'next-month-board'}]);
 assert.equal(result.events.length,3);assert.equal(result.events.some(row=>row.id==='secondary-board'),true);
});

test('event projection blocks unsafe links, hidden/cancelled raw remnants and malformed events',async()=>{
 const state=fixture(),calendar=connection();calendar.events=[event('unsafe-links',{url:'https://evil.example.test/secret',meetUrl:'javascript:alert(1)',memberIds:['fixture-two','missing']}),event('credentials-in-link',{url:'https://user:password@calendar.google.com/x',meetUrl:'https://meet.google.com.evil.example.test/x'}),{...event('private',{title:secret}),visibility:'private'},{...event('confidential',{title:secret}),visibility:'confidential'},{...event('cancelled',{title:secret}),status:'cancelled'},{...event('absence',{title:secret}),eventType:'outOfOffice'},event('invalid',{start:'not-a-date'}),event('backwards',{end:'2027-03-01T12:00:00Z'})] as TeamEvent[];
 const result=await loadAssistantAgenda(state,source([calendar]));assert.deepEqual(new Set(result.events.map(row=>row.id)),new Set(['credentials-in-link','unsafe-links']));
 assert.ok(result.events.every(row=>row.url===''&&row.meetUrl===''));assert.equal(JSON.stringify(result).includes(secret),false);assert.equal(JSON.stringify(result).includes('password'),false);
});

test('empty cache is available, failures are unavailable and never reveal exception text',async()=>{
 const state=fixture();assert.deepEqual(await loadAssistantAgenda(state,source([])),{available:true,events:[],boardEvents:[],connections:[]});
 const failed=await loadAssistantAgenda(state,{listCalendars:async()=>{throw Error(secret);}});assert.deepEqual(failed,{available:false,events:[],boardEvents:[],connections:[]});assert.equal(JSON.stringify(failed).includes(secret),false);
 const malformed=await loadAssistantAgenda(state,{listCalendars:async()=>null} as unknown as Pick<CalendarStore,'listCalendars'>);assert.equal(malformed.available,false);
});
