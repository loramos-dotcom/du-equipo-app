import './meeting-workspace.css';
import {ArrowRight,Check,Clock,Flag,Plus,Pencil,Trash2,Minus,X} from 'lucide-react';
import type {Collection,Row,State} from '../shared/model';
import {addDays,dateInBA,rangeLabel,weekBounds,weekStart} from '../shared/model';
import {meetingWeekWork,meetingWorkRows} from '../shared/meetings';
import type {MeetingWork} from '../shared/meetings';
import {managementAreaKey} from '../shared/project-portfolios';
import {projectAreaLabels} from './gestion/du-portfolio';
import Avatar from './Avatar';
import {AreaBadge} from './AreaBadge';

type Props={state:State;meeting:Row;actorId:string;person:string;coordinator:boolean;today:string;onOpen:(entity:Collection,id:string)=>void;onPriority:(priority?:any,remove?:boolean)=>void;onPlan:()=>void;onWeek:(week:string)=>void;onOutcome:(commitment:Row)=>void};

function reviewOutcome(task:Row|undefined,commitment:Row|undefined,weekId:string){
 if(commitment?.outcome&&commitment.outcome!=='Sin actualización')return {label:commitment.outcome,done:commitment.outcome==='Cumplido'};
 if(task?.status==='Terminada'){
  const completedAt=new Date(task.completedAt);
  if(!task.completedAt||!Number.isFinite(completedAt.getTime()))return {label:'Terminada',done:true};
  const day=dateInBA(completedAt),{start,end}=weekBounds(weekId);
  if(day>=end)return {label:'Terminada después',done:false,late:true};
  return {label:day<start?'Terminada antes':'Terminada',done:true};
 }
 return {label:task?.status==='Cancelada'?'Cancelada':commitment?.outcome||'No terminada',done:false};
}

export default function MeetingWorkspace({state,meeting,actorId,person,coordinator,today,onOpen,onPriority,onPlan,onWeek,onOutcome}:Props){
 const d=state.data,scheduled=!!meeting.id,closed=['Cerrada','Cancelada'].includes(meeting.status),snapshot=meeting.status==='Cerrada'?state.snapshots.find(s=>s.kind==='meeting'&&s.targetId===meeting.id&&s.version===meeting.closeVersion)?.payload:null;
 const frozen=meeting.status==='Cerrada',empty:MeetingWork={commitments:[],tasks:[],closed:true};
 const review:MeetingWork=frozen?snapshot?.workReview??empty:meetingWeekWork(state,meeting.weekId,today,true),planning:MeetingWork=frozen?snapshot?.workPlanning??empty:meetingWeekWork(state,meeting.planningWeekId,today);
 const previous=meetingWorkRows(review,person),upcoming=meetingWorkRows(planning,person),priorities=(snapshot?.meeting??meeting).teamPriorities??[],own=person===actorId;
 const currentWeek=weekStart(today);
 const reviewTitle=meeting.weekId===addDays(currentWeek,-7)?'Semana pasada':meeting.weekId===currentWeek?'Esta semana':'Semana revisada';
 const planningTitle=meeting.planningWeekId===currentWeek?'Esta semana':meeting.planningWeekId===addDays(currentWeek,7)?'Próxima semana':'Semana planificada';
 const finalReview=meeting.weekId<currentWeek||frozen||review.closed;
 function name(id:string,work:MeetingWork){return (snapshot?.members??work.members??d.members).find((member:Row)=>member.id===id)?.name??'Integrante';}
 function row(item:ReturnType<typeof meetingWorkRows>[number],work:MeetingWork,reviewing:boolean){
  const {task,commitment:c,ownerId}=item,liveTask=task&&d.tasks.find(row=>row.id===task.id),liveCommitment=c&&d.commitments.find(row=>row.id===c.id);
  const status=c?.outcome||task?.status||'Sin resultado registrado';
  const outcome=reviewing&&finalReview?reviewOutcome(task,c,meeting.weekId):null;
  const label=outcome?.label??status,done=outcome?.done??['Cumplido','Terminada'].includes(status),missed=outcome?!outcome.done:status==='No cumplido';
  const outcomeTone=outcome?.late?'late':done?'done':missed?'missed':'pending',OutcomeIcon=done?Check:missed?X:c?.outcome?Minus:Clock;
  const canResult=reviewing&&!closed&&!work.closed&&liveCommitment&&(coordinator||ownerId===actorId);
  const project=work.projects?.find(row=>row.id===task?.projectId),areaIds=[...(project?.areaIds??[]),...(project?.areaId?[project.areaId]:[])],areaKeys=[...new Set<string>([...areaIds.map(managementAreaKey),...(project?.areaKeys??[])])];
  const areas=areaKeys.map(key=>({key,name:work.areas?.find(area=>managementAreaKey(area.id)===key)?.name??projectAreaLabels[key]})).filter(area=>area.name);
  return <article className="meeting-review-row" key={ownerId+':'+(task?.id??c?.id)}>
   <button className="text-button meeting-task-title" disabled={!liveTask&&!liveCommitment} onClick={()=>task&&liveTask?onOpen('tasks',task.id):c&&onOpen('commitments',c.id)}>{task?.title??c?.result??'Tarea no disponible'}</button>
   <span className={'meeting-outcome '+outcomeTone}><OutcomeIcon size={12} aria-hidden="true"/>{label}</span>
   <div className="meeting-task-meta">
    {project&&<span>{project.title}</span>}{areas.map(area=><AreaBadge key={area.key} area={area.key} label={area.name}/>)}
    {!person&&<span className="person"><Avatar member={(snapshot?.members??work.members??d.members).find((member:Row)=>member.id===ownerId)} small/>{name(ownerId,work)}</span>}
    {canResult&&<button className="text-button meeting-result-action" onClick={()=>onOutcome(liveCommitment)}>Registrar resultado</button>}
   </div>
   {c?.result&&c.result!==task?.title&&task&&<p className="meeting-task-note">{c.result}</p>}
   {c?.outcomeNote&&<p className="meeting-task-note">{c.outcomeNote}</p>}
  </article>;
 }
 return <div className="meeting-workspace"><section className="meeting-review" aria-label="Semana revisada"><div className="meeting-column-heading"><h2>{reviewTitle}</h2><p>{rangeLabel(meeting.weekId)}</p></div><div className="meeting-review-rows">{previous.length?previous.map(item=>row(item,review,true)):<p className="desk-empty-copy">Sin tareas registradas para el período.</p>}</div>{person&&<button className="text-button desk-section-link" onClick={()=>onWeek(meeting.weekId)}>Ver {reviewTitle.toLowerCase()} <ArrowRight size={14}/></button>}</section>
 <section className="meeting-planning" aria-label="Planificación semanal"><div className="meeting-column-heading"><h2>{planningTitle}</h2><p>{rangeLabel(meeting.planningWeekId)}</p></div><section className="meeting-team-priorities" aria-label="Prioridades del equipo"><div className="meeting-priority-heading"><h3>Prioridades del equipo</h3><Flag size={17}/></div>{priorities.length?<ol className="meeting-priority-list">{priorities.map((priority:any)=><li key={priority.id}><p>{priority.text}</p>{coordinator&&scheduled&&!closed&&<div className="meeting-priority-actions"><button className="icon" aria-label={'Editar prioridad '+priority.text} onClick={()=>onPriority(priority)}><Pencil size={14}/></button><button className="icon" aria-label={'Eliminar prioridad '+priority.text} onClick={()=>onPriority(priority,true)}><Trash2 size={14}/></button></div>}</li>)}</ol>:<p className="desk-empty-copy">{!scheduled?'Todavía no hay una reunión abierta para este período.':coordinator?'Definí qué necesita impulsar el equipo.':'Coordinación todavía no cargó las prioridades de esta reunión.'}</p>}{coordinator&&scheduled&&!closed&&<button className="btn small-btn" onClick={()=>onPriority()}><Plus size={14}/>Agregar prioridad del equipo</button>}</section>
 <section className="meeting-my-priorities" aria-label="Tareas planificadas"><div className="meeting-priority-heading"><h3>Tareas</h3><span className="desk-count">{upcoming.length}</span></div>{upcoming.length?<div className="meeting-planning-rows">{upcoming.map(item=>row(item,planning,false))}</div>:<p className="desk-empty-copy">Sin tareas planificadas.</p>}{person&&(own||coordinator)&&!closed&&!planning.closed&&<button className="btn small-btn" onClick={onPlan}><Plus size={14}/>{own?'Planificar mi prioridad':'Planificar tarea'}</button>}{person&&<button className="text-button desk-section-link" onClick={()=>onWeek(meeting.planningWeekId)}>Ver {planningTitle.toLowerCase()} <ArrowRight size={14}/></button>}</section></section></div>;
}
