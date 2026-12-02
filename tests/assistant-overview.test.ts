import {test} from 'node:test';
import assert from 'node:assert/strict';
import {collections} from '../shared/model.ts';
import type {State,Row} from '../shared/model.ts';
import type {TeamEvent} from '../shared/calendar.ts';
import type {AssistantReadContext} from '../server/assistant-context.ts';
import {assistantToolDefinitions,runAssistantTool} from '../server/assistant-tools.ts';
import type {AssistantRecordRef} from '../server/assistant-tools.ts';

const now=new Date('2026-12-02T13:00:00Z');
type Refs=Record<string,AssistantRecordRef>;
function fixture(at=now){
 const data=Object.fromEntries(collections.map(key=>[key,[]])) as unknown as State['data'];
 data.members=[{id:'member-a',version:1,name:'Persona A ficticia',role:'Integrante',active:true,email:'PRIVATE_EMAIL_A@example.test',authUserId:'PRIVATE_IDENTITY_A'},{id:'member-b',version:1,name:'Persona B ficticia',role:'Integrante',active:true},{id:'member-c',version:1,name:'Persona C ficticia',role:'Coordinación',active:true}];
 const state:State={workspaceId:'overview-fixture',revision:1,schemaVersion:1,data,audit:[],snapshots:[],receipts:{},settings:{staleDays:7,dueDays:3,priorityLimit:5,timezone:'America/Argentina/Buenos_Aires'}};
 const context:AssistantReadContext={now:new Date(at),agenda:{available:true,events:[],boardEvents:[],connections:[{memberId:'member-a',syncedAt:at.toISOString(),syncError:false,selectedCount:1},{memberId:'member-c',syncedAt:at.toISOString(),syncError:false,selectedCount:1}]}};
 return {state,context,refs:{} as Refs};
}
const row=(id:string,patch:Record<string,unknown>={}):Row=>({id,version:1,...patch});
const event=(id:string,patch:Partial<TeamEvent>&{visibility?:string}={}):TeamEvent=>({id,title:'Encuentro ficticio',start:'2026-12-03T13:00:00Z',end:'2026-12-03T14:00:00Z',allDay:false,updated:'2026-12-02T12:00:00Z',location:'PRIVATE_LOCATION',url:'https://example.test/PRIVATE_URL',meetUrl:'https://example.test/PRIVATE_MEET_URL',memberIds:['member-a','member-c'],...patch});
const parameters=(patch:Record<string,unknown>={})=>({period:'tomorrow',fromDay:null,toDay:null,personRef:null,offset:0,...patch});
function agenda(f:ReturnType<typeof fixture>,patch:Record<string,unknown>={},actor='member-a'){
 return runAssistantTool(f.state,actor,'get_agenda',parameters(patch),f.refs,f.context).output as any;
}
function work(f:ReturnType<typeof fixture>,patch:Record<string,unknown>={},actor='member-a'){
 return runAssistantTool(f.state,actor,'get_work_summary',{...parameters({period:'all'}),category:'all',...patch},f.refs,f.context).output as any;
}
function personRef(f:ReturnType<typeof fixture>,id:string,actor='member-a'){
 runAssistantTool(f.state,actor,'search_records',{entity:'members',query:'',includeArchived:false,offset:0,ownerRef:null,projectRef:null,areaRef:null,status:null},f.refs,f.context);
 return Object.entries(f.refs).find(([,value])=>value.entity==='members'&&value.id===id)![0];
}

test('agenda and work schemas describe general read-only periods rather than a fixed natural-language phrase',()=>{
 for(const name of ['get_agenda','get_work_summary']){
  const definition=assistantToolDefinitions.find(tool=>tool.name===name)!;
  assert.equal(definition.strict,true);assert.equal(definition.parameters.additionalProperties,false);
  assert.deepEqual(definition.parameters.required,Object.keys(definition.parameters.properties));
  assert.equal('query' in definition.parameters.properties,false);assert.equal('actorId' in definition.parameters.properties,false);
 }
});

test('one agenda call returns varied shared activities and a DU meeting without literal search or private fields',()=>{
 const f=fixture();
 f.context.agenda.events=[event('PRIVATE_EVENT_ID_1',{title:'Revisión de prioridades'}),event('PRIVATE_EVENT_ID_2',{title:'Tablero SSTEDU - Seg. quincenal',start:'2026-12-03T15:00:00Z'}),event('PRIVATE_EVENT_ID_3',{title:'Seguimiento de insumos',start:'2026-12-03T16:00:00Z'}),event('other-person',{title:'ACTIVITY_NOT_FOR_ACTOR',memberIds:['member-b','member-c']}),event('raw-private',{title:'PRIVATE_RAW_EVENT',visibility:'private'}),event('raw-confidential',{title:'PRIVATE_CONFIDENTIAL_EVENT',visibility:'confidential'}),event('yesterday',{title:'OLD_ACTIVITY',start:'2026-12-01T12:00:00Z',end:'2026-12-01T13:00:00Z'})];
 f.state.data.meetings=[row('PRIVATE_DU_MEETING_ID',{title:'Planificación ficticia',date:'2026-12-03T17:00',attendees:['member-a'],status:'Borrador'}),row('closed',{title:'CLOSED_MEETING',date:'2026-12-03T17:00',attendees:['member-a'],status:'Cerrada'}),row('linked',{title:'DUPLICATED_MINUTES',date:'2026-12-03T17:00',attendees:['member-a'],calendarEventKey:'PRIVATE_EVENT_ID_1'})];
 f.state.data.preferences.push(row('private-preference',{key:'secretSantaPrivate',definition:{name:'PRIVATE_ASSIGNMENT',ciphertext:'PRIVATE_CIPHERTEXT'}}));
 const before=JSON.stringify(f.state),contextBefore=JSON.stringify(f.context),result=agenda(f);
 assert.equal(result.total,4);assert.deepEqual(result.records.map((item:any)=>item.label),['Revisión de prioridades','Tablero SSTEDU - Seg. quincenal','Seguimiento de insumos','Planificación ficticia']);
 assert.equal(result.records[1].kind,'followup');assert.equal(result.records[2].kind,'meeting');
 assert.equal(result.records[0].time,'10:00');assert.equal(result.records[3].time,'17:00');
 assert.equal(result.coverage.complete,true);assert.deepEqual(result.warnings,[]);
 assert.ok(result.records[3].ref.startsWith('ref_'));assert.equal(result.records[0].ref,undefined);
 const serialized=JSON.stringify(result);for(const forbidden of ['PRIVATE_','ACTIVITY_NOT_FOR_ACTOR','CLOSED_MEETING','DUPLICATED_MINUTES','sealed','selected','ownerId','memberIds'])assert.ok(!serialized.includes(forbidden),forbidden);
 assert.equal(JSON.stringify(f.state),before);assert.equal(JSON.stringify(f.context),contextBefore);
});

function boards(f:ReturnType<typeof fixture>){
 f.state.data.projects=[row('recurring',{title:'Tareas recurrentes',createdBy:'member-c',leadId:'member-c',status:'Activo'})];
 f.state.data.areas=[row('sstedu',{name:'Área ficticia',leadId:'member-a',active:true}),row('universidad',{name:'Otra área ficticia',leadId:'member-b',active:true})];
}
test('an area owner sees their primary-source follow-up without an invitation, deduplicated with personal participation',()=>{
 const f=fixture();boards(f);
 const responsible=event('board-own',{title:'🟢 Tablero SSTEDU - Seg. quincenal',memberIds:['member-c']}),other=event('board-other',{title:'Seguimiento mensual Universidad de la Ciudad',memberIds:['member-c']});
 f.context.agenda.events=[responsible,other];f.context.agenda.boardEvents=[{calendarOwnerId:'member-c',event:responsible},{calendarOwnerId:'member-c',event:other},{calendarOwnerId:'member-c',event:responsible}];
 let result=agenda(f);assert.equal(result.total,1);assert.equal(result.records[0].kind,'followup');assert.match(result.records[0].reason,/Responsable/);assert.equal(result.records[0].ref,undefined);
 f.context.agenda.events.push({...responsible,memberIds:['member-a','member-c'],updated:'2026-12-02T12:30:00Z'});
 result=agenda(f);assert.equal(result.total,1);assert.match(result.records[0].reason,/Participante y responsable/);
 f.context.agenda.connections.push({memberId:'member-b',syncedAt:now.toISOString(),syncError:false,selectedCount:1});
 f.context.agenda.boardEvents=[{calendarOwnerId:'member-b',event:{...responsible,id:'wrong-source',memberIds:['member-b']}}];f.context.agenda.events=[];
 assert.equal(agenda(f).total,0,'A different shared calendar cannot impersonate the configured primary board source');
});

test('a responsible member without a calendar or invitation sees a primary board with no invited members and partial coverage',()=>{
 const f=fixture();boards(f);f.context.agenda.connections=f.context.agenda.connections.filter(connection=>connection.memberId!=='member-a');
 f.context.agenda.boardEvents=[{calendarOwnerId:'member-c',event:event('primary-no-invite',{title:'Tablero SSTEDU - Seg. quincenal',memberIds:[]})}];
 const result=agenda(f);assert.equal(result.total,1);assert.equal(result.records[0].kind,'followup');assert.match(result.records[0].reason,/Responsable/);assert.equal(result.coverage.complete,false);assert.ok(result.warnings.includes('PERSON_CALENDAR_NOT_CONNECTED'));
});

test('custom periods include all application weeks and Sunday begins the new week',()=>{
 const f=fixture(new Date('2026-11-28T13:00:00Z'));boards(f);
 f.context.agenda.boardEvents=['2026-11-28','2026-11-29','2026-12-06'].map((day,index)=>({calendarOwnerId:'member-c',event:event('board-'+index,{title:'Tablero SSTEDU - Seg. quincenal',start:day+'T13:00:00Z',end:day+'T14:00:00Z',memberIds:['member-c']})}));
 const result=agenda(f,{period:'custom',fromDay:'2026-11-28',toDay:'2026-12-07'});assert.equal(result.total,3);assert.deepEqual(result.records.map((item:any)=>item.day),['2026-11-28','2026-11-29','2026-12-06']);
 assert.deepEqual(agenda(f,{period:'this_week'}).resolvedPeriod,{period:'this_week',fromDay:'2026-11-23',toDay:'2026-11-28',timezone:'America/Argentina/Buenos_Aires'});
 assert.equal(agenda(f,{period:'next_week'}).resolvedPeriod.fromDay,'2026-11-29');assert.equal(agenda(f,{period:'next_week'}).resolvedPeriod.toDay,'2026-12-05');
 f.context.now=new Date('2026-11-29T13:00:00Z');assert.equal(agenda(f,{period:'this_week'}).resolvedPeriod.fromDay,'2026-11-29');assert.equal(agenda(f,{period:'next_week'}).resolvedPeriod.fromDay,'2026-12-06');
});

test('relative dates use Buenos Aires around UTC midnight and all-day spans retain exclusive end dates',()=>{
 const f=fixture(new Date('2026-12-03T01:00:00Z'));
 f.context.agenda.events=[event('late',{title:'Encuentro nocturno',start:'2026-12-03T02:00:00Z',end:'2026-12-03T02:30:00Z'}),event('tomorrow',{title:'Encuentro del día siguiente'}),event('span',{title:'Actividad de varios días',start:'2026-12-02',end:'2026-12-05',allDay:true})];
 f.state.data.meetings=[row('late-du',{title:'Reunión DU nocturna',date:'2026-12-03T02:00:00Z',attendees:['member-a']}),row('western-offset',{title:'Reunión DU con otro huso',date:'2026-12-02T23:30:00-08:00',attendees:['member-a']})];
 const today=agenda(f,{period:'today'});assert.equal(today.resolvedPeriod.fromDay,'2026-12-02');assert.ok(today.records.some((item:any)=>item.label==='Encuentro nocturno'&&item.time==='23:00'));
 assert.ok(today.records.some((item:any)=>item.label==='Reunión DU nocturna'&&item.day==='2026-12-02'&&item.time==='23:00'));assert.equal(today.records.some((item:any)=>item.label==='Reunión DU con otro huso'),false);
 const tomorrow=agenda(f);assert.equal(tomorrow.resolvedPeriod.fromDay,'2026-12-03');assert.equal(tomorrow.records.some((item:any)=>item.label==='Encuentro nocturno'),false);assert.ok(tomorrow.records.some((item:any)=>item.label==='Actividad de varios días'&&item.allDay&&item.time===null&&item.end==='2026-12-05'));
 assert.ok(tomorrow.records.some((item:any)=>item.label==='Reunión DU con otro huso'&&item.day==='2026-12-03'&&item.time==='04:30'));
 assert.equal(agenda(f,{period:'custom',fromDay:'2026-12-05',toDay:'2026-12-05'}).records.some((item:any)=>item.label==='Actividad de varios días'),false);
});

test('unavailable, missing, withdrawn, stale, failed and out-of-range sources explicitly prevent absolute empty claims',()=>{
 const f=fixture();f.state.data.meetings=[row('manual',{title:'Reunión DU disponible',date:'2026-12-03T11:00',attendees:['member-a']})];f.context.agenda.events=[event('cached')];
 f.context.agenda.available=false;let result=agenda(f);assert.equal(result.total,1);assert.equal(result.coverage.manualMeetingsAvailable,true);assert.equal(result.coverage.complete,false);assert.ok(result.warnings.includes('CALENDAR_UNAVAILABLE'));assert.match(result.emptyResultMeaning,/cobertura es parcial/);
 f.context.agenda.available=true;f.context.agenda.connections=[];result=agenda(f);assert.equal(result.total,1);assert.ok(result.warnings.includes('NO_SHARED_CALENDARS'));assert.ok(result.warnings.includes('PERSON_CALENDAR_NOT_CONNECTED'));
 f.context.agenda.connections=[{memberId:'member-a',syncedAt:now.toISOString(),syncError:false,selectedCount:0}];result=agenda(f);assert.equal(result.total,1);assert.ok(result.warnings.includes('PERSON_HAS_NO_SELECTED_CALENDARS'));
 f.context.agenda.connections[0]={memberId:'member-a',syncedAt:'2026-12-02T12:49:00Z',syncError:false,selectedCount:1};result=agenda(f);assert.ok(result.warnings.includes('CALENDAR_CACHE_STALE'));assert.equal(result.coverage.canConfirmEmptyWithinSharedSources,false);
 f.context.agenda.connections[0]={memberId:'member-a',syncedAt:now.toISOString(),syncError:true,selectedCount:1};assert.ok(agenda(f).warnings.includes('CALENDAR_SYNC_FAILED'));
 f.context.agenda.connections[0].syncError=false;result=agenda(f,{period:'custom',fromDay:'2027-12-03',toDay:'2027-12-03'});assert.ok(result.warnings.includes('OUTSIDE_CALENDAR_CACHE_RANGE'));assert.equal(result.coverage.complete,false);
});

test('same titles with different event identities remain separate, identical identities deduplicate, and pagination is bounded',()=>{
 const f=fixture();f.context.agenda.events=Array.from({length:25},(_,index)=>event('event-'+String(index).padStart(2,'0'),{title:'Mismo título ficticio'}));f.context.agenda.events.push({...f.context.agenda.events[0],updated:'2026-12-02T12:40:00Z'});
 const first=agenda(f);assert.equal(first.total,25);assert.equal(first.records.length,20);assert.equal(first.nextOffset,20);assert.equal(first.truncated,true);
 const next=agenda(f,{offset:20});assert.equal(next.total,25);assert.equal(next.records.length,5);assert.equal(next.nextOffset,null);
 assert.ok(first.records.every((item:any)=>!('id' in item)));
});

test('person scope is server-owned or an issued active reference; arbitrary ids, stale refs, extra fields and malformed periods fail',()=>{
 const f=fixture();f.context.agenda.events=[event('a',{title:'Solo A'}),event('b',{title:'Solo B',memberIds:['member-b','member-c']})];
 const ref=personRef(f,'member-b');assert.deepEqual(agenda(f,{personRef:ref}).records.map((item:any)=>item.label),['Solo B']);assert.deepEqual(agenda(f).records.map((item:any)=>item.label),['Solo A']);
 for(const patch of [{personRef:'member-b'},{actorId:'member-b'},{offset:-1},{offset:1.5},{period:'all'},{fromDay:'2026-12-03'},{period:'custom',fromDay:'2026-02-30',toDay:'2026-03-01'},{period:'custom',fromDay:'2026-12-04',toDay:'2026-12-03'},{period:'custom',fromDay:'2026-01-01',toDay:'2027-12-01'}])assert.throws(()=>agenda(f,patch));
 f.state.data.members[1].version++;assert.throws(()=>agenda(f,{personRef:ref}),/cambió/);
 f.state.data.members[0].accessSuspended=true;assert.throws(()=>agenda(f),/acceso no está activo/);
});

function pendingWork(f:ReturnType<typeof fixture>){
 f.state.data.tasks=[row('task-own',{title:'Tarea propia ficticia',status:'Pendiente',ownerId:'member-a',projectId:'project-own',dueDate:'2026-12-03'}),row('task-collab',{title:'Colaboración ficticia',status:'En curso',ownerId:'member-b',collaborators:['member-a'],dueDate:'2026-12-03'}),row('task-undated',{title:'Tarea sin fecha ficticia',status:'Pendiente',ownerId:'member-a'}),row('task-other',{title:'OTHER_PERSON_TASK',status:'Pendiente',ownerId:'member-b',dueDate:'2026-12-03'}),row('task-done',{title:'TERMINAL_TASK',status:'Terminada',ownerId:'member-a',dueDate:'2026-12-03'}),row('task-deleted',{title:'DELETED_TASK',status:'Pendiente',ownerId:'member-a',deletedAt:'2026-12-02',dueDate:'2026-12-03'}),row('task-archived',{title:'ARCHIVED_TASK',status:'Pendiente',ownerId:'member-a',archived:true,dueDate:'2026-12-03'})];
 f.state.data.projects=[row('project-own',{title:'Proyecto propio ficticio',status:'Activo',leadId:'member-a',members:['member-a'],nextDate:'2026-12-03',targetDate:'2026-12-10'}),row('project-other',{title:'OTHER_PERSON_PROJECT',status:'Activo',leadId:'member-b',members:['member-b'],nextDate:'2026-12-03'}),row('project-done',{title:'TERMINAL_PROJECT',status:'Finalizado',leadId:'member-a',nextDate:'2026-12-03'})];
 f.state.data.issues=[row('issue-own',{title:'Incidencia propia ficticia',ownerId:'member-a',status:'Abierta',followUpDate:'2026-12-03'}),row('issue-other',{title:'PRIVATE_OTHER_ISSUE',ownerId:'member-b',status:'Abierta',followUpDate:'2026-12-03'}),row('issue-done',{title:'TERMINAL_ISSUE',ownerId:'member-a',status:'Resuelta',followUpDate:'2026-12-03'})];
 f.state.data.decisions=[row('decision-own',{text:'Acuerdo propio ficticio',ownerId:'member-a',status:'Abierta',followUpDate:'2026-12-03'}),row('decision-done',{text:'TERMINAL_DECISION',ownerId:'member-a',status:'Cumplida',followUpDate:'2026-12-03'}),row('decision-info',{text:'INFORMATIONAL_DECISION',ownerId:'member-a',status:'Abierta',informational:true})];
 f.state.data.commitments=[row('commitment-own',{result:'Avance semanal ficticio',ownerId:'member-a',taskId:'task-own',weekId:'2026-11-30',targetDate:'2026-12-03',outcome:null}),row('commitment-done',{result:'TERMINAL_COMMITMENT',ownerId:'member-a',taskId:'task-own',weekId:'2026-11-30',targetDate:'2026-12-03',outcome:'Cumplido'}),row('commitment-task-done',{result:'COMMITMENT_FOR_TERMINAL_TASK',ownerId:'member-a',taskId:'task-done',weekId:'2026-11-30',targetDate:'2026-12-03'})];
}
test('work overview reads pending related categories, including undated tasks, without a record search or state write',()=>{
 const f=fixture();pendingWork(f);const before=JSON.stringify(f.state),result=work(f);
 assert.equal(result.total,7);assert.deepEqual(result.counts,{tasks:3,projects:1,issues:1,decisions:1,commitments:1});assert.equal(result.undatedCount,1);assert.ok(result.records.every((item:any)=>item.ref.startsWith('ref_')));
 const serialized=JSON.stringify(result);for(const secret of ['OTHER_PERSON','TERMINAL_','DELETED_','ARCHIVED_','PRIVATE_','INFORMATIONAL_','COMMITMENT_FOR_','member-a','task-own'])assert.ok(!serialized.includes(secret),secret);
 assert.equal(JSON.stringify(f.state),before);
 const tomorrow=work(f,{period:'tomorrow'});assert.equal(tomorrow.total,6);assert.equal(tomorrow.undatedCount,1);assert.ok(tomorrow.warnings.includes('PENDING_WORK_WITHOUT_DATE_NOT_INCLUDED'));
 assert.deepEqual(tomorrow.records.find((item:any)=>item.entity==='projects').dates,[{kind:'nextDate',day:'2026-12-03'}]);
 assert.equal(work(f,{category:'tasks'}).total,3);
});

test('work summaries carry known priorities, delivery and next actions needed for general planning questions',()=>{
 const f=fixture();pendingWork(f);
 Object.assign(f.state.data.tasks[0],{priority:'Alta',panelPriority:true});
 Object.assign(f.state.data.projects[0],{priority:'Alta',duPriority:true,delivery:'En riesgo',nextStep:'Validar el insumo ficticio.',privateMetrics:'PRIVATE_METRICS'});
 f.state.data.issues[0].nextAction='Revisar la respuesta ficticia.';
 Object.assign(f.state.data.commitments[0],{nextAction:'Preparar el próximo insumo.',progress:'Borrador ficticio en revisión.'});
 const result=work(f);
 assert.equal(result.records.find((item:any)=>item.label==='Tarea propia ficticia').panelPriority,true);
 const project=result.records.find((item:any)=>item.entity==='projects');assert.equal(project.priority,'Alta');assert.equal(project.duPriority,true);assert.equal(project.delivery,'En riesgo');assert.equal(project.nextAction,'Validar el insumo ficticio.');
 assert.equal(result.records.find((item:any)=>item.entity==='issues').nextAction,'Revisar la respuesta ficticia.');
 assert.equal(result.records.find((item:any)=>item.entity==='commitments').progress,'Borrador ficticio en revisión.');
 assert.ok(!JSON.stringify(result).includes('PRIVATE_METRICS'));
});

test('selecting another person never bypasses incidence visibility, including via a valid person reference',()=>{
 const f=fixture();pendingWork(f);const selected=personRef(f,'member-b');
 assert.equal(work(f,{personRef:selected,category:'issues'}).total,0);
 const adminRef=personRef(f,'member-b','member-c');const result=work(f,{personRef:adminRef,category:'issues'},'member-c');assert.equal(result.total,1);assert.equal(result.records[0].label,'PRIVATE_OTHER_ISSUE');
 assert.equal(work(f,{category:'issues'}).records[0].label,'Incidencia propia ficticia');
});

test('visible external catalog entries are not all personal assignments; explicit tracking or related tasks establish the link',()=>{
 const f=fixture();pendingWork(f);
 f.state.externalProjects=[row('gestion:catalog-only',{sourceId:'catalog-only',title:'VISIBLE_BUT_UNASSIGNED',status:'Activo',external:true}),row('gestion:tracked',{sourceId:'tracked',title:'Proyecto compartido asignado',status:'Activo',external:true,targetDate:'2026-12-03'}),row('gestion:work-linked',{sourceId:'work-linked',title:'Proyecto con trabajo propio',status:'Activo',external:true,targetDate:'2026-12-03'})];
 f.state.data.projectLinks=[row('tracked',{sourceId:'tracked',leadId:'member-b',members:['member-a']})];f.state.data.tasks.push(row('task-ext',{title:'Tarea externa ficticia',ownerId:'member-a',projectId:'gestion:work-linked',status:'Pendiente'}));
 const result=work(f,{category:'projects'});assert.equal(result.total,3);assert.ok(!JSON.stringify(result).includes('VISIBLE_BUT_UNASSIGNED'));assert.ok(result.records.some((item:any)=>item.label==='Proyecto compartido asignado'));assert.ok(result.records.some((item:any)=>item.label==='Proyecto con trabajo propio'));assert.equal(result.coverage.complete,false);assert.equal(result.coverage.tableroNativeFollowupsIncluded,false);assert.ok(result.warnings.includes('TABLERO_NATIVE_FOLLOWUPS_NOT_INCLUDED'));
});

test('overdue uses registered dates and completed weekly intervals rather than treating this whole week as overdue',()=>{
 const f=fixture();f.state.data.tasks=[row('past',{title:'Tarea vencida',ownerId:'member-a',status:'Pendiente',dueDate:'2026-12-01'}),row('future',{title:'Tarea futura',ownerId:'member-a',status:'Pendiente',dueDate:'2026-12-03'}),row('undated',{title:'Tarea sin fecha',ownerId:'member-a',status:'Pendiente'})];
 f.state.data.commitments=[row('this-week',{result:'Avance de esta semana',ownerId:'member-a',weekId:'2026-11-30'}),row('old-week',{result:'Avance semanal vencido',ownerId:'member-a',weekId:'2026-11-23'})];
 const result=work(f,{period:'overdue'});assert.deepEqual(result.records.map((item:any)=>item.label),['Avance semanal vencido','Tarea vencida']);assert.equal(result.undatedCount,1);
 const current=work(f,{period:'this_week',category:'commitments'});assert.equal(current.total,1);assert.deepEqual(current.records[0].dates,[{kind:'week',day:'2026-11-29',toDay:'2026-12-05'}]);
 f.state.data.weeks=[row('2026-11-30',{status:'Cerrada'})];assert.equal(work(f,{period:'this_week',category:'commitments'}).total,0);
});

test('work queries paginate, validate their shape and work without a configured calendar context',()=>{
 const f=fixture();f.state.data.tasks=Array.from({length:25},(_,index)=>row('task-'+index,{title:'Pendiente ficticio '+String(index).padStart(2,'0'),ownerId:'member-a',status:'Pendiente'}));
 const first=work(f,{category:'tasks'});assert.equal(first.total,25);assert.equal(first.records.length,20);assert.equal(first.nextOffset,20);assert.equal(work(f,{category:'tasks',offset:20}).records.length,5);
 const noContext=runAssistantTool(f.state,'member-a','get_work_summary',{...parameters({period:'all'}),category:'tasks'},f.refs).output as any;assert.equal(noContext.total,25);
 for(const patch of [{category:'preferences'},{ownerId:'member-b'},{personRef:'member-b'},{period:'custom',fromDay:'2026-12-03',toDay:null},{offset:10001}])assert.throws(()=>work(f,patch));
});
