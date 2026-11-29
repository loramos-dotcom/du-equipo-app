import type {Row,State} from './model.ts';
import {addDays,dateInBA,firstSundayWeek,weekBounds,weekStart} from './model.ts';
import {panelPriority} from './task-priority.ts';

export function taskCompletionDay(task:Row){
 if(task.status!=='Terminada'||typeof task.completedAt!=='string'||!task.completedAt)return '';
 const completedAt=new Date(task.completedAt);
 if(!Number.isFinite(completedAt.getTime()))return '';
 return /^\d{4}-\d{2}-\d{2}$/.test(task.completedAt)?task.completedAt:dateInBA(completedAt);
}

export function completedInWeek(task:Row,weekId:string){
 const day=taskCompletionDay(task);
 return !!day&&weekStart(day)===weekId;
}
export type WeekTask={task:Row;commitment?:Row;priority:boolean;collaboration?:boolean;carried?:boolean};

function closedWeekSnapshot(state:State,week:Row){
 return state.snapshots.find(s=>s.kind==='week'&&s.targetId===week.id&&s.version===week.closeVersion)?.payload;
}

function carryFromPreviousWeeks(state:State,weekId:string,ownerId:string){
 const firstSource=addDays(weekStart(firstSundayWeek),-7);
 const plans=new Map(state.data.plans.filter(p=>p.ownerId===ownerId).map(p=>[p.weekId,p.taskSelections??{}]));
 const commitments=new Map(state.data.commitments.filter(c=>c.ownerId===ownerId&&!c.deletedAt&&!c.archived).map(c=>[`${c.weekId}:${c.taskId}`,c]));
 const closed=new Map(state.data.weeks.filter(w=>w.status==='Cerrada').map(w=>[w.id,closedWeekSnapshot(state,w)]));
 const periods:{id:string;start:string;end:string}[]=[];
 for(let previous=addDays(weekId,-7);previous>=firstSource;previous=addDays(previous,-7)){
  periods.push({id:previous,...weekBounds(previous)});
 }
 return (task:Row)=>{
  const created=task.createdAt&&Number.isFinite(Date.parse(task.createdAt))?dateInBA(new Date(task.createdAt)):null;
  const due=task.dueDate,occurrence=task.occurrenceDate;
  for(const {id:previous,start,end} of periods){
   if(created&&created>=end)break;
   const commitment=commitments.get(`${previous}:${task.id}`);
   if(commitment&&['Reprogramado','Desestimado'].includes(commitment.outcome))return false;
   if(closed.has(previous)){
    const frozen=closed.get(previous);
    const ids=frozen?.weekTaskIds?.[ownerId]??frozen?.commitments?.filter((c:Row)=>c.ownerId===ownerId).map((c:Row)=>c.taskId);
    const recorded=frozen?.tasks?.find((row:Row)=>row.id===task.id);
    return !!(ids?.includes(task.id)&&recorded&&!recorded.archived&&!recorded.deletedAt&&!['Terminada','Cancelada'].includes(recorded.status));
   }
   const selections=plans.get(previous)??{};
   if(commitment||Object.hasOwn(selections,task.id))return !!commitment||selections[task.id]===true;
   if(due>=start&&due<end||occurrence>=start&&occurrence<end||created&&task.ownerId===ownerId&&panelPriority(task,state,previous))return true;
  }
  return false;
 };
}

export function weeklyTasks(state:State,weekId:string,ownerId:string,today=dateInBA(),historical?:any){
 const week=state.data.weeks.find(w=>w.id===weekId),closed=week?.status==='Cerrada';
 const snapshot=historical??(closed?closedWeekSnapshot(state,week):null);
 const data=snapshot??state.data,commitments:Row[]=(data.commitments??[]).filter((c:Row)=>c.weekId===weekId&&c.ownerId===ownerId&&!c.deletedAt&&!c.archived);
 const plan=(data.plans??[]).find((p:Row)=>p.weekId===weekId&&p.ownerId===ownerId),selections=plan?.taskSelections??{};
 const fixed=closed||!!historical?new Set<string>(snapshot?.weekTaskIds?.[ownerId]??commitments.map(c=>c.taskId)):null;
 const chosen:WeekTask[]=[],rest:WeekTask[]=[];
 const {start,end}=weekBounds(weekId),currentWeek=weekStart(today);
 const currentOrFuture=weekId>=currentWeek;
 const fromPrevious=!fixed&&start>=firstSundayWeek&&weekId<=currentWeek?carryFromPreviousWeeks(state,weekId,ownerId):null;
 // A closed period never borrows current task contents or current priorities.
 const rows:Row[]=closed||historical?(snapshot?.tasks??[]):state.data.tasks;
 for(const task of rows){
  if(task.deletedAt)continue;
  const commitment=commitments.find(c=>c.taskId===task.id),own=task.ownerId===ownerId;
  const recursThisWeek=!!task.recurrenceId&&typeof task.occurrenceDate==='string'&&task.occurrenceDate>=start&&task.occurrenceDate<end;
  const dueThisWeek=typeof task.dueDate==='string'&&task.dueDate>=start&&task.dueDate<end;
  const collaborator=!own&&task.collaborators?.includes(ownerId);
  if(!own&&!commitment&&!collaborator&&!fixed?.has(task.id))continue;
  const priority=panelPriority(task,{...state,data:{...state.data,commitments}},weekId)||!!commitment?.isPriority;
  if(fixed){
   if(fixed.has(task.id))chosen.push({task,commitment,priority,...(snapshot?.carriedWeekTaskIds?.[ownerId]?.includes(task.id)?{carried:true}:{})});
   continue;
  }
  const open=!task.archived&&!['Terminada','Cancelada'].includes(task.status);
  const completed=completedInWeek(task,weekId);
  const selected=Object.hasOwn(selections,task.id)?selections[task.id]===true:null;
  const replaced=!!fromPrevious&&!!task.recurrenceId&&!recursThisWeek&&rows.some(row=>row.recurrenceId===task.recurrenceId&&!row.deletedAt&&row.occurrenceDate>task.occurrenceDate&&row.occurrenceDate<end);
  const carried=!!fromPrevious&&(own||collaborator)&&(open||completed)&&selected!==false&&!replaced&&!recursThisWeek&&fromPrevious(task);
  const collaboration=collaborator&&(recursThisWeek||dueThisWeek||carried);
  const automatic=(recursThisWeek||dueThisWeek||own&&currentOrFuture&&priority&&!replaced||carried)&&(open||completed)&&!task.archived;
  if(commitment||own&&completed||!task.archived&&(selected===true||selected!==false&&automatic)){
   chosen.push({task,commitment,priority,...(collaboration?{collaboration:true}:{}),...(carried?{carried:true}:{})});
  }
  else if(own&&open)rest.push({task,priority});
 }
 const sort=(a:WeekTask,b:WeekTask)=>Number(b.priority)-Number(a.priority)||(a.task.dueDate||'9999').localeCompare(b.task.dueDate||'9999')||a.task.title.localeCompare(b.task.title,'es');
 return {selected:chosen.sort(sort),rest:rest.sort(sort)};
}
