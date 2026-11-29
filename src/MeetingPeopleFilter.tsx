import {Users} from 'lucide-react';
import type {Row} from '../shared/model';
import Avatar from './Avatar';
import './meeting-people-filter.css';

type Props={members:Row[];selected:string;onChange:(memberId:string)=>void};

export default function MeetingPeopleFilter({members,selected,onChange}:Props){
 return <div className="meeting-people-filter" role="group" aria-label="Persona del equipo">
  <button type="button" aria-pressed={selected==='all'} aria-label="Todo el equipo" title="Todo el equipo" onClick={()=>onChange('all')}>
   <span className="meeting-all-people" aria-hidden="true"><Users size={17}/></span>
  </button>
  {members.map(member=>{
   const label=member.name+(member.active?'':' (inactiva)');
   return <button type="button" key={member.id} aria-pressed={selected===member.id} aria-label={label} title={label} onClick={()=>onChange(member.id)}>
    <span aria-hidden="true"><Avatar member={member}/></span>
   </button>;
  })}
 </div>;
}
