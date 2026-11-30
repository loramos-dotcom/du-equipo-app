import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import AssistantPanel from '../../src/AssistantPanel';
import '../../src/styles.css';
import '../../src/brand.css';
function Harness(){
 const [owner,setOwner]=useState('fixture-one'),[open,setOpen]=useState(false),[signed,setSigned]=useState(true);
 Object.assign(window,{harness:{show:()=>setOpen(true),owner:(id:string)=>setOwner(id),logout:()=>setSigned(false)}});
 return <><button className="assistant-launcher" onClick={()=>setOpen(true)}>Abrir Asistente DU</button>{signed&&<AssistantPanel key={'fixture:'+owner} open={open} actorId={owner} onClose={()=>setOpen(false)} onOpen={ref=>{(window as any).openedReference=ref;}} onRefresh={async()=>{(window as any).refreshCount=((window as any).refreshCount??0)+1;}} onUnauthorized={()=>setSigned(false)}/>}</>;
}
createRoot(document.getElementById('root')!).render(<React.StrictMode><Harness/></React.StrictMode>);
