import {formatDate} from '../shared/model.ts';

/** Keep the current question and a bounded amount of history, without changing the private transcript. */
export function assistantRecentInput(messages:{role:string;text:string}[],sameContext:boolean){
 const recent=sameContext?messages.slice(-10):messages.slice(-1),selected:typeof recent=[];let bytes=0;
 for(const entry of [...recent].reverse()){
  const size=new TextEncoder().encode(entry.text).length;
  if(selected.length&&bytes+size>16000)break;
  selected.unshift(entry);bytes+=size;
 }
 return selected.map(entry=>({role:entry.role,content:entry.text}));
}
const text=(value:unknown,max=180)=>typeof value==='string'?value.replace(/\s+/g,' ').trim().slice(0,max):'';
const warningLabels:Record<string,string>={
 CALENDAR_UNAVAILABLE:'No pude consultar la agenda compartida.',
 NO_SHARED_CALENDARS:'Todavía no hay calendarios seleccionados y compartidos.',
 PERSON_CALENDAR_NOT_CONNECTED:'La persona consultada no tiene un Calendar conectado; la cobertura puede ser parcial.',
 PERSON_HAS_NO_SELECTED_CALENDARS:'La persona consultada todavía no seleccionó calendarios para compartir.',
 CALENDAR_SYNC_FAILED:'Hay calendarios que no pudieron actualizarse; puede faltar información.',
 CALENDAR_CACHE_STALE:'La agenda compartida está desactualizada; puede faltar información reciente.',
 OUTSIDE_CALENDAR_CACHE_RANGE:'El período supera la cobertura disponible del calendario compartido.',
 PENDING_WORK_WITHOUT_DATE_NOT_INCLUDED:'Hay pendientes sin fecha que no aparecen en este período.',
 TABLERO_NATIVE_FOLLOWUPS_NOT_INCLUDED:'El resumen incluye referencias vinculadas al Tablero, pero no sus próximos pasos propios.'
};
/** Preserve source limitations even if a model omits them from its answer. */
export function assistantCoverageNotice(answer:string,reads:{name:string;output:any}[]){
 const warnings=[...new Set(reads.flatMap(read=>read.output&&!read.output.error&&Array.isArray(read.output.warnings)?read.output.warnings:[]))].filter((warning):warning is string=>typeof warning==='string'&&Object.hasOwn(warningLabels,warning));
 const notes=warnings.filter(warning=>!answer.includes(warningLabels[warning])).map(warning=>warningLabels[warning]).slice(0,4);
 return notes.length?answer+'\n\n'+notes.join(' '):answer;
}
/** Last resort if a provider ignores the final, tool-free turn. Only reviewed read-tool fields are rendered. */
export function assistantReadFallback(reads:{name:string;output:any}[]){
 const candidates=[...reads].reverse().filter(read=>read.output&&!read.output.error&&(Array.isArray(read.output.records)||typeof read.output.label==='string'));
 const choose=(values:typeof candidates)=>values.find(read=>typeof read.output.label==='string'||read.output.records?.length>0)??values[0];
 const overview=['get_agenda','get_work_summary'].map(name=>choose(candidates.filter(read=>read.name===name))).filter(Boolean);
 if(overview.length>1)return overview.map(read=>(read.name==='get_agenda'?'Agenda compartida':'Trabajo pendiente')+'\n'+renderRead(read.output,6)).join('\n\n');
 const usable=choose(candidates);
 if(!usable)return 'No pude verificar la información solicitada con las fuentes disponibles. Podés volver a consultar indicando el tema o el período; no hace falta elegir un registro.';
 return renderRead(usable.output,12);
}
function renderRead(output:any,limit:number){
 const records:Array<any>=Array.isArray(output.records)?output.records:[output],range=output.resolvedPeriod;
 const period=range&&/^\d{4}-\d{2}-\d{2}$/.test(range.fromDay)&&/^\d{4}-\d{2}-\d{2}$/.test(range.toDay)?' del '+formatDate(range.fromDay)+' al '+formatDate(range.toDay):'';
 const lines=records.slice(0,limit).map(record=>{
  const label=text(record.label);if(!label)return '';
  const rawDate=text(record.day??record.dueDate??record.date??record.dates?.[0]?.day,40),date=/^\d{4}-\d{2}-\d{2}(?:T|$)/.test(rawDate)?formatDate(rawDate):'',time=record.allDay?'Todo el día':text(record.time,16),status=text(record.status,60);
  return '• '+label+([date,time,status].filter(Boolean).length?' — '+[date,time,status].filter(Boolean).join(' · '):'');
 }).filter(Boolean);
 const warnings=Array.isArray(output.warnings)?output.warnings.map((warning:unknown)=>typeof warning==='string'&&Object.hasOwn(warningLabels,warning)?warningLabels[warning]:'Hay una limitación de cobertura en la fuente consultada.').slice(0,4):[];
 const total=typeof output.total==='number'&&Number.isFinite(output.total)?output.total:records.length;
 return [lines.length?'Encontré esta información'+period+':\n'+lines.join('\n'):'No encontré registros'+period+' en la información consultada.',...(total>lines.length&&lines.length?['Mostré '+lines.length+' de '+total+' resultados; hay más información para consultar.']:[]),...warnings].join('\n\n');
}
