import {useCallback,useEffect,useId,useRef,useState} from 'react';
import type {KeyboardEvent} from 'react';
import {ArrowUp,ArrowUpRight,CalendarDays,Check,Clock,FolderKanban,History,ListTodo,LoaderCircle,MessagesSquare,Mic,Square,Trash2,X} from 'lucide-react';
import type {AssistantMessage,AssistantOperation,AssistantPreview,AssistantReference,AssistantSession,AssistantStatus} from '../shared/assistant';
import {collections} from '../shared/model';
import {RichText} from './gestion/components/RichText';
import {useDialogBackdrop} from './useDialogBackdrop';
import './assistant.css';

type Props={open:boolean;actorId:string;onClose:()=>void;onOpen:(reference:AssistantReference)=>void;onRefresh:()=>Promise<void>;onUnauthorized:()=>void};
type Busy='loading'|'message'|'confirm'|'cancel'|'reset'|'transcribe'|null;
type AudioState='idle'|'requesting'|'recording'|'stopping';
type Recording={recorder:MediaRecorder;stream:MediaStream;chunks:Blob[];bytes:number;cancelled:boolean;started:number;timer:ReturnType<typeof setTimeout>|null};
const emptySession=():AssistantSession=>({messages:[],operations:[],pending:null});
const disabledMessage='El asistente todavía no está habilitado. Coordinación debe configurar OpenAI.';
const audioLimit=900000;
const operationLabels:Record<AssistantOperation['kind'],string>={query:'Consulta',proposed:'Cambio propuesto',confirmed:'Cambio confirmado',cancelled:'Cambio cancelado',failed:'No completado',transcription:'Audio transcrito'};
const statusLabels:Record<AssistantOperation['status'],string>={completed:'Completado',pending:'Pendiente',failed:'No completado',cancelled:'Cancelado'};
const suggestions=[
 {title:'Mi agenda',message:'¿Qué tengo mañana?',icon:CalendarDays,tone:'agenda'},
 {title:'Mis tareas',message:'¿Qué tareas tengo pendientes?',icon:ListTodo,tone:'tasks'},
 {title:'Proyectos',message:'Buscá un proyecto por nombre',icon:FolderKanban,tone:'projects'}
];
class AssistantError extends Error{status:number;constructor(status:number){super(status===401?'Tu sesión terminó. Volvé a ingresar.':status===403?'No tenés permiso para realizar esta operación.':status===409?'La propuesta cambió o venció. Volvé a pedir el cambio.':status===413?'El audio es demasiado grande. Grabá un mensaje más breve.':status===429?'El asistente está ocupado. Esperá un momento y volvé a intentar.':'No pudimos completar la operación. Podés volver a intentar.');this.status=status;}}
const aborted=(error:unknown)=>error instanceof Error&&error.name==='AbortError';
const timeLabel=(value:string)=>Number.isFinite(Date.parse(value))?new Intl.DateTimeFormat('es-AR',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',timeZone:'America/Argentina/Buenos_Aires'}).format(new Date(value)):'';
function validReferences(value:unknown):AssistantReference[]{return Array.isArray(value)?value.filter(reference=>reference&&collections.includes(reference.entity)&&typeof reference.id==='string'&&typeof reference.label==='string'):[];}

export default function AssistantPanel({open,actorId,onClose,onOpen,onRefresh,onUnauthorized}:Props){
 const titleId=useId(),inputId=useId(),dialog=useRef<HTMLDialogElement>(null),scroll=useRef<HTMLDivElement>(null),input=useRef<HTMLTextAreaElement>(null);
 const [status,setStatus]=useState<AssistantStatus|null>(null),[session,setSession]=useState<AssistantSession>(emptySession),[draft,setDraft]=useState(''),[section,setSection]=useState<'chat'|'activity'>('chat'),[busy,setBusy]=useState<Busy>(null),[audio,setAudio]=useState<AudioState>('idle'),[clock,setClock]=useState(Date.now()),[error,setError]=useState(''),[notice,setNotice]=useState(''),[pendingText,setPendingText]=useState(''),[sensitiveChecked,setSensitiveChecked]=useState(false);
 const mounted=useRef(false),isOpen=useRef(open),busyRef=useRef<Busy>(null),requests=useRef(new Set<AbortController>()),recording=useRef<Recording|null>(null),audioGeneration=useRef(0),lastSend=useRef<{id:string;text:string}|null>(null);
 const callbacks=useRef({onClose,onOpen,onRefresh,onUnauthorized});callbacks.current={onClose,onOpen,onRefresh,onUnauthorized};isOpen.current=open;
 const canUpdate=()=>mounted.current&&isOpen.current;
 const changeBusy=(value:Busy)=>{busyRef.current=value;if(mounted.current)setBusy(value);};
 const abortRequests=()=>{for(const controller of requests.current)controller.abort();requests.current.clear();};
 function stopRecording(cancel=false){
  if(cancel)audioGeneration.current++;
  const active=recording.current;
  if(!active){if(cancel&&mounted.current)setAudio('idle');return;}
  if(active.timer)clearTimeout(active.timer);active.timer=null;active.cancelled=cancel;
  if(cancel){active.recorder.ondataavailable=null;active.recorder.onstop=null;active.recorder.onerror=null;active.chunks=[];recording.current=null;}
  try{if(active.recorder.state!=='inactive')active.recorder.stop();}catch{/* The browser may already have stopped the stream. */}
  for(const track of active.stream.getTracks())track.stop();
  if(mounted.current)setAudio(cancel?'idle':'stopping');
 }
 const request=useCallback(async(path:string,body?:unknown,audioBody?:Blob)=>{
  const controller=new AbortController();requests.current.add(controller);
  try{
   const response=await fetch('/api/assistant'+path,{method:body===undefined&&!audioBody?'GET':'POST',headers:{'x-du-assistant-owner':actorId,...(audioBody?{'content-type':audioBody.type}:{...(body!==undefined?{'content-type':'application/json'}:{})})},credentials:'same-origin',cache:'no-store',signal:controller.signal,...(audioBody?{body:audioBody}:body!==undefined?{body:JSON.stringify(body)}:{})});
   if(!mounted.current||!isOpen.current||controller.signal.aborted)throw new DOMException('Cancelled','AbortError');
   if(response.status===401){callbacks.current.onUnauthorized();throw new AssistantError(401);}
   if(!response.ok)throw new AssistantError(response.status);
   return await response.json();
  }finally{requests.current.delete(controller);}
 },[actorId]);
 function applySession(value:any){
  const next=value?.session??value;
  if(!next||!Array.isArray(next.messages)||!Array.isArray(next.operations)||!('pending' in next))throw new AssistantError(503);
  if(!canUpdate())return;
  setSession({messages:next.messages,operations:next.operations,pending:next.pending});
 }
 async function loadSession(){
  const value=await request('');if(!canUpdate())return;
  const availability=value?.status??value;
  if(typeof availability.enabled!=='boolean'||typeof availability.audioEnabled!=='boolean')throw new AssistantError(503);
  setStatus(availability);applySession(value);
 }
 async function refresh(){
  if(busyRef.current)return;changeBusy('loading');setError('');
  try{await loadSession();}catch(error){if(canUpdate()&&!aborted(error))setError(error instanceof AssistantError?error.message:'No pudimos consultar el asistente. Volvé a intentar.');}finally{if(canUpdate())changeBusy(null);}
 }
 function close(){if(busyRef.current==='confirm')return;abortRequests();stopRecording(true);callbacks.current.onClose();}
 useDialogBackdrop(dialog,close,open&&busy!=='confirm');
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;abortRequests();stopRecording(true);};},[]);
 useEffect(()=>{
  const element=dialog.current;if(!element)return;
  if(!open){abortRequests();stopRecording(true);busyRef.current=null;setBusy(null);setPendingText('');element.close();return;}
  const previous=document.activeElement as HTMLElement;setError('');setNotice('');changeBusy('loading');element.showModal();
  void loadSession().catch(error=>{if(canUpdate()&&!aborted(error))setError(error instanceof AssistantError?error.message:'No pudimos consultar el asistente. Volvé a intentar.');}).finally(()=>{if(canUpdate()){changeBusy(null);input.current?.focus();}});
  return()=>{abortRequests();stopRecording(true);element.close();if(previous?.isConnected)previous.focus();};
 },[open,request]);
 useEffect(()=>{setSensitiveChecked(false);setClock(Date.now());},[session.pending?.id]);
 useEffect(()=>{if(!open||audio!=='recording'&&!session.pending)return;const timer=setInterval(()=>setClock(Date.now()),1000);return()=>clearInterval(timer);},[open,audio,session.pending?.id]);
 useEffect(()=>{if(open&&section==='chat')scroll.current?.scrollTo({top:session.messages.length||pendingText||session.pending?scroll.current.scrollHeight:0,behavior:'instant'});},[open,section,session.messages.length,session.pending?.id,pendingText,busy]);

 async function applyReply(value:any){
  applySession(value);
  if(value.changed===true&&value.sharedChanged===true&&canUpdate())window.dispatchEvent(new Event('du-management-changed'));
  if(value.changed&&canUpdate())try{await callbacks.current.onRefresh();}catch{if(canUpdate())setNotice('El cambio se guardó. Actualizá la pantalla para ver la última información.');return false;}
  return true;
 }
 async function send(){
  const submittedDraft=draft,message=submittedDraft.trim();if(!message||!status?.enabled||session.pending||busyRef.current||audio!=='idle')return;
  const id=lastSend.current?.text===message?lastSend.current.id:crypto.randomUUID();lastSend.current={id,text:message};changeBusy('message');setError('');setNotice('');setPendingText(message);setDraft('');setSection('chat');
  try{const reply=await request('/message',{id,message});if(!canUpdate())return;setPendingText('');await applyReply(reply);lastSend.current=null;}
  catch(error){if(canUpdate()&&!aborted(error)){setDraft(value=>value||submittedDraft);if(error instanceof AssistantError){lastSend.current=null;if(error.status===409)try{await loadSession();}catch{/* Keep the known response and the current preview available to cancel. */}}if(canUpdate())setError(error instanceof AssistantError?error.message:'No pudimos confirmar la respuesta. Conservamos tu mensaje para que puedas reintentar.');}}
  finally{if(canUpdate()){setPendingText('');changeBusy(null);input.current?.focus();}}
 }
 async function proposalAction(action:'confirm'|'cancel'){
  const proposal=session.pending;if(!proposal||busyRef.current||audio!=='idle'||action==='confirm'&&(!status?.enabled||expired||proposal.sensitive&&!sensitiveChecked))return;
  changeBusy(action);setError('');setNotice('');
  try{const reply=await request('/'+action,{proposalId:proposal.id});if(!canUpdate())return;const refreshed=await applyReply(reply);if(refreshed)setNotice(action==='confirm'?'Cambios confirmados.':'Propuesta cancelada.');}
  catch(error){
   if(canUpdate()&&!aborted(error)){
    if(error instanceof AssistantError&&error.status===409)try{await loadSession();}catch{/* The existing proposal remains available to cancel. */}
    if(canUpdate())setError(error instanceof AssistantError?error.message:action==='confirm'?'No pudimos confirmar el resultado. Actualizá la conversación y revisá la actividad antes de volver a aplicar cambios.':'No pudimos cancelar la propuesta. Volvé a intentar.');
   }
  }finally{if(canUpdate())changeBusy(null);}
 }
 async function reset(){
  if(busyRef.current||audio!=='idle')return;changeBusy('reset');setError('');setNotice('');
  try{const value=await request('/reset',{});if(!canUpdate())return;applySession(value);setDraft('');lastSend.current=null;setSection('chat');setNotice('Conversación nueva. Tu actividad y el historial de los registros se conservan.');}
  catch(error){if(canUpdate()&&!aborted(error))setError(error instanceof AssistantError?error.message:'No pudimos iniciar una conversación nueva.');}
  finally{if(canUpdate()){changeBusy(null);input.current?.focus();}}
 }
 async function transcribe(blob:Blob){
  if(!canUpdate()||busyRef.current)return;
  if(!blob.size||blob.size>audioLimit){setError(blob.size?'El audio es demasiado grande. Grabá un mensaje más breve.':'No se registró audio. Podés volver a grabar o escribir.');return;}
  changeBusy('transcribe');setError('');setNotice('');
  try{
   const value=await request('/transcribe',undefined,blob);if(!canUpdate())return;
   if(typeof value.text!=='string'||!value.text.trim())throw new Error('Empty transcription');
   setDraft(previous=>previous?previous+(previous.endsWith('\n')?'':'\n')+value.text.trim():value.text.trim());setNotice('Audio transcrito. Revisá y editá el mensaje antes de enviarlo.');
  }catch(error){if(canUpdate()&&!aborted(error))setError(error instanceof AssistantError?error.message:'No pudimos transcribir el audio. Podés volver a grabar o escribir.');}
  finally{if(canUpdate()){changeBusy(null);input.current?.focus();}}
 }
 async function startRecording(){
  if(!status?.enabled||!status.audioEnabled||busyRef.current||audio!=='idle')return;
  if(!navigator.mediaDevices?.getUserMedia||typeof MediaRecorder==='undefined'){setError('La grabación no está disponible en este navegador. Podés escribir tu mensaje.');return;}
  const generation=++audioGeneration.current;setAudio('requesting');setError('');setNotice('');let stream:MediaStream|undefined;
  try{
   stream=await navigator.mediaDevices.getUserMedia({audio:true});
   if(!canUpdate()||generation!==audioGeneration.current){stream.getTracks().forEach(track=>track.stop());return;}
   const mime=['audio/webm;codecs=opus','audio/webm','audio/mp4','audio/ogg;codecs=opus'].find(type=>MediaRecorder.isTypeSupported(type));
   const recorder=new MediaRecorder(stream,mime?{mimeType:mime}:undefined),active:Recording={recorder,stream,chunks:[],bytes:0,cancelled:false,started:Date.now(),timer:null};recording.current=active;
   recorder.ondataavailable=event=>{if(active.cancelled||generation!==audioGeneration.current)return;if(event.data.size){active.bytes+=event.data.size;if(active.bytes>audioLimit){stopRecording(true);if(canUpdate())setError('El audio alcanzó el tamaño permitido. Grabá un mensaje más breve.');return;}active.chunks.push(event.data);}};
   recorder.onerror=()=>{stopRecording(true);if(canUpdate())setError('Se interrumpió la grabación. Podés volver a grabar o escribir.');};
   recorder.onstop=()=>{
    if(active.timer)clearTimeout(active.timer);active.stream.getTracks().forEach(track=>track.stop());if(recording.current===active)recording.current=null;
    if(active.cancelled||!canUpdate()||generation!==audioGeneration.current){active.chunks=[];return;}
    const type=(recorder.mimeType||mime||'audio/webm').split(';')[0],blob=new Blob(active.chunks,{type});active.chunks=[];setAudio('idle');void transcribe(blob);
   };
   recorder.start(500);setClock(Date.now());setAudio('recording');active.timer=setTimeout(()=>{if(recording.current===active)stopRecording();},60000);
  }catch(error){stream?.getTracks().forEach(track=>track.stop());if(canUpdate()&&generation===audioGeneration.current){recording.current=null;setAudio('idle');setError(error instanceof DOMException&&error.name==='NotAllowedError'?'No se autorizó el micrófono. Podés escribir o volver a habilitarlo en el navegador.':'No pudimos iniciar la grabación. Podés escribir tu mensaje.');}}
 }
 function openReference(reference:AssistantReference){if(busyRef.current==='confirm')return;dialog.current?.close();abortRequests();stopRecording(true);callbacks.current.onClose();callbacks.current.onOpen(reference);}
 function trapFocus(event:KeyboardEvent<HTMLDialogElement>){
  if(event.key!=='Tab')return;
  const elements=Array.from(dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled),textarea:not(:disabled),input:not(:disabled),select:not(:disabled),a[href],[tabindex]:not([tabindex="-1"])')??[]).filter(element=>element.getClientRects().length>0),first=elements[0],last=elements.at(-1);
  if(!first){event.preventDefault();dialog.current?.focus();return;}
  if(event.shiftKey&&(document.activeElement===first||!dialog.current?.contains(document.activeElement))){event.preventDefault();last?.focus();}
  else if(!event.shiftKey&&(document.activeElement===last||!dialog.current?.contains(document.activeElement))){event.preventDefault();first.focus();}
 }
 function switchTab(event:KeyboardEvent<HTMLDivElement>){
  if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
  event.preventDefault();const next=event.key==='Home'?'chat':event.key==='End'?'activity':section==='chat'?'activity':'chat';setSection(next);document.getElementById(titleId+'-'+next)?.focus();
 }
 const pending=session.pending,expired=!!pending&&(!Number.isFinite(Date.parse(pending.expiresAt))||Date.parse(pending.expiresAt)<=clock),working=!!busy||audio!=='idle',seconds=recording.current?Math.min(60,Math.max(0,Math.floor((clock-recording.current.started)/1000))):0;
 const operations=[...session.operations].sort((a,b)=>b.at.localeCompare(a.at));
 const links=(items:AssistantReference[])=>validReferences(items).length>0&&<div className="assistant-record-links">{validReferences(items).map((reference,index)=><button type="button" disabled={busy==='confirm'} key={reference.entity+':'+reference.id+':'+index} onClick={()=>openReference(reference)}>{reference.label}<ArrowUpRight size={14}/></button>)}</div>;

 return <dialog ref={dialog} className="assistant-panel" aria-labelledby={titleId} onKeyDown={trapFocus} onCancel={event=>{event.preventDefault();close();}}>
  <header className="assistant-header"><div className="assistant-heading"><span className="assistant-symbol" aria-hidden="true"><img src="/brand/boti.png" width="52" height="52" alt=""/></span><div><h2 id={titleId}>Asistente DU</h2><p>Agenda, tareas y proyectos</p></div></div><button className="icon assistant-close" type="button" aria-label="Cerrar asistente" onClick={close} disabled={busy==='confirm'}><X size={20}/></button></header>
  <div className="assistant-tabs" role="tablist" aria-label="Asistente DU" onKeyDown={switchTab}><button type="button" role="tab" tabIndex={section==='chat'?0:-1} id={titleId+'-chat'} aria-controls={titleId+'-chat-panel'} aria-selected={section==='chat'} onClick={()=>setSection('chat')}><MessagesSquare size={15}/>Conversación</button><button type="button" role="tab" tabIndex={section==='activity'?0:-1} id={titleId+'-activity'} aria-controls={titleId+'-activity-panel'} aria-selected={section==='activity'} onClick={()=>setSection('activity')}><History size={15}/>Tu actividad</button></div>
  <div className="assistant-feedback">{error&&<div className="form-error" role="alert"><p>{error}</p><button type="button" className="text-button" onClick={()=>void refresh()} disabled={working}>Actualizar conversación</button></div>}{notice&&<p className="assistant-notice" role="status">{notice}</p>}{status&&!status.enabled&&<p className="assistant-unavailable" role="status">{disabledMessage}</p>}</div>
  <div ref={scroll} className="assistant-scroll" role="tabpanel" id={titleId+(section==='chat'?'-chat-panel':'-activity-panel')} aria-labelledby={titleId+(section==='chat'?'-chat':'-activity')} tabIndex={0}>
   {section==='chat'?<>
    {!session.messages.length&&!pendingText&&<div className="assistant-empty"><div className="assistant-welcome"><div className="assistant-welcome-portrait" aria-hidden="true"><img src="/brand/boti.png" width="96" height="96" alt=""/></div><h3>¿En qué te ayudo hoy?</h3><p>Consultá tus pendientes, buscá un proyecto o pedí registrar un cambio.</p></div><div className="assistant-examples">{suggestions.map(({title,message,icon:Icon,tone})=><button type="button" className={'assistant-example assistant-example--'+tone} key={title} disabled={!status?.enabled||working} onClick={()=>{setDraft(message);input.current?.focus();}}><span className="assistant-example-icon" aria-hidden="true"><Icon size={21}/></span><span className="assistant-example-copy"><strong>{title}</strong><span>{message}</span></span><ArrowUpRight className="assistant-example-arrow" size={16} aria-hidden="true"/></button>)}</div></div>}
    <div className="assistant-messages" role="log" aria-label="Mensajes de tu conversación" aria-live="polite" aria-relevant="additions">{session.messages.map(message=><ConversationMessage key={message.id} message={message}/>)}{pendingText&&<ConversationMessage message={{id:'sending',role:'user',text:pendingText,at:''}} sending/>}</div>
    {busy==='message'&&<p className="assistant-progress" role="status"><LoaderCircle size={15} className="spin"/>Consultando tu espacio de trabajo…</p>}
    {pending&&<ProposalPreview proposal={pending} expired={expired} busy={!!busy} checked={sensitiveChecked} onChecked={setSensitiveChecked} onConfirm={()=>void proposalAction('confirm')} onCancel={()=>void proposalAction('cancel')}/>}
   </>:<div className="assistant-operations"><div className="assistant-activity-intro"><h3>Tu actividad con el asistente</h3><p>Consultas, propuestas y cambios registrados en tu cuenta.</p></div>{operations.length?operations.map(operation=><article className="assistant-operation" key={operation.id}><div><span className="assistant-operation-kind">{operationLabels[operation.kind]??'Operación'}</span><span className={'badge '+(operation.status==='completed'?'green':operation.status==='failed'?'red':'muted')}>{statusLabels[operation.status]??'Registrado'}</span></div><p>{operation.summary}</p><time dateTime={operation.at}>{timeLabel(operation.at)}</time>{links(operation.references)}</article>):<p className="muted-text">Todavía no hay operaciones registradas.</p>}</div>}
  </div>
  <footer className="assistant-composer">
   {pending&&section==='chat'&&<p className="assistant-pending-note">Confirmá o cancelá la propuesta antes de enviar otro mensaje. Podés seguir escribiendo tu borrador.</p>}
   {section==='chat'&&<form onSubmit={event=>{event.preventDefault();void send();}}><label className="sr-only" htmlFor={inputId}>Mensaje para el asistente</label><textarea ref={input} id={inputId} value={draft} placeholder="Escribí qué necesitás…" rows={2} disabled={!status?.enabled||busy==='confirm'} onChange={event=>setDraft(event.target.value)} onKeyDown={event=>{if(event.key==='Enter'&&!event.shiftKey&&!event.nativeEvent.isComposing){event.preventDefault();void send();}}}/><div className="assistant-compose-actions"><div>{status?.audioEnabled&&<button type="button" className={'btn assistant-record '+(audio==='recording'?'is-recording':'')} aria-label={audio==='recording'?'Detener y transcribir audio':'Grabar mensaje de audio'} aria-pressed={audio==='recording'} disabled={!status.enabled||!!busy||audio==='requesting'||audio==='stopping'} onClick={()=>audio==='recording'?stopRecording():void startRecording()}>{audio==='recording'?<Square size={16}/>:<Mic size={18}/>}<span>{audio==='recording'?'Detener':audio==='requesting'?'Abriendo micrófono…':audio==='stopping'?'Preparando audio…':'Grabar'}</span>{audio==='recording'&&<span className="assistant-record-time" aria-hidden="true">{seconds}s</span>}</button>}{audio==='recording'&&<button type="button" className="text-button" onClick={()=>stopRecording(true)}>Descartar audio</button>}</div><button type="submit" className="btn primary assistant-send" disabled={!status?.enabled||working||!!pending||!draft.trim()}><span>Enviar</span>{busy==='message'?<LoaderCircle size={18} className="spin"/>:<ArrowUp size={19}/>}</button></div></form>}
   {busy==='transcribe'&&<p className="assistant-progress" role="status"><LoaderCircle size={15} className="spin"/>Transcribiendo. El texto aparecerá para que lo revises.</p>}
   {audio==='recording'&&<p className="assistant-recording-note" role="status">Grabando. Podés detenerlo antes de un minuto.</p>}
   <div className="assistant-footer-actions"><button type="button" className="text-button" onClick={()=>void reset()} disabled={working||!session.messages.length&&!session.pending}><Trash2 size={13}/>Nueva conversación</button><span>La actividad se conserva.</span></div>
  </footer>
 </dialog>;
}

function ConversationMessage({message,sending=false}:{message:AssistantMessage;sending?:boolean}){
 const fromUser=message.role==='user';
 return <article className={'assistant-message assistant-message--'+(fromUser?'user':'answer')}>
  {!fromUser&&<span className="assistant-message-avatar" aria-hidden="true"><img src="/brand/boti.png" width="30" height="30" alt=""/></span>}
  <div className="assistant-message-content"><div className="assistant-message-meta"><strong>{fromUser?'Vos':'Asistente DU'}</strong>{sending?<span>Enviando…</span>:<time dateTime={message.at}>{timeLabel(message.at)}</time>}</div><div className="assistant-message-text"><RichText value={message.text}/></div></div>
 </article>;
}

function ProposalPreview({proposal,expired,busy,checked,onChecked,onConfirm,onCancel}:{proposal:AssistantPreview;expired:boolean;busy:boolean;checked:boolean;onChecked:(checked:boolean)=>void;onConfirm:()=>void;onCancel:()=>void}){
 return <section className="assistant-preview" aria-label="Vista previa del cambio"><div className="assistant-preview-heading"><span className="assistant-preview-icon" aria-hidden="true"><Check size={17}/></span><div><span className="section-kicker">REVISÁ ANTES DE CONFIRMAR</span><h3>{proposal.title}</h3></div></div><dl className="assistant-changes">{proposal.changes.map((change,index)=><div key={change.label+index}><dt>{change.label}</dt><dd><span>Antes</span><p>{change.before||'Sin valor'}</p></dd><dd><span>Después</span><p>{change.after||'Sin valor'}</p></dd></div>)}</dl>{expired?<p className="assistant-preview-expired" role="status">Esta propuesta venció. Volvé a pedir el cambio.</p>:<p className="assistant-preview-expiry"><Clock size={12}/>Vigente hasta {timeLabel(proposal.expiresAt)}.</p>}{proposal.sensitive&&!expired&&<label className="assistant-review-check"><input type="checkbox" checked={checked} disabled={busy} onChange={event=>onChecked(event.target.checked)}/>Revisé los cambios y quiero aplicarlos.</label>}<div className="assistant-preview-actions"><button type="button" className="btn" onClick={onCancel} disabled={busy}>Cancelar propuesta</button><button type="button" className="btn primary" onClick={onConfirm} disabled={busy||expired||proposal.sensitive&&!checked}>{busy?<LoaderCircle size={15} className="spin"/>:<Check size={15}/>}Confirmar cambios</button></div></section>;
}
