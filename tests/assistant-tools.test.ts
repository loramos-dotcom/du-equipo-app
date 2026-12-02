import {test} from 'node:test';
import assert from 'node:assert/strict';
import {seed} from '../shared/seed.ts';
import {execute} from '../shared/domain.ts';
import {weekStart,dateInBA,addDays} from '../shared/model.ts';
import {assistantContextReferences,assistantReferences,assistantToolDefinitions,runAssistantTool} from '../server/assistant-tools.ts';
import type {AssistantRecordRef} from '../server/assistant-tools.ts';
import type {Collection,State} from '../shared/model.ts';

type Registry=Record<string,AssistantRecordRef>;
const make=()=>seed(new Date());
function search(state:State,refs:Registry,entity:Collection,query='',actor='persona05',extra:Record<string,unknown>={}){
 return runAssistantTool(state,actor,'search_records',{entity,query,includeArchived:false,offset:0,ownerRef:null,projectRef:null,areaRef:null,status:null,...extra},refs).output as {records:any[];total:number;nextOffset:number|null};
}
function find(state:State,refs:Registry,entity:Collection,id:string,actor='persona05'){
 search(state,refs,entity,'',actor,{includeArchived:true});const entry=Object.entries(refs).find(([,record])=>record.entity===entity&&record.id===id);
 assert.ok(entry,'The fixture record must be emitted by an authorized search.');return entry[0];
}
const value=(field:string,text:string)=>({field,text,references:null});
const reference=(field:string,...references:string[])=>({field,text:null,references});
function prepare(state:State,refs:Registry,action:string,targetRef:string|null,changes:any[],actor='persona05',reason='Cambio solicitado en la prueba'){
 return runAssistantTool(state,actor,'prepare_action',{action,targetRef,changes,reason},refs);
}
function externalProject(state:State){
 const project={id:'gestion:f0000000-0000-4000-8000-000000000001',sourceId:'f0000000-0000-4000-8000-000000000001',external:true,version:1,title:'Proyecto externo ficticio',status:'Activo',visual_metrics:{secret:'HIDDEN_METRICS'}};
 state.externalProjects=[project];
 state.data.projectLinks.push({id:'external-tracking-test',version:1,sourceId:project.sourceId,leadId:'persona04',members:['persona01','persona02','persona04','persona05'],areaIds:[]});
 return project;
}

test('function tool schemas are strict at every object, with all fields required',()=>{
 function inspect(schema:any){if(!schema||typeof schema!=='object')return;if(schema.type==='object'){assert.equal(schema.additionalProperties,false);assert.deepEqual(schema.required,Object.keys(schema.properties));}for(const entry of Object.values(schema))if(Array.isArray(entry))entry.forEach(inspect);else inspect(entry);}
 assert.equal(assistantToolDefinitions.length,5);for(const tool of assistantToolDefinitions){assert.equal(tool.type,'function');assert.equal(tool.strict,true);inspect(tool.parameters);}
});

test('search and get expose explicit DTOs without private identity, audit, notes, snapshots or receipts',()=>{
 const state=make(),refs:Registry={};state.data.members[0].authUserId='PRIVATE_AUTH_USER';state.data.members[0].email='private@example.test';
 state.data.members[0].responsibilities='PRIVATE_ROSTER_DESCRIPTION';state.data.tasks[0].internal='PRIVATE_UNKNOWN_FIELD';
 state.audit.push({secret:'PRIVATE_AUDIT'} as any);state.snapshots.push({secret:'PRIVATE_SNAPSHOT'} as any);state.receipts.test={secret:'PRIVATE_RECEIPT'} as any;
 state.data.preferences.push({id:'private-note',version:1,ownerId:'persona05',key:'personalNotes',text:'PRIVATE_NOTE'});
 const task=find(state,refs,'tasks','t1'),member=find(state,refs,'members','persona01');
 const serialized=JSON.stringify([search(state,refs,'members'),runAssistantTool(state,'persona05','get_record',{ref:task},refs),runAssistantTool(state,'persona05','get_record',{ref:member},refs)]);
 for(const secret of ['PRIVATE_','private@example.test','authUserId','snapshots','receipts','email','internal'])assert.ok(!serialized.includes(secret),secret);
 assert.ok(serialized.includes('ref_'));assert.ok(!serialized.includes('"id":"t1"'));
});

test('incidents and their comments, links and interventions remain limited to their owner',()=>{
 const state=make(),refs:Registry={};
 state.data.comments.push({id:'own-comment',version:1,targetType:'issues',targetId:'i1',body:'Own incident note'});
 state.data.comments.push({id:'other-comment',version:1,targetType:'issues',targetId:'i2',body:'HIDDEN_INCIDENT'});
 state.data.links.push({id:'other-link',version:1,targetType:'issues',targetId:'i2',title:'HIDDEN_INCIDENT',url:'https://example.test'});
 assert.equal(search(state,refs,'issues').total,1);assert.equal(search(state,refs,'comments').total,1);assert.equal(search(state,refs,'links').total,0);
 assert.equal(search(state,refs,'interventions').total,1);assert.equal(search(state,refs,'issues','','persona01').total,2);
 const stolen='ref_'+crypto.randomUUID();refs[stolen]={entity:'issues',id:'i2',version:1};
 assert.throws(()=>runAssistantTool(state,'persona05','get_record',{ref:stolen},refs),/no está disponible/);
 assert.ok(!JSON.stringify(search(state,refs,'comments')).includes('HIDDEN_INCIDENT'));
});

test('disabled or suspended actors cannot read or prepare, even with existing references',()=>{
 for(const key of ['active','accessSuspended']){const state=make(),refs:Registry={},target=find(state,refs,'tasks','t1');state.data.members.find(member=>member.id==='persona05')![key]=key==='accessSuspended';
  assert.throws(()=>search(state,refs,'tasks'),/acceso no está activo/);
  assert.throws(()=>prepare(state,refs,'update_task',target,[value('title','Changed')]),/acceso no está activo/);
 }
});

test('unissued, stale, deleted and newly hidden references fail closed',()=>{
 const state=make(),refs:Registry={},target=find(state,refs,'tasks','t1');
 for(const invalid of ['t1','__proto__','constructor','ref_missing'])assert.throws(()=>runAssistantTool(state,'persona05','get_record',{ref:invalid},refs),/referencia emitida/);
 state.data.tasks[0].version++;assert.throws(()=>prepare(state,refs,'update_task',target,[value('title','Stale')]),/registro cambió/);
 const refreshed=find(state,{},'tasks','t1');assert.throws(()=>runAssistantTool(state,'persona05','get_record',{ref:refreshed},refs),/referencia emitida/);
 const current:Registry={};const currentRef=find(state,current,'tasks','t1');state.data.tasks[0].deletedAt=new Date().toISOString();
 assert.throws(()=>runAssistantTool(state,'persona05','get_record',{ref:currentRef},current),/no está disponible/);
});

test('search returns all ambiguous candidates and uses bounded pages',()=>{
 const state=make(),refs:Registry={};for(let index=0;index<25;index++)state.data.tasks.push({id:'candidate-'+index,version:1,title:'Coincidencia ambigua',ownerId:'persona05',status:'Pendiente'});
 const page=search(state,refs,'tasks','Coincidencia ambigua');assert.equal(page.total,25);assert.equal(page.records.length,20);assert.equal(page.nextOffset,20);
 const next=search(state,refs,'tasks','Coincidencia ambigua','persona05',{offset:20});assert.equal(next.records.length,5);assert.equal(next.nextOffset,null);
 assert.throws(()=>prepare(state,refs,'update_task','Coincidencia ambigua',[value('title','Guess')]),/referencia emitida/);
});

test('search filters are resolved using emitted references, never raw identifiers',()=>{
 const state=make(),refs:Registry={},owner=find(state,refs,'members','persona05'),project=find(state,refs,'projects','p1');
 const result=search(state,refs,'tasks','','persona05',{ownerRef:owner,projectRef:project});assert.equal(result.total,2);
 assert.throws(()=>search(state,refs,'tasks','','persona05',{ownerRef:'persona05'}),/referencia emitida/);
 assert.throws(()=>search(state,refs,'tasks','','persona05',{ownerRef:project}),/referencia emitida/);
});

test('task creation is a pure preview; IDs, actor, version and receipts are server controlled',()=>{
 const state=make(),refs:Registry={},before=JSON.stringify(state),project=find(state,refs,'projects','p1'),owner=find(state,refs,'members','persona05');
 const result=prepare(state,refs,'create_task',null,[value('title','Nueva tarea ficticia'),reference('project',project),reference('owner',owner),value('dueDate',addDays(dateInBA(),4))]);
 assert.equal(JSON.stringify(state),before);assert.ok(result.proposal);const {command,preview}=result.proposal;
 assert.equal(command.entity,'tasks');assert.equal(command.kind,'create');assert.equal(command.data!.ownerId,'persona05');assert.equal(command.data!.projectId,'p1');
 assert.equal(preview.id,command.id);assert.ok(Date.parse(preview.expiresAt)>Date.now());assert.equal((result.output as any).saved,false);
 assert.ok(!JSON.stringify(result.output).includes('"command"'));assert.ok(!JSON.stringify(result.output).includes('"ownerId"'));
 const saved=execute(state,'persona05',command,new Date(),{source:'asistente'}).state;
 assert.equal(saved.data.tasks.length,state.data.tasks.length+1);assert.ok(saved.audit.every(event=>event.source==='asistente'));assert.ok(saved.audit.every(event=>event.actorId==='persona05'));
 const repeated=execute(saved,'persona05',command,new Date(),{source:'asistente'}).state;assert.equal(repeated.revision,saved.revision);
});

test('task edits retain the same domain permissions and reject mass assignment',()=>{
 const state=make(),refs:Registry={},own=find(state,refs,'tasks','t1'),other=find(state,refs,'tasks','t3');
 assert.ok(prepare(state,refs,'update_task',own,[value('description','Descripción revisada')]).proposal);
 assert.throws(()=>prepare(state,refs,'update_task',other,[value('title','Otro trabajo')]),/No podés modificar/);
 for(const field of ['actorId','workspaceId','version','source','status','parentTaskId','authUserId','owner'])assert.throws(()=>prepare(state,refs,'update_task',own,[value(field,'spoof')]),/Campo no permitido/);
 assert.throws(()=>prepare(state,refs,'purge_deleted',own,[]),/Acción no permitida/);
 assert.throws(()=>prepare(state,refs,'settings',own,[]),/Acción no permitida/);
 assert.throws(()=>runAssistantTool(state,'persona05','sql',{query:'select 1'},refs),/Herramienta no permitida/);
});

test('raw relationship IDs, wrong reference kinds, duplicate fields and malformed booleans are rejected',()=>{
 const state=make(),refs:Registry={},target=find(state,refs,'tasks','t1'),project=find(state,refs,'projects','p1');
 assert.throws(()=>prepare(state,refs,'update_task',target,[reference('project','p1')]),/referencia emitida/);
 assert.throws(()=>prepare(state,refs,'update_task',target,[reference('validator',project)]),/referencia emitida/);
 assert.throws(()=>prepare(state,refs,'update_task',target,[value('title','A'),value('title','B')]),/repetido/);
 assert.throws(()=>prepare(state,refs,'update_task',target,[value('requiresValidation','yes')]),/true o false/);
 assert.throws(()=>prepare(state,refs,'update_task',target,[{field:'title',text:'A',references:[]}]),/no referencias/);
 assert.throws(()=>runAssistantTool(state,'persona05','get_record',{ref:target,actorId:'persona01'},refs),/campos no permitidos/);
});

test('search and get expose an external project reference usable for a DU task with only minimal authorized data',()=>{
 const state=make(),refs:Registry={},external=externalProject(state),before=JSON.stringify(state);
 const result=search(state,refs,'projects',external.title);assert.equal(result.total,1);
 const found=result.records[0],read=runAssistantTool(state,'persona05','get_record',{ref:found.ref},refs),dto=read.output as any;
 for(const record of [found,dto]){
  assert.equal(record.external,true);assert.equal(record.label,external.title);assert.equal(record.entity,'projects');
  assert.deepEqual(record.taskLink,{action:'create_task',field:'project'});
  assert.equal(record.updateAction,'record_project_update');
  assert.equal(refs[record.ref].id,external.id);
 }
 const serialized=JSON.stringify([result,dto]);for(const hidden of ['HIDDEN_METRICS','visual_metrics',external.id,external.sourceId])assert.ok(!serialized.includes(hidden),hidden);
 assert.deepEqual(read.management,{kind:'read',projectId:external.sourceId});assert.equal(read.proposal,undefined);
 const local=search(state,refs,'projects',state.data.projects[0].title).records[0];assert.equal(local.external,false);assert.deepEqual(local.taskLink,dto.taskLink);assert.equal(local.updateAction,undefined);assert.equal(runAssistantTool(state,'persona05','get_record',{ref:local.ref},refs).management,undefined);
 assert.equal(JSON.stringify(state),before);
});

test('shared project updates return a native preparation intent without a DU command, write or business IDs in provider output',()=>{
 for(const actor of ['persona05','persona01']){
  const state=make(),refs:Registry={},external=externalProject(state),target=find(state,refs,'projects',external.id,actor),before=JSON.stringify(state);
  const context={now:new Date('2026-12-03T02:30:00Z'),agenda:{available:false,events:[],boardEvents:[],connections:[]}};
  const result=runAssistantTool(state,actor,'prepare_action',{action:'record_project_update',targetRef:target,changes:[value('detail','  Avance ficticio registrado desde el asistente.  ')],reason:'Pedido de prueba'},refs,context);
  assert.deepEqual(result.management,{kind:'prepare',intent:{projectId:external.sourceId,detail:'Avance ficticio registrado desde el asistente.',reportDate:'2026-12-02',updateType:'Avance'}});
  assert.deepEqual(result.output,{requiresConfirmation:true,saved:false});assert.equal(result.proposal,undefined);
  assert.equal(JSON.stringify(state),before);assert.equal(state.data.comments.length,JSON.parse(before).data.comments.length);
  const providerOutput=JSON.stringify(result.output);for(const hidden of [external.id,external.sourceId,'command','actorId','HIDDEN_METRICS'])assert.ok(!providerOutput.includes(hidden),hidden);
 }
});

test('shared project update type and report date stay explicit and validated',()=>{
 const state=make(),refs:Registry={},external=externalProject(state),target=find(state,refs,'projects',external.id),before=JSON.stringify(state);
 for(const updateType of ['Avance','Información','Alerta/Bloqueo','Pendiente']){
  const result=prepare(state,refs,'record_project_update',target,[value('detail','Novedad ficticia'),value('reportDate','2028-02-29'),value('updateType',updateType)]);
  assert.deepEqual(result.management,{kind:'prepare',intent:{projectId:external.sourceId,detail:'Novedad ficticia',reportDate:'2028-02-29',updateType}});
 }
 for(const reportDate of ['2026-02-29','2026-13-01','2026-04-31','2026-12-02T12:00:00Z','02/12/2026',''])assert.throws(()=>prepare(state,refs,'record_project_update',target,[value('detail','Novedad ficticia'),value('reportDate',reportDate)]),/fecha válida/);
 for(const updateType of ['avance','Avance ','Información; DROP TABLE projects','Desconocido',''])assert.throws(()=>prepare(state,refs,'record_project_update',target,[value('detail','Novedad ficticia'),value('updateType',updateType)]),/tipo de actualización/);
 assert.equal(JSON.stringify(state),before);
});

test('shared project updates require an emitted external project reference and never turn local projects into management writes',()=>{
 const state=make(),refs:Registry={},external=externalProject(state),local=find(state,refs,'projects','p1'),person=find(state,refs,'members','persona05'),before=JSON.stringify(state);
 for(const target of [external.id,external.sourceId,'ref_missing','__proto__','constructor'])assert.throws(()=>prepare(state,refs,'record_project_update',target,[value('detail','Novedad ficticia')]),/referencia emitida/);
 assert.throws(()=>prepare(state,refs,'record_project_update',local,[value('detail','Novedad ficticia')]),/catálogo vigente/);
 assert.throws(()=>prepare(state,refs,'record_project_update',person,[value('detail','Novedad ficticia')]),/tipo de registro/);
 assert.throws(()=>prepare(state,refs,'record_project_update',null,[value('detail','Novedad ficticia')]),/registro exacto/);
 assert.equal(JSON.stringify(state),before);
});

test('local DU project updates keep their existing comment domain command and permissions',()=>{
 const state=make(),refs:Registry={},local=state.data.projects[0],actor=local.leadId,target=find(state,refs,'projects',local.id,actor),before=JSON.stringify(state);
 const result=prepare(state,refs,'create_comment',null,[reference('target',target),value('body','Avance propio de DU'),value('entryType','update')],actor);
 assert.equal(result.management,undefined);assert.equal(result.proposal?.command.kind,'create');assert.equal(result.proposal?.command.entity,'comments');
 assert.deepEqual(result.proposal?.command.data,{reason:'Cambio solicitado en la prueba',targetType:'projects',targetId:local.id,body:'Avance propio de DU',entryType:'update'});
 assert.equal(JSON.stringify(state),before);
 const applied=execute(state,actor,result.proposal!.command).state;
 assert.ok(applied.data.comments.some(comment=>comment.targetId===local.id&&comment.entryType==='update'&&comment.body==='Avance propio de DU'));
});

test('shared project native reads and updates reject malformed or mismatched catalog IDs, local collisions and access revocation',()=>{
 const mutations=[
  (state:State)=>{state.externalProjects![0].sourceId='not-a-uuid';},
  (state:State)=>{state.externalProjects![0].sourceId='f0000000-0000-4000-8000-000000000002';},
  (state:State)=>{state.externalProjects![0].id='gestion:not-a-uuid';state.externalProjects![0].sourceId='not-a-uuid';},
  (state:State)=>{state.externalProjects![0].sourceId=state.externalProjects![0].sourceId.toUpperCase();},
  (state:State)=>{state.externalProjects!.push({...state.externalProjects![0]});},
  (state:State)=>{state.data.projects.push({...state.externalProjects![0]});}
 ];
 for(const mutate of mutations){
  const state=make(),refs:Registry={};externalProject(state);mutate(state);const target=find(state,refs,'projects',state.externalProjects![0].id),before=JSON.stringify(state);
  assert.throws(()=>runAssistantTool(state,'persona05','get_record',{ref:target},refs),/catálogo/);
  assert.throws(()=>prepare(state,refs,'record_project_update',target,[value('detail','Novedad ficticia')]),/catálogo/);
  assert.equal(JSON.stringify(state),before);
 }
 const state=make(),refs:Registry={},external=externalProject(state),target=find(state,refs,'projects',external.id);state.externalProjects=[];
 assert.throws(()=>runAssistantTool(state,'persona05','get_record',{ref:target},refs),/no está disponible/);
 assert.throws(()=>prepare(state,refs,'record_project_update',target,[value('detail','Novedad ficticia')]),/no está disponible/);
 state.externalProjects=[external];state.data.projectLinks[0].version++;
 assert.throws(()=>runAssistantTool(state,'persona05','get_record',{ref:target},refs),/registro cambió/);
 assert.throws(()=>prepare(state,refs,'record_project_update',target,[value('detail','Novedad ficticia')]),/registro cambió/);
});

test('shared project updates reject empty or oversized details, mass assignment, duplicate fields, arbitrary tools and unknown actions',()=>{
 const state=make(),refs:Registry={},external=externalProject(state),target=find(state,refs,'projects',external.id),before=JSON.stringify(state);
 assert.throws(()=>prepare(state,refs,'record_project_update',target,[]),/Faltan campos/);
 for(const detail of ['',' \n '])assert.throws(()=>prepare(state,refs,'record_project_update',target,[value('detail',detail)]),/completá este campo/);
 assert.throws(()=>prepare(state,refs,'record_project_update',target,[value('detail','a'.repeat(8001))]),/tamaño permitido/);
 assert.equal(prepare(state,refs,'record_project_update',target,[value('detail','a'.repeat(8000))]).management?.kind,'prepare');
 for(const field of ['projectId','sourceId','actorId','created_by','body','resolved','status','sourceVersion','attachments','sql'])assert.throws(()=>prepare(state,refs,'record_project_update',target,[value('detail','Novedad ficticia'),value(field,'suplantado')]),/Campo no permitido/);
 assert.throws(()=>prepare(state,refs,'record_project_update',target,[value('detail','Uno'),value('detail','Dos')]),/repetido/);
 assert.throws(()=>prepare(state,refs,'record_project_update',target,[reference('detail',target)]),/texto, no referencias/);
 for(const action of ['record_update','insert_project_updates','execute_sql'])assert.throws(()=>prepare(state,refs,action,target,[value('detail','Novedad ficticia')]),/Acción no permitida/);
 assert.throws(()=>runAssistantTool(state,'persona05','sql',{query:'select 1'},refs),/Herramienta no permitida/);
 assert.equal(JSON.stringify(state),before);
});

test('external project writes, lifecycle changes, deletion and source publications stay blocked for every role',()=>{
 for(const actor of ['persona05','persona01']){
  const state=make(),refs:Registry={},external=externalProject(state),target=find(state,refs,'projects',external.id,actor),before=JSON.stringify(state);
  for(const [action,changes] of [
   ['update_project',[value('title','Intento externo')]],['project_status',[value('status','Pausado')]],['set_project_priority',[value('selected','true')]],
   ['archive_record',[]],['restore_record',[]],['trash_record',[]]
  ] as const)assert.throws(()=>prepare(state,refs,action,target,[...changes],actor),/ficha original/,action);
  assert.throws(()=>prepare(state,refs,'create_comment',null,[reference('target',target),value('body','Nueva actualización')],actor),/ficha original/);
  assert.throws(()=>prepare(state,refs,'create_link',null,[reference('target',target),value('title','Documento ficticio'),value('url','https://example.test/fuente')],actor),/ficha original/);
  assert.equal(JSON.stringify(state),before);
 }
});

test('creating a DU task linked to an external project previews its name without mutating either source',()=>{
 const state=make(),refs:Registry={},external=externalProject(state),target=find(state,refs,'projects',external.id),before=JSON.stringify(state);
 const result=prepare(state,refs,'create_task',null,[value('title','Acción DU vinculada'),reference('project',target)]);
 assert.ok(result.proposal);const {command,preview}=result.proposal;
 assert.equal(command.kind,'create');assert.equal(command.entity,'tasks');assert.equal(command.entityId,undefined);assert.equal(command.data?.projectId,external.id);
 assert.ok(preview.changes.some(change=>change.label==='Proyecto'&&change.after===external.title));
 assert.equal((result.output as any).saved,false);assert.equal((result.output as any).requiresConfirmation,true);
 assert.ok(!JSON.stringify(result.output).includes(external.id));assert.equal(JSON.stringify(state),before);
 const saved=execute(state,'persona05',command,new Date(),{source:'asistente'}).state;
 assert.equal(saved.data.tasks.length,state.data.tasks.length+1);assert.equal(saved.data.tasks.at(-1)?.projectId,external.id);assert.equal(saved.data.tasks.at(-1)?.ownerId,'persona05');
 assert.deepEqual(saved.data.projects,state.data.projects);assert.deepEqual(saved.data.projectLinks,state.data.projectLinks);
 assert.ok(!saved.audit.some(event=>event.entity==='projects'||event.entity==='projectLinks'));assert.equal(JSON.stringify(state),before);
});

test('updating a task can link an external project while retaining task ownership permissions',()=>{
 for(const [actor,taskId] of [['persona05','t1'],['persona01','t3']]){
  const state=make(),refs:Registry={},external=externalProject(state),target=find(state,refs,'tasks',taskId,actor),project=find(state,refs,'projects',external.id,actor),before=JSON.stringify(state);
  const result=prepare(state,refs,'update_task',target,[reference('project',project)],actor);assert.ok(result.proposal);
  assert.equal(result.proposal.command.kind,'update');assert.equal(result.proposal.command.entity,'tasks');assert.equal(result.proposal.command.entityId,taskId);assert.equal(result.proposal.command.data?.projectId,external.id);
  const originalProject=state.data.projects.find(project=>project.id===state.data.tasks.find(task=>task.id===taskId)!.projectId)!;
  assert.ok(result.proposal.preview.changes.some(change=>change.label==='Proyecto'&&change.before===originalProject.title&&change.after===external.title));
  const saved=execute(state,actor,result.proposal.command,new Date(),{source:'asistente'}).state;
  assert.equal(saved.data.tasks.find(task=>task.id===taskId)?.projectId,external.id);assert.deepEqual(saved.data.projects,state.data.projects);assert.deepEqual(saved.data.projectLinks,state.data.projectLinks);
  assert.equal(JSON.stringify(state),before);
 }
 const state=make(),refs:Registry={},external=externalProject(state),other=find(state,refs,'tasks','t3'),project=find(state,refs,'projects',external.id),before=JSON.stringify(state);
 assert.throws(()=>prepare(state,refs,'update_task',other,[reference('project',project)]),/No podés modificar/);assert.equal(JSON.stringify(state),before);
});

test('linking an external project rejects invented, stale and unavailable references',()=>{
 const state=make(),refs:Registry={},external=externalProject(state),task=find(state,refs,'tasks','t1'),project=find(state,refs,'projects',external.id),member=find(state,refs,'members','persona05');
 const attempts=(projectRef:string,error:RegExp)=>{
  const before=JSON.stringify(state);
  assert.throws(()=>prepare(state,refs,'create_task',null,[value('title','Tarea ficticia'),reference('project',projectRef)]),error);
  assert.throws(()=>prepare(state,refs,'update_task',task,[reference('project',projectRef)]),error);
  assert.equal(JSON.stringify(state),before);
 };
 for(const invalid of [external.id,'gestion:invented-project','ref_missing',member])attempts(invalid,/referencia emitida/);
 state.data.projectLinks[0].version++;attempts(project,/registro cambió/);
 const current=find(state,refs,'projects',external.id);state.externalProjects=[];attempts(current,/no está disponible/);
});

test('external project task links preserve restrictions on assigning other people and collaborators',()=>{
 const state=make(),refs:Registry={},external=externalProject(state),project=find(state,refs,'projects',external.id),other=find(state,refs,'members','persona04'),outsider=find(state,refs,'members','persona06'),task=find(state,refs,'tasks','t1'),before=JSON.stringify(state);
 assert.throws(()=>prepare(state,refs,'create_task',null,[value('title','Tarea para otra persona'),reference('project',project),reference('owner',other)]),/Asigná la nueva tarea a tu nombre/);
 assert.throws(()=>prepare(state,refs,'create_task',null,[value('title','Tarea para persona no participante'),reference('project',project),reference('owner',outsider)],'persona01'),/debe participar del proyecto/);
 for(const [action,target,changes] of [
  ['create_task',null,[value('title','Tarea con colaborador ajeno'),reference('project',project),reference('collaborators',outsider)]],
  ['update_task',task,[reference('project',project),reference('collaborators',outsider)]]
 ] as const)assert.throws(()=>prepare(state,refs,action,target,[...changes]),/Los colaboradores deben participar/);
 assert.equal(JSON.stringify(state),before);
});

test('reassignment previews the transfer of active commitments and coordination controls remain enforced',()=>{
 const state=make(),refs:Registry={},task=find(state,refs,'tasks','t1','persona01'),person=find(state,refs,'members','persona02','persona01');
 assert.throws(()=>prepare(state,refs,'reassign_task',task,[reference('owner',person)],'persona06'),/Solo podés asignarte/);
 const result=prepare(state,refs,'reassign_task',task,[reference('owner',person)],'persona01');
 assert.equal(result.proposal?.preview.sensitive,true);assert.ok(result.proposal?.preview.changes.some(change=>change.after.includes('compromisos')));
 assert.equal(state.data.tasks[0].ownerId,'persona05');assert.equal(state.data.commitments[0].ownerId,'persona05');
});

test('task transitions validate dependencies and evidence in dry run and preserve the original state',()=>{
 const state=make(),refs:Registry={},task=find(state,refs,'tasks','t1'),before=JSON.stringify(state);
 state.data.tasks[0].requiresEvidence=true;assert.throws(()=>prepare(state,refs,'transition_task',task,[value('status','Terminada')]),/evidencia/);
 const result=prepare(state,refs,'transition_task',task,[value('status','Terminada'),value('evidence','https://example.test/evidencia'),value('note','Finalizada')]);
 assert.equal(result.proposal?.preview.sensitive,true);assert.ok(result.proposal?.command.data?.followupKey);assert.equal(state.data.tasks[0].status,'En curso');assert.equal(state.audit.length,0);
 state.data.tasks[0].requiresEvidence=false;assert.equal(JSON.stringify(state),before);
});

test('project, incident, meeting, publication and link proposals go through domain validation',()=>{
 const state=make(),refs:Registry={},task=find(state,refs,'tasks','t1');
 assert.ok(prepare(state,refs,'create_project',null,[value('title','Proyecto ficticio nuevo'),value('outcome','Resultado comprobable')]).proposal);
 assert.throws(()=>prepare(state,refs,'create_issue',null,[value('title','Bloqueo sin impacto'),reference('task',task)]),/Faltan campos/);
 assert.ok(prepare(state,refs,'create_issue',null,[value('title','Bloqueo ficticio'),reference('task',task),reference('owner',find(state,refs,'members','persona05')),value('type','Bloqueo'),value('impact','Demora la entrega'),value('nextAction','Consultar al área'),value('followUpDate',dateInBA())]).proposal);
 const meetingChanges=[value('title','Reunión ficticia'),value('date',dateInBA()+'T12:00'),value('weekId',weekStart(dateInBA())),value('planningWeekId',weekStart(dateInBA())),reference('attendees',find(state,refs,'members','persona05'))];
 assert.throws(()=>prepare(state,refs,'create_meeting',null,meetingChanges),/corresponde a coordinación/);
 assert.ok(prepare(state,refs,'create_meeting',null,meetingChanges,'persona01').proposal);
 assert.ok(prepare(state,refs,'create_comment',null,[reference('target',task),value('body','Actualización ficticia'),value('entryType','update')]).proposal);
 assert.throws(()=>prepare(state,refs,'create_link',null,[reference('target',task),value('title','Enlace'),value('url','javascript:alert(1)')]),/HTTP|https/);
 assert.ok(prepare(state,refs,'create_link',null,[reference('target',task),value('title','Fuente de prueba'),value('url','https://example.test/fuente')]).proposal);
});

test('confirmation previews include URLs, linked targets and requests rather than only a generic effect',()=>{
 const state=make(),refs:Registry={},task=find(state,refs,'tasks','t1');
 const link=prepare(state,refs,'create_link',null,[reference('target',task),value('title','Fuente'),value('url','https://example.test/review')]);
 assert.ok(link.proposal?.preview.changes.some(change=>change.label==='URL del enlace'&&change.after==='https://example.test/review'));
 assert.ok(link.proposal?.preview.changes.some(change=>change.label==='Vinculado a'&&change.after===state.data.tasks[0].title));
 state.data.interventions=[];const issue=find(state,refs,'issues','i1');
 const request=prepare(state,refs,'request_intervention',issue,[value('request','Decisión concreta que debe revisar Coordinación'),value('neededBy',dateInBA())]);
 assert.ok(request.proposal?.preview.changes.some(change=>change.label==='Pedido a Coordinación'&&change.after.startsWith('Decisión concreta')));
 assert.ok(!JSON.stringify(request.output).includes('"i1"'));
});

test('weekly commitments and informational agreements use their specific domain commands',()=>{
 const state=make(),refs:Registry={},task=find(state,refs,'tasks','t8'),meeting=find(state,refs,'meetings','m1'),owner=find(state,refs,'members','persona05');
 const commitment=prepare(state,refs,'create_commitment',null,[reference('task',task),value('weekId',weekStart(dateInBA())),value('result','Resultado semanal verificable')],'persona01');
 assert.equal(commitment.proposal?.command.kind,'upsert_commitment');assert.equal(state.data.commitments.length,7);
 const agreement=prepare(state,refs,'record_decision',null,[reference('meeting',meeting),reference('owner',owner),value('text','Acuerdo informativo ficticio'),value('informational','true')],'persona01');
 assert.equal(agreement.proposal?.command.data?.action,'record');assert.equal(state.data.decisions.length,0);
});

test('reversible trash includes a server-generated impact key and shows linked effects without writing',()=>{
 const state=make(),refs:Registry={},task=find(state,refs,'tasks','t1'),before=JSON.stringify(state);
 const result=prepare(state,refs,'trash_record',task,[]);assert.ok(result.proposal?.command.data?.impactKey);assert.equal(result.proposal?.command.data?.confirmDeletion,true);
 assert.equal(result.proposal?.preview.sensitive,true);assert.ok(result.proposal?.preview.changes.some(change=>change.label==='Papelera'));assert.equal(JSON.stringify(state),before);
 assert.throws(()=>prepare(state,refs,'trash_record',task,[],'persona05',''),/motivo/);
});

test('archived records are explicit and restoration preserves domain permissions',()=>{
 const state=make(),refs:Registry={};state.data.tasks[0].status='Terminada';state.data.tasks[0].archived=true;
 assert.ok(!search(state,refs,'tasks').records.some(record=>record.code===state.data.tasks[0].code));
 const task=find(state,refs,'tasks','t1'),result=prepare(state,refs,'restore_record',task,[]);
 assert.ok(result.proposal?.preview.changes.some(change=>change.label==='Archivado'&&change.after==='No'));assert.equal(state.data.tasks[0].archived,true);
});

test('only the trusted execution context marks audit as assistant; request data cannot impersonate it',()=>{
 const state=make(),command={id:crypto.randomUUID(),kind:'update',entity:'tasks' as const,entityId:'t1',expectedVersion:1,data:{title:'Edición de prueba',source:'asistente'}};
 const ordinary=execute(state,'persona05',command).state;assert.ok(ordinary.audit.every(event=>event.source==='interfaz'));
 const assistant=execute(state,'persona05',{...command,id:crypto.randomUUID()},new Date(),{source:'asistente'}).state;assert.ok(assistant.audit.every(event=>event.source==='asistente'));
});

test('UI reference projection deduplicates, caps at twenty and rechecks current visibility',()=>{
 const state=make(),refs:Registry={};search(state,refs,'tasks');search(state,refs,'members');search(state,refs,'projects');search(state,refs,'issues','','persona01');
 const own=find(state,refs,'tasks','t1');refs['ref_duplicate']={...refs[own]};
 let result=assistantReferences(state,'persona05',refs);assert.ok(result.length<=20);assert.equal(new Set(result.map(ref=>ref.entity+ref.id)).size,result.length);
 assert.ok(!result.some(ref=>ref.entity==='issues'&&ref.id==='i2'));assert.ok(result.every(ref=>Object.keys(ref).sort().join(',')==='entity,id,label'));
 state.data.tasks[0].deletedAt=new Date().toISOString();result=assistantReferences(state,'persona05',refs);assert.ok(!result.some(ref=>ref.id==='t1'));
});

test('follow-up context uses at most fifteen current opaque refs without raw IDs or hidden records',()=>{
 const state=make(),refs:Registry={};search(state,refs,'tasks');search(state,refs,'members');search(state,refs,'projects');search(state,refs,'issues','','persona01');
 const task=find(state,refs,'tasks','t1'),issue=find(state,refs,'issues','i1');
 refs['ref_'+crypto.randomUUID()]={...refs[task]};state.data.tasks[0].version++;state.data.issues[0].ownerId='persona02';
 const context=assistantContextReferences(state,'persona05',refs);
 assert.equal(context.length,15);assert.equal(new Set(context.map(ref=>ref.entity+ref.label)).size,context.length);
 assert.ok(context.every(ref=>Object.keys(ref).sort().join(',')==='entity,label,ref'));
 assert.ok(context.every(ref=>Object.hasOwn(refs,ref.ref)));assert.ok(context.every(ref=>refs[ref.ref].id!=='t1'&&refs[ref.ref].id!=='i1'&&refs[ref.ref].id!=='i2'));
 assert.ok(!context.some(ref=>ref.ref===task||ref.ref===issue));
 for(const ref of context)assert.doesNotThrow(()=>runAssistantTool(state,'persona05','get_record',{ref:ref.ref},refs));
 const serialized=JSON.stringify(context);assert.ok(!serialized.includes('"id":'));assert.ok(!serialized.includes('authUserId'));assert.ok(!serialized.includes('@'));
 state.data.members.find(member=>member.id==='persona05')!.accessSuspended=true;
 assert.throws(()=>assistantContextReferences(state,'persona05',refs),/acceso no está activo/);
});
