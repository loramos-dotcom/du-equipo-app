import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import SecretSanta from '../../src/SecretSanta';
import '../../src/styles.css';
import '../../src/brand.css';
function Harness(){
 const [owner,setOwner]=useState('fixture-owner-one'),[enabled,setEnabled]=useState(true),[visible,setVisible]=useState(true),[signed,setSigned]=useState(true);
 Object.assign(window,{secretSantaHarness:{owner:(value:string)=>setOwner(value),enabled:(value:boolean)=>setEnabled(value),visible:(value:boolean)=>setVisible(value),logout:()=>setSigned(false)}});
 return <main style={{padding:24,minHeight:900}}><h1>Panel de prueba</h1><button type="button">Acción de prueba</button>{signed&&<SecretSanta key={owner} actorId={owner} enabled={enabled} visible={visible} onUnauthorized={()=>{(window as any).unauthorizedCount=((window as any).unauthorizedCount??0)+1;setSigned(false);}}/>}</main>;
}
createRoot(document.getElementById('root')!).render(<React.StrictMode><Harness/></React.StrictMode>);
