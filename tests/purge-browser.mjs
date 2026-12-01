import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir,writeFile} from 'node:fs/promises';
import {legacyInstitutionalState as institutionalState} from './helpers/legacy-team.ts';
import {execute} from '../shared/domain.ts';
import {deletionPlan} from '../shared/deletion.ts';
import {api} from '../server/api.ts';
import {dateInBA,weekStart} from '../shared/model.ts';
const require=createRequire(import.meta.url),{chromium}=require('playwright');
const origin=process.env.DU_TEST_ORIGIN??'http://127.0.0.1:4173',emails={persona01:'persona01@example.edu',persona02:'persona02@example.edu',persona05:'persona05@example.edu'},identity={id:'verified-persona05',email:emails.persona05,provider:'google',verified:true};
let state=institutionalState('purge-browser',emails,emails.persona01),failSave=false,commandCount=0;
function seed(kind,entity,data,entityId,actor='persona05'){const result=execute(state,actor,{id:crypto.randomUUID(),kind,entity,data,entityId,expectedVersion:entityId?state.data[entity].find(r=>r.id===entityId)?.version:undefined});state=result.state;return result.result.id;}
function remove(entity,id,actor='persona05'){return seed('delete',entity,{reason:'x',confirmDeletion:true,impactKey:deletionPlan(state,entity,id).key},id,actor);}
const taskId=seed('create','tasks',{title:'Tarea para borrar de Papelera',ownerId:'persona05'});seed('upsert_commitment','commitments',{taskId,weekId:weekStart(dateInBA()),result:'x',isPriority:false});remove('tasks',taskId);
const projectId=seed('create','projects',{title:'Proyecto para borrar de Papelera',outcome:'x',leadId:'persona05',scope:'du'}),projectTaskId=seed('create','tasks',{title:'Tarea activa que debe conservarse',ownerId:'persona05',projectId});seed('create','milestones',{title:'Hito del proyecto eliminado',criteria:'x',projectId,ownerType:'du',ownerId:'persona05',dueDate:dateInBA()});remove('projects',projectId);
const staleId=seed('create','tasks',{title:'Tarea que otra sesión recupera',ownerId:'persona05'});remove('tasks',staleId);
const foreignId=seed('create','tasks',{title:'Tarea eliminada de otra persona',ownerId:'persona01'},undefined,'persona01');remove('tasks',foreignId,'persona01');
const store={async load(){return structuredClone(state);},async create(){throw Error('No implicit create');},async save(_key,revision,next){if(failSave)throw Error('storage');if(state.revision!==revision)return false;state=JSON.parse(JSON.stringify(next));return true;}};
const browser=await chromium.launch({headless:true}),context=await browser.newContext({viewport:{width:1440,height:1000}}),page=await context.newPage(),errors=[],passed=[];page.setDefaultTimeout(8000);page.on('pageerror',e=>errors.push(e.message));await mkdir('test-results',{recursive:true});
await context.route('**/api/**',async route=>{const r=route.request();if(new URL(r.url()).pathname==='/api/command')commandCount++;const response=await api(new Request(r.url(),{method:r.method(),headers:r.headers(),...(r.postData()?{body:r.postData()}:{})}),store,'purge-browser',{mode:'team',identity});await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:await response.text()});});
const row=title=>page.locator('.followup-card').filter({hasText:title}),modal=()=>page.locator('dialog.form-dialog');
const confirm=()=>page.getByLabel('Entiendo que no se podrá recuperar y quiero eliminarlo definitivamente',{exact:true});
async function submit(){const response=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/command');await modal().getByRole('button',{name:'Eliminar definitivamente',exact:true}).click();return await response;}
async function check(name,run){await run();passed.push(name);console.log('PASS '+name);}
try{
 await context.route('**/api/secret-santa',route=>route.fulfill({status:204,headers:{'cache-control':'no-store'}}));
 await page.goto(origin+'/#Papelera');await page.waitForLoadState('networkidle');
 await check('Papelera permite recuperar o borrar definitivamente solo los registros autorizados y Cancelar no cambia datos',async()=>{
  assert.equal(await page.locator('.followup-card').count(),3);assert.equal(await row('Tarea eliminada de otra persona').count(),0);await row('Tarea para borrar de Papelera').getByRole('button',{name:'Recuperar tarea',exact:true}).waitFor();await row('Tarea para borrar de Papelera').getByRole('button',{name:'Eliminar definitivamente',exact:true}).click();assert.ok((await modal().innerText()).includes('No se podrá recuperar desde la app.'));await modal().getByRole('button',{name:'Cancelar',exact:true}).click();assert.ok(state.data.tasks.some(t=>t.id===taskId&&t.deletedAt));
 });
 await check('El borrado definitivo pide confirmación y un fallo conserva el formulario y el registro',async()=>{
  await row('Tarea para borrar de Papelera').getByRole('button',{name:'Eliminar definitivamente',exact:true}).click();assert.equal(await modal().locator('[minlength],[maxlength]').count(),0);const sent=commandCount;await modal().getByRole('button',{name:'Eliminar definitivamente',exact:true}).click();assert.equal(commandCount,sent);assert.ok(state.data.tasks.some(t=>t.id===taskId));await confirm().check();failSave=true;assert.equal((await submit()).status(),500);await modal().getByRole('alert').waitFor();assert.equal(await page.getByLabel('Motivo del borrado definitivo',{exact:true}).count(),0);assert.ok(state.data.tasks.some(t=>t.id===taskId&&t.deletedAt));await page.screenshot({path:'test-results/papelera-borrado-confirmacion.png',fullPage:true});failSave=false;assert.ok((await submit()).ok());await modal().waitFor({state:'hidden'});assert.ok(!state.data.tasks.some(t=>t.id===taskId));assert.ok(!state.data.commitments.some(c=>c.taskId===taskId));assert.equal(await row('Tarea para borrar de Papelera').count(),0);await page.reload();await page.waitForLoadState('networkidle');assert.equal(await row('Tarea para borrar de Papelera').count(),0);
 });
 await check('Borrar un proyecto desde Papelera conserva sus tareas activas independientes y la trazabilidad',async()=>{
  const taskBefore=structuredClone(state.data.tasks.find(t=>t.id===projectTaskId));await row('Proyecto para borrar de Papelera').getByRole('button',{name:'Eliminar definitivamente',exact:true}).click();await confirm().check();assert.ok((await submit()).ok());await modal().waitFor({state:'hidden'});assert.ok(!state.data.projects.some(p=>p.id===projectId));assert.ok(!state.data.milestones.some(m=>m.projectId===projectId));assert.deepEqual(state.data.tasks.find(t=>t.id===projectTaskId),taskBefore);assert.equal(taskBefore.projectId,null);assert.ok(state.audit.some(e=>e.entityId===projectId&&e.action==='eliminar definitivamente'));assert.ok(state.data.tasks.some(t=>t.id===foreignId&&t.deletedAt));
 });
 await check('Un registro recuperado por otra sesión no se borra con una confirmación anterior',async()=>{
  await row('Tarea que otra sesión recupera').getByRole('button',{name:'Eliminar definitivamente',exact:true}).click();await confirm().check();seed('restore_deleted','tasks',{reason:'x'},staleId);assert.equal((await submit()).status(),404);await modal().getByRole('alert').waitFor();assert.ok(state.data.tasks.some(t=>t.id===staleId&&!t.deletedAt));await modal().getByRole('button',{name:'Cancelar',exact:true}).click();await page.getByRole('button',{name:'Actualizar datos del equipo',exact:true}).click();await page.getByRole('heading',{name:'La Papelera está vacía',exact:true}).waitFor();
 });
 await check('Papelera y la confirmación definitiva se usan en móvil de 360 px sin desbordamiento',async()=>{
  const id=seed('create','tasks',{title:'Tarea de prueba para revisar la Papelera en el celular',ownerId:'persona05'});remove('tasks',id);await page.reload();await page.waitForLoadState('networkidle');await page.setViewportSize({width:360,height:800});assert.ok(!await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth));await row('Tarea de prueba para revisar').getByRole('button',{name:'Eliminar definitivamente',exact:true}).click();assert.ok(!await modal().evaluate(e=>e.scrollWidth>e.clientWidth));await page.screenshot({path:'test-results/papelera-borrado-mobile.png',fullPage:true});await modal().getByRole('button',{name:'Cancelar',exact:true}).click();assert.ok(state.data.tasks.some(t=>t.id===id&&t.deletedAt));assert.deepEqual(errors,[]);
 });
}catch(e){console.error(e.stack??e);await page.screenshot({path:'test-results/purge-failure.png',fullPage:true});process.exitCode=1;}
finally{await writeFile('test-results/purge-browser.json',JSON.stringify({passed,errors,fixture:'isolated institutional records; no production writes'},null,2));await browser.close();}
