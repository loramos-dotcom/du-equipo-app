import {test} from 'node:test';
import assert from 'node:assert/strict';
import {legacyInstitutionalState as institutionalState} from './helpers/legacy-team.ts';
import {execute} from '../shared/domain.ts';
import {api} from '../server/api.ts';
import {emptyTaskFilters,preferredMeeting,selectTasks,taskFilterLabels} from '../shared/views.ts';
import type {Command,Row} from '../shared/model.ts';

const now=new Date('2026-10-19T15:00:00Z'),today='2026-10-19';
function fixture(){let state=institutionalState('usability',{persona01:'persona01@example.edu',persona02:'persona02@example.edu',persona05:'persona05@example.edu'},'persona01@example.edu');const made=execute(state,'persona05',{id:'task',kind:'create',entity:'tasks',data:{title:'Preparar síntesis',ownerId:'persona05'}},now);state=made.state;return {state,taskId:made.result.id};}
const issue=(taskId:string)=>({title:'Esperamos la confirmación del área',type:'Espera',taskId,ownerId:'persona05',dependency:'Contacto institucional',impact:'Demora la entrega del material',nextAction:'Confirmar una nueva fecha',followUpDate:today});
const combined=(taskId:string):Command=>({id:'issue-and-help',kind:'create',entity:'issues',data:{...issue(taskId),requestIntervention:true,interventionRequest:'Necesito que Coordinación confirme la fecha con el área.',interventionNeededBy:'2026-10-21'}});

test('Quitar el filtro de vencimientos recupera las tareas sin fecha sin crear ni modificar registros',()=>{const {state}=fixture(),before=structuredClone(state),filters={...emptyTaskFilters(),due:'soon'};assert.equal(selectTasks(state,filters,today).length,0);assert.deepEqual(taskFilterLabels(filters,state.data.members),['Fecha: Vencimientos próximos']);assert.equal(selectTasks(state,emptyTaskFilters(),today).length,1);assert.deepEqual(state,before);});
test('La búsqueda tolera tildes y las archivadas solo aparecen al solicitarlas',()=>{const {state}=fixture();state.data.tasks.push({id:'archived',version:1,title:'Síntesis anterior',ownerId:'persona05',status:'Terminada',archived:true});const filters={...emptyTaskFilters(),q:'SINTESIS'};assert.equal(selectTasks(state,filters,today).length,1);assert.equal(selectTasks(state,{...filters,archived:true},today).length,2);assert.equal(selectTasks(state,{...filters,state:'Terminada'},today).length,0);});
test('La vista automática elige una reunión abierta dentro de esta semana',()=>{const meetings:Row[]=[{id:'old',version:1,date:'2026-10-15T10:00',status:'Cerrada'},{id:'later',version:1,date:'2026-10-23T10:00',status:'Borrador'},{id:'next',version:1,date:'2026-10-21T10:00',status:'Borrador'}],before=structuredClone(meetings);assert.equal(preferredMeeting(meetings,today),'next');assert.equal(preferredMeeting(meetings,'2026-10-24'),'later');assert.equal(preferredMeeting([],today),'');assert.deepEqual(meetings,before);});
test('La vista automática no retrocede al último borrador ni adelanta la semana por falta de reuniones actuales',()=>{
 const meetings:Row[]=[
  {id:'m1',version:1,date:'2026-10-20T10:00',weekId:'2026-10-19',planningWeekId:'2026-10-26',status:'Borrador'},
  {id:'future',version:1,date:'2026-11-23T10:00',weekId:'2026-11-16',planningWeekId:'2026-11-23',status:'Borrador'},
  {id:'closed',version:1,date:'2026-11-16T10:00',weekId:'2026-11-09',planningWeekId:'2026-11-16',status:'Cerrada'},
  {id:'cancelled',version:1,date:'2026-11-17T10:00',weekId:'2026-11-09',planningWeekId:'2026-11-16',status:'Cancelada'},
  {id:'calendar',version:1,date:'2026-11-18T10:00',calendarEventKey:'event',status:'Borrador'},
  {id:'different-review',version:1,date:'2026-11-19T10:00',weekId:'2026-11-02',planningWeekId:'2026-11-16',status:'Borrador'},
  {id:'different-planning',version:1,date:'2026-11-20T10:00',weekId:'2026-11-09',planningWeekId:'2026-11-30',status:'Borrador'},
  {id:'legacy-pair',version:1,date:'2026-11-20T10:00',weekId:'2026-11-16',planningWeekId:'2026-11-23',status:'Borrador'}
 ],before=structuredClone(meetings);
 assert.equal(preferredMeeting(meetings,'2026-11-16'),'');
 const current:Row={id:'current',version:1,date:'2026-11-18T10:00',weekId:'2026-11-09',planningWeekId:'2026-11-16',status:'En curso'};
 assert.equal(preferredMeeting([...meetings,current],'2026-11-16'),'current');
 assert.equal(preferredMeeting([...meetings,current],'2026-11-22'),'current');
 assert.equal(preferredMeeting([...meetings,current],'2026-11-23'),'future');
 assert.deepEqual(meetings,before);
});
test('La selección automática cambia al llegar el domingo, incluso entre años',()=>{
 const meetings:Row[]=[
  {id:'previous',version:1,date:'2026-12-30T10:00',status:'Borrador'},
  {id:'new-year',version:1,date:'2027-01-05T10:00',status:'Borrador'}
 ];
 assert.equal(preferredMeeting(meetings,'2027-01-02'),'previous');
 assert.equal(preferredMeeting(meetings,'2027-01-03'),'new-year');
 assert.equal(preferredMeeting(meetings,'2027-01-04'),'new-year');
});
test('Guardar incidencia y pedir intervención crea un único circuito con autor real, avisos y auditoría atómica',()=>{const {state,taskId}=fixture(),command=combined(taskId),result=execute(state,'persona05',command,now),request=result.state.data.interventions[0];assert.equal(result.state.data.issues.length,1);assert.equal(result.state.data.interventions.length,1);assert.equal(result.result.interventionId,request.id);assert.equal(request.issueId,result.result.id);assert.equal(request.requestedBy,'persona05');assert.equal(result.state.data.notifications.filter(n=>n.targetId===request.id).length,2);assert.equal(result.state.audit.filter(e=>e.operationId===command.id&&e.entity==='issues').length,1);assert.equal(result.state.audit.filter(e=>e.operationId===command.id&&e.entity==='interventions').length,1);const retry=execute(result.state,'persona05',command,now);assert.deepEqual(retry,result);});
test('Un pedido incompleto no deja incidencia parcial, avisos ni recibo de éxito',()=>{const {state,taskId}=fixture(),before=structuredClone(state);for(const invalid of [{interventionRequest:''},{interventionNeededBy:''},{interventionNeededBy:'2026-02-30'}]){const command=combined(taskId);Object.assign(command.data!,invalid);assert.throws(()=>execute(state,'persona05',command,now));assert.deepEqual(state,before);}});
test('Registrar una incidencia sin solicitar ayuda no genera una intervención implícita',()=>{const {state,taskId}=fixture(),next=execute(state,'persona05',{id:'issue-only',kind:'create',entity:'issues',data:issue(taskId)},now);assert.equal(next.state.data.issues.length,1);assert.equal(next.state.data.interventions.length,0);assert.equal(next.result.interventionId,undefined);});
test('El nuevo formulario conserva los límites: una sola intervención activa y gestión reservada a Coordinación',()=>{const f=fixture(),next=execute(f.state,'persona05',combined(f.taskId),now).state,request=next.data.interventions[0];assert.throws(()=>execute(next,'persona05',{id:'duplicate',kind:'request_intervention',data:{issueId:request.issueId,request:'Confirmar otra vez la fecha de entrega.',neededBy:today}},now),/activa/);assert.throws(()=>execute(next,'persona05',{id:'forbidden',kind:'intervention_status',entityId:request.id,expectedVersion:request.version,data:{status:'Resuelta',note:'Ya se resolvió el problema'}},now),/coordinación/);});
test('Un conflicto de persistencia del alta combinada devuelve error y no guarda una mitad del circuito',async()=>{const f=fixture();let stored=f.state;stored.data.members.find(m=>m.id==='persona05')!.authUserId='verified-persona05';const before=structuredClone(stored),store={async load(){return structuredClone(stored);},async create(){throw Error('No create');},async save(){return false;}};const response=await api(new Request('https://du.example/api/command',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(combined(f.taskId))}),store,'usability',{mode:'team',identity:{id:'verified-persona05',email:'persona05@example.edu',verified:true,provider:'google'}});assert.equal(response.status,409);assert.deepEqual(stored,before);});
