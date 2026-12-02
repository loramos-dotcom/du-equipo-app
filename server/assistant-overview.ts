import {DomainError} from '../shared/domain.ts';
import {addDays,dateInBA,weekBounds,weekStart} from '../shared/model.ts';
import type {Row,State} from '../shared/model.ts';
import {calendarDay} from '../shared/calendar.ts';
import type {TeamEvent} from '../shared/calendar.ts';
import {panelAgenda} from '../shared/home.ts';
import {weeklyBoardMeetings} from '../shared/board-followups.ts';
import {referencedProjects} from '../shared/project-context.ts';
import type {AssistantReadContext} from './assistant-context.ts';
import {unavailableAssistantAgenda} from './assistant-context.ts';

export const agendaPeriods=['today','tomorrow','this_week','next_week','next_7_days','custom'] as const;
export const workPeriods=[...agendaPeriods,'all','overdue'] as const;
export const workCategories=['all','tasks','projects','issues','decisions','commitments'] as const;
type OverviewEntity='members'|'meetings'|'tasks'|'projects'|'issues'|'decisions'|'commitments';
type OverviewAccess={
 resolvePerson:(token:unknown)=>Row;
 project:(entity:OverviewEntity,row:Row)=>Record<string,unknown>;
 visible:(entity:OverviewEntity,row:Row)=>boolean;
};
type Period={period:string;fromDay:string|null;toDay:string|null;timezone:'America/Argentina/Buenos_Aires'};
type Dated={kind:string;day:string;toDay?:string};
const timezone='America/Argentina/Buenos_Aires' as const;
const fail=(text:string,status=400):never=>{throw new DomainError(text,status);};
const clip=(value:unknown,max=180)=>typeof value==='string'?value.slice(0,max):'';
function day(value:unknown):value is string{
 return typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value+'T12:00:00Z'))&&new Date(value+'T12:00:00Z').toISOString().slice(0,10)===value;
}
function period(input:Record<string,unknown>,now:Date,work:boolean):Period{
 if(!(work?workPeriods:agendaPeriods).includes(input.period as never))fail('Elegí un período válido para la consulta.');
 const today=dateInBA(now),selected=input.period as string;
 let fromDay:string|null=today,toDay:string|null=today;
 if(selected==='custom'){
  if(!day(input.fromDay)||!day(input.toDay)||input.fromDay>input.toDay||Date.parse(input.toDay)-Date.parse(input.fromDay)>365*86400000)fail('El período debe usar fechas reales AAAA-MM-DD, en orden y de hasta 366 días.');
  fromDay=input.fromDay as string;toDay=input.toDay as string;
 }else{
  if(input.fromDay!==null||input.toDay!==null)fail('Las fechas explícitas solo se usan con el período custom.');
  if(selected==='tomorrow')fromDay=toDay=addDays(today,1);
  else if(selected==='this_week'||selected==='next_week'){
   const bounds=weekBounds(addDays(weekStart(today),selected==='next_week'?7:0));fromDay=bounds.start;toDay=addDays(bounds.end,-1);
  }else if(selected==='next_7_days')toDay=addDays(today,6);
  else if(selected==='all'){fromDay=null;toDay=null;}
  else if(selected==='overdue'){fromDay=null;toDay=addDays(today,-1);}
 }
 return {period:selected,fromDay,toDay,timezone};
}
function args(input:Record<string,unknown>,work:boolean){
 const keys=['period','fromDay','toDay','personRef','offset',...(work?['category']:[])];
 if(Object.keys(input).length!==keys.length||keys.some(key=>!Object.hasOwn(input,key)))fail('La herramienta recibió campos no permitidos o incompletos.');
 if(input.personRef!==null&&(typeof input.personRef!=='string'||input.personRef.length>100)||!Number.isInteger(input.offset)||Number(input.offset)<0||Number(input.offset)>10000)fail('La persona o la página de la consulta no es válida.');
 if(work&&!workCategories.includes(input.category as never))fail('La categoría de trabajo no es válida.');
}
function person(state:State,actorId:string,input:Record<string,unknown>,access:OverviewAccess){
 return input.personRef===null?state.data.members.find(member=>member.id===actorId&&member.active===true&&member.accessSuspended!==true)??fail('Tu acceso no está activo.',403):access.resolvePerson(input.personRef);
}
function personDto(access:OverviewAccess,target:Row){const dto=access.project('members',target);return {ref:dto.ref,label:dto.label};}
function paginate<T>(items:T[],offset:number){
 const records:T[]=[];let bytes=2;
 for(const item of items.slice(offset,offset+20)){
  const size=new TextEncoder().encode(JSON.stringify(item)).length+1;
  if(records.length&&bytes+size>10000)break;records.push(item);bytes+=size;
 }
 const nextOffset=offset+records.length<items.length?offset+records.length:null;
 return {records,total:items.length,nextOffset,truncated:nextOffset!==null};
}
const instant=(value:string,allDay=false)=>Date.parse(allDay?value.slice(0,10)+'T00:00:00-03:00':/(?:Z|[+-]\d{2}:\d{2})$/.test(value)?value:value+'-03:00');
function usableEvent(event:TeamEvent){
 if(!event||typeof event!=='object'||typeof event.start!=='string'||typeof event.end!=='string'||typeof event.allDay!=='boolean')return false;
 const visibility=(event as TeamEvent&{visibility?:string}).visibility;
 return event&&typeof event.id==='string'&&!!event.id&&typeof event.title==='string'&&Array.isArray(event.memberIds)&&!['private','confidential'].includes(visibility??'')&&Number.isFinite(instant(event.start,event.allDay))&&Number.isFinite(instant(event.end,event.allDay));
}
function localMeeting(row:Row){
 if(typeof row.date!=='string')return row;const at=instant(row.date);if(!Number.isFinite(at))return row;
 return {...row,date:dateInBA(new Date(at))+'T'+new Intl.DateTimeFormat('en-GB',{timeZone:timezone,hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).format(new Date(at))};
}
function overlaps(event:TeamEvent,range:Period){
 const start=instant(event.start,event.allDay),end=instant(event.end,event.allDay);
 return start<instant(addDays(range.toDay!,1),true)&&end>instant(range.fromDay!,true);
}
const pending=(row:Row)=>!row.deletedAt&&!row.archived;
function agenda(state:State,target:Row,input:Record<string,unknown>,context:AssistantReadContext,access:OverviewAccess,range:Period){
 const snapshot=context.agenda,now=context.now.getTime(),active=new Set(state.data.members.filter(member=>member.active===true&&member.accessSuspended!==true&&!member.deletedAt).map(member=>member.id));
 const connections=snapshot.connections.filter(connection=>active.has(connection.memberId)),selected=connections.filter(connection=>connection.selectedCount>0),sources=new Set(selected.map(connection=>connection.memberId));
 const own=connections.find(connection=>connection.memberId===target.id);
 const fresh=(connection:typeof connections[number])=>!!connection.syncedAt&&Number.isFinite(Date.parse(connection.syncedAt))&&!connection.syncError&&Date.parse(connection.syncedAt)<=now+60000&&now-Date.parse(connection.syncedAt)<=600000;
 const rangeCovered=(connection:typeof connections[number])=>!!connection.syncedAt&&Number.isFinite(Date.parse(connection.syncedAt))&&instant(range.fromDay!,true)>=Date.parse(connection.syncedAt)-180*86400000&&instant(addDays(range.toDay!,1),true)<=Date.parse(connection.syncedAt)+365*86400000;
 const warnings:string[]=[];
 if(!snapshot.available)warnings.push('CALENDAR_UNAVAILABLE');
 if(!selected.length)warnings.push('NO_SHARED_CALENDARS');
 if(!own)warnings.push('PERSON_CALENDAR_NOT_CONNECTED');else if(own.selectedCount===0)warnings.push('PERSON_HAS_NO_SELECTED_CALENDARS');
 if(selected.some(connection=>connection.syncError))warnings.push('CALENDAR_SYNC_FAILED');
 if(selected.some(connection=>!fresh(connection)))warnings.push('CALENDAR_CACHE_STALE');
 if(selected.some(connection=>!rangeCovered(connection)))warnings.push('OUTSIDE_CALENDAR_CACHE_RANGE');
 const eligible=(event:TeamEvent)=>snapshot.available&&usableEvent(event)&&event.memberIds.some(id=>sources.has(id));
 const events=snapshot.events.filter(eligible),byEvent=new Map<string,TeamEvent>();
 for(const event of events){const previous=byEvent.get(event.id);if(!previous||event.updated>=previous.updated)byEvent.set(event.id,event);}
 const startOfPeriod=instant(range.fromDay!,true),items=new Map<string,{sortAt:number;participant:boolean;dto:Record<string,unknown>}>();
 for(const item of panelAgenda(events,state.data.meetings.map(localMeeting),target.id,startOfPeriod)){
  if(item.meetingId){
   const meeting=state.data.meetings.find(row=>row.id===item.meetingId);
   if(!meeting||!access.visible('meetings',meeting)||item.day<range.fromDay!||item.day>range.toDay!)continue;
   const reference=access.project('meetings',meeting);
   items.set(item.id,{sortAt:item.at,participant:true,dto:{ref:reference.ref,label:clip(item.title),day:item.day,time:new Intl.DateTimeFormat('es-AR',{timeZone:timezone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(item.at)),start:clip(meeting.date,40),end:null,allDay:false,kind:'weekly',source:'du',reason:'Participante de la reunión DU.'}});
  }else{
   const event=byEvent.get(item.id.slice('calendar:'.length));if(!event||!overlaps(event,range))continue;
   items.set(item.id,{sortAt:item.at,participant:true,dto:{label:clip(event.title),day:calendarDay(event.start,event.allDay),time:event.allDay?null:new Intl.DateTimeFormat('es-AR',{timeZone:timezone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(item.at)),start:clip(event.start,40),end:clip(event.end,40),allDay:event.allDay,kind:item.kind,source:'calendar',reason:'Participante del evento compartido.'}});
  }
 }
 const boards=new Map<string,typeof snapshot.boardEvents[number]>();
 for(const row of snapshot.boardEvents){
  if(!snapshot.available||!sources.has(row.calendarOwnerId)||!usableEvent(row.event)||!overlaps(row.event,range))continue;
  const key=JSON.stringify([row.calendarOwnerId,row.event.id]),previous=boards.get(key);
  if(!previous||row.event.updated>=previous.event.updated)boards.set(key,row);
 }
 const boardEvents=[...boards.values()];
 const weeks=new Set<string>();for(let cursor=range.fromDay!;cursor<=range.toDay!;cursor=addDays(cursor,1))weeks.add(weekStart(cursor));
 // A multi-day all-day follow-up may start in the preceding week and still overlap this period.
 for(const row of boardEvents)weeks.add(weekStart(calendarDay(row.event.start,row.event.allDay)));
 for(const week of weeks)for(const {event,responsible} of weeklyBoardMeetings(boardEvents,state.data.projects,state.data.areas,state.data.members,week)){
  if(responsible.id!==target.id||!active.has(responsible.id)||!overlaps(event,range))continue;
  const key='calendar:'+event.id,previous=items.get(key),at=instant(event.start,event.allDay);
  items.set(key,{sortAt:at,participant:previous?.participant??false,dto:{...(previous?.dto??{label:clip(event.title),day:calendarDay(event.start,event.allDay),time:event.allDay?null:new Intl.DateTimeFormat('es-AR',{timeZone:timezone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(at)),start:clip(event.start,40),end:clip(event.end,40),allDay:event.allDay,source:'calendar'}),kind:'followup',reason:previous?.participant?'Participante y responsable del seguimiento de su área.':'Responsable del seguimiento de su área.'}});
 }
 const ordered=[...items.entries()].sort(([ka,a],[kb,b])=>a.sortAt-b.sortAt||String(a.dto.label).localeCompare(String(b.dto.label),'es')||ka.localeCompare(kb)).map(([,item])=>item.dto);
 const complete=snapshot.available&&!!own&&own.selectedCount>0&&selected.length>0&&selected.every(connection=>fresh(connection)&&rangeCovered(connection));
 return {person:personDto(access,target),resolvedPeriod:range,...paginate(ordered,Number(input.offset)),coverage:{scope:'Agenda compartida y reuniones DU visibles; no incluye calendarios ni eventos privados.',calendarAvailable:snapshot.available,personCalendarConnected:!!own,personHasSelectedCalendars:!!own?.selectedCount,sharedCalendarSources:selected.length,freshCalendarSources:selected.filter(fresh).length,manualMeetingsAvailable:true,complete,canConfirmEmptyWithinSharedSources:complete},warnings,emptyResultMeaning:complete?'No hay coincidencias en las fuentes compartidas consultadas para este período.':'La cobertura es parcial: no se puede afirmar que la persona no tenga actividades.'};
}
function dates(entity:OverviewEntity,row:Row):Dated[]{
 const fields=entity==='tasks'?['dueDate']:entity==='projects'?['nextDate','targetDate']:entity==='issues'||entity==='decisions'?['followUpDate']:entity==='commitments'?['targetDate']:[];
 const values=fields.filter(key=>day(row[key])).map(key=>({kind:key,day:row[key] as string}));
 if(entity==='commitments'&&!values.length&&day(row.weekId)){const bounds=weekBounds(row.weekId);values.push({kind:'week',day:bounds.start,toDay:addDays(bounds.end,-1)} as Dated);}
 return values.sort((left,right)=>left.day.localeCompare(right.day));
}
function dateMatches(value:Dated,range:Period){return range.period==='overdue'?(value.toDay??value.day)<=range.toDay!:(!range.fromDay||(value.toDay??value.day)>=range.fromDay)&&(!range.toDay||value.day<=range.toDay);}
function work(state:State,target:Row,input:Record<string,unknown>,access:OverviewAccess,range:Period){
 const entries:{entity:Exclude<OverviewEntity,'members'|'meetings'>;row:Row;reason:string}[]=[];
 const taskRelated=(task:Row)=>task.ownerId===target.id||(Array.isArray(task.collaborators)&&task.collaborators.includes(target.id));
 const taskActive=(task:Row)=>pending(task)&&!['Terminada','Cancelada'].includes(task.status);
 for(const row of state.data.tasks)if(taskActive(row)&&taskRelated(row))entries.push({entity:'tasks',row,reason:row.ownerId===target.id?'Responsable de la tarea.':'Colaborador de la tarea.'});
 for(const row of referencedProjects(state)){
  if(!pending(row)||['Finalizado','Cancelado'].includes(row.status))continue;
  const link=row.external?state.data.projectLinks.find(link=>link.sourceId===row.sourceId):row;
  const lead=link?.leadId===target.id,member=Array.isArray(link?.members)&&link.members.includes(target.id),relatedTask=state.data.tasks.some(task=>taskActive(task)&&taskRelated(task)&&task.projectId===row.id);
  if(lead||member||relatedTask)entries.push({entity:'projects',row,reason:lead?'Referente del proyecto.':member?'Participante del proyecto.':'Con tareas pendientes vinculadas al proyecto.'});
 }
 for(const row of state.data.issues)if(pending(row)&&row.ownerId===target.id&&!['Resuelta','Descartada'].includes(row.status))entries.push({entity:'issues',row,reason:'Responsable del seguimiento de la incidencia.'});
 for(const row of state.data.decisions)if(pending(row)&&row.ownerId===target.id&&!row.informational&&!['Cumplida','Dejada sin efecto'].includes(row.status))entries.push({entity:'decisions',row,reason:'Responsable del acuerdo.'});
 for(const row of state.data.commitments){
  if(!pending(row)||row.ownerId!==target.id||row.outcome||state.data.weeks.some(week=>week.id===row.weekId&&week.status==='Cerrada'))continue;
  const task=state.data.tasks.find(task=>task.id===row.taskId);if(row.taskId&&(!task||!taskActive(task)||!access.visible('tasks',task)))continue;
  entries.push({entity:'commitments',row,reason:'Responsable de un avance o compromiso semanal pendiente.'});
 }
 const counts:Record<string,number>={tasks:0,projects:0,issues:0,decisions:0,commitments:0},result:{sortDay:string;key:string;dto:Record<string,unknown>}[]=[];let undatedCount=0;
 for(const item of entries){
  if(input.category!=='all'&&input.category!==item.entity||!access.visible(item.entity,item.row))continue;
  const allDates=dates(item.entity,item.row),matching=range.period==='all'?allDates:allDates.filter(value=>dateMatches(value,range));
  if(!allDates.length)undatedCount++;
  if(range.period!=='all'&&!matching.length)continue;
  const dto=access.project(item.entity,item.row);counts[item.entity]++;
  const summary:Record<string,unknown>={ref:dto.ref,entity:item.entity,label:dto.label,status:dto.status,dates:matching,undated:!allDates.length,reason:item.reason};
  for(const field of ['priority','panelPriority','duPriority','delivery'])if(dto[field]!==undefined)summary[field]=dto[field];
  const nextAction=clip(item.entity==='projects'?item.row.nextStep:['issues','commitments'].includes(item.entity)?item.row.nextAction:'',400);
  if(nextAction)summary.nextAction=nextAction;
  if(item.entity==='commitments'&&typeof item.row.progress==='string'&&item.row.progress.trim())summary.progress=clip(item.row.progress,400);
  result.push({sortDay:matching[0]?.day??'9999-99-99',key:item.entity+':'+item.row.id,dto:summary});
 }
 result.sort((a,b)=>a.sortDay.localeCompare(b.sortDay)||String(a.dto.label).localeCompare(String(b.dto.label),'es')||a.key.localeCompare(b.key));
 const linkedTablero=(input.category==='all'||input.category==='projects')&&entries.some(item=>item.entity==='projects'&&item.row.external&&access.visible('projects',item.row));
 const warnings=[...(undatedCount&&range.period!=='all'?['PENDING_WORK_WITHOUT_DATE_NOT_INCLUDED']:[]),...(linkedTablero?['TABLERO_NATIVE_FOLLOWUPS_NOT_INCLUDED']:[])];
 return {person:personDto(access,target),resolvedPeriod:range,category:input.category,...paginate(result.map(item=>item.dto),Number(input.offset)),counts,undatedCount,coverage:{scope:'Registros pendientes visibles de DU y referencias vinculadas a proyectos del Tablero; no incluye los próximos pasos propios del Tablero.',complete:!linkedTablero,duRecordsAvailable:true,tableroNativeFollowupsIncluded:false},warnings};
}

/** General read-only agenda and work views. Identity and references stay server-controlled. */
export function assistantOverview(state:State,actorId:string,name:'get_agenda'|'get_work_summary',input:Record<string,unknown>,context:AssistantReadContext|undefined,access:OverviewAccess){
 const workQuery=name==='get_work_summary';args(input,workQuery);
 const current=context??{now:new Date(),agenda:unavailableAssistantAgenda()};
 if(!(current.now instanceof Date)||!Number.isFinite(current.now.getTime()))fail('No se pudo verificar la fecha de la consulta.',503);
 const range=period(input,current.now,workQuery),target=person(state,actorId,input,access);
 return workQuery?work(state,target,input,access,range):agenda(state,target,input,current,access,range);
}
