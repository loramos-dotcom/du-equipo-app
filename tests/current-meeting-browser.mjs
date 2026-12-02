import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {chromium} from 'playwright';
import {legacyInstitutionalState as institutionalState} from './helpers/legacy-team.ts';
import {api} from '../server/api.ts';
import {execute} from '../shared/domain.ts';
import {addDays,dateInBA,rangeLabel,weekBounds,weekStart} from '../shared/model.ts';

const origin=process.env.DU_TEST_ORIGIN??'http://127.0.0.1:4361',now=new Date(),today=dateInBA(now),current=weekStart(today),previous=addDays(current,-7),next=addDays(current,7),old=addDays(current,-28),workspace='current-meeting-browser';
const emails={persona01:'coord@example.edu',persona05:'member@example.edu'};
let state=institutionalState(workspace,emails,emails.persona01,now),actor='persona01',displayToday=today;
for(const id of Object.keys(emails))state.data.members.find(member=>member.id===id).authUserId='verified-'+id;
state.data.tasks.push({id:'own-task',version:1,title:'Preparar entrega de prueba',code:'T101',ownerId:'persona01',status:'Pendiente'});
state.data.projects.push({id:'project-test',version:1,title:'Proyecto de prueba',status:'Activo'});
state.data.meetings=[{id:'m1',version:1,title:'Reunión histórica de prueba',date:addDays(old,1)+'T10:00',weekId:addDays(old,-7),planningWeekId:old,status:'Borrador',attendees:['persona01','persona05'],durations:[5,15,15,10],teamPriorities:[]}];
state.data.tasks.push(
 {id:'done-no-plan',version:1,title:'Entrega completada sin planificación',code:'T102',ownerId:'persona01',status:'Terminada',completedAt:weekBounds(previous).start+'T15:00:00Z',panelPriority:false},
 {id:'other-done',version:1,title:'Entrega de otra persona',code:'T103',ownerId:'persona05',status:'En curso',panelPriority:false},
 {id:'own-planned',version:1,title:'Entrega propia de esta semana',code:'T104',ownerId:'persona01',status:'Pendiente'},
 {id:'other-planned',version:1,title:'Entrega de otra persona para esta semana',code:'T105',ownerId:'persona05',status:'Pendiente'},
 {id:'earlier-task',version:1,title:'Entrega anterior al período revisado',ownerId:'persona01',status:'Terminada',completedAt:weekBounds(previous).start+'T02:59:59Z',panelPriority:false},
 {id:'done-late',version:1,title:'Entrega completada después',ownerId:'persona01',projectId:'project-test',status:'Terminada',dueDate:addDays(weekBounds(previous).end,-1),completedAt:weekBounds(current).start+'T03:00:00Z',panelPriority:false},
 {id:'unfinished',version:1,title:'Entrega de la semana pasada pendiente',ownerId:'persona01',status:'Pendiente',dueDate:addDays(weekBounds(previous).end,-1),panelPriority:false}
);
state.data.plans.push({id:'own-plan',version:1,weekId:current,ownerId:'persona01',taskSelections:{'own-planned':true}},{id:'other-plan',version:1,weekId:current,ownerId:'persona05',taskSelections:{'other-planned':true}});
const initialState=structuredClone(state),historical=structuredClone(state.data.meetings[0]),snapshots=JSON.stringify(state.snapshots),commands=[];
const store={load:async()=>structuredClone(state),create:async()=>{throw Error('No implicit workspace');},save:async(_key,revision,nextState)=>{if(state.revision!==revision)return false;state=structuredClone(nextState);return true;}};
const browser=await chromium.launch({headless:true}),context=await browser.newContext({viewport:{width:1440,height:1000}}),page=await context.newPage(),errors=[],passed=[];
page.setDefaultTimeout(10000);page.on('pageerror',error=>errors.push(error.message));await mkdir('test-results',{recursive:true});
await context.route(origin+'/api/**',async route=>{
 const request=route.request(),path=new URL(request.url()).pathname;
 if(path.startsWith('/api/gestion/'))return route.fulfill({json:{connected:true,issues:[],steps:[],updates:[],priorities:[]}});
 if(path.startsWith('/api/calendar/'))return route.fulfill({json:{configured:false,connected:false,events:[],connections:[]}});
 if(path==='/api/backups/status')return route.fulfill({json:{configured:false,connected:false}});
 if(path==='/api/command')commands.push(request.postDataJSON());
 const response=await api(new Request(request.url(),{method:request.method(),headers:request.headers(),...(request.postData()?{body:request.postData()}:{})}),store,workspace,{mode:'team',identity:{id:'verified-'+actor,email:emails[actor],provider:'google',verified:true}});
 if(path==='/api/state'){const data=await response.json();return route.fulfill({status:response.status,json:{...data,today:displayToday,weekStart:weekStart(displayToday)}});}
 await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:await response.text()});
});
const selector=()=>page.getByRole('group',{name:'Seleccionar semana',exact:true}),personPicker=()=>page.getByRole('group',{name:'Persona del equipo',exact:true}),review=()=>page.getByRole('region',{name:'Semana revisada',exact:true}),planning=()=>page.getByRole('region',{name:'Tareas planificadas',exact:true}),form=()=>page.locator('dialog.form-dialog');
const teamPriorities=()=>page.getByRole('region',{name:'Prioridades del equipo',exact:true});
const person=id=>personPicker().getByRole('button',{name:id==='all'?'Todo el equipo':state.data.members.find(member=>member.id===id).name,exact:true});
const reviewRow=title=>review().getByRole('article').filter({has:page.getByRole('button',{name:title,exact:true})});
async function check(name,fn){await fn();passed.push(name);console.log('PASS '+name);}
async function periods(review,planning){await page.waitForFunction(([a,b])=>{const texts=[...document.querySelectorAll('.meeting-workspace .meeting-column-heading p')].map(node=>node.textContent);return texts[0]===a&&texts[1]===b;},[rangeLabel(review),rangeLabel(planning)]);}
async function refresh(){const response=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/state');await page.getByRole('button',{name:'Actualizar datos del equipo',exact:true}).click();await response;}
async function operations(){if(!await page.locator('.meeting-operational').evaluate(element=>element.open))await page.locator('.meeting-operational>summary').click();}
async function save(label='Guardar cambios'){await form().getByRole('button',{name:label,exact:true}).click();await form().waitFor({state:'hidden'});}
try{
 await context.route('**/api/secret-santa',route=>route.fulfill({status:204,headers:{'cache-control':'no-store'}}));
 await page.goto(origin+'/#Reuni%C3%B3n%20semanal');await selector().waitFor();
 await check('Una reunión antigua no controla la vista inicial y consultar no crea otra reunión',async()=>{
  await periods(previous,current);assert.equal(await selector().locator('strong').textContent(),rangeLabel(weekStart(displayToday)));assert.equal(commands.length,0);assert.equal(state.data.meetings.length,1);assert.deepEqual(state.data.meetings[0],historical);
  await review().getByRole('heading',{name:'Semana pasada',exact:true}).waitFor();await page.getByRole('heading',{name:'Esta semana',exact:true}).waitFor();
  const [prioritiesBox,reviewBox,planningBox]=await Promise.all([teamPriorities().boundingBox(),review().boundingBox(),planning().boundingBox()]);
  assert.ok(prioritiesBox&&reviewBox&&planningBox);
  assert.ok(prioritiesBox.y+prioritiesBox.height<=reviewBox.y);
  assert.ok(Math.abs(reviewBox.y-planningBox.y)<=1&&Math.abs(reviewBox.height-planningBox.height)<=1);
  assert.ok(Math.abs(prioritiesBox.width-(planningBox.x+planningBox.width-reviewBox.x))<=1);
  const [reviewRowBox,planningRowBox]=await Promise.all([review().getByRole('article').first().boundingBox(),planning().getByRole('article').first().boundingBox()]);
  assert.ok(reviewRowBox&&planningRowBox&&Math.abs(reviewRowBox.y-planningRowBox.y)<=1);
  assert.equal(await page.getByRole('button',{name:'Agregar prioridad del equipo',exact:true}).count(),0);assert.equal(await page.getByRole('button',{name:'Iniciar reunión',exact:true}).count(),0);
  await page.screenshot({path:'test-results/portfolio-current-meeting-preview.png',fullPage:true});
 });
 await check('Los avatares son circulares y muestran quién está seleccionado, también con teclado',async()=>{
  await personPicker().waitFor();
  assert.equal(await page.getByRole('combobox',{name:'Persona del equipo',exact:true}).count(),0);
  assert.equal(await person(actor).getAttribute('aria-pressed'),'true');
  const avatar=await person('persona05').locator('.person-avatar').boundingBox();
  assert.ok(avatar&&Math.abs(avatar.width-avatar.height)<=1);
  await person('persona05').press('Enter');assert.equal(await person('persona05').getAttribute('aria-pressed'),'true');assert.equal(await person(actor).getAttribute('aria-pressed'),'false');
  await person(actor).press('Space');assert.equal(await person(actor).getAttribute('aria-pressed'),'true');assert.equal(commands.length,0);
 });
 await check('La planificación personal apunta a esta semana aun sin una reunión creada',async()=>{
  await page.getByRole('button',{name:'Planificar mi prioridad',exact:true}).click();assert.equal(await form().getByLabel('Semana del compromiso',{exact:true}).inputValue(),weekBounds(current).start);await form().getByRole('button',{name:'Cancelar',exact:true}).click();assert.equal(commands.length,0);
 });
 await check('Las tildes y cruces reflejan el resultado dentro de la semana pasada',async()=>{
  const done=reviewRow('Entrega completada sin planificación'),late=reviewRow('Entrega completada después'),pending=reviewRow('Entrega de la semana pasada pendiente');
  assert.equal(await done.count(),1);assert.equal(await done.locator('.meeting-outcome.done').textContent(),'Terminada');
  const lateBadge=late.locator('.meeting-outcome.late'),pendingBadge=pending.locator('.meeting-outcome.missed');
  assert.match(await lateBadge.textContent(),/Terminada después/);
  assert.equal(await late.getByText('Proyecto de prueba',{exact:true}).count(),1);
  assert.match(await pendingBadge.textContent(),/No terminada/);
  const lateColor=await lateBadge.evaluate(node=>getComputedStyle(node).backgroundColor);
  const missedColor=await pendingBadge.evaluate(node=>getComputedStyle(node).backgroundColor);
  const [red,green,blue]=lateColor.match(/\d+/g).map(Number);
  assert.ok(red>=green&&green>blue+8,'El fondo de una finalización tardía debe ser amarillo');
  assert.notEqual(lateColor,missedColor);
  const titleBox=await late.getByRole('button',{name:'Entrega completada después',exact:true}).boundingBox(),badgeBox=await lateBadge.boundingBox(),rowBox=await late.boundingBox();
  assert.ok(titleBox&&badgeBox&&rowBox&&rowBox.height<=90&&Math.abs(titleBox.y-badgeBox.y)<=20&&badgeBox.x>titleBox.x);
  assert.equal(await review().getByText('Entrega anterior al período revisado',{exact:true}).count(),0);assert.equal(state.data.commitments.length,0);assert.equal(commands.length,0);
  await planning().getByRole('button',{name:'Entrega propia de esta semana',exact:true}).waitFor();assert.equal(await planning().getByText('Entrega de otra persona para esta semana',{exact:true}).count(),0);
 });
 await check('El selector global cambia ambas semanas, mantiene las prioridades del equipo y no modifica datos',async()=>{
  const before=JSON.stringify(state),count=commands.length;await person('persona05').click();assert.equal(await review().getByText('Entrega completada sin planificación',{exact:true}).count(),0);
  await planning().getByRole('button',{name:'Entrega de otra persona para esta semana',exact:true}).waitFor();assert.equal(await planning().getByText('Entrega propia de esta semana',{exact:true}).count(),0);
  await page.getByRole('region',{name:'Prioridades del equipo',exact:true}).waitFor();assert.equal(await page.getByRole('combobox',{name:'Revisar compromisos de',exact:true}).count(),0);
  const task=state.data.tasks.find(task=>task.id==='other-done');state=execute(state,'persona05',{id:crypto.randomUUID(),kind:'transition_task',entityId:task.id,expectedVersion:task.version,data:{status:'Terminada',completedOn:weekBounds(previous).start,note:'Entrega terminada por la responsable'}},now).state;
  await refresh();await review().getByRole('button',{name:'Entrega de otra persona',exact:true}).waitFor();assert.equal(await person('persona05').getAttribute('aria-pressed'),'true');assert.equal(state.data.commitments.length,0);
  const completed=JSON.stringify(state);await person('all').click();await review().getByRole('button',{name:'Entrega completada sin planificación',exact:true}).waitFor();await review().getByRole('button',{name:'Entrega de otra persona',exact:true}).waitFor();
  await planning().getByRole('button',{name:'Entrega propia de esta semana',exact:true}).waitFor();await planning().getByRole('button',{name:'Entrega de otra persona para esta semana',exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Planificar tarea',exact:true}).count(),0);assert.equal(JSON.stringify(state),completed);assert.equal(commands.length,count);assert.notEqual(before,completed);await person('persona01').click();
 });
 await check('Los accesos a Mi semana conservan la persona y el período elegidos',async()=>{
  await page.getByRole('button',{name:'Ver semana pasada',exact:true}).click();const done=page.locator('.weekly-selected').getByRole('article',{name:'Entrega completada sin planificación',exact:true});await done.waitFor();await done.getByText('Terminada',{exact:true}).waitFor();assert.equal(await done.getByRole('button',{name:/Detallar avance semanal|Quitar de esta semana/}).count(),0);
  await page.locator('.sidebar').getByRole('button',{name:'Reunión semanal',exact:true}).click();await person('persona05').click();await page.getByRole('button',{name:'Ver esta semana',exact:true}).click();await page.getByRole('combobox',{name:'Dueño del plan semanal',exact:true}).waitFor();assert.equal(await page.getByRole('combobox',{name:'Dueño del plan semanal',exact:true}).inputValue(),'persona05');assert.equal(await selector().locator('strong').textContent(),rangeLabel(current));
  await page.locator('.sidebar').getByRole('button',{name:'Reunión semanal',exact:true}).click();await periods(previous,current);assert.equal(await person('persona01').getAttribute('aria-pressed'),'true');
 });
 await check('La selección histórica se conserva al actualizar y el acceso lateral vuelve a esta semana',async()=>{
  for(let index=0;index<4;index++)await selector().getByRole('button',{name:'Semana anterior',exact:true}).click();await periods(addDays(old,-7),old);await refresh();await periods(addDays(old,-7),old);assert.equal(await selector().locator('strong').textContent(),rangeLabel(old));
  await page.locator('.sidebar').getByRole('button',{name:'Reunión semanal',exact:true}).click();await periods(previous,current);assert.equal(await selector().locator('strong').textContent(),rangeLabel(weekStart(displayToday)));assert.deepEqual(state.data.meetings[0],historical);
 });
 let currentId;
 await check('Crear una reunión propone los períodos vigentes y conserva la reunión antigua',async()=>{
  await page.getByRole('button',{name:'Nueva reunión',exact:true}).click();assert.equal(await form().getByLabel('Inicio del período revisado',{exact:true}).inputValue(),weekBounds(previous).start);assert.equal(await form().getByLabel('Inicio del período a planificar',{exact:true}).inputValue(),weekBounds(current).start);
  await save('Crear reunión');currentId=state.data.meetings.find(meeting=>meeting.id!=='m1').id;await periods(previous,current);assert.deepEqual(state.data.meetings.find(meeting=>meeting.id==='m1'),historical);
 });
 await page.reload();await selector().waitFor();
 await check('La vista automática usa la reunión actual para guardar prioridades, agenda y acuerdos',async()=>{
  await periods(previous,current);assert.equal(await selector().locator('strong').textContent(),rangeLabel(weekStart(displayToday)));
  await page.getByRole('button',{name:'Agregar prioridad del equipo',exact:true}).click();await form().getByLabel('¿Qué necesita impulsar el equipo?',{exact:true}).fill('Validar la entrega de prueba');await save('Guardar prioridad');await page.getByText('Validar la entrega de prueba',{exact:true}).waitFor();
  assert.equal(commands.at(-1).kind,'meeting_priority');assert.equal(commands.at(-1).entityId,currentId);
  await operations();await page.getByRole('button',{name:'Proponer tema',exact:true}).click();await form().getByLabel('Asunto',{exact:true}).fill('Revisar entrega de prueba');await save();assert.equal(commands.at(-1).data.meetingId,currentId);assert.ok(state.data.agenda.some(item=>item.meetingId===currentId&&item.title==='Revisar entrega de prueba'));
  await operations();await page.locator('.decisions-panel .section-heading').getByRole('button',{name:'Registrar decisión',exact:true}).click();await form().getByLabel('Acuerdo concreto',{exact:true}).fill('Acordamos revisar la entrega');await save();assert.equal(commands.at(-1).data.meetingId,currentId);assert.ok(state.data.decisions.some(item=>item.meetingId===currentId&&item.text==='Acordamos revisar la entrega'));
  await page.screenshot({path:'test-results/portfolio-current-meeting-open.png',fullPage:true});
 });
 await check('Coordinación planifica para la persona elegida y la tarea conserva una sola fila',async()=>{
  await person('persona05').click();await page.getByRole('button',{name:'Planificar tarea',exact:true}).click();assert.equal(await form().getByLabel('Semana del compromiso',{exact:true}).inputValue(),weekBounds(current).start);
  assert.deepEqual(await form().getByLabel('Tarea a la que pertenece',{exact:true}).locator('option').evaluateAll(options=>options.filter(option=>option.value).map(option=>option.value)),['other-planned']);
  await form().getByLabel('¿Qué vas a lograr esta semana?',{exact:true}).fill('Confirmar entrega de prueba');await save('Crear compromiso semanal');
  assert.equal(state.data.commitments.at(-1).ownerId,'persona05');assert.equal(state.data.commitments.at(-1).weekId,current);assert.equal(await planning().getByRole('button',{name:'Entrega de otra persona para esta semana',exact:true}).count(),1);
  await page.getByText('Validar la entrega de prueba',{exact:true}).waitFor();await person('persona01').click();
 });
 await check('El selector compartido avanza períodos sin crear reuniones y vuelve a la semana actual',async()=>{
  const before=JSON.stringify(state.data.meetings),count=commands.length;await selector().getByRole('button',{name:'Semana siguiente',exact:true}).click();await periods(current,next);assert.equal(await review().getByText('Entrega completada sin planificación',{exact:true}).count(),0);
  await page.locator('.meeting-week-toolbar').getByRole('button',{name:'Esta semana',exact:true}).click();await periods(previous,current);assert.equal(JSON.stringify(state.data.meetings),before);assert.equal(commands.length,count);
 });
 await check('Dos reuniones del mismo período siguen accesibles sin cambiar de semana ni generar escrituras',async()=>{
  const original=state.data.meetings.find(meeting=>meeting.id===currentId),alternate={...structuredClone(original),id:'alternate-current',title:'Otra reunión del período',teamPriorities:[]};state.data.meetings.push(alternate);state.revision++;await refresh();
  const picker=page.getByRole('combobox',{name:'Reunión del período',exact:true});await picker.waitFor();const before=JSON.stringify(state),count=commands.length;
  await picker.selectOption('alternate-current');await periods(previous,current);assert.equal(await page.getByText('Validar la entrega de prueba',{exact:true}).count(),0);
  await picker.selectOption(currentId);await page.getByText('Validar la entrega de prueba',{exact:true}).waitFor();assert.equal(commands.length,count);assert.equal(JSON.stringify(state),before);
  state.data.meetings=state.data.meetings.filter(meeting=>meeting.id!=='alternate-current');state.revision++;await refresh();assert.equal(await picker.count(),0);await page.locator('.meeting-week-toolbar').getByRole('button',{name:'Esta semana',exact:true}).click();
 });
 await check('Al comenzar la semana, la vista automática avanza sin modificar la reunión de la semana anterior',async()=>{
  const before=JSON.stringify(state.data.meetings),count=commands.length;displayToday=weekBounds(next).start;await refresh();await periods(current,next);assert.equal(await selector().locator('strong').textContent(),rangeLabel(weekStart(displayToday)));assert.equal(commands.length,count);assert.equal(JSON.stringify(state.data.meetings),before);
 });
 await check('Un integrante ve los períodos actuales y el diseño móvil no desborda',async()=>{
  actor='persona05';await page.reload();await selector().waitFor();await periods(current,next);assert.equal(await page.getByRole('button',{name:'Nueva reunión',exact:true}).count(),0);assert.equal(await page.getByRole('button',{name:'Agregar prioridad del equipo',exact:true}).count(),0);
  await person('persona01').click();assert.equal(await page.getByRole('button',{name:'Planificar tarea',exact:true}).count(),0);assert.equal(await page.getByRole('button',{name:'Registrar resultado',exact:true}).count(),0);
  await page.setViewportSize({width:390,height:844});
  await page.waitForFunction(()=>document.querySelector('.sidebar')?.getBoundingClientRect().right<=1);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
  const [prioritiesBox,reviewBox,planningBox]=await Promise.all([teamPriorities().boundingBox(),review().boundingBox(),planning().boundingBox()]);
  assert.ok(prioritiesBox&&reviewBox&&planningBox&&prioritiesBox.y+prioritiesBox.height<=reviewBox.y&&reviewBox.y+reviewBox.height<=planningBox.y);
  assert.ok(Math.abs(prioritiesBox.width-reviewBox.width)<=1&&Math.abs(reviewBox.width-planningBox.width)<=1);
  await page.screenshot({path:'test-results/portfolio-current-meeting-mobile.png',fullPage:true});
 });
 assert.deepEqual(state.data.meetings.find(meeting=>meeting.id==='m1'),historical);assert.equal(JSON.stringify(state.snapshots),snapshots);
 await check('Arrastrar una tarea semanal guarda una prioridad vinculada, incluso sin una reunión abierta',async()=>{
  state=structuredClone(initialState);actor='persona01';displayToday=today;
  await page.setViewportSize({width:1440,height:1000});await page.reload();await selector().waitFor();await periods(previous,current);
  await page.getByText('Sin reunión abierta',{exact:true}).waitFor();
  await person('persona05').click();
  const priorities=page.getByRole('region',{name:'Prioridades del equipo',exact:true});
  const title='Entrega de otra persona para esta semana';
  const plannedTask=planning().getByRole('article').filter({has:page.getByRole('button',{name:title,exact:true})});
  const grip=plannedTask.locator('[data-priority-drag]');
  const count=commands.length,originalTask=structuredClone(state.data.tasks.find(task=>task.id==='other-planned'));
  await grip.scrollIntoViewIfNeeded();
  const source=await grip.boundingBox(),target=await priorities.boundingBox();assert.ok(source&&target);
  await page.mouse.move(source.x+source.width/2,source.y+source.height/2);await page.mouse.down();
  try{
   await page.mouse.move(target.x+target.width/2,target.y+target.height/2,{steps:12});
   await priorities.and(page.locator('.is-priority-over')).waitFor();
  }finally{await page.mouse.up();}
  const linked=priorities.getByRole('button',{name:title,exact:true});await linked.waitFor();
  assert.equal(await linked.count(),1);assert.equal(commands.length,count+1);
  assert.equal(commands.at(-1).kind,'weekly_task_priority');
  assert.deepEqual(commands.at(-1).data,{weekId:current,taskId:originalTask.id,selected:true});
  assert.deepEqual(state.data.weeks.find(week=>week.id===current).teamTaskPriorities.map(item=>item.taskId),[originalTask.id]);
  assert.equal(await plannedTask.getByRole('button',{name:title,exact:true}).count(),1);
  assert.equal(await grip.count(),0);await plannedTask.getByRole('img',{name:'Prioridad del equipo',exact:true}).waitFor();
  assert.deepEqual(state.data.tasks.filter(task=>task.id===originalTask.id),[originalTask]);
  assert.deepEqual(state.data.meetings,initialState.data.meetings);
  await page.reload();await linked.waitFor();assert.equal(commands.length,count+1);
  const ownTitle='Entrega propia de esta semana';
  await planning().getByRole('button',{name:'Agregar a prioridades del equipo: '+ownTitle,exact:true}).press('Enter');
  await priorities.getByRole('button',{name:ownTitle,exact:true}).waitFor();assert.equal(commands.length,count+2);
  await linked.click();await page.locator('.detail-sheet').getByRole('heading',{name:title,exact:true}).waitFor();
  await page.getByRole('button',{name:'Cerrar detalle',exact:true}).click();
  await priorities.getByRole('button',{name:'Eliminar prioridad '+title,exact:true}).click();
  await form().getByLabel('Confirmo que quiero quitar esta tarea de las prioridades',{exact:true}).check();
  await save('Quitar prioridad');await linked.waitFor({state:'detached'});
  await person('persona05').click();await grip.waitFor();
  assert.equal(commands.at(-1).kind,'weekly_task_priority');
  assert.equal(commands.at(-1).data.taskId,originalTask.id);assert.equal(commands.at(-1).data.selected,false);
  assert.deepEqual(state.data.tasks.filter(task=>task.id===originalTask.id),[originalTask]);
 });
 await check('Actualizar estado permite registrar la fecha real al finalizar',async()=>{
  state=structuredClone(initialState);actor='persona01';displayToday=today;
  await page.reload();await selector().waitFor();await periods(previous,current);
  const title='Entrega propia de esta semana',completedOn=addDays(weekBounds(previous).end,-1);
  const currentTask=planning().getByRole('button',{name:title,exact:true});
  await currentTask.click();
  const detail=page.locator('.detail-sheet');
  await detail.getByRole('button',{name:'Actualizar estado',exact:true}).click();
  const date=form().getByLabel('Fecha de finalización',{exact:true});
  assert.equal(await date.count(),0);
  await form().getByLabel('Nuevo estado',{exact:true}).selectOption('Terminada');
  assert.equal(await date.inputValue(),today);
  await date.fill(completedOn);
  await save();
  assert.equal(commands.at(-1).kind,'transition_task');
  assert.equal(commands.at(-1).data.completedOn,completedOn);
  await detail.getByRole('button',{name:'Cerrar detalle',exact:true}).click();
  assert.equal(await reviewRow(title).locator('.meeting-outcome.done').textContent(),'Terminada');
  assert.equal(await currentTask.count(),0);
 });
 await check('Corregir la fecha de finalización deja la tarea en la semana en que se terminó',async()=>{
  state=structuredClone(initialState);actor='persona01';displayToday=today;
  const task=state.data.tasks.find(row=>row.id==='done-late');
  task.completedAt=now.toISOString();
  const completedOn=addDays(weekBounds(previous).end,-1);
  state.data.plans.find(plan=>plan.id==='own-plan').taskSelections[task.id]=true;
  const commitment={id:'current-late-commitment',version:1,taskId:task.id,weekId:current,ownerId:actor,result:'Seguimiento de la entrega'};
  state.data.commitments.push(commitment);
  const priority={id:'current-late-priority',taskId:task.id,text:task.title};
  state.data.weeks.push({id:current,version:1,status:'Abierta',start:weekBounds(current).start,teamTaskPriorities:[priority]});
  await page.reload();await selector().waitFor();await periods(previous,current);
  const priorRow=reviewRow(task.title),currentTask=planning().getByRole('button',{name:task.title,exact:true});
  const currentPriority=page.getByRole('region',{name:'Prioridades del equipo',exact:true}).getByRole('button',{name:task.title,exact:true});
  await currentPriority.waitFor();
  assert.equal(await priorRow.locator('.meeting-outcome.late').textContent(),'Terminada después');
  await currentTask.click();
  const detail=page.locator('.detail-sheet');await detail.getByRole('heading',{name:task.title,exact:true}).waitFor();
  await detail.getByRole('button',{name:'Corregir fecha de finalización',exact:true}).click();
  const date=form().getByLabel('Fecha de finalización',{exact:true});
  assert.equal(await date.inputValue(),today);
  assert.equal(await date.getAttribute('max'),today);
  await date.fill(completedOn);
  await save('Guardar fecha');
  assert.equal(commands.at(-1).kind,'correct_task_completion');
  assert.equal(commands.at(-1).entityId,task.id);
  assert.equal(commands.at(-1).expectedVersion,task.version);
  assert.deepEqual(commands.at(-1).data,{completedOn});
  assert.equal(dateInBA(new Date(state.data.tasks.find(row=>row.id===task.id).completedAt)),completedOn);
  assert.deepEqual(state.data.commitments,[commitment]);
  assert.deepEqual(state.data.weeks.find(row=>row.id===current).teamTaskPriorities,[priority]);
  await detail.getByRole('button',{name:'Cerrar detalle',exact:true}).click();
  assert.equal(await priorRow.locator('.meeting-outcome.done').textContent(),'Terminada');
  assert.equal(await currentTask.count(),0);
  assert.equal(await currentPriority.count(),0);
  await page.reload();await selector().waitFor();await periods(previous,current);
  assert.equal(await priorRow.locator('.meeting-outcome.done').textContent(),'Terminada');
  assert.equal(await currentTask.count(),0);
  assert.equal(await currentPriority.count(),0);
 });
 assert.deepEqual(errors,[]);
 await writeFile('test-results/current-meeting-browser.json',JSON.stringify({passed,errors},null,2));console.log('PASS '+passed.length+' recorridos de reunión semanal');
}catch(error){console.error('Formulario de prueba:',await page.locator('dialog[open]').allInnerTexts());await page.screenshot({path:'test-results/portfolio-current-meeting-failure.png',fullPage:true});throw error;}finally{await browser.close();}
