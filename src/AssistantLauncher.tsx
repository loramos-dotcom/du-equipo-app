import './assistant.css';

export default function AssistantLauncher({open,onClick}:{open:boolean;onClick:()=>void}){
 return <button type="button" className="assistant-launcher" aria-label="Abrir Asistente DU" aria-haspopup="dialog" aria-expanded={open} onClick={onClick}>
  <span className="assistant-greeting">¿En qué puedo ayudarte?</span>
  <span className="assistant-avatar" aria-hidden="true">
   <svg viewBox="0 0 64 64" width="56" height="56" fill="none" focusable="false">
    <path d="M10 4h24c17 0 27 12 27 28S49 61 32 61 5 50 5 35V9a5 5 0 0 1 5-5Z" fill="#74A8D7"/>
    <path d="M13 30c9-1 15-6 19-14 4 7 10 12 20 14v8c0 12-9 21-20 21s-19-9-19-21v-8Z" fill="white"/>
    <circle cx="24" cy="39" r="2.5" fill="#005D83"/>
    <circle cx="41" cy="39" r="2.5" fill="#005D83"/>
    <path d="M26 48c4 4 9 4 13 0" stroke="#005D83" strokeWidth="2.8" strokeLinecap="round"/>
   </svg>
  </span>
 </button>;
}
