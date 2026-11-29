import './meeting-workspace.css';
import {useCallback,useEffect,useRef,useState} from 'react';
import type {PointerEvent} from 'react';
import {ArrowRight,Check,Clock,Flag,GripVertical,Plus,Pencil,Trash2,Minus,X} from 'lucide-react';
import type {Collection,Row,State} from '../shared/model';
import {addDays,dateInBA,rangeLabel,weekBounds,weekStart} from '../shared/model';
import {meetingWeekWork,meetingWorkRows} from '../shared/meetings';
import type {MeetingWork,TeamTaskPriority} from '../shared/meetings';
import {managementAreaKey} from '../shared/project-portfolios';
import {projectAreaLabels} from './gestion/du-portfolio';
import Avatar from './Avatar';
import {AreaBadge} from './AreaBadge';

type TeamPriority=TeamTaskPriority|{id:string;text:string;taskId?:never};
type Props={state:State;meeting:Row;actorId:string;person:string;coordinator:boolean;today:string;taskPriorities:TeamTaskPriority[];onOpen:(entity:Collection,id:string)=>void;onPriority:(priority?:TeamPriority,remove?:boolean)=>void;onPrioritizeTask:(task:Row)=>Promise<void>;onPlan:()=>void;onWeek:(week:string)=>void;onOutcome:(commitment:Row)=>void};
type Point={x:number;y:number};
type PriorityDrag={task:Row;source:HTMLSpanElement;pointerId:number;start:Point;position:Point;frame:number|null;over:boolean};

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

export default function MeetingWorkspace({state,meeting,actorId,person,coordinator,today,taskPriorities,onOpen,onPriority,onPrioritizeTask,onPlan,onWeek,onOutcome}:Props){
 const [dragged,setDragged]=useState<Row|null>(null),[over,setOver]=useState(false),[saving,setSaving]=useState(false);
 const [error,setError]=useState(''),[notice,setNotice]=useState('');
 const drag=useRef<PriorityDrag|null>(null),preview=useRef<HTMLDivElement>(null),dropZone=useRef<HTMLElement>(null);
 const savingPriority=useRef(false);
 const d=state.data,scheduled=!!meeting.id,closed=['Cerrada','Cancelada'].includes(meeting.status),snapshot=meeting.status==='Cerrada'?state.snapshots.find(s=>s.kind==='meeting'&&s.targetId===meeting.id&&s.version===meeting.closeVersion)?.payload:null;
 const frozen=meeting.status==='Cerrada',empty:MeetingWork={commitments:[],tasks:[],closed:true};
 const review:MeetingWork=frozen?snapshot?.workReview??empty:meetingWeekWork(state,meeting.weekId,today,true),planning:MeetingWork=frozen?snapshot?.workPlanning??empty:meetingWeekWork(state,meeting.planningWeekId,today);
 const previous=meetingWorkRows(review,person),upcoming=meetingWorkRows(planning,person),own=person===actorId;
 const linkedPriorities:TeamTaskPriority[]=frozen?snapshot?.workPriorities??[]:taskPriorities;
 const priorities:TeamPriority[]=[...((snapshot?.meeting??meeting).teamPriorities??[]),...linkedPriorities];
 const currentWeek=weekStart(today);
 const reviewTitle=meeting.weekId===addDays(currentWeek,-7)?'Semana pasada':meeting.weekId===currentWeek?'Esta semana':'Semana revisada';
 const planningTitle=meeting.planningWeekId===currentWeek?'Esta semana':meeting.planningWeekId===addDays(currentWeek,7)?'Próxima semana':'Semana planificada';
 const finalReview=meeting.weekId<currentWeek||frozen||review.closed;
 const canAddPriority=coordinator&&!closed&&!planning.closed;
 const prioritizedTasks=new Set(linkedPriorities.map(priority=>priority.taskId));

 const stopDrag=useCallback(()=>{
  const current=drag.current;
  if(!current)return;
  drag.current=null;
  if(current.frame!==null)cancelAnimationFrame(current.frame);
  if(current.source.hasPointerCapture(current.pointerId))current.source.releasePointerCapture(current.pointerId);
  setDragged(null);setOver(false);
 },[]);
 useEffect(()=>{
  function cancelOnEscape(event:KeyboardEvent){if(event.key==='Escape'&&drag.current){event.preventDefault();stopDrag();}}
  window.addEventListener('keydown',cancelOnEscape);
  window.addEventListener('blur',stopDrag);
  return ()=>{
   window.removeEventListener('keydown',cancelOnEscape);
   window.removeEventListener('blur',stopDrag);
   stopDrag();
  };
 },[stopDrag]);

 async function prioritize(task:Row){
  if(!canAddPriority||savingPriority.current||prioritizedTasks.has(task.id))return;
  stopDrag();
  savingPriority.current=true;
  setSaving(true);setError('');setNotice('');
  try{
   await onPrioritizeTask(task);
   setNotice(task.title+' agregada a prioridades del equipo.');
  }catch(e){setError(e instanceof Error?e.message:'No se pudo agregar la prioridad.');}
  finally{savingPriority.current=false;setSaving(false);}
 }

 function overPriorities({x,y}:Point){
  const target=document.elementFromPoint(x,y);
  return !!target&&!!dropZone.current?.contains(target);
 }

 function dragFrame(){
  const current=drag.current;
  if(!current)return;
  if(!current.source.isConnected){stopDrag();return;}
  const {x,y}=current.position,height=window.innerHeight,edge=Math.min(88,height/4);
  if(y<edge)window.scrollBy(0,-Math.min(20,Math.ceil((edge-y)/4)));
  if(y>height-edge)window.scrollBy(0,Math.min(20,Math.ceil((y-height+edge)/4)));
  const over=overPriorities(current.position);
  if(over!==current.over){current.over=over;setOver(over);}
  const ghost=preview.current;
  if(ghost){
   const left=Math.max(8,Math.min(x+14,window.innerWidth-ghost.offsetWidth-8));
   const top=Math.max(8,Math.min(y+14,height-ghost.offsetHeight-8));
   ghost.style.transform=`translate3d(${left}px,${top}px,0)`;
   ghost.style.visibility='visible';
  }
  current.frame=requestAnimationFrame(dragFrame);
 }

 function beginDrag(event:PointerEvent<HTMLSpanElement>,task:Row){
  if(drag.current||savingPriority.current||!event.isPrimary||event.button!==0)return;
  event.preventDefault();
  const source=event.currentTarget,start={x:event.clientX,y:event.clientY};
  source.setPointerCapture(event.pointerId);
  drag.current={task,source,pointerId:event.pointerId,start,position:start,frame:null,over:false};
 }

 function trackDrag(event:PointerEvent<HTMLDivElement>){
  const current=drag.current;
  if(!current||current.pointerId!==event.pointerId)return;
  current.position={x:event.clientX,y:event.clientY};
  if(current.frame!==null||Math.hypot(event.clientX-current.start.x,event.clientY-current.start.y)<5)return;
  setDragged(current.task);setError('');
  current.frame=requestAnimationFrame(dragFrame);
 }

 function finishDrag(event:PointerEvent<HTMLDivElement>){
  const current=drag.current;
  if(!current||current.pointerId!==event.pointerId)return;
  const dropped=current.frame!==null&&overPriorities({x:event.clientX,y:event.clientY});
  stopDrag();
  if(dropped)void prioritize(current.task);
 }

 function cancelDrag(event:PointerEvent<HTMLDivElement>){
  if(drag.current?.pointerId===event.pointerId)stopDrag();
 }

 function name(id:string,work:MeetingWork){return (snapshot?.members??work.members??d.members).find((member:Row)=>member.id===id)?.name??'Integrante';}
 function row(item:ReturnType<typeof meetingWorkRows>[number],work:MeetingWork,reviewing:boolean){
  const {task,commitment:c,ownerId}=item,liveTask=task&&d.tasks.find(row=>row.id===task.id),liveCommitment=c&&d.commitments.find(row=>row.id===c.id);
  const status=c?.outcome||task?.status||'Sin resultado registrado';
  const outcome=reviewing&&finalReview?reviewOutcome(task,c,meeting.weekId):null;
  const label=outcome?.label??status,done=outcome?.done??['Cumplido','Terminada'].includes(status),missed=outcome?!outcome.done:status==='No cumplido';
  const outcomeTone=outcome?.late?'late':done?'done':missed?'missed':'pending',OutcomeIcon=done?Check:missed?X:c?.outcome?Minus:Clock;
  const canResult=reviewing&&!closed&&!work.closed&&liveCommitment&&(coordinator||ownerId===actorId);
  const prioritized=!reviewing&&!!task&&prioritizedTasks.has(task.id);
  const canPrioritize=!reviewing&&canAddPriority&&liveTask&&!liveTask.archived&&!['Terminada','Cancelada'].includes(liveTask.status)&&!prioritized;
  const project=work.projects?.find(row=>row.id===task?.projectId),areaIds=[...(project?.areaIds??[]),...(project?.areaId?[project.areaId]:[])],areaKeys=[...new Set<string>([...areaIds.map(managementAreaKey),...(project?.areaKeys??[])])];
  const areas=areaKeys.map(key=>({key,name:work.areas?.find(area=>managementAreaKey(area.id)===key)?.name??projectAreaLabels[key]})).filter(area=>area.name);
  return <article className={'meeting-review-row'+(!reviewing&&dragged?.id===task?.id?' is-priority-dragging':'')} key={ownerId+':'+(task?.id??c?.id)}>
   <div className="meeting-task-main">
    {canPrioritize&&<span className="meeting-priority-grip" data-priority-drag aria-hidden="true" onPointerDown={event=>beginDrag(event,liveTask)}><GripVertical size={15}/></span>}
    <button className="text-button meeting-task-title" disabled={!liveTask&&!liveCommitment} onClick={()=>task&&liveTask?onOpen('tasks',task.id):c&&onOpen('commitments',c.id)}>{task?.title??c?.result??'Tarea no disponible'}</button>
   </div>
   <div className="meeting-task-status">
    <span className={'meeting-outcome '+outcomeTone}><OutcomeIcon size={12} aria-hidden="true"/>{label}</span>
    {canPrioritize&&<button type="button" className="icon meeting-priority-task-button" disabled={saving} aria-label={'Agregar a prioridades del equipo: '+liveTask.title} title="Agregar a prioridades del equipo" onClick={()=>void prioritize(liveTask)}><Flag size={15}/></button>}
    {prioritized&&<span className="meeting-task-prioritized" role="img" aria-label="Prioridad del equipo" title="Prioridad del equipo"><Flag size={15} fill="currentColor" aria-hidden="true"/></span>}
   </div>
   <div className="meeting-task-meta">
    {project&&<span>{project.title}</span>}{areas.map(area=><AreaBadge key={area.key} area={area.key} label={area.name}/>)}
    {!person&&<span className="person"><Avatar member={(snapshot?.members??work.members??d.members).find((member:Row)=>member.id===ownerId)} small/>{name(ownerId,work)}</span>}
    {canResult&&<button className="text-button meeting-result-action" onClick={()=>onOutcome(liveCommitment)}>Registrar resultado</button>}
   </div>
   {c?.result&&c.result!==task?.title&&task&&<p className="meeting-task-note">{c.result}</p>}
   {c?.outcomeNote&&<p className="meeting-task-note">{c.outcomeNote}</p>}
  </article>;
 }
 return <div className="meeting-workspace" onPointerMove={trackDrag} onPointerUp={finishDrag} onPointerCancel={cancelDrag} onLostPointerCapture={cancelDrag}>
  {dragged&&<div ref={preview} className="weekly-drag-preview" aria-hidden="true"><GripVertical size={16}/><span>{dragged.title}</span></div>}
  <section className="meeting-review" aria-label="Semana revisada"><div className="meeting-column-heading"><h2>{reviewTitle}</h2><p>{rangeLabel(meeting.weekId)}</p></div><div className="meeting-review-rows">{previous.length?previous.map(item=>row(item,review,true)):<p className="desk-empty-copy">Sin tareas registradas para el período.</p>}</div>{person&&<button className="text-button desk-section-link" onClick={()=>onWeek(meeting.weekId)}>Ver {reviewTitle.toLowerCase()} <ArrowRight size={14}/></button>}</section>
 <section className="meeting-planning" aria-label="Planificación semanal"><div className="meeting-column-heading"><h2>{planningTitle}</h2><p>{rangeLabel(meeting.planningWeekId)}</p></div>
 <section ref={dropZone} className={'meeting-team-priorities'+(dragged?' is-priority-target':'')+(over?' is-priority-over':'')} aria-label="Prioridades del equipo" aria-busy={saving}>
  <div className="meeting-priority-heading"><h3>Prioridades del equipo</h3><Flag size={17}/></div>
  {priorities.length?<ol className="meeting-priority-list">{priorities.map(priority=>{
   const liveTask=priority.taskId&&d.tasks.find(task=>task.id===priority.taskId),title=!frozen&&liveTask?liveTask.title:priority.text;
   const editable=priority.taskId?canAddPriority:coordinator&&scheduled&&!closed;
   return <li key={priority.id}>
    {liveTask?<button type="button" className="text-button meeting-priority-link" onClick={()=>onOpen('tasks',liveTask.id)}>{title}</button>:<p>{title}</p>}
    {editable&&<div className="meeting-priority-actions">
     {!priority.taskId&&<button className="icon" aria-label={'Editar prioridad '+title} onClick={()=>onPriority(priority)}><Pencil size={14}/></button>}
     <button className="icon" aria-label={'Eliminar prioridad '+title} onClick={()=>onPriority(priority,true)}><Trash2 size={14}/></button>
    </div>}
   </li>;
  })}</ol>:<p className="desk-empty-copy">{canAddPriority?'Arrastrá tareas acá para hacerlas prioritarias.':'Todavía no hay prioridades del equipo para este período.'}</p>}
  {coordinator&&scheduled&&!closed&&<button className="btn small-btn" onClick={()=>onPriority()}><Plus size={14}/>Agregar prioridad del equipo</button>}
  {error&&<p className="form-error" role="alert">{error}</p>}
  <span className="sr-only" role="status">{notice}</span>
 </section>
 <section className="meeting-my-priorities" aria-label="Tareas planificadas"><div className="meeting-priority-heading"><h3>Tareas</h3><span className="desk-count">{upcoming.length}</span></div>{upcoming.length?<div className="meeting-planning-rows">{upcoming.map(item=>row(item,planning,false))}</div>:<p className="desk-empty-copy">Sin tareas planificadas.</p>}{person&&(own||coordinator)&&!closed&&!planning.closed&&<button className="btn small-btn" onClick={onPlan}><Plus size={14}/>{own?'Planificar mi prioridad':'Planificar tarea'}</button>}{person&&<button className="text-button desk-section-link" onClick={()=>onWeek(meeting.planningWeekId)}>Ver {planningTitle.toLowerCase()} <ArrowRight size={14}/></button>}</section></section></div>;
}
