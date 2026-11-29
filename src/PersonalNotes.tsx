import {useCallback,useEffect,useRef,useState} from 'react';
import {Check,Eye,NotebookPen,Pencil} from 'lucide-react';
import {personalNotesLimit} from '../shared/personal-notes';
import type {PersonalNote} from '../shared/personal-notes';
import {RichText,RichTextEditor} from './gestion/components/RichText';
import './personal-notes.css';

const endpoint='/api/personal-notes';

export default function PersonalNotes({visible,ownerId}:{visible:boolean;ownerId:string}){
 const [saved,setSaved]=useState<PersonalNote|null>(null);
 const [draft,setDraft]=useState('');
 const [error,setError]=useState('');
 const [conflict,setConflict]=useState<PersonalNote|null>(null);
 const [saving,setSaving]=useState(false);
 const [retryLoad,setRetryLoad]=useState(0);
 const [preview,setPreview]=useState(false);
 const inFlight=useRef(false);
 const dirty=saved!==null&&draft!==saved.text;

 useEffect(()=>{
  if(!visible||saved)return;
  const controller=new AbortController();
  async function load(){
   try{
    const response=await fetch(endpoint,{headers:{'x-du-notes-owner':ownerId},signal:controller.signal});
    if(!response.ok)throw Error();
    const note:PersonalNote=await response.json();
    if(controller.signal.aborted)return;
    setSaved(note);
    setDraft(note.text);
    setError('');
   }catch{
    if(!controller.signal.aborted)setError('No pudimos cargar tus notas.');
   }
  }
  void load();
  return ()=>controller.abort();
 },[visible,ownerId,saved,retryLoad]);

 const save=useCallback(async()=>{
  if(!saved||!dirty||inFlight.current||conflict||error)return;
  inFlight.current=true;
  setSaving(true);
  try{
   const response=await fetch(endpoint,{
    method:'POST',headers:{'content-type':'application/json','x-du-notes-owner':ownerId},keepalive:true,
    body:JSON.stringify({text:draft,version:saved.version})
   });
   const result=await response.json();
   if(response.status===409&&result.current){setConflict(result.current);return;}
   if(!response.ok)throw Error();
   setSaved(result);
  }catch{
   setError('Hay cambios pendientes de guardar.');
  }finally{
   inFlight.current=false;
   setSaving(false);
  }
 },[saved,dirty,draft,conflict,error,ownerId]);

 useEffect(()=>{
  if(!dirty||saving||error||conflict)return;
  const timer=window.setTimeout(()=>void save(),600);
  const flushWhenHidden=()=>{if(document.visibilityState==='hidden')void save();};
  document.addEventListener('visibilitychange',flushWhenHidden);
  return ()=>{
   window.clearTimeout(timer);
   document.removeEventListener('visibilitychange',flushWhenHidden);
  };
 },[dirty,saving,error,conflict,save]);

 useEffect(()=>{
  if(!dirty)return;
  const protectDraft=(event:BeforeUnloadEvent)=>event.preventDefault();
  const retryOnReconnect=()=>setError('');
  window.addEventListener('beforeunload',protectDraft);
  window.addEventListener('online',retryOnReconnect);
  return ()=>{
   window.removeEventListener('beforeunload',protectDraft);
   window.removeEventListener('online',retryOnReconnect);
  };
 },[dirty]);

 function edit(text:string){
  if(text.length>personalNotesLimit)return;
  setDraft(text);
  setError('');
 }
 function resolveConflict(keepDraft:boolean){
  if(!conflict)return;
  setSaved(conflict);
  if(!keepDraft)setDraft(conflict.text);
  setConflict(null);
 }

 if(!visible)return null;
 return <section className="personal-notes" aria-labelledby="personal-notes-title" onBlur={event=>{
  if(!event.currentTarget.contains(event.relatedTarget))void save();
 }}>
  <header className="personal-notes-header">
   <h2 id="personal-notes-title"><NotebookPen size={18} aria-hidden="true"/>Notas</h2>
   <div className="personal-notes-actions">
    {saved&&<span className="personal-notes-status" role="status">
     {saving?'Guardando…':dirty?'Por guardar':<><Check size={13} aria-hidden="true"/>{saved.version?'Guardado':'Autoguardado'}</>}
    </span>}
    {saved&&<button type="button" className="text-button personal-notes-preview-toggle" onClick={()=>setPreview(value=>!value)}>
     {preview?<><Pencil size={14} aria-hidden="true"/>Editar</>:<><Eye size={15} aria-hidden="true"/>Vista previa</>}
    </button>}
   </div>
  </header>
  {saved?preview?
   <div className="personal-notes-preview" aria-label="Vista previa de notas">{draft.trim()?<RichText value={draft}/>:<span>Todavía no hay notas.</span>}</div>:
   <RichTextEditor label="Notas personales" hideLabel value={draft} onChange={edit} maxLength={personalNotesLimit} placeholder="Escribí una nota rápida…"/>
   :!error&&<p className="personal-notes-status" role="status">Cargando tus notas…</p>}
  {error&&<div className="personal-notes-message" role="status">
   <span>{error}</span>
   <button type="button" className="text-button" onClick={()=>{setError('');if(!saved)setRetryLoad(value=>value+1);}}>Reintentar</button>
  </div>}
  {conflict&&<div className="personal-notes-message" role="status">
   <span>Tus notas se actualizaron en otra sesión.</span>
   <button type="button" className="text-button" onClick={()=>resolveConflict(true)}>Guardar mi edición</button>
   <button type="button" className="text-button" onClick={()=>resolveConflict(false)}>Usar la versión guardada</button>
  </div>}
 </section>;
}
