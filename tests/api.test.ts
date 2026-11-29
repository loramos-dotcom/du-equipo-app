import {test} from 'node:test';import assert from 'node:assert/strict';
import {api} from '../server/api.ts';import {seed} from '../shared/seed.ts';import type {State} from '../shared/model.ts';
function fixture(failSave=false){let value=seed(new Date());return {get value(){return value;},store:{async load(){return structuredClone(value);},async create(_k:string,s:State){value=structuredClone(s);},async save(_k:string,rev:number,s:State){if(failSave)throw Error('write failed');if(rev!==value.revision)return false;value=structuredClone(s);return true;}}};}
function post(path:string,data:unknown,actor='persona01',origin='http://localhost'){return new Request('http://localhost'+path,{method:'POST',headers:{'content-type':'application/json',cookie:'du_demo_actor='+actor,origin},body:JSON.stringify(data)});}
test('API returns deliberate demo identity, never claims institutional authentication',async()=>{const f=fixture(),r=await api(new Request('http://localhost/api/state'),f.store,'test');const j=await r.json() as any;assert.equal(r.status,200);assert.equal(j.mode,'demo');assert.equal(j.actorId,'persona01');assert.equal(Object.keys(j.state.receipts).length,0);});
test('concurrent same-version writes yield one persisted result and one conflict',async()=>{const f=fixture(),a={id:crypto.randomUUID(),kind:'update',entity:'tasks',entityId:'t1',expectedVersion:1,data:{title:'Primera edición'}},b={...a,id:crypto.randomUUID(),data:{title:'Segunda edición'}};const results=await Promise.all([api(post('/api/command',a,'persona05'),f.store,'test'),api(post('/api/command',b,'persona05'),f.store,'test')]);assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);assert.equal(f.value.data.tasks[0].version,2);assert.equal(f.value.audit.filter(e=>e.entity==='tasks').length,1);});
test('failed persistence never returns confirmed success',async()=>{const f=fixture(true),r=await api(post('/api/command',{id:crypto.randomUUID(),kind:'create',entity:'tasks',data:{title:'Una tarea no guardada',ownerId:'persona01'}}),f.store,'test');assert.equal(r.status,500);assert.equal(f.value.data.tasks.length,9);assert.equal(f.value.audit.length,0);});
test('closed week races with commitment edits without silently losing history',async()=>{const f=fixture(),start=f.value.data.weeks[0].id;const results=await Promise.all([api(post('/api/command',{id:crypto.randomUUID(),kind:'close_week',expectedVersion:1,data:{weekId:start,allowMissing:true,reason:'Cierre de prueba'}}),f.store,'test'),api(post('/api/command',{id:crypto.randomUUID(),kind:'update_commitment',entityId:'c1',expectedVersion:1,data:{progress:'Actualización en simultáneo'}},'persona05'),f.store,'test')]);assert.ok(results.some(r=>r.status===409||r.status===422));assert.equal(results.filter(r=>r.status===200).length,1);});
test('API enforces functional permission independently from client controls',async()=>{const f=fixture(),r=await api(post('/api/command',{id:crypto.randomUUID(),kind:'settings',data:{dueDays:7,reason:'Solicitar cambio'}},'persona05'),f.store,'test');assert.equal(r.status,403);});
test('JSON export is authorized and contains counts, snapshots and no receipts',async()=>{const f=fixture(),denied=await api(new Request('http://localhost/api/export?format=json',{headers:{cookie:'du_demo_actor=persona05'}}),f.store,'test');assert.equal(denied.status,403);const r=await api(new Request('http://localhost/api/export?format=json'),f.store,'test'),j=await r.json() as any;assert.equal(r.status,200);assert.equal(j.manifest.members,9);assert.equal(j.receipts,undefined);assert.ok(Array.isArray(j.audit));assert.ok(f.value.audit.some(e=>e.entity==='export'));});
test('cross-origin writes are denied',async()=>{const f=fixture(),r=await api(post('/api/session',{memberId:'persona05'},'persona01','https://example.com'),f.store,'test');assert.equal(r.status,403);});
test('audit mutation is never exposed as a generic endpoint',async()=>{const f=fixture(),r=await api(post('/api/command',{id:crypto.randomUUID(),kind:'update',entity:'audit',entityId:'anything',expectedVersion:1,data:{title:'alterado'}}),f.store,'test');assert.equal(r.status,400);});
test('Las notas se guardan por usuario y quedan fuera del estado, el historial y la exportación del equipo',async()=>{
 const f=fixture(),path='/api/personal-notes',note='**Recordatorio de prueba**';
 const read=(actor:string,route=path,owner=actor)=>api(new Request('http://localhost'+route,{headers:{cookie:'du_demo_actor='+actor,'x-du-notes-owner':owner}}),f.store,'test');
 const request=post(path,{text:note,version:0,ownerId:'persona01'},'persona05');
 request.headers.set('x-du-notes-owner','persona05');
 const first=await api(request,f.store,'test');
 assert.equal(first.status,200);
 assert.deepEqual(await first.json(),{text:note,version:1});
 assert.deepEqual(await (await read('persona05')).json(),{text:note,version:1});
 assert.deepEqual(await (await read('persona01')).json(),{text:'',version:0});
 assert.equal((await read('persona01',path,'persona05')).status,403);
 assert.ok(!(await (await read('persona05','/api/state')).text()).includes(note));
 assert.equal(f.value.audit.length,0);
 assert.ok(!(await (await read('persona01','/api/export?format=json')).text()).includes(note));
});
test('Autoguardar una nota acepta reintentos y protege una versión más reciente',async()=>{
 const f=fixture(),path='/api/personal-notes';
 const save=(text:string,version:number)=>{
  const request=post(path,{text,version},'persona05');
  request.headers.set('x-du-notes-owner','persona05');
  return api(request,f.store,'test');
 };
 const [first,second]=await Promise.all([save('Edición uno',0),save('Edición dos',0)]);
 assert.deepEqual([first.status,second.status].sort(),[200,409]);
 const accepted=await (first.ok?first:second).json() as {text:string;version:number};
 assert.deepEqual(await (await save(accepted.text,0)).json(),accepted);
 assert.deepEqual(await (await save('Edición desactualizada',0)).json(),{current:accepted});
 assert.equal((await save('x'.repeat(12001),accepted.version)).status,400);
 assert.deepEqual(await (await save('',accepted.version)).json(),{text:'',version:2});
});
