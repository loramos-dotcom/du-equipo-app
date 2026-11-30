import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir,writeFile} from 'node:fs/promises';
import {legacyInstitutionalState as institutionalState} from './helpers/legacy-team.ts';
import {seed} from '../shared/seed.ts';
import {execute} from '../shared/domain.ts';
import {api} from '../server/api.ts';
const require=createRequire(import.meta.url),{chromium}=require('playwright');
const origin=process.env.DU_TEST_ORIGIN??'http://127.0.0.1:4361',workspace='task-options',emails={persona01:'persona01@example.edu',persona02:'persona02@example.edu',persona05:'persona05@example.edu',persona06:'persona06@example.edu'};
let state=institutionalState(workspace,emails,emails.persona01),identity={id:'verified-persona05',email:emails.persona05,provider:'google',verified:true};
state.data.projects=seed().data.projects.filter(project=>['p1','p5'].includes(project.id));
state=execute(state,'persona05',{id:crypto.randomUUID(),kind:'create',entity:'tasks',data:{title:'Preparar informe de Universidad',projectId:'p1',ownerId:'persona05'} }).state;
const store={load:async()=>structuredClone(state),create:async()=>{throw Error('No implicit workspace');},save:async(_key,revision,next)=>{if(state.revision!==revision)return false;state=structuredClone(next);return true;}};
const taskCommands=[];
const browser=await chromium.launch({headless:true}),context=await browser.newContext({viewport:{width:1360,height:1000}}),page=await context.newPage(),errors=[],passed=[];
page.setDefaultTimeout(10000);page.on('pageerror',error=>errors.push(error.message));await mkdir('test-results',{recursive:true});
await context.route(origin+'/api/**',async route=>{const request=route.request(),path=new URL(request.url()).pathname;
 if(path==='/api/command')taskCommands.push(request.postDataJSON());
 if(path.startsWith('/api/gestion/'))return route.fulfill({json:{connected:true,issues:[],steps:[],updates:[],priorities:[]}});
 if(path.startsWith('/api/calendar/'))return route.fulfill({json:{configured:false,connected:false,events:[],connections:[]}});
 const response=await api(new Request(request.url(),{method:request.method(),headers:request.headers(),...(request.postData()?{body:request.postData()}:{})}),store,workspace,{mode:'team',identity});await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:await response.text()});
});
const form=()=>page.locator('dialog.form-dialog'),detail=()=>page.locator('dialog.detail-sheet');
const closeDetail=async()=>{if(await detail().count())await detail().getByRole('button',{name:'Cerrar detalle',exact:true}).click();};
async function check(name,fn){await fn();passed.push(name);console.log('PASS '+name);}
async function create(title){await closeDetail();await page.locator('.page-heading').getByRole('button',{name:'Crear tarea',exact:true}).click();await form().getByLabel('Título de la tarea',{exact:true}).fill(title);}
async function save(){await form().getByRole('button',{name:'Crear tarea',exact:true}).click();await form().waitFor({state:'hidden'});await detail().waitFor();}
async function selectAreas(names){await form().getByRole('button',{name:'Área',exact:true}).click();for(const name of names)await form().getByRole('group',{name:'Áreas disponibles',exact:true}).getByRole('checkbox',{name,exact:true}).check();await form().getByRole('button',{name:'Listo',exact:true}).click();}
async function pick(label,query,title){const input=form().getByRole('combobox',{name:label,exact:true});await input.fill(query);await form().getByRole('option',{name:title,exact:true}).click();}
try{
 await page.goto(origin+'/#Inicio');await page.waitForLoadState('networkidle');
 await check('Alta simple, sin Hito ni Depende de ni explicaciones; enlace opcional',async()=>{
  await create('Tarea individual sin vínculos');
  assert.deepEqual(await form().locator('.field').evaluateAll(fields=>fields.map(field=>field.querySelector('label')?.textContent?.replace(/\s*\*$/,'').trim()).filter(Boolean).slice(0,7)),['Título de la tarea','Descripción','Área','Proyecto o línea','Enlace (opcional)','Quién ejecuta','Referente DU']);
  assert.equal(await form().getByRole('combobox',{name:'Tarea de la que depende',exact:true}).count(),0);assert.equal(await form().getByLabel('Asignación',{exact:true}).count(),0);assert.equal(await form().getByRole('button',{name:'Área',exact:true}).getAttribute('aria-expanded'),'false');
  assert.equal(await form().getByLabel('Hito',{exact:true}).count(),0);assert.equal(await form().getByRole('group',{name:'Depende de (deben terminar primero)',exact:true}).count(),0);assert.equal(await form().locator('.field>small,.modal-description').count(),0);
  assert.equal(await form().getByLabel('Enlace (opcional)',{exact:true}).getAttribute('required'),null);await save();const row=state.data.tasks.at(-1);assert.equal(row.areaId,null);assert.ok(!row.projectId);assert.equal(row.ownerId,'persona05');
 });
 await check('El buscador de proyecto filtra, limpia y permite elegir con el teclado',async()=>{
  await create('Tarea con proyecto y enlace');const project=form().getByRole('combobox',{name:'Proyecto o línea',exact:true});
  await project.focus();assert.equal(await project.getAttribute('aria-expanded'),'false');assert.equal(await form().getByRole('listbox').count(),0);
  await project.press('ArrowDown');await project.press('ArrowUp');assert.equal(await form().getByRole('listbox').count(),0);
  await project.fill('p');assert.equal(await project.getAttribute('aria-expanded'),'true');await form().getByRole('option',{name:'Presentación presupuestaria',exact:true}).waitFor();
  await project.fill('');assert.equal(await form().getByRole('listbox').count(),0);assert.equal(await form().getByText('No se encontraron resultados.',{exact:true}).count(),0);
  await project.fill('   ');assert.equal(await form().getByRole('listbox').count(),0);
  await project.fill('no existe');await form().getByText('No se encontraron resultados.',{exact:true}).waitFor();
  await project.fill('presupuestaria');await project.press('ArrowDown');assert.ok(await project.getAttribute('aria-activedescendant'));await project.press('Enter');assert.equal(await project.inputValue(),'Presentación presupuestaria');
  await form().getByRole('button',{name:'Quitar proyecto o línea',exact:true}).click();assert.equal(await form().getByRole('listbox').count(),0);await project.press('Escape');assert.equal(await project.inputValue(),'');
  await pick('Proyecto o línea','presupuestaria','Presentación presupuestaria');await form().getByLabel('Enlace (opcional)',{exact:true}).fill('https://example.edu/documento');await save();const row=state.data.tasks.at(-1);assert.equal(row.projectId,'p1');assert.equal(row.referenceUrl,'https://example.edu/documento');assert.equal(await detail().getByRole('link',{name:'Abrir enlace',exact:false}).getAttribute('href'),'https://example.edu/documento');
 });
 await check('Área y proyecto pueden elegirse juntos; responsable automático',async()=>{
  await create('Tarea con área y proyecto');await form().getByLabel('Descripción',{exact:true}).fill('Confirmar la persona destinataria. Fuente: Apuntes de prueba.pdf, página 7. No se infiere vencimiento.');await selectAreas(['Universidad','UEICEE']);await pick('Proyecto o línea','presupuestaria','Presentación presupuestaria');assert.equal(await form().getByLabel('Referente DU',{exact:true}).inputValue(),'persona05');await save();const row=state.data.tasks.at(-1);assert.equal(row.areaId,'universidad');assert.equal(row.projectId,'p1');assert.equal(row.ownerId,'persona05');assert.deepEqual(row.areaIds,['universidad','ueicee']);await detail().locator('.task-detail-meta .area-chip').first().waitFor();assert.deepEqual(await detail().locator('.task-detail-meta .area-chip').allTextContents(),['Universidad','UEICEE']);const chipColors=await detail().locator('.task-detail-meta .area-chip').evaluateAll(chips=>chips.map(chip=>getComputedStyle(chip).backgroundColor));assert.equal(new Set(chipColors).size,2);await detail().getByRole('button',{name:'Editar ficha',exact:true}).click();await form().getByRole('button',{name:'Área',exact:true}).click();assert.equal(await form().getByRole('checkbox',{name:'Universidad',exact:true}).isChecked(),true);assert.equal(await form().getByRole('checkbox',{name:'UEICEE',exact:true}).isChecked(),true);await form().getByRole('button',{name:'Listo',exact:true}).click();await form().getByRole('button',{name:'Cancelar',exact:true}).click();
 });
 await check('La ficha pone responsable y proyecto primero, compacta los vacíos y conserva las acciones secundarias',async()=>{
  const overview=detail().locator('.task-detail-overview'),meta=detail().locator('.task-detail-meta'),followup=detail().locator('.task-followup');
  assert.deepEqual(await detail().getByRole('tab').allTextContents(),['Detalle','Actividad']);
  assert.ok((await meta.innerText()).includes('Persona 05'));assert.ok((await meta.innerText()).includes('Presentación presupuestaria'));const description=detail().locator('.task-detail-description');await description.waitFor();assert.match(await description.innerText(),/Confirmar la persona destinataria\./);assert.match(await description.innerText(),/No se infiere vencimiento\./);assert.equal(await detail().getByText('Apuntes de prueba.pdf',{exact:false}).isVisible().catch(()=>false),false);
  assert.equal(await detail().locator('.updates-panel .empty-inline').count(),0);assert.equal(await followup.getAttribute('class').then(value=>value.includes('is-empty')),true);
  assert.ok(await detail().evaluate(dialog=>{const overview=dialog.querySelector('.task-detail-overview').getBoundingClientRect(),followup=dialog.querySelector('.task-followup').getBoundingClientRect();return overview.top<followup.top;}));
  assert.equal(await detail().getByRole('button',{name:'Eliminar tarea',exact:true}).isVisible().catch(()=>false),false);
  await detail().getByRole('button',{name:'Más acciones',exact:true}).click();await detail().getByRole('button',{name:'Eliminar tarea',exact:true}).click();await form().getByRole('heading',{name:'Eliminar tarea',exact:true}).waitFor();await form().getByRole('button',{name:'Cancelar',exact:true}).click();
  assert.equal(state.data.tasks.at(-1).title,'Tarea con área y proyecto');
  await detail().getByRole('button',{name:'Más secciones de la tarea',exact:true}).click();await detail().getByRole('button',{name:'Más secciones de la tarea',exact:true}).press('Escape');assert.equal(await detail().isVisible(),true);
  assert.equal(await detail().locator('.record-management-details').getAttribute('open'),null);await detail().locator('.record-management-details>summary').click();await detail().getByText('Fecha original',{exact:true}).waitFor();await detail().locator('.record-management-details').getByText('Apuntes de prueba.pdf',{exact:false}).waitFor();assert.equal(state.data.tasks.at(-1).description,'Confirmar la persona destinataria. Fuente: Apuntes de prueba.pdf, página 7. No se infiere vencimiento.');await detail().locator('.record-management-details>summary').click();
  await page.screenshot({path:'test-results/portfolio-task-detail-desktop.png',fullPage:true});
 });
 await check('Actividad reúne avances y comentarios sin perder edición, versiones ni auditoría',async()=>{
  const taskId=state.data.tasks.at(-1).id;
  await detail().getByRole('tab',{name:'Actividad',exact:true}).click();const activity=detail().getByRole('region',{name:'Actividad',exact:true}),filters=activity.getByRole('group',{name:'Filtrar actividad',exact:true});
  await activity.getByRole('button',{name:'Agregar actualización',exact:true}).click();await form().getByLabel('Actualización',{exact:true}).fill('Avance de prueba para la ficha limpia');await form().getByRole('button',{name:'Guardar actualización',exact:true}).click();await form().waitFor({state:'hidden'});
  await filters.getByRole('button',{name:'Actualizaciones',exact:true}).click();const update=activity.locator('.record-activity-entry[data-entry-kind="update"]');assert.equal(await update.count(),1);await update.getByRole('button',{name:'Editar actualización',exact:true}).click();await form().getByLabel('Actualización',{exact:true}).fill('Avance de prueba corregido');await form().getByRole('button',{name:'Guardar cambios',exact:true}).click();await form().waitFor({state:'hidden'});await update.locator('summary').filter({hasText:'Ver versiones anteriores'}).click();await update.getByText('Avance de prueba para la ficha limpia',{exact:true}).waitFor();assert.equal(state.data.comments.find(row=>row.targetId===taskId&&row.entryType==='update').previousVersions.length,1);
  await activity.getByRole('button',{name:'Comentar',exact:true}).click();await form().getByLabel('Comentario',{exact:true}).fill('Consulta de prueba en la ficha limpia');await form().getByRole('button',{name:'Guardar cambios',exact:true}).click();await form().waitFor({state:'hidden'});
  await filters.getByRole('button',{name:'Toda la actividad',exact:true}).click();assert.equal(await activity.locator('.record-activity-entry[data-entry-kind="update"]').count(),1);assert.equal(await activity.locator('.record-activity-entry[data-entry-kind="comment"]').count(),1);
  await filters.getByRole('button',{name:'Comentarios',exact:true}).click();assert.equal(await activity.locator('.record-activity-entry[data-entry-kind="update"]').count(),0);const comment=activity.locator('.record-activity-entry[data-entry-kind="comment"]');await comment.getByRole('button',{name:'Editar comentario',exact:true}).click();await form().getByLabel('Comentario',{exact:true}).fill('Consulta de prueba editada');await form().getByRole('button',{name:'Guardar cambios',exact:true}).click();await form().waitFor({state:'hidden'});await comment.getByText('Consulta de prueba editada',{exact:true}).waitFor();
  assert.equal(state.data.comments.find(row=>row.targetId===taskId&&row.entryType!=='update').authorId,'persona05');
  await filters.getByRole('button',{name:'Cambios',exact:true}).click();await activity.getByRole('region',{name:'Historial de cambios',exact:true}).waitFor();await page.waitForFunction(()=>document.querySelector('[aria-label="Historial de cambios"]')?.getAttribute('aria-busy')==='false');
  await detail().getByRole('tab',{name:'Detalle',exact:true}).click();
 });
 await check('Documentos y ficha compacta siguen accesibles en móvil sin desbordamiento',async()=>{
  const taskId=state.data.tasks.at(-1).id;
  await detail().getByRole('button',{name:'Más secciones de la tarea',exact:true}).click();await detail().getByRole('button',{name:'Documentos',exact:true}).click();await detail().getByRole('button',{name:'Agregar enlace',exact:true}).click();await form().getByLabel('Título del documento',{exact:true}).fill('Documento de prueba de la ficha');await form().getByLabel('URL',{exact:true}).fill('https://example.edu/evidencia');await form().getByRole('button',{name:'Guardar cambios',exact:true}).click();await form().waitFor({state:'hidden'});await detail().getByText('Documento de prueba de la ficha',{exact:true}).waitFor();assert.ok(state.data.links.some(link=>link.targetId===taskId&&link.title==='Documento de prueba de la ficha'));
  await detail().getByRole('tab',{name:'Detalle',exact:true}).click();await page.setViewportSize({width:390,height:844});await page.waitForFunction(()=>document.querySelector('.sidebar').getBoundingClientRect().right<=1);assert.ok(await detail().evaluate(dialog=>dialog.scrollWidth<=dialog.clientWidth+1));assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));await page.screenshot({path:'test-results/portfolio-task-detail-mobile.png',fullPage:true});await page.setViewportSize({width:1360,height:1000});
 });
 await check('El área es opcional respecto al proyecto: se permite sólo área',async()=>{
  await create('Tarea con solo área');await selectAreas(['Universidad']);await save();assert.equal(state.data.tasks.at(-1).areaId,'universidad');assert.ok(!state.data.tasks.at(-1).projectId);
 });
 await check('La ficha y los filtros ya no ofrecen subtareas',async()=>{
  await create('Tarea con descripción ampliada');await form().getByLabel('Descripción',{exact:true}).fill('Primer paso. Segundo paso. Detalle completo.');await save();const row=state.data.tasks.at(-1);assert.equal(row.parentTaskId,null);assert.equal(row.description,'Primer paso. Segundo paso. Detalle completo.');assert.equal(await detail().getByRole('button',{name:'Crear subtarea',exact:true}).count(),0);
  await detail().getByRole('button',{name:'Más secciones de la tarea',exact:true}).click();await detail().getByRole('button',{name:'Trabajo vinculado',exact:true}).click();assert.equal(await detail().getByRole('heading',{name:/Subtareas/}).count(),0);await closeDetail();
  await page.getByRole('button',{name:'Más filtros',exact:true}).click();assert.equal(await page.getByRole('option',{name:'Subtareas',exact:true}).count(),0);await page.getByRole('button',{name:'Más filtros',exact:true}).click();await page.locator('.task-name').filter({hasText:row.title}).click();
 });
 await check('El bloqueo se registra dentro de la tarea sin repetir responsable, vínculo ni estado',async()=>{
  const taskId=state.data.tasks.at(-1).id;await detail().getByRole('button',{name:'Registrar bloqueo',exact:true}).click();await form().getByText('Tarea: Tarea con descripción ampliada',{exact:true}).waitFor();
  for(const label of ['Vincular con','Tarea vinculada','Responsable de seguimiento DU','Impacto sobre la entrega'])assert.equal(await form().getByLabel(label,{exact:true}).count(),0);
  await form().getByLabel('¿Qué está pasando?',{exact:true}).fill('Falta confirmar los datos');await form().getByLabel('¿De quién depende? (opcional)',{exact:true}).fill('Universidad');await form().getByLabel('Próxima gestión (opcional)',{exact:true}).fill('Consultar al área');await form().getByRole('button',{name:'Guardar seguimiento',exact:true}).click();await form().waitFor({state:'hidden'});assert.equal(state.data.issues.at(-1).taskId,taskId);assert.equal(state.data.issues.at(-1).projectId,null);assert.equal(state.data.tasks.find(task=>task.id===taskId).status,'En espera');
 });
 await check('La banderita ordena una sola lista y conserva el cambio al recargar',async()=>{
  await closeDetail();const title='Tarea con solo área',row=()=>page.locator('.panel-task-row').filter({has:page.getByRole('button',{name:title,exact:true})});
  await row().getByRole('button',{name:'Marcar como prioritaria: '+title,exact:true}).click();await page.waitForFunction(title=>[...document.querySelectorAll('.panel-task-row')].find(row=>row.querySelector('.task-name')?.textContent===title)?.dataset.priority==='true',title);assert.equal(state.data.tasks.find(task=>task.title===title).panelPriority,true);assert.equal(state.data.tasks.find(task=>task.title===title).priority,'Alta');
  await page.reload();await row().getByRole('button',{name:'Quitar prioridad de '+title,exact:true}).click();await page.waitForFunction(title=>[...document.querySelectorAll('.panel-task-row')].find(row=>row.querySelector('.task-name')?.textContent===title)?.dataset.priority==='false',title);assert.equal(state.data.tasks.find(task=>task.title===title).panelPriority,false);assert.equal(state.data.tasks.find(task=>task.title===title).priority,'Media');
 });
 await check('Coordinación puede asignar a otra persona y la integrante sólo ve sus opciones permitidas',async()=>{
  identity={id:'verified-persona01',email:emails.persona01,provider:'google',verified:true};await page.reload();await page.waitForLoadState('networkidle');await create('Tarea asignada por coordinación');const collaborators=form().getByRole('group',{name:'Colaboradores',exact:true}),responsible=form().getByLabel('Referente DU',{exact:true});assert.equal(await collaborators.getByRole('checkbox',{name:'Persona 01',exact:true}).count(),0);await collaborators.getByRole('checkbox',{name:'Persona 05',exact:true}).check();await responsible.selectOption('persona05');assert.equal(await collaborators.getByRole('checkbox',{name:'Persona 05',exact:true}).count(),0);await responsible.selectOption('persona01');assert.equal(await collaborators.getByRole('checkbox',{name:'Persona 05',exact:true}).isChecked(),false);await collaborators.getByRole('checkbox',{name:'Persona 06',exact:true}).check();await collaborators.getByRole('checkbox',{name:'Persona 02',exact:true}).check();await selectAreas(['UEICEE']);assert.equal(await responsible.inputValue(),'persona06');assert.equal(await collaborators.getByRole('checkbox',{name:'Persona 06',exact:true}).count(),0);assert.equal(await collaborators.getByRole('checkbox',{name:'Persona 02',exact:true}).isChecked(),true);await save();assert.equal(state.data.tasks.at(-1).ownerId,'persona06');assert.deepEqual(state.data.tasks.at(-1).collaborators,['persona02']);await detail().getByRole('button',{name:'Editar ficha',exact:true}).click();assert.equal(await collaborators.getByRole('checkbox',{name:'Persona 06',exact:true}).count(),0);assert.equal(await collaborators.getByRole('checkbox',{name:'Persona 02',exact:true}).isChecked(),true);await form().getByRole('button',{name:'Cancelar',exact:true}).click();
  identity={id:'verified-persona05',email:emails.persona05,provider:'google',verified:true};await page.reload();await page.waitForLoadState('networkidle');await create('Opciones permitidas');await selectAreas(['Universidad','UEICEE']);assert.equal(await form().getByLabel('Referente DU',{exact:true}).inputValue(),'persona05');assert.deepEqual(await form().getByLabel('Referente DU',{exact:true}).locator('option').evaluateAll(options=>options.filter(option=>option.value).map(option=>option.value)),['persona05']);
 });
 await page.screenshot({path:'test-results/crear-tarea-opciones-desktop.png',fullPage:true});
 await check('Área múltiple se abre, se cierra y permite quitar selecciones con teclado y en móvil',async()=>{const area=form().getByRole('button',{name:'Área',exact:true});await area.scrollIntoViewIfNeeded();await area.press('ArrowDown');await form().getByRole('group',{name:'Áreas disponibles',exact:true}).waitFor();await form().getByRole('checkbox',{name:'Universidad',exact:true}).press('Escape');assert.equal(await area.getAttribute('aria-expanded'),'false');await page.setViewportSize({width:360,height:800});await area.click();assert.equal(await form().getByRole('checkbox',{name:'Universidad',exact:true}).isChecked(),true);await form().getByRole('checkbox',{name:'Universidad',exact:true}).uncheck();await form().getByRole('checkbox',{name:'UEICEE',exact:true}).uncheck();await form().getByRole('button',{name:'Listo',exact:true}).click();assert.match(await area.innerText(),/Seleccionar áreas/);await area.click();await form().getByRole('checkbox',{name:'Universidad',exact:true}).check();await form().getByRole('checkbox',{name:'UEICEE',exact:true}).check();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);await page.screenshot({path:'test-results/crear-tarea-areas-mobile.png',fullPage:true});await form().getByRole('button',{name:'Listo',exact:true}).click();await save();assert.deepEqual(state.data.tasks.at(-1).areaIds,['universidad','ueicee']);await page.reload();await page.locator('.task-name').filter({hasText:'Opciones permitidas'}).click();await detail().getByRole('button',{name:'Editar ficha',exact:true}).click();await area.click();await form().getByRole('button',{name:'Quitar todas',exact:true}).click();await form().getByRole('button',{name:'Listo',exact:true}).click();await form().getByRole('button',{name:'Guardar cambios',exact:true}).click();await form().waitFor({state:'hidden'});assert.deepEqual(state.data.tasks.find(task=>task.title==='Opciones permitidas').areaIds,[]);});

 await page.setViewportSize({width:1360,height:1000});
 await check('La ejecución de un área se distingue del seguimiento DU y se puede cambiar sin reasignar',async()=>{
  await create('Entrega que ejecuta un área');await pick('Proyecto o línea','presupuestaria','Presentación presupuestaria');
  await form().getByLabel('Quién ejecuta',{exact:true}).selectOption('area');await form().getByLabel('Área responsable de ejecución',{exact:true}).selectOption('sstedu');assert.equal(await form().getByLabel('Referente DU',{exact:true}).inputValue(),'persona05');await save();
  const row=state.data.tasks.at(-1);assert.equal(row.executionType,'area');assert.equal(row.executionAreaId,'sstedu');assert.equal(row.ownerId,'persona05');
  const execution=detail().locator('.task-detail-meta>div').filter({has:page.getByText('Responsable de ejecución',{exact:true})});await execution.getByText('SSTEDU',{exact:true}).waitFor();await detail().getByText('Seguimiento DU',{exact:true}).waitFor();
  await detail().getByRole('button',{name:'Editar ficha',exact:true}).click();await form().getByLabel('Quién ejecuta',{exact:true}).selectOption('du');await form().getByLabel('Motivo del cambio',{exact:true}).fill('El referente DU ejecuta esta entrega');await form().getByRole('button',{name:'Guardar cambios',exact:true}).click();await form().waitFor({state:'hidden'});
  assert.equal(state.data.tasks.find(task=>task.id===row.id).executionAreaId,null);assert.equal(state.data.tasks.find(task=>task.id===row.id).ownerId,'persona05');await detail().getByText('Responsable',{exact:true}).waitFor();assert.equal(await detail().getByText('Seguimiento DU',{exact:true}).count(),0);
  await closeDetail();await page.reload();await page.locator('.task-name').filter({hasText:'Entrega que ejecuta un área'}).click();await detail().getByText('Responsable',{exact:true}).waitFor();assert.equal(await detail().getByText('Seguimiento DU',{exact:true}).count(),0);
 });
 await check('Las tareas anteriores muestran la ejecución por confirmar sin atribuirla al área de contexto',async()=>{
  await closeDetail();const row=state.data.tasks.find(task=>task.title==='Preparar informe de Universidad'),before=structuredClone(row);await page.locator('.task-name').filter({hasText:row.title}).click();await detail().getByText('Por confirmar',{exact:true}).waitFor();await detail().getByText('Seguimiento DU',{exact:true}).waitFor();
  await detail().getByRole('button',{name:'Editar ficha',exact:true}).click();assert.equal(await form().getByLabel('Quién ejecuta',{exact:true}).inputValue(),'unspecified');await form().getByRole('button',{name:'Cancelar',exact:true}).click();assert.deepEqual(state.data.tasks.find(task=>task.id===row.id),before);
 });


 async function showTask(title){
  await closeDetail();const search=page.getByRole('textbox',{name:'Buscar en DU Equipo',exact:true});await search.fill(title);await page.locator('.search-result-tasks').filter({hasText:title}).click();await detail().getByRole('heading',{name:title,exact:true}).waitFor();
 }
 function fixtureTask(title,extra={}){
  const made=execute(state,'persona05',{id:crypto.randomUUID(),kind:'create',entity:'tasks',data:{title,ownerId:'persona05',projectId:'p1',...extra}});state=made.state;return state.data.tasks.find(row=>row.id===made.result.id);
 }
 async function refresh(){await closeDetail();const response=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/state');await page.getByRole('button',{name:'Actualizar datos del equipo',exact:true}).click();await response;}
 await check('Finalizar exige confirmar; Cancelar y Escape conservan la tarea y no envían cambios',async()=>{
  await create('Finalización con confirmación');await pick('Proyecto o línea','presupuestaria','Presentación presupuestaria');await save();
  const row=state.data.tasks.at(-1),before=structuredClone(state),count=taskCommands.length,finish=detail().getByRole('button',{name:'Marcar como finalizada',exact:true});
  await finish.click();await form().getByRole('heading',{name:'¿Estás seguro que querés marcar como finalizada esta tarea?',exact:true}).waitFor();assert.equal(await form().getByText(row.title,{exact:true}).count(),1);assert.equal(taskCommands.length,count);assert.equal(state.data.tasks.find(task=>task.id===row.id).status,'Pendiente');
  await form().getByRole('button',{name:'Cancelar',exact:true}).click();await form().waitFor({state:'hidden'});assert.deepEqual(state,before);
  await finish.click();await page.keyboard.press('Escape');await form().waitFor({state:'hidden'});assert.equal(taskCommands.length,count);assert.deepEqual(state,before);
  await finish.click();await form().getByRole('button',{name:'Sí, finalizar tarea',exact:true}).click();await form().waitFor({state:'hidden'});await detail().locator('.detail-badges').getByText('Terminada',{exact:true}).waitFor();
  const done=state.data.tasks.find(task=>task.id===row.id);assert.equal(done.status,'Terminada');assert.ok(done.completedAt);assert.equal(done.ownerId,row.ownerId);assert.equal(done.projectId,row.projectId);assert.equal(taskCommands.length,count+1);assert.equal(taskCommands.at(-1).kind,'transition_task');assert.equal(taskCommands.at(-1).data.status,'Terminada');assert.equal(await finish.count(),0);assert.deepEqual(state.snapshots,before.snapshots);
 });
 await check('Una dependencia pendiente o una versión desactualizada impiden finalizar sin guardar cambios parciales',async()=>{
  const dependency=fixtureTask('Entrega previa para finalizar'),blocked=fixtureTask('Entrega con dependencia',{dependsOnIds:[dependency.id]});await refresh();await showTask(blocked.title);
  await detail().getByRole('button',{name:'Marcar como finalizada',exact:true}).click();const before=structuredClone(state);await form().getByRole('button',{name:'Sí, finalizar tarea',exact:true}).click();await form().getByRole('alert').waitFor();assert.equal(state.data.tasks.find(task=>task.id===blocked.id).status,'Pendiente');assert.deepEqual(state,before);await form().getByRole('button',{name:'Cancelar',exact:true}).click();
  const concurrent=fixtureTask('Entrega con edición concurrente');await refresh();await showTask(concurrent.title);await detail().getByRole('button',{name:'Marcar como finalizada',exact:true}).click();
  state=execute(state,'persona05',{id:crypto.randomUUID(),kind:'update',entity:'tasks',entityId:concurrent.id,expectedVersion:concurrent.version,data:{description:'Se precisó el alcance durante la confirmación',reason:'Edición simultánea de prueba'}}).state;
  const latest=structuredClone(state);await form().getByRole('button',{name:'Sí, finalizar tarea',exact:true}).click();await form().getByRole('alert').waitFor();assert.deepEqual(state,latest);await form().getByRole('button',{name:'Cancelar',exact:true}).click();
 });
 await check('La finalización conserva la evidencia obligatoria y queda disponible en móvil',async()=>{
  const row=fixtureTask('Entrega con evidencia obligatoria',{requiresEvidence:true});await refresh();await showTask(row.title);await page.setViewportSize({width:390,height:844});
  assert.ok(await detail().evaluate(dialog=>dialog.scrollWidth<=dialog.clientWidth+1));await detail().getByRole('button',{name:'Marcar como finalizada',exact:true}).click();const count=taskCommands.length;
  await form().getByRole('button',{name:'Sí, finalizar tarea',exact:true}).click();assert.equal(taskCommands.length,count);assert.equal(state.data.tasks.find(task=>task.id===row.id).status,'Pendiente');
  await form().getByLabel('Enlace de evidencia',{exact:true}).fill('https://example.edu/entrega-final');await form().getByRole('button',{name:'Sí, finalizar tarea',exact:true}).click();await form().waitFor({state:'hidden'});
  assert.equal(state.data.tasks.find(task=>task.id===row.id).status,'Terminada');assert.ok(state.data.tasks.find(task=>task.id===row.id).links.some(link=>link.url==='https://example.edu/entrega-final'));await page.setViewportSize({width:1360,height:1000});
 });
 await check('Las tareas con validación sólo se finalizan desde la entrega enviada y por quien puede aprobar',async()=>{
  const row=fixtureTask('Entrega que necesita validación',{requiresValidation:true,validatorId:'persona01'});state=execute(state,'persona05',{id:crypto.randomUUID(),kind:'transition_task',entityId:row.id,expectedVersion:row.version,data:{status:'En curso',note:'Preparación iniciada'}}).state;await refresh();await showTask(row.title);
  assert.equal(await detail().getByRole('button',{name:'Marcar como finalizada',exact:true}).count(),0);
  const current=state.data.tasks.find(task=>task.id===row.id);state=execute(state,'persona05',{id:crypto.randomUUID(),kind:'transition_task',entityId:row.id,expectedVersion:current.version,data:{status:'Para validar',note:'Entrega preparada para aprobación'}}).state;await refresh();await showTask(row.title);assert.equal(await detail().getByRole('button',{name:'Marcar como finalizada',exact:true}).count(),0);
  identity={id:'verified-persona01',email:emails.persona01,provider:'google',verified:true};await page.reload();await page.waitForLoadState('networkidle');await showTask(row.title);await detail().getByRole('button',{name:'Marcar como finalizada',exact:true}).click();assert.equal(await form().getByLabel('Observación de validación',{exact:true}).getAttribute('required'),'');
  await form().getByLabel('Observación de validación',{exact:true}).fill('Entrega revisada y aprobada');await form().getByRole('button',{name:'Sí, finalizar tarea',exact:true}).click();await form().waitFor({state:'hidden'});const approved=state.data.tasks.find(task=>task.id===row.id);assert.equal(approved.status,'Terminada');assert.equal(approved.validatedBy,'persona01');assert.ok(approved.validatedAt);
  identity={id:'verified-persona06',email:emails.persona06,provider:'google',verified:true};await page.reload();await page.waitForLoadState('networkidle');await showTask('Entrega con edición concurrente');assert.equal(await detail().getByRole('button',{name:'Marcar como finalizada',exact:true}).count(),0);
 });
 await check('Una integrante puede tomar y crear tareas de un proyecto con otra referente',async()=>{
  const project=state.data.projects.find(row=>row.id==='p1');
  assert.ok(!project.members.includes('persona06'));
  await detail().getByRole('button',{name:'Más acciones',exact:true}).click();
  await detail().getByRole('button',{name:'Asignarme',exact:true}).click();
  await form().getByRole('button',{name:'Asignarme',exact:true}).click();
  await form().waitFor({state:'hidden'});
  assert.equal(state.data.tasks.find(row=>row.title==='Entrega con edición concurrente').ownerId,'persona06');
  await create('Seguimiento a mi cargo');
  await pick('Proyecto o línea','presupuestaria',project.title);
  assert.equal(await form().getByLabel('Referente DU',{exact:true}).inputValue(),'persona06');
  await save();
  assert.equal(state.data.tasks.at(-1).ownerId,'persona06');
  assert.deepEqual(state.data.projects.find(row=>row.id===project.id),project);
 });
 await check('El formato se ve mientras se edita la descripción y queda guardado',async()=>{
  const title='Preparar material de revisión';
  const heading='Revisar criterios',steps='Primer paso\nSegundo paso';
  const plain=heading+'\n\n'+steps;
  await create(title);
  const description=form().getByRole('textbox',{name:'Descripción',exact:true});
  await description.fill(plain);
  await save();
  const body=detail().locator('.task-detail-description');
  assert.equal(await body.innerText(),plain);

  await detail().getByRole('button',{name:'Editar ficha',exact:true}).click();
  const editorLines=()=>description.evaluate(element=>Array.from(element.children,child=>child.textContent).join('\n'));
  assert.equal(await editorLines(),plain);
  await description.evaluate(element=>{
   element.focus();
   const selection=window.getSelection(),range=document.createRange();
   range.selectNodeContents(element.firstElementChild);
   selection.removeAllRanges();selection.addRange(range);
  });
  await form().getByRole('button',{name:'Negrita',exact:true}).click();
  assert.equal(await description.locator('b,strong').innerText(),heading);
  await description.press('Control+i');
  assert.equal(await description.locator('i,em').innerText(),heading);
  assert.equal(await editorLines(),plain);
  await description.evaluate(element=>{
   const selection=window.getSelection(),range=document.createRange();
   range.setStart(element.children[2],0);range.setEnd(element.lastElementChild,element.lastElementChild.childNodes.length);
   selection.removeAllRanges();selection.addRange(range);
  });
  await form().getByRole('button',{name:'Lista con viñetas',exact:true}).click();
  assert.deepEqual(await description.locator('ul li').allTextContents(),['Primer paso','Segundo paso']);
  await form().getByLabel('Motivo del cambio',{exact:true}).fill('Organizar las instrucciones de la tarea');
  await form().getByRole('button',{name:'Guardar cambios',exact:true}).click();
  await form().waitFor({state:'hidden'});
  const saved=state.data.tasks.find(task=>task.title===title);
  assert.equal(saved.description,heading+'\n\n• Primer paso\n• Segundo paso');
  assert.deepEqual(saved.descriptionFormatting,[{start:0,end:heading.length,marks:['bold','italic']}]);
  await page.reload();
  await showTask(title);
  assert.equal(await body.locator('strong').innerText(),heading);
  assert.equal(await body.locator('em').innerText(),heading);
  assert.deepEqual(await body.locator('.rich-text-bullet').allTextContents(),['•Primer paso','•Segundo paso']);
  await detail().getByRole('button',{name:'Editar ficha',exact:true}).click();
  assert.equal(await description.locator('strong').innerText(),heading);
  assert.equal(await description.locator('em').innerText(),heading);
  await form().getByRole('button',{name:'Cancelar',exact:true}).click();
 });
 await check('La edición muestra el formato guardado con el editor anterior',async()=>{
  const title='Tarea con formato anterior';
  const saved='****Punto de partida****\n\n• Revisar documentación';
  fixtureTask(title,{description:saved});
  identity={id:'verified-persona05',email:emails.persona05,provider:'google',verified:true};
  await page.reload();
  await showTask(title);
  await detail().getByRole('button',{name:'Editar ficha',exact:true}).click();
  const description=form().getByRole('textbox',{name:'Descripción',exact:true});
  assert.equal(await description.locator('strong').innerText(),'Punto de partida');
  assert.equal(await description.locator('ul li').innerText(),'Revisar documentación');
  assert.doesNotMatch(await description.innerText(),/\*/);
  await form().getByRole('button',{name:'Cancelar',exact:true}).click();
  assert.equal(state.data.tasks.find(task=>task.title===title).description,saved);
 });
 assert.deepEqual(errors,[]);
}catch(error){await page.screenshot({path:'test-results/task-form-options-failure.png',fullPage:true});console.error(error.stack);process.exitCode=1;}
finally{await writeFile('test-results/task-form-options-browser.json',JSON.stringify({passed,errors,isolated:true},null,2));await browser.close();}
