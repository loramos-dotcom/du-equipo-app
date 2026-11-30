import './assistant.css';

export default function AssistantLauncher({open,onClick}:{open:boolean;onClick:()=>void}){
 return <button type="button" className="assistant-launcher" aria-label="Abrir Asistente DU" aria-haspopup="dialog" aria-expanded={open} onClick={onClick}>
  <span className="assistant-greeting">¿En qué puedo ayudarte?</span>
  <span className="assistant-avatar" aria-hidden="true">
   <img src="/brand/boti.png" width="56" height="56" alt=""/>
  </span>
 </button>;
}
