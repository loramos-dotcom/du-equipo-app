import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import AssistantPanel from '../../src/AssistantPanel';
import AssistantLauncher from '../../src/AssistantLauncher';
import '../../src/styles.css';
import '../../src/brand.css';
function Harness(){
 const [owner,setOwner]=useState('fixture-one'),[open,setOpen]=useState(false),[signed,setSigned]=useState(true);
 Object.assign(window,{harness:{show:()=>setOpen(true),owner:(id:string)=>setOwner(id),logout:()=>setSigned(false)}});
 return <><main style={{minHeight:1400,padding:24}}><h1>Panel de prueba</h1><p>Contenido ficticio para comprobar el acceso al asistente.</p><button type="button">Acción de prueba</button></main>{signed&&<><AssistantLauncher open={open} onClick={()=>setOpen(true)}/><AssistantPanel key={'fixture:'+owner} open={open} actorId={owner} onClose={()=>setOpen(false)} onOpen={ref=>{(window as any).openedReference=ref;}} onRefresh={async()=>{(window as any).refreshCount=((window as any).refreshCount??0)+1;}} onUnauthorized={()=>setSigned(false)}/></>}</>;
}
createRoot(document.getElementById('root')!).render(<React.StrictMode><Harness/></React.StrictMode>);
