import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir,writeFile} from 'node:fs/promises';
const require=createRequire(import.meta.url);
let chromium;try{({chromium}=require('playwright'));}catch{({chromium}=createRequire(new URL('../.generated/project-task-completion-tools/package.json',import.meta.url))('playwright'));}
let origin=process.env.DU_TEST_ORIGIN??'';
let server;if(!origin){const {createServer}=await import('vite');server=await createServer({server:{host:'127.0.0.1',port:0,strictPort:true}});await server.listen();origin='http://127.0.0.1:'+server.httpServer.address().port;}
await mkdir('.generated/assistant-ui',{recursive:true});
const browser=await chromium.launch({headless:true}),context=await browser.newContext(),page=await context.newPage();
const passed=[],errors=[],calls=[],visuals=[];
let enabled=true,audioEnabled=true,mode='query',messageFailure=false,networkFailure=false,transcript='Texto dictado de prueba',sequence=0;
let messageGate=null;
function holdMessage(fail=false){let release,arrive;const wait=new Promise(resolve=>release=resolve),started=new Promise(resolve=>arrive=resolve);messageGate={wait,arrive,fail};return{started,release};}
const sessions=new Map(),session=owner=>{if(!sessions.has(owner))sessions.set(owner,{messages:[],operations:[],pending:null});return sessions.get(owner);};
const reference={entity:'tasks',id:'fixture-task',label:'Tarea de prueba'},at=()=>new Date().toISOString();
const operation=(kind,summary,status='completed')=>({id:'operation-'+(++sequence),at:at(),kind,summary,status,references:[reference]});
page.on('pageerror',error=>errors.push(error.message));
await context.addInitScript(()=>{
 window.managementChanges=0;window.addEventListener('du-management-changed',()=>window.managementChanges++);
 window.mediaStats={started:0,stopped:0,requested:0,instances:[]};
 const stream=()=>({getTracks:()=>[{stop(){window.mediaStats.stopped++;}}]});
 Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{getUserMedia:async()=>{window.mediaStats.requested++;if(window.mediaDelay)await new Promise(resolve=>window.resolveMedia=resolve);return stream();}}});
 class FakeRecorder{
  static isTypeSupported(type){return type.startsWith('audio/webm');}
  constructor(stream,options){this.stream=stream;this.mimeType=options?.mimeType??'audio/webm';this.state='inactive';window.mediaStats.instances.push(this);}
  start(){this.state='recording';window.mediaStats.started++;}
  stop(){this.state='inactive';const size=window.audioSize??16;queueMicrotask(()=>{this.ondataavailable?.({data:new Blob(['a'.repeat(size)],{type:this.mimeType})});this.onstop?.();});}
 }
 window.MediaRecorder=FakeRecorder;
});
await context.route('**/*',async route=>{
 const request=route.request(),url=new URL(request.url());
 if(url.origin!==origin){await route.abort();return;}
 if(!url.pathname.startsWith('/api/assistant')){await route.continue();return;}
 const owner=request.headers()['x-du-assistant-owner'];assert.ok(owner,'owner header required');
 const action=url.pathname.slice('/api/assistant'.length),body=action==='/transcribe'?null:request.postData()?request.postDataJSON():null;
 calls.push({owner,action,body,contentType:request.headers()['content-type']??'',bytes:request.postDataBuffer()?.length??0});
 const current=session(owner),reply=(value,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(value)});
 if(!action){await reply({status:{enabled,audioEnabled,message:''},session:current});return;}
 if(action==='/transcribe'){await reply({text:transcript});return;}
 if(action==='/message'){
  const gate=messageGate;messageGate=null;if(gate){gate.arrive();await gate.wait;if(gate.fail){await reply({error:'synthetic-delayed-failure'},503);return;}}
  if(networkFailure){networkFailure=false;await route.abort('failed');return;}
  if(messageFailure){messageFailure=false;await reply({error:'provider-detail-should-never-display'},503);return;}
  assert.match(body.id,/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i);
  current.messages.push({id:'message-'+(++sequence),role:'user',text:body.message,at:at()},{id:'message-'+(++sequence),role:'assistant',text:mode==='proposal'?'Revisá el cambio propuesto.':'Encontré **una tarea** para vos.',at:at()});
  if(mode==='proposal'){current.pending={id:'proposal-'+sequence,title:'Actualizar tarea de prueba',changes:[{label:'Estado',before:'Pendiente',after:'Terminada'}],sensitive:true,expiresAt:new Date(Date.now()+60000).toISOString()};current.operations.push(operation('proposed','Cambio de prueba propuesto','pending'));}
  else current.operations.push(operation('query','Consulta de prueba'));
  await reply({...current,references:[reference],changed:false});return;
 }
 if(action==='/confirm'||action==='/cancel'){
  assert.equal(body.proposalId,current.pending?.id);current.pending=null;current.operations.push(operation(action==='/confirm'?'confirmed':'cancelled',action==='/confirm'?'Cambio de prueba guardado':'Propuesta de prueba cancelada',action==='/confirm'?'completed':'cancelled'));
  await reply({...current,references:[reference],changed:action==='/confirm',sharedChanged:action==='/confirm'});return;
 }
 if(action==='/reset'){current.messages=[];current.pending=null;await reply(current);return;}
 await reply({},404);
});
async function check(name,fn){await fn();passed.push(name);console.log('PASS '+name);}
const launcher=()=>page.getByRole('button',{name:'Abrir Asistente DU',exact:true}),panel=()=>page.locator('dialog.assistant-panel[open]'),input=()=>panel().getByRole('textbox',{name:'Mensaje para el asistente'});
async function open(){await page.getByRole('button',{name:'Abrir Asistente DU',exact:true}).click();await input().waitFor({state:'visible'});await page.waitForFunction(()=>!document.querySelector('dialog textarea')?.disabled);}
async function sent(){await page.waitForFunction(()=>!document.querySelector('dialog .assistant-send .spin'));}
async function send(text){await input().fill(text);await input().press('Enter');await sent();}
async function captureViews(state){
 const previous=page.viewportSize();
 for(const viewport of [{width:1280,height:900},{width:1280,height:600},{width:320,height:720},{width:320,height:600},{width:390,height:844}]){
  await page.setViewportSize(viewport);
  await panel().evaluate(dialog=>Promise.all(dialog.getAnimations().map(animation=>animation.finished.catch(()=>{}))));
  if(state==='proposal')await panel().locator('.assistant-preview').scrollIntoViewIfNeeded();
  const layout=await panel().evaluate(dialog=>{
   const rect=element=>{if(!element)return null;const {x,y,width,height}=element.getBoundingClientRect();return{x,y,width,height};};
   return{panel:rect(dialog),composer:rect(dialog.querySelector('footer')),input:rect(dialog.querySelector('textarea')),controls:Array.from(dialog.querySelectorAll('button')).filter(button=>button.getClientRects().length>0).map(button=>({label:button.getAttribute('aria-label')??button.textContent?.trim(),...rect(button)})),pageOverflow:document.documentElement.scrollWidth>innerWidth,panelOverflow:dialog.scrollWidth>dialog.clientWidth};
  });
  visuals.push({state,...viewport,...layout});
  await page.screenshot({path:'.generated/assistant-ui/'+state+'-'+viewport.width+'x'+viewport.height+'.png',fullPage:false,animations:'disabled'});
  if(state==='empty'&&viewport.width===1280&&viewport.height===900)await panel().screenshot({path:'.generated/assistant-ui/panel-preview.png',animations:'disabled'});
  if(state==='proposal'){
   await panel().locator('.assistant-preview-actions').scrollIntoViewIfNeeded();
   await page.screenshot({path:'.generated/assistant-ui/proposal-actions-'+viewport.width+'x'+viewport.height+'.png',fullPage:false,animations:'disabled'});
  }
 }
 await page.setViewportSize(previous);
}
try{
 await page.goto(origin+'/tests/fixtures/assistant-harness.html');await page.waitForLoadState('networkidle');
 await check('no microphone or assistant request before opening',async()=>{assert.equal(calls.length,0);assert.equal(await page.evaluate(()=>window.mediaStats.requested),0);});
 await check('real launcher shows its invitation and loaded Boti logo without mobile overflow or obstruction',async()=>{
  const greeting=launcher().getByText('¿En qué puedo ayudarte?',{exact:true});await greeting.waitFor();const logo=launcher().locator('img[src="/brand/boti.png"]');assert.equal(await logo.count(),1);assert.equal(await logo.isVisible(),true);await page.waitForFunction(()=>{const image=document.querySelector('button.assistant-launcher img[src="/brand/boti.png"]');return image instanceof HTMLImageElement&&image.complete&&image.naturalWidth>0;});const logoBounds=await logo.boundingBox(),greetingBounds=await greeting.boundingBox();assert.ok(logoBounds.width>=24&&logoBounds.height>=24);assert.ok(greetingBounds.x+greetingBounds.width<=logoBounds.x+1);
  await page.screenshot({path:'.generated/assistant-ui/launcher-desktop.png',fullPage:true});
  for(const width of [320,360]){
   await page.setViewportSize({width,height:720});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   const bounds=await launcher().boundingBox();assert.ok(bounds.x>=0&&bounds.y>=0&&bounds.x+bounds.width<=width&&bounds.y+bounds.height<=720);
   assert.equal(await launcher().evaluate(button=>{const bounds=button.getBoundingClientRect();return button.contains(document.elementFromPoint(bounds.x+bounds.width/2,bounds.y+bounds.height/2));}),true);
   const before=bounds.y;await page.evaluate(()=>window.scrollTo(0,document.documentElement.scrollHeight));assert.equal((await launcher().boundingBox()).y,before);await page.screenshot({path:'.generated/assistant-ui/launcher-'+width+'.png',fullPage:true});await page.evaluate(()=>window.scrollTo(0,0));
  }
  await page.setViewportSize({width:1280,height:900});
 });
 await check('real launcher opens by Enter and Space and restores keyboard focus',async()=>{
  for(const key of ['Enter','Space']){await launcher().focus();await launcher().press(key);await input().waitFor({state:'visible'});await page.waitForFunction(()=>!!document.activeElement?.closest('dialog'));await page.keyboard.press('Escape');await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='Abrir Asistente DU');assert.equal(await panel().count(),0);}
 });
 enabled=false;await page.getByRole('button',{name:'Abrir Asistente DU',exact:true}).click();await panel().getByText('El asistente todavía no está habilitado. Coordinación debe configurar OpenAI.',{exact:true}).waitFor();
 await check('disabled copy and no raw provider configuration',async()=>{assert.equal(await input().isDisabled(),true);assert.equal(await panel().getByText(/token|api key|modelo|USD/i).count(),0);await panel().getByRole('button',{name:'Cerrar asistente'}).click();});
 enabled=true;await open();await captureViews('empty');
 await check('Shift+Enter edits and Enter sends with owner and UUID',async()=>{await input().fill('Consulta de prueba');await input().press('Shift+Enter');assert.equal(calls.filter(c=>c.action==='/message').length,0);await input().press('Enter');await sent();await panel().getByText('Encontré una tarea para vos.').last().waitFor();assert.equal(calls.at(-1).owner,'fixture-one');assert.equal(await page.evaluate(()=>window.managementChanges),0);assert.equal(await panel().getByRole('log').locator('strong').filter({hasText:'una tarea'}).count(),1);await captureViews('conversation');});
 await check('conversation has no related-record block and activity references still open existing records',async()=>{assert.equal(await panel().getByRole('heading',{name:'Registros relacionados',exact:true}).count(),0);assert.equal(await panel().locator('.assistant-related').count(),0);assert.equal(await panel().getByRole('button',{name:'Tarea de prueba',exact:true}).count(),0);await panel().getByRole('tab',{name:'Tu actividad',exact:true}).click();await panel().getByText('Consulta de prueba',{exact:true}).waitFor();await captureViews('activity');await panel().getByRole('button',{name:'Tarea de prueba',exact:true}).click();assert.equal(await panel().count(),0);assert.deepEqual(await page.evaluate(()=>window.openedReference),reference);await launcher().click();await panel().getByRole('tab',{name:'Conversación',exact:true}).click();await input().waitFor({state:'visible'});await page.waitForFunction(()=>!document.querySelector('dialog textarea')?.disabled);});
 await check('Enter clears immediately while awaiting a reply and preserves the same text retyped as a new draft',async()=>{
  const text='Mismo texto escrito para el siguiente mensaje. '+('Necesito revisar los pendientes de mi proyecto de prueba y ordenar las tareas de la próxima semana. ').repeat(8)+'SeguimientoDelProyectoDePruebaConUnaReferenciaLargaSinEspaciosParaComprobarElAjusteDelTexto',gate=holdMessage();await input().fill(text);await input().press('Enter');await gate.started;assert.equal(await input().inputValue(),'');await panel().getByText('Consultando tu espacio de trabajo…',{exact:true}).waitFor();await input().fill(text);gate.release();await sent();assert.equal(await input().inputValue(),text);await input().fill('');await captureViews('long-conversation');
 });
 await check('Send button clears immediately and a delayed failure preserves the new draft',async()=>{
  const gate=holdMessage(true);await input().fill('Mensaje enviado con el botón');await panel().getByRole('button',{name:'Enviar',exact:true}).click();await gate.started;assert.equal(await input().inputValue(),'');await input().fill('Nuevo borrador escrito durante la espera');gate.release();await sent();await panel().getByText('No pudimos completar la operación. Podés volver a intentar.',{exact:true}).waitFor();assert.equal(await input().inputValue(),'Nuevo borrador escrito durante la espera');await input().fill('');
 });
 await check('A delayed failure without a new draft restores the original submitted text',async()=>{
  const text='  Borrador original que se recupera  ',gate=holdMessage(true);await input().fill(text);await input().press('Enter');await gate.started;assert.equal(await input().inputValue(),'');gate.release();await sent();await panel().getByText('No pudimos completar la operación. Podés volver a intentar.',{exact:true}).waitFor();assert.equal(await input().inputValue(),text);await input().fill('');
 });
 mode='proposal';await send('Cambiar estado de una tarea');
 await check('sensitive preview requires review before confirmation',async()=>{await panel().getByRole('heading',{name:'Actualizar tarea de prueba'}).waitFor();assert.equal(await panel().getByRole('button',{name:'Confirmar cambios'}).isDisabled(),true);await captureViews('proposal');await panel().getByRole('checkbox',{name:'Revisé los cambios y quiero aplicarlos.'}).check();await panel().getByRole('button',{name:'Confirmar cambios'}).click();await panel().getByText('Cambios confirmados.',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.refreshCount),1);assert.equal(calls.filter(c=>c.action==='/confirm').length,1);assert.equal(await page.evaluate(()=>window.managementChanges),1);});
 await send('Otra propuesta de prueba');
 await check('cancel proposal and retained activity',async()=>{await panel().getByRole('heading',{name:'Actualizar tarea de prueba'}).waitFor();await panel().getByRole('button',{name:'Cancelar propuesta'}).click();await panel().getByText('Propuesta cancelada.',{exact:true}).waitFor();await panel().getByRole('tab',{name:'Tu actividad'}).click();await panel().getByText('Propuesta de prueba cancelada',{exact:true}).waitFor();assert.equal(calls.filter(c=>c.action==='/cancel').length,1);assert.equal(await page.evaluate(()=>window.managementChanges),1);await panel().getByRole('tab',{name:'Conversación'}).click();});
 await check('reset clears conversation and keeps operations',async()=>{const count=session('fixture-one').operations.length;await panel().getByRole('button',{name:'Nueva conversación'}).click();await panel().getByText('Conversación nueva. Tu actividad y el historial de los registros se conservan.',{exact:true}).waitFor();assert.equal(session('fixture-one').messages.length,0);assert.equal(session('fixture-one').operations.length,count);});
 await check('recording is opt-in, transcript editable and never auto sent',async()=>{const count=calls.filter(c=>c.action==='/message').length;await panel().getByRole('button',{name:'Grabar mensaje de audio'}).click();await panel().getByRole('button',{name:'Detener y transcribir audio'}).waitFor();await panel().getByRole('button',{name:'Detener y transcribir audio'}).click();await panel().getByText('Audio transcrito. Revisá y editá el mensaje antes de enviarlo.',{exact:true}).waitFor();assert.equal(await input().inputValue(),transcript);assert.equal(calls.filter(c=>c.action==='/message').length,count);const request=calls.findLast(c=>c.action==='/transcribe');assert.equal(request.contentType,'audio/webm');assert.equal(request.bytes,16);assert.ok(await page.evaluate(()=>window.mediaStats.stopped>0));await input().fill('Dictado editado por persona');assert.equal(await input().inputValue(),'Dictado editado por persona');});
 await check('audio discard and oversize never upload',async()=>{const count=calls.filter(c=>c.action==='/transcribe').length;await panel().getByRole('button',{name:'Grabar mensaje de audio'}).click();await panel().getByRole('button',{name:'Descartar audio'}).click();assert.equal(calls.filter(c=>c.action==='/transcribe').length,count);await page.evaluate(()=>window.audioSize=900001);await panel().getByRole('button',{name:'Grabar mensaje de audio'}).click();await panel().getByRole('button',{name:'Detener y transcribir audio'}).click();await panel().getByText('El audio alcanzó el tamaño permitido. Grabá un mensaje más breve.',{exact:true}).waitFor();assert.equal(calls.filter(c=>c.action==='/transcribe').length,count);await page.evaluate(()=>window.audioSize=16);});
 mode='query';messageFailure=true;await input().fill('Mensaje conservado al fallar');await input().press('Enter');
 await check('safe HTTP failures preserve text and release rejected request ID',async()=>{await panel().getByText('No pudimos completar la operación. Podés volver a intentar.',{exact:true}).waitFor();assert.equal(await input().inputValue(),'Mensaje conservado al fallar');assert.equal(await panel().getByText('provider-detail-should-never-display',{exact:true}).count(),0);const first=calls.findLast(c=>c.action==='/message');await input().press('Enter');await sent();await panel().getByText('Encontré una tarea para vos.').last().waitFor();const retry=calls.findLast(c=>c.action==='/message');assert.notEqual(retry.body.id,first.body.id);});
 await check('unknown network result reuses idempotency key',async()=>{networkFailure=true;await input().fill('Consulta con respuesta incierta');await input().press('Enter');await panel().getByText('No pudimos confirmar la respuesta. Conservamos tu mensaje para que puedas reintentar.',{exact:true}).waitFor();const first=calls.findLast(c=>c.action==='/message');await input().press('Enter');await sent();assert.equal(calls.findLast(c=>c.action==='/message').body.id,first.body.id);});
 await check('mobile layout, keyboard focus and backdrop',async()=>{for(const viewport of [{width:320,height:720},{width:390,height:844}]){await page.setViewportSize(viewport);await page.screenshot({path:'.generated/assistant-ui/mobile-'+viewport.width+'.png',fullPage:false});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);const bounds=await panel().boundingBox();assert.ok(bounds.x>=0&&bounds.y>=0&&bounds.x+bounds.width<=viewport.width&&bounds.y+bounds.height<=viewport.height);await input().focus();for(let i=0;i<12;i++)await page.keyboard.press('Tab');assert.equal(await page.evaluate(()=>!!document.activeElement?.closest('dialog')),true);}await page.keyboard.press('Escape');assert.equal(await panel().count(),0);await page.setViewportSize({width:1280,height:900});await open();await page.screenshot({path:'.generated/assistant-ui/desktop.png',fullPage:true});await page.mouse.click(15,450);assert.equal(await panel().count(),0);await open();});
 await check('owner change clears private draft/history and stops recording',async()=>{await input().fill('Privado del primer usuario');await panel().getByRole('button',{name:'Grabar mensaje de audio'}).click();const stopped=await page.evaluate(()=>window.mediaStats.stopped);await page.evaluate(()=>window.harness.owner('fixture-two'));await page.waitForFunction(()=>document.querySelector('dialog textarea')?.value==='');assert.ok(await page.evaluate(()=>window.mediaStats.stopped)>stopped);assert.equal(await panel().getByText('Privado del primer usuario',{exact:true}).count(),0);assert.equal(session('fixture-two').messages.length,0);assert.equal(calls.at(-1).owner,'fixture-two');});
 await check('late permission resolution and logout clean tracks without upload',async()=>{await page.evaluate(()=>window.mediaDelay=true);await panel().getByRole('button',{name:'Grabar mensaje de audio'}).click();await panel().getByText('Abriendo micrófono…',{exact:true}).waitFor();const count=calls.filter(c=>c.action==='/transcribe').length,stopped=await page.evaluate(()=>window.mediaStats.stopped);await page.evaluate(()=>window.harness.logout());await page.evaluate(()=>window.resolveMedia());await page.waitForFunction(previous=>window.mediaStats.stopped>previous,stopped);assert.equal(await panel().count(),0);assert.equal(calls.filter(c=>c.action==='/transcribe').length,count);assert.equal(await page.evaluate(()=>localStorage.length),0);assert.equal(await page.evaluate(()=>sessionStorage.length),0);});
 assert.deepEqual(errors,[]);await mkdir('.generated/assistant-ui',{recursive:true});await writeFile('.generated/assistant-ui/results.json',JSON.stringify({passed,requests:calls.length,errors,visuals},null,2));console.log('PASS '+passed.length+' synthetic UI scenarios');
}finally{await browser.close();await server?.close();}
