import {useEffect,useId,useRef,useState} from 'react';
import type {CSSProperties,KeyboardEvent} from 'react';
import {LockKeyhole,X} from 'lucide-react';
import {useDialogBackdrop} from './useDialogBackdrop';
import './secret-santa.css';

export type SecretSantaProps={actorId:string;enabled:boolean;visible:boolean;onUnauthorized:()=>void};
type Draw={name:string;drawId:string;seen:boolean};
type OwnDraw=Draw&{owner:string};
type Reveal={owner:string;drawId:string};
type Piece={id:number;style:CSSProperties};
const colors=['#ffce5b','#f48cb5','#a084e8','#70b6a4','#ff9f65'];
function confetti():Piece[]{return Array.from({length:180},(_,id)=>({id,style:{'--santa-x':Math.random()*100+'%','--santa-size':5+Math.random()*6+'px','--santa-color':colors[id%colors.length],'--santa-duration':1.9+Math.random()*.7+'s','--santa-delay':Math.random()*.6+'s','--santa-drift':-70+Math.random()*140+'px','--santa-turn':-400+Math.random()*800+'deg'} as CSSProperties}));}

export default function SecretSanta({actorId,enabled,visible,onUnauthorized}:SecretSantaProps){
 const titleId=useId(),dialog=useRef<HTMLDialogElement>(null),showButton=useRef<HTMLButtonElement>(null),doneButton=useRef<HTMLButtonElement>(null);
 const [draw,setDraw]=useState<OwnDraw|null>(null),[reveal,setReveal]=useState<Reveal|null>(null),[pieces,setPieces]=useState<Piece[]>([]),[loading,setLoading]=useState(false),[saving,setSaving]=useState(false),[error,setError]=useState(''),[retry,setRetry]=useState(0);
 const epoch=useRef(0),controllers=useRef(new Set<AbortController>()),autoOpened=useRef(new Set<string>()),savingRef=useRef(false),unauthorized=useRef(onUnauthorized);unauthorized.current=onUnauthorized;
 const ownDraw=enabled&&draw?.owner===actorId?draw:null,open=!!ownDraw&&reveal?.owner===actorId&&reveal.drawId===ownDraw.drawId;
 const identity=ownDraw?actorId+':'+ownDraw.drawId:'';
 function cancelRequests(){for(const controller of controllers.current)controller.abort();controllers.current.clear();}
 function close(){setReveal(null);setPieces([]);}
 useDialogBackdrop(dialog,close,open);

 async function request(action:'mine'|'seen',owner:string,generation:number):Promise<Draw|null>{
  const controller=new AbortController();controllers.current.add(controller);
  try{
   const response=await fetch('/api/secret-santa',{method:'POST',headers:{'content-type':'application/json','x-du-secret-santa-owner':owner},body:JSON.stringify({action}),credentials:'same-origin',cache:'no-store',signal:controller.signal});
   if(controller.signal.aborted||epoch.current!==generation)throw new DOMException('Cancelled','AbortError');
   if(response.status===401){unauthorized.current();throw new DOMException('Cancelled','AbortError');}
   if(response.status===403){setDraw(null);setReveal(null);setPieces([]);setError('');return null;}
   if(response.status===204)return null;
   if(!response.ok)throw new Error('Secret Santa unavailable');
   const value=await response.json();
   if(controller.signal.aborted||epoch.current!==generation)throw new DOMException('Cancelled','AbortError');
   if(!value||typeof value.name!=='string'||!value.name.trim()||typeof value.drawId!=='string'||!value.drawId||typeof value.seen!=='boolean')throw new Error('Invalid private response');
   return{name:value.name,drawId:value.drawId,seen:value.seen};
  }finally{controllers.current.delete(controller);}
 }
 useEffect(()=>{
  const generation=++epoch.current;cancelRequests();autoOpened.current.clear();savingRef.current=false;setDraw(null);setReveal(null);setPieces([]);setError('');setSaving(false);setLoading(enabled);
  if(enabled&&actorId)void request('mine',actorId,generation).then(value=>{if(epoch.current===generation){setDraw(value?{...value,owner:actorId}:null);setLoading(false);}}).catch(error=>{if(epoch.current===generation&&error?.name!=='AbortError'){setLoading(false);setError('No pudimos cargar tu recordatorio. Podés volver a intentar.');}});
  return()=>{epoch.current++;cancelRequests();savingRef.current=false;dialog.current?.close();};
 },[actorId,enabled,retry]);

 // Wait for an existing form or detail dialog to close before the first reveal.
 useEffect(()=>{
  if(!ownDraw||ownDraw.seen||autoOpened.current.has(identity))return;
  const show=()=>{if(autoOpened.current.has(identity)||document.querySelector('dialog[open]'))return;autoOpened.current.add(identity);setReveal({owner:actorId,drawId:ownDraw.drawId});};
  show();const observer=new MutationObserver(show);observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['open']});return()=>observer.disconnect();
 },[identity,ownDraw?.seen,actorId]);
 useEffect(()=>{
  const element=dialog.current;if(!element)return;if(!open){element.close();return;}
  const previous=document.activeElement as HTMLElement|null;element.showModal();doneButton.current?.focus();
  return()=>{element.close();if(showButton.current?.isConnected)showButton.current.focus();else if(previous?.isConnected)previous.focus();};
 },[open,identity]);
 useEffect(()=>{
  setPieces([]);if(!open)return;
  const motion=window.matchMedia('(prefers-reduced-motion: reduce)');if(!motion.matches)setPieces(confetti());
  const timer=setTimeout(()=>setPieces([]),3400),reduce=()=>{if(motion.matches)setPieces([]);};motion.addEventListener('change',reduce);
  return()=>{clearTimeout(timer);motion.removeEventListener('change',reduce);};
 },[open,identity]);

 async function done(){
  if(!ownDraw||savingRef.current)return;
  const generation=epoch.current,owner=actorId;savingRef.current=true;setSaving(true);setError('');
  try{const value=await request('seen',owner,generation);if(epoch.current!==generation)return;setDraw(value?{...value,owner}:null);close();}
  catch(error){if(epoch.current===generation&&error instanceof Error&&error.name!=='AbortError')setError('No pudimos guardar tu recordatorio. Tu nombre sigue siendo el mismo. Volvé a intentar.');}
  finally{if(epoch.current===generation){savingRef.current=false;setSaving(false);}}
 }
 function show(){if(!ownDraw)return;autoOpened.current.add(identity);setError('');setReveal({owner:actorId,drawId:ownDraw.drawId});}
 function trapFocus(event:KeyboardEvent<HTMLDialogElement>){
  if(event.key!=='Tab')return;const buttons=Array.from(dialog.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')??[]),first=buttons[0],last=buttons.at(-1);
  if(!first){event.preventDefault();dialog.current?.focus();return;}
  if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}
 }
 if(!enabled)return null;
 return <>
  {visible&&ownDraw&&<section className="secret-santa-reminder" aria-label="Tu recordatorio de amigo invisible"><div><span className="secret-santa-kicker">AMIGO INVISIBLE</span><h2>Tu secreto sigue acá.</h2><p>El mismo nombre, solo para vos.</p></div><button ref={showButton} type="button" className="secret-santa-button" onClick={show}>Ver quién me tocó</button><p className="secret-santa-private"><LockKeyhole size={13} aria-hidden="true"/>Tu resultado queda privado en tu cuenta.</p></section>}
  {visible&&!ownDraw&&!loading&&error&&<section className="secret-santa-load-error" aria-label="Recordatorio de amigo invisible"><p role="status">{error}</p><button type="button" onClick={()=>setRetry(value=>value+1)}>Reintentar</button></section>}
  <dialog ref={dialog} className="secret-santa-dialog" aria-labelledby={titleId} onKeyDown={trapFocus} onCancel={event=>{event.preventDefault();close();}}>
   {open&&ownDraw&&<><div className="secret-santa-decoration" aria-hidden="true"/><div className="secret-santa-confetti" aria-hidden="true">{pieces.map(piece=><span className="secret-santa-piece" key={piece.id} style={piece.style}/>)}</div><button type="button" className="secret-santa-close" aria-label="Cerrar amigo invisible" onClick={close}><X size={19}/></button><header className="secret-santa-header"><strong id={titleId}>amigo invisible</strong></header><section className="secret-santa-reveal" aria-live="polite"><p className="secret-santa-intro">Y a vos te tocó…</p><h2 className="secret-santa-name">{ownDraw.name}</h2><span className="secret-santa-underline" aria-hidden="true"/><p className="secret-santa-secret">Shhh… este secreto es tuyo.</p>{error&&<p className="secret-santa-save-error" role="alert">{error}</p>}<button ref={doneButton} type="button" className="secret-santa-button" disabled={saving} onClick={()=>void done()}>{saving?'Guardando…':'¡Lo tengo!'}</button><p className="secret-santa-private"><LockKeyhole size={13} aria-hidden="true"/>Solo vos podés verlo en tu cuenta.</p></section></>}
  </dialog>
 </>;
}
