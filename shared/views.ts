import {addDays,normalize,weekBounds,weekStart} from './model.ts';
import type {Row,State} from './model.ts';
import {panelPriority} from './task-priority.ts';
import {weeklyTasks} from './weekly-tasks.ts';
import {meetingPeriods} from './meetings.ts';
import {workSearchText,workBlockers} from './work.ts';

export type TaskFilters={owner:string;state:string;due:string;independent:boolean;mine?:boolean;q?:string;archived?:boolean;sort?:string;relationship?:string;parent?:string};
export const emptyTaskFilters=():TaskFilters=>({owner:'',state:'',due:'',independent:false,q:'',archived:false,sort:'recent',relationship:'',parent:''});
export const myTaskFilters=():TaskFilters=>({...emptyTaskFilters(),mine:true,state:'open',sort:'priority'});
export function taskFilterLabels(filters:TaskFilters,members:Row[]){
 return [filters.q&&'Búsqueda: '+filters.q,filters.relationship==='blocked'&&'Con dependencias pendientes',filters.owner&&'Responsable: '+(members.find(m=>m.id===filters.owner)?.name??'Seleccionado'),filters.state&&'Estado: '+(filters.state==='open'?'Abiertas':filters.state),filters.due&&'Fecha: '+(filters.due==='soon'?'Vencimientos próximos':'Vencidas'),filters.independent&&'Sin proyecto',filters.archived&&'Incluye archivadas'].filter(Boolean) as string[];
}
export function selectTasks(state:State,filters:TaskFilters,today:string,actorId?:string){
 const week=weekStart(today);
 const weeklyIds=filters.mine&&actorId?new Set(weeklyTasks(state,week,actorId,today).selected.map(row=>row.task.id)):null;
 const isOpen=(task:Row)=>!['Terminada','Cancelada'].includes(task.status);
 const rows=state.data.tasks.filter(t=>!t.deletedAt&&(filters.archived||!t.archived)&&
  (!filters.mine||weeklyIds&&(t.ownerId===actorId||weeklyIds.has(t.id)))&&(!filters.owner||t.ownerId===filters.owner)&&
  (filters.relationship!=='blocked'||workBlockers(state.data.tasks,t).length>0)&&
  (!filters.state||(filters.state==='open'?isOpen(t):t.status===filters.state))&&(!filters.independent||!t.projectId)&&
  (!filters.q||normalize(workSearchText(state.data.tasks,t)).includes(normalize(filters.q.trim())))&&
  (!filters.due||isOpen(t)&&t.dueDate&&(filters.due==='soon'?t.dueDate<=addDays(today,state.settings.dueDays):t.dueDate<today)));
 const priority=(task:Row)=>Number(isOpen(task)&&panelPriority(task,state,week));
 const weekly=(task:Row)=>Number(!!weeklyIds?.has(task.id)&&isOpen(task));
 const recent=(a:Row,b:Row)=>(b.updatedAt??b.createdAt??'').localeCompare(a.updatedAt??a.createdAt??'')||a.title.localeCompare(b.title);
 if(filters.sort==='priority')return rows.sort((a,b)=>priority(b)-priority(a)||weekly(b)-weekly(a)||recent(a,b));
 if(filters.sort==='title')return rows.sort((a,b)=>a.title.localeCompare(b.title));
 if(filters.sort==='due')return rows.sort((a,b)=>(a.dueDate||'9999').localeCompare(b.dueDate||'9999')||a.title.localeCompare(b.title));
 return rows.sort(recent);
}
/** Select the open meeting for the reviewed and planned weeks. */
export function preferredMeeting(meetings:Row[],today:string,planningWeek=weekStart(today)){
 const reviewWeek=addDays(planningWeek,-7);
 const reference=planningWeek===weekStart(today)?today:weekBounds(planningWeek).start;
 return meetings.filter(m=>{
  if(m.calendarEventKey||['Cerrada','Cancelada'].includes(m.status))return false;
  const {weekId,planningWeekId}=meetingPeriods(m);
  return weekId===reviewWeek&&planningWeekId===planningWeek;
 }).sort((a,b)=>{
  const upcoming=(m:Row)=>m.date.slice(0,10)>=reference;
  return Number(upcoming(b))-Number(upcoming(a))||(upcoming(a)?a.date.localeCompare(b.date):b.date.localeCompare(a.date));
 })[0]?.id??'';
}
