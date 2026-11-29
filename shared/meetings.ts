import {workLabel,workName,workSnapshotRows} from './work.ts';
import {addDays,dateInBA,weekBounds,weekStart} from './model.ts';
import {completedInWeek,taskCompletionDay,weeklyTasks} from './weekly-tasks.ts';
import type {Row,State} from './model.ts';
export const meetingSegments=[['advanceMinutes','Avances',5],['decisionMinutes','Decisiones y bloqueos',15],['teamMinutes','Revisión del equipo',15],['planningMinutes','Planificación',10]] as const;
export type MeetingWork={commitments:Row[];tasks:Row[];closed:boolean;weekTaskIds?:Record<string,string[]>;projects?:Row[];areas?:Row[];members?:Row[]};
export type TeamTaskPriority={id:string;taskId:string;text:string;updatedAt?:string;updatedBy?:string};

function finishedBefore(task:Row,start:string){
 const day=taskCompletionDay(task);
 return !!day&&day<start;
}

export function weeklyTeamTaskPriorities(state:State,weekId:string):TeamTaskPriority[]{
 const priorities:TeamTaskPriority[]=state.data.weeks.find(week=>week.id===weekId)?.teamTaskPriorities??[];
 const {start}=weekBounds(weekId);
 return priorities.flatMap(priority=>{
  const task=state.data.tasks.find(task=>task.id===priority.taskId&&!task.deletedAt);
  if(task&&finishedBefore(task,start))return [];
  return [task?{...priority,text:task.title}:priority];
 });
}

export function meetingPeriods(meeting:Row){
 const planningWeekId=meeting.planningWeekId||(meeting.weekId?addDays(meeting.weekId,7):weekStart(meeting.date.slice(0,10)));
 return {weekId:meeting.weekId||addDays(planningWeekId,-7),planningWeekId};
}

function reviewTaskSelection(state:State,weekId:string){
 const {start,end}=weekBounds(weekId);
 const localDay=(stamp?:string)=>stamp&&Number.isFinite(Date.parse(stamp))?dateInBA(new Date(stamp)):'';
 const tasks=state.data.tasks.flatMap(task=>{
  const completed=completedInWeek(task,weekId);
  if(localDay(task.createdAt)>=end&&!completed)return [];
  // Keep work that was still open at the cutoff, using its live record for display.
  if(taskCompletionDay(task)>=end||
     task.status==='Cancelada'&&localDay(task.cancelledAt)>=start){
   return [{...task,status:'Pendiente',archived:false}];
  }
  return [completed&&task.archived?{...task,archived:false}:task];
 });
 return {...state,data:{...state.data,tasks}};
}

export function meetingWeekWork(state:State,weekId:string,today=dateInBA(),reviewing=false):MeetingWork{
 const week=state.data.weeks.find(w=>w.id===weekId),closed=week?.status==='Cerrada',snapshot=closed?state.snapshots.find(s=>s.kind==='week'&&s.targetId===weekId&&s.version===week.closeVersion)?.payload:null;
 const data=closed?snapshot??{}:state.data;
 const {start,end}=weekBounds(weekId);
 const finishedEarlier=new Set<string>(closed?[]:state.data.tasks.filter(task=>finishedBefore(task,start)).map(task=>task.id));
 const commitments:Row[]=(data.commitments??[]).filter((c:Row)=>c.weekId===weekId&&!c.deletedAt&&!c.archived&&!finishedEarlier.has(c.taskId));
 const owners=[...new Set<string>([...(data.members??[]).map((row:Row)=>row.id),...(data.tasks??[]).map((row:Row)=>row.ownerId),...commitments.map(row=>row.ownerId)].filter(Boolean))];
 const pastReview=reviewing&&!closed&&weekId<weekStart(today);
 const selection=pastReview?reviewTaskSelection(state,weekId):state;
 const selectionDay=pastReview?addDays(end,-1):today;
 const weekTaskIds=Object.fromEntries(owners.map(owner=>[owner,weeklyTasks(selection,weekId,owner,selectionDay,snapshot).selected.map(row=>row.task.id).filter(id=>!finishedEarlier.has(id))]));
 const tasks=workSnapshotRows(data.tasks??[],[...Object.values(weekTaskIds).flat(),...commitments.map(row=>row.taskId)]);
 return {commitments,tasks,weekTaskIds,closed,projects:data.projects??[],areas:data.areas??[],members:data.members??[]};
}
/** Old closed meetings use their preserved commitments; never borrow current selections. */
export function meetingWorkRows(work:MeetingWork,person=''){
 const owners=[...new Set([...Object.keys(work.weekTaskIds??{}),...work.commitments.map(row=>row.ownerId)])].filter(owner=>!person||owner===person);
 return owners.flatMap(ownerId=>{
  const commitments=work.commitments.filter(row=>row.ownerId===ownerId),ids=[...new Set([...(work.weekTaskIds?.[ownerId]??[]),...commitments.map(row=>row.taskId)])];
  return ids.map(taskId=>({ownerId,task:work.tasks.find(row=>row.id===taskId),commitment:commitments.find(row=>row.taskId===taskId)}));
 });
}
export function meetingMinutes(state:State,meeting:Row){
 const name=(id:string)=>state.data.members.find(m=>m.id===id)?.name??id;
 const attendance=meeting.attendance as Record<string,string>|undefined;
 const presence=attendance?'\nAsistencia: '+meeting.attendees.map((id:string)=>name(id)+': '+(attendance[id]??'Sin registrar')).join('; '):'';
 const updates=state.data.comments.filter(c=>(meeting.selectedUpdateIds??[]).includes(c.id));
 const commitments=state.data.commitments.filter(c=>(meeting.selectedCommitmentIds??[]).includes(c.id));
 return {presence,advances:updates.map(c=>'• '+c.body+' ('+(c.authorName??name(c.authorId))+')').join('\n'),commitments:commitments.map(c=>'• '+c.result+' · '+name(c.ownerId)+(state.data.tasks.find(task=>task.id===c.taskId)?' · '+workLabel(state.data.tasks.find(task=>task.id===c.taskId)!)+' '+workName(state.data.tasks.find(task=>task.id===c.taskId)!):'')+(c.targetDate?' · '+c.targetDate:'')).join('\n')};
}
