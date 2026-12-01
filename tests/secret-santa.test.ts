import {test} from 'node:test';
import assert from 'node:assert/strict';
import {institutionalState} from '../shared/team.ts';
import type {VerifiedIdentity} from '../shared/team.ts';
import type {State} from '../shared/model.ts';
import {secretSantaPairs,secretSantaRequest} from '../server/secret-santa.ts';
import {secretSantaEventId,secretSantaPrivateKey} from '../shared/secret-santa.ts';
import type {SecretSantaReply} from '../shared/secret-santa.ts';
import type {SecretSantaConfig} from '../server/secret-santa.ts';

const origin='https://du.example.test',workspace='secret-santa-fixture';
const encoded=(bytes:Uint8Array)=>btoa(String.fromCharCode(...bytes));
const config=():SecretSantaConfig=>({enabled:true,key:encoded(crypto.getRandomValues(new Uint8Array(32))),eventId:secretSantaEventId});
function fixture(count=7){
 const emails=Object.fromEntries(Array.from({length:count},(_,index)=>['persona'+String(index+1).padStart(2,'0'),'persona'+String(index+1).padStart(2,'0')+'@bue.edu.ar']));
 let state=institutionalState(workspace,emails,emails.persona01);let saves=0,attempts=0,failing=false;
 const store={async load(){return structuredClone(state);},async create(){throw Error('No new workspace');},async save(key:string,revision:number,next:State,actorId?:string){attempts++;assert.equal(key,state.workspaceId);assert.ok(state.data.members.some(member=>member.id===actorId));if(failing||revision!==state.revision)return false;saves++;state=structuredClone(next);return true;}};
 return {store,get state(){return state;},get saves(){return saves;},get attempts(){return attempts;},replace(next:State){state=structuredClone(next);},fail(){failing=true;},identity(id='persona01'):VerifiedIdentity{return {id:'google-'+id,email:emails[id],verified:true,provider:'google'};}};
}
const request=(action:unknown='mine',owner='persona01',extra:Record<string,unknown>={},path='/api/secret-santa')=>new Request(origin+path,{method:'POST',headers:{origin,'content-type':'application/json','x-du-secret-santa-owner':owner},body:JSON.stringify({action,...extra})});
const healthRequest=(extra:RequestInit={},suffix='')=>new Request(origin+'/api/secret-santa/health'+suffix,extra);
const send=(f:ReturnType<typeof fixture>,settings:SecretSantaConfig,owner='persona01',action:unknown='mine',extra:Record<string,unknown>={})=>secretSantaRequest(request(action,owner,extra),f.store,f.state.workspaceId,f.identity(owner),settings);
const row=(f:ReturnType<typeof fixture>)=>f.state.data.preferences.find(preference=>preference.key===secretSantaPrivateKey)!;
async function mine(f:ReturnType<typeof fixture>,settings:SecretSantaConfig,owner='persona01'){
 const response=await send(f,settings,owner);assert.equal(response.status,200,await response.clone().text());return await response.json() as SecretSantaReply;
}
function flip(value:string){return (value[0]==='A'?'B':'A')+value.slice(1);}

test('random draws for every size 3..100 are bijections with no self assignment',()=>{
 for(let size=3;size<=100;size++)for(let repetition=0;repetition<8;repetition++){
  const ids=Array.from({length:size},(_,index)=>'member-'+index),before=[...ids],pairs=secretSantaPairs(ids);
  assert.deepEqual(ids,before);assert.equal(pairs.length,size);assert.deepEqual(pairs.map(pair=>pair.ownerId),ids);assert.equal(new Set(pairs.map(pair=>pair.recipientId)).size,size);
  assert.ok(pairs.every(pair=>pair.ownerId!==pair.recipientId&&ids.includes(pair.recipientId)));
 }
});

test('minimum three, duplicate IDs and unsupported participant counts fail before drawing',()=>{
 for(const ids of [[],['one'],['one','two'],['one','one','three'],['one','','three'],Array.from({length:101},(_,index)=>'member-'+index)])assert.throws(()=>secretSantaPairs(ids),/entre 3 y 100/);
});

test('the first authorized read creates one encrypted draw; each account receives only its own recipient',async()=>{
 const f=fixture(),settings=config(),before=structuredClone(f.state),participants=f.state.data.members.filter(member=>member.active),results=[];
 for(const participant of participants){const result=await mine(f,settings,participant.id);results.push(result);assert.deepEqual(Object.keys(result).sort(),['drawId','name','seen']);assert.equal(result.seen,false);assert.notEqual(result.name,participant.name);}
 assert.equal(new Set(results.map(result=>result.drawId)).size,1);assert.equal(new Set(results.map(result=>result.name)).size,participants.length);assert.equal(f.saves,1);
 assert.deepEqual(f.state.audit,before.audit);assert.deepEqual(f.state.snapshots,before.snapshots);for(const [entity,records] of Object.entries(before.data))if(entity!=='preferences')assert.deepEqual(f.state.data[entity as keyof State['data']],records);
 const saved=row(f),serialized=JSON.stringify(saved.definition);
 for(const participant of participants){assert.ok(!serialized.includes(participant.name));assert.ok(!serialized.includes(participant.email));}
 for(const prohibited of ['recipientId','recipientName','targetId','email','name'])assert.ok(!serialized.includes('"'+prohibited+'"'));
 assert.equal(saved.definition.envelopes.length,participants.length);assert.equal(new Set(saved.definition.envelopes.map((envelope:any)=>envelope.iv)).size,participants.length);
});

test('repeating mine and seen is stable; only the current owner is marked seen',async()=>{
 const f=fixture(),settings=config(),first=await mine(f,settings),again=await mine(f,settings);assert.deepEqual(again,first);assert.equal(f.saves,1);
 const ciphertext=JSON.stringify(row(f).definition.envelopes),response=await send(f,settings,'persona01','seen');assert.equal(response.status,200);assert.deepEqual(await response.json(),{...first,seen:true});
 const saves=f.saves;assert.equal((await send(f,settings,'persona01','seen')).status,200);assert.equal(f.saves,saves);assert.deepEqual(row(f).definition.seenOwnerIds,['persona01']);
 assert.equal((await mine(f,settings,'persona02')).seen,false);assert.equal(JSON.stringify(row(f).definition.envelopes),ciphertext);assert.equal((await mine(f,settings)).name,first.name);
});

test('seen cannot create the draw before it is first read',async()=>{
 const f=fixture(),response=await send(f,config(),'persona01','seen');assert.equal(response.status,409);assert.equal(f.saves,0);assert.equal(row(f),undefined);
});

test('concurrent first reads converge on one CAS winner, never a second draw',async()=>{
 const f=fixture(),settings=config(),owners=f.state.data.members.filter(member=>member.active).map(member=>member.id);
 const results=await Promise.all(owners.map(owner=>mine(f,settings,owner)));
 assert.equal(f.saves,1);assert.ok(f.attempts>1);assert.equal(new Set(results.map(result=>result.drawId)).size,1);assert.equal(new Set(results.map(result=>result.name)).size,owners.length);
 for(let index=0;index<owners.length;index++)assert.deepEqual(await mine(f,settings,owners[index]),results[index]);
});

test('parallel seen acknowledgments preserve every owner without changing ciphertext',async()=>{
 const f=fixture(),settings=config();await mine(f,settings);const envelopes=JSON.stringify(row(f).definition.envelopes),owners=['persona01','persona02','persona03'];
 const responses=await Promise.all(owners.map(owner=>send(f,settings,owner,'seen')));assert.ok(responses.every(response=>response.status===200));
 assert.deepEqual([...row(f).definition.seenOwnerIds].sort(),owners);assert.equal(JSON.stringify(row(f).definition.envelopes),envelopes);
});

test('anonymous callers, forged ownership and coordination impersonation cannot reveal another assignment',async()=>{
 const f=fixture(),settings=config();await mine(f,settings);
 const anonymous=await secretSantaRequest(request(),f.store,workspace,null,settings);assert.equal(anonymous.status,401);
 const coordinatorOther=await secretSantaRequest(request('mine','persona02'),f.store,workspace,f.identity('persona01'),settings);assert.equal(coordinatorOther.status,403);
 const memberOther=await secretSantaRequest(request('mine','persona01'),f.store,workspace,f.identity('persona05'),settings);assert.equal(memberOther.status,403);
 const unknown=await secretSantaRequest(request(),f.store,workspace,{...f.identity(),email:'external@example.test'},settings);assert.equal(unknown.status,403);
 for(const extra of [{ownerId:'persona02'},{recipientId:'persona02'},{drawId:'invented'},{all:true},{admin:true}])assert.equal((await send(f,settings,'persona01','mine',extra)).status,400);
 assert.equal(f.saves,1);
});

test('there is no reset, redraw, list, arbitrary event, GET or cross-origin endpoint',async()=>{
 const f=fixture(),settings=config();await mine(f,settings);const before=JSON.stringify(row(f));
 for(const action of ['reset','redraw','all','admin',null,{},['mine']])assert.equal((await send(f,settings,'persona01',action)).status,400);
 for(const path of ['/api/secret-santa/all','/api/secret-santa?owner=persona02'])assert.equal((await secretSantaRequest(request('mine','persona01',{},path),f.store,workspace,f.identity(),settings)).status,404);
 assert.equal((await secretSantaRequest(new Request(origin+'/api/secret-santa'),f.store,workspace,f.identity(),settings)).status,405);
 const cross=request();cross.headers.set('origin','https://evil.example.test');assert.equal((await secretSantaRequest(cross,f.store,workspace,f.identity(),settings)).status,403);
 assert.equal((await send(f,{...settings,eventId:'another-event'})).status,503);assert.equal(JSON.stringify(row(f)),before);
});

test('disabled operation returns no content without writes and never reveals stored recipients',async()=>{
 const f=fixture(),settings=config();assert.equal((await send(f,{...settings,enabled:false,key:''})).status,204);assert.equal(f.saves,0);
 await mine(f,settings);const response=await send(f,{...settings,enabled:false,key:''});assert.equal(response.status,204);assert.equal(await response.text(),'');assert.equal(f.saves,1);
});

test('new members are excluded from a frozen draw and name changes do not rewrite snapshots',async()=>{
 const f=fixture(3),settings=config(),first=await mine(f,settings),original=row(f).definition.envelopes.map((envelope:any)=>envelope.ownerId),next=structuredClone(f.state);
 const newcomer=next.data.members.find(member=>member.id==='persona05')!;Object.assign(newcomer,{active:true,email:'persona05@bue.edu.ar'});next.data.members.filter(member=>original.includes(member.id)).forEach(member=>{member.name='Renamed '+member.id;});next.revision++;f.replace(next);
 const response=await secretSantaRequest(request('mine','persona05'),f.store,workspace,{id:'google-newcomer',email:'persona05@bue.edu.ar',verified:true,provider:'google'},settings);assert.equal(response.status,403);
 assert.deepEqual(await mine(f,settings),first);assert.deepEqual(row(f).definition.envelopes.map((envelope:any)=>envelope.ownerId),original);assert.equal(f.saves,1);
});

test('suspension and later deactivation revoke access without rerolling anyone else',async()=>{
 const f=fixture(),settings=config(),own=await mine(f,settings),other=await mine(f,settings,'persona02'),saved=JSON.stringify(row(f).definition.envelopes);
 for(const update of [{accessSuspended:true},{active:false}]){
  const next=structuredClone(f.state);Object.assign(next.data.members.find(member=>member.id==='persona01')!,update);next.revision++;f.replace(next);assert.equal((await send(f,settings)).status,403);assert.deepEqual(await mine(f,settings,'persona02'),other);
 }
 assert.equal(JSON.stringify(row(f).definition.envelopes),saved);assert.equal(row(f).definition.drawId,own.drawId);assert.equal(f.saves,1);
});

test('changing a profile email never transfers its frozen assignment, including for a coordinator',async()=>{
 const f=fixture(),settings=config(),first=await mine(f,settings),baseline=structuredClone(f.state),oldEnvelope=JSON.stringify(row(f).definition.envelopes);
 for(const role of ['Coordinación','Integrante']){
  const next=structuredClone(baseline),member=next.data.members.find(member=>member.id==='persona01')!;Object.assign(member,{email:'replacement-account@bue.edu.ar',authUserId:null,role});next.revision++;f.replace(next);
  const replacement:VerifiedIdentity={id:'google-replacement',email:member.email,verified:true,provider:'google'};
  for(const action of ['mine','seen']){const response=await secretSantaRequest(request(action),f.store,workspace,replacement,settings);assert.equal(response.status,403);const payload=await response.text();assert.ok(!payload.includes(first.name));assert.ok(!payload.includes('accountHash'));}
  assert.equal(JSON.stringify(row(f).definition.envelopes),oldEnvelope);assert.equal(f.saves,1);
 }
 f.replace(baseline);const normalized={...f.identity(),email:'  '+f.identity().email.toUpperCase()+'  '};
 const response=await secretSantaRequest(request(),f.store,workspace,normalized,settings);assert.equal(response.status,200);assert.deepEqual(await response.json(),first);
});

test('account hashes are authenticated and are never returned to any account',async()=>{
 const f=fixture(),settings=config();await mine(f,settings);const baseline=structuredClone(f.state),hash=row(f).definition.envelopes[0].accountHash;
 assert.match(hash,/^[a-f0-9]{64}$/);const response=await send(f,settings);assert.ok(!(await response.text()).includes(hash));
 const next=structuredClone(baseline),draw=next.data.preferences.find(preference=>preference.key===secretSantaPrivateKey)!.definition;
 const envelope=draw.envelopes.find((item:any)=>item.ownerId==='persona01');envelope.accountHash='0'.repeat(64);f.replace(next);
 assert.equal((await send(f,settings)).status,403);assert.equal(f.saves,1);
 // Changing the hash to match a replacement account still cannot authenticate the old ciphertext.
 const changed=structuredClone(baseline),member=changed.data.members.find(member=>member.id==='persona01')!;member.email='replacement-account@bue.edu.ar';member.authUserId=null;
 const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(member.email));changed.data.preferences.find(preference=>preference.key===secretSantaPrivateKey)!.definition.envelopes.find((item:any)=>item.ownerId==='persona01').accountHash=Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');f.replace(changed);
 const result=await secretSantaRequest(request(),f.store,workspace,{...f.identity(),id:'replacement-user',email:member.email},settings);assert.equal(result.status,503);assert.equal(f.saves,1);
});

test('active roster rejects duplicate IDs/emails/names, empty names and fewer than three participants',async()=>{
 for(const mode of ['ids','emails','case-emails','name','duplicate-name','normalized-name','two','invalid-email']){
  const f=fixture(3),settings=config(),next=structuredClone(f.state),active=next.data.members.filter(member=>member.active);
  if(mode==='ids')active[2].id=active[1].id;if(mode==='emails')active[2].email=active[1].email;if(mode==='case-emails')active[2].email=' '+active[1].email.toUpperCase()+' ';
  if(mode==='name')active[2].name=' ';if(mode==='duplicate-name')active[2].name=active[1].name;if(mode==='normalized-name')active[2].name='  '+active[1].name.toUpperCase().replace(' ','   ')+'  ';
  if(mode==='two')active[2].accessSuspended=true;if(mode==='invalid-email')active[2].email='invalid';f.replace(next);
  const response=await send(f,settings);assert.ok([422,503].includes(response.status),mode);assert.equal(f.saves,0);assert.equal(row(f),undefined);
 }
});

test('wrong or missing encryption keys fail closed and preserve the established draw',async()=>{
 const f=fixture(),settings=config(),first=await mine(f,settings),before=JSON.stringify(row(f));
 for(const key of ['',encoded(new Uint8Array(31)),settings.key.replace(/=$/,''),config().key]){
  const response=await send(f,{...settings,key});assert.equal(response.status,503);const body=await response.text();assert.ok(!body.includes(first.name));assert.ok(!body.includes(settings.key));assert.equal(JSON.stringify(row(f)),before);
 }
 assert.deepEqual(await mine(f,settings),first);assert.equal(f.saves,1);
});

test('ciphertext, IV, owner, draw, event and workspace tampering cannot authenticate a recipient',async()=>{
 const f=fixture(),settings=config();await mine(f,settings);const baseline=structuredClone(f.state);
 for(const kind of ['ciphertext','iv','owner','draw','event','workspace']){
  const next=structuredClone(baseline),draw=next.data.preferences.find(preference=>preference.key===secretSantaPrivateKey)!.definition,envelope=draw.envelopes.find((entry:any)=>entry.ownerId==='persona01');
  if(kind==='ciphertext')envelope.ciphertext=flip(envelope.ciphertext);if(kind==='iv')envelope.iv=flip(envelope.iv);
  if(kind==='owner'){const second=draw.envelopes.find((entry:any)=>entry.ownerId==='persona02');[envelope.ownerId,second.ownerId]=[second.ownerId,envelope.ownerId];[envelope.accountHash,second.accountHash]=[second.accountHash,envelope.accountHash];}
  if(kind==='draw')draw.drawId=crypto.randomUUID();if(kind==='event')draw.eventId='tampered';if(kind==='workspace')next.workspaceId='other-workspace';f.replace(next);
  const response=await send(f,settings);assert.equal(response.status,503,kind);assert.equal(f.saves,1);assert.deepEqual(f.state,next);
 }
 f.replace(baseline);assert.equal((await send(f,settings)).status,200);
});

test('persistence failure creates no durable assignment and produces no success response',async()=>{
 const f=fixture(),settings=config(),before=structuredClone(f.state);f.fail();const response=await send(f,settings);assert.equal(response.status,409);assert.equal(f.saves,0);assert.deepEqual(f.state,before);assert.ok(!(await response.text()).includes('recipient'));
});

test('a suspension racing the initial save or final read never reveals a name',async()=>{
 const f=fixture(),settings=config();let changed=false;
 const racingStore={...f.store,async save(key:string,revision:number,next:State,actorId?:string){if(!changed){changed=true;const current=structuredClone(f.state);current.data.members[0].accessSuspended=true;current.revision++;f.replace(current);}return f.store.save(key,revision,next,actorId);}};
 const response=await secretSantaRequest(request(),racingStore,workspace,f.identity(),settings);assert.equal(response.status,403);assert.equal(f.saves,0);
 const g=fixture();await mine(g,settings);let loads=0;
 const readingStore={...g.store,async load(){if(++loads===2){const current=structuredClone(g.state);current.data.members[0].accessSuspended=true;current.revision++;g.replace(current);}return g.store.load();}};
 const read=await secretSantaRequest(request(),readingStore,workspace,g.identity(),settings);assert.equal(read.status,403);
});

test('duplicate or malformed saved rows are never replaced by a new draw',async()=>{
 const f=fixture(),settings=config();await mine(f,settings);const baseline=structuredClone(f.state);
 for(const kind of ['duplicate-row','duplicate-envelope','bad-base64','bad-seen']){
  const next=structuredClone(baseline),saved=next.data.preferences.find(preference=>preference.key===secretSantaPrivateKey)!;
  if(kind==='duplicate-row')next.data.preferences.push({...saved,id:crypto.randomUUID()});if(kind==='duplicate-envelope')saved.definition.envelopes[1].ownerId=saved.definition.envelopes[0].ownerId;if(kind==='bad-base64')saved.definition.envelopes[0].iv='not base64';if(kind==='bad-seen')saved.definition.seenOwnerIds=['unknown'];f.replace(next);
  assert.equal((await send(f,settings)).status,503,kind);assert.deepEqual(f.state,next);assert.equal(f.saves,1);
 }
});

test('replies are private no-store and oversized or malformed bodies never start a draw',async()=>{
 const f=fixture(),settings=config(),response=await send(f,settings);assert.match(response.headers.get('cache-control')??'',/no-store/);assert.equal(response.headers.get('x-content-type-options'),'nosniff');
 for(const body of ['null','[]','{','{"action":"mine","ownerId":"persona02"}',JSON.stringify({action:'mine',padding:'x'.repeat(2000)})]){
  const g=fixture(),invalid=new Request(origin+'/api/secret-santa',{method:'POST',headers:{origin,'content-type':'application/json','x-du-secret-santa-owner':'persona01'},body});const result=await secretSantaRequest(invalid,g.store,workspace,g.identity(),settings);assert.ok([400,413].includes(result.status));assert.equal(g.saves,0);
 }
});

test('authenticated health returns only finite readiness metadata without drawing or changing state',async t=>{
 const f=fixture(),settings=config(),before=structuredClone(f.state),decrypt=t.mock.method(crypto.subtle,'decrypt',()=>{throw Error('Health must never decrypt');});
 const response=await secretSantaRequest(healthRequest(),f.store,workspace,f.identity(),settings);assert.equal(response.status,200);
 const result=await response.json();assert.deepEqual(result,{enabled:true,encryptionConfigured:true,encryptionValid:true,storageReadable:true,drawStored:false,rosterValid:true,activeMembers:7,ready:true,code:'READY'});
 assert.equal(decrypt.mock.callCount(),0);assert.equal(f.saves,0);assert.deepEqual(f.state,before);assert.match(response.headers.get('cache-control')!,/no-store/);
 const serialized=JSON.stringify(result);for(const member of before.data.members){assert.ok(!serialized.includes(member.name));if(member.email)assert.ok(!serialized.includes(member.email));}assert.ok(!serialized.includes(settings.key));
});

test('health diagnoses missing or noncanonical keys and an invalid roster without writes or key disclosure',async()=>{
 const f=fixture(),settings=config(),before=structuredClone(f.state);
 for(const [key,configured] of [['',false],[settings.key+'\n',true],[' '+settings.key,true]] as const){
  const response=await secretSantaRequest(healthRequest(),f.store,workspace,f.identity(),{...settings,key});assert.equal(response.status,200);const value=await response.json();
  assert.equal(value.encryptionConfigured,configured);assert.equal(value.encryptionValid,false);assert.equal(value.ready,false);assert.equal(value.code,configured?'KEY_INVALID':'KEY_MISSING');assert.equal(value.drawStored,false);assert.ok(!JSON.stringify(value).includes(settings.key));
 }
 const disabled=await secretSantaRequest(healthRequest(),f.store,workspace,f.identity(),{...settings,enabled:false});assert.equal((await disabled.json()).code,'DISABLED');
 const next=structuredClone(f.state);next.data.members.filter(member=>member.active).slice(2).forEach(member=>{member.active=false;});f.replace(next);
 const invalid=await secretSantaRequest(healthRequest(),f.store,workspace,f.identity(),settings),result=await invalid.json();assert.equal(result.activeMembers,2);assert.equal(result.rosterValid,false);assert.equal(result.code,'ROSTER_INVALID');assert.equal(result.ready,false);assert.equal(f.saves,0);
 f.replace(before);assert.deepEqual(f.state,before);
});

test('health with an existing encrypted draw never decrypts even tampered ciphertext or revalidates changed names',async t=>{
 const f=fixture(),settings=config(),first=await mine(f,settings),next=structuredClone(f.state),saved=next.data.preferences.find(preference=>preference.key===secretSantaPrivateKey)!;
 saved.definition.envelopes[0].ciphertext=flip(saved.definition.envelopes[0].ciphertext);next.data.members.filter(member=>member.active).forEach(member=>{member.name='';});f.replace(next);
 const before=structuredClone(f.state),saves=f.saves,decrypt=t.mock.method(crypto.subtle,'decrypt',()=>{throw Error('Health must never decrypt');});
 const response=await secretSantaRequest(healthRequest(),f.store,workspace,f.identity(),settings);assert.equal(response.status,200);const value=await response.json();
 assert.equal(value.drawStored,true);assert.equal(value.ready,true);assert.equal(Object.hasOwn(value,'rosterValid'),false);assert.equal(decrypt.mock.callCount(),0);assert.equal(f.saves,saves);assert.deepEqual(f.state,before);
 const serialized=JSON.stringify(value);for(const secret of [first.name,first.drawId,'envelopes','accountHash','ciphertext','recipientId','recipientName',settings.key])assert.ok(!serialized.includes(secret));
});

test('health enforces verified membership, exact GET route and origin without requiring an owner header',async()=>{
 const f=fixture(),settings=config(),before=structuredClone(f.state);
 assert.equal((await secretSantaRequest(healthRequest(),f.store,workspace,null,settings)).status,401);
 assert.equal((await secretSantaRequest(healthRequest(),f.store,workspace,{...f.identity(),id:'unknown',email:'unknown@bue.edu.ar'},settings)).status,403);
 assert.equal((await secretSantaRequest(healthRequest({headers:{origin:'https://other.example'}}),f.store,workspace,f.identity(),settings)).status,403);
 assert.equal((await secretSantaRequest(healthRequest({headers:{origin}}),f.store,workspace,f.identity(),settings)).status,200);
 assert.equal((await secretSantaRequest(healthRequest({method:'POST'}),f.store,workspace,f.identity(),settings)).status,405);
 assert.equal((await secretSantaRequest(healthRequest({},'?owner=persona02'),f.store,workspace,f.identity(),settings)).status,404);
 assert.equal(f.saves,0);assert.deepEqual(f.state,before);
});

test('exact Vercel rewrite captures support mine and metadata-only health without adding query controls',async()=>{
 const f=fixture(),settings=config(),before=structuredClone(f.state);
 for(const suffix of ['?path=secret-santa%2Fhealth','?path=secret-santa/health','?path=secret-santa&path=health']){
  const response=await secretSantaRequest(healthRequest({},suffix),f.store,workspace,f.identity(),settings);assert.equal(response.status,200,suffix);const value=await response.json();assert.equal(value.ready,true);assert.equal(value.drawStored,false);
 }
 assert.equal(f.saves,0);assert.deepEqual(f.state,before);
 const endpoint='/api/secret-santa?path=secret-santa',firstResponse=await secretSantaRequest(request('mine','persona01',{},endpoint),f.store,workspace,f.identity(),settings);assert.equal(firstResponse.status,200);const first=await firstResponse.json();
 const repeated=await secretSantaRequest(request('mine','persona01',{},endpoint),f.store,workspace,f.identity(),settings);assert.equal(repeated.status,200);assert.deepEqual(await repeated.json(),first);assert.equal(f.saves,1);
});

test('rewrite captures reject extra controls, conflicting or repeated captures and other exact routes',async()=>{
 const f=fixture(),settings=config(),before=structuredClone(f.state);
 for(const suffix of ['?path=','?path=secret-santa/other','?path=secret-santa/health&owner=persona02','?path=secret-santa/health&all=true','?path=secret-santa/health&path=secret-santa/health','?path=secret-santa&path=health&path=health','?path=health&path=secret-santa','?path=secret-santa&path=another','?path=secret-santa%252Fhealth','?Path=secret-santa/health']){
  const response=await secretSantaRequest(healthRequest({},suffix),f.store,workspace,f.identity(),settings);assert.equal(response.status,404,suffix);assert.equal((await response.json()).code,'SS_ROUTE');
 }
 for(const suffix of ['?path=health','?path=secret-santa&path=secret-santa','?path=secret-santa&path=health','?path=secret-santa&owner=persona02','?path=secret-santa&action=all']){
  assert.equal((await secretSantaRequest(request('mine','persona01',{},'/api/secret-santa'+suffix),f.store,workspace,f.identity(),settings)).status,404,suffix);
 }
 assert.equal((await secretSantaRequest(request('mine','persona01',{},'/api/secret-santa/all?path=secret-santa/all'),f.store,workspace,f.identity(),settings)).status,404);
 assert.equal(f.saves,0);assert.deepEqual(f.state,before);
});

test('accepted rewrite captures preserve identity, ownership, method and origin checks',async()=>{
 const f=fixture(),settings=config(),health=()=>healthRequest({},'?path=secret-santa&path=health'),endpoint='/api/secret-santa?path=secret-santa';
 assert.equal((await secretSantaRequest(health(),f.store,workspace,null,settings)).status,401);
 assert.equal((await secretSantaRequest(health(),f.store,workspace,{...f.identity(),email:'unknown@bue.edu.ar'},settings)).status,403);
 assert.equal((await secretSantaRequest(healthRequest({method:'POST'},'?path=secret-santa/health'),f.store,workspace,f.identity(),settings)).status,405);
 assert.equal((await secretSantaRequest(healthRequest({headers:{origin:'https://other.example'}},'?path=secret-santa/health'),f.store,workspace,f.identity(),settings)).status,403);
 assert.equal((await secretSantaRequest(request('mine','persona02',{},endpoint),f.store,workspace,f.identity(),settings)).status,403);
 assert.equal((await secretSantaRequest(request('mine','persona01',{ownerId:'persona02'},endpoint),f.store,workspace,f.identity(),settings)).status,400);
 assert.equal(f.saves,0);
});

test('health reports an unreadable store safely without exposing configuration to an unverified member',async()=>{
 const f=fixture(),settings=config(),broken={...f.store,async load(){throw Error('Synthetic private database detail');}};
 const response=await secretSantaRequest(healthRequest(),broken,workspace,f.identity(),settings);assert.equal(response.status,503);const value=await response.json();
 assert.equal(value.code,'SS_STORAGE_READ');assert.equal(value.storageReadable,false);assert.equal(Object.hasOwn(value,'encryptionConfigured'),false);assert.ok(!JSON.stringify(value).includes('Synthetic private database detail'));assert.equal(f.saves,0);
});

test('POST failures report a finite stage code without returning raw persistence errors or assignments',async()=>{
 const f=fixture(),settings=config();
 const invalidKey=await send(f,{...settings,key:settings.key+'\n'});assert.equal(invalidKey.status,503);assert.equal((await invalidKey.json()).code,'SS_KEY_VALIDATION');
 const badRoster=structuredClone(f.state);badRoster.data.members.filter(member=>member.active)[2].name='';f.replace(badRoster);
 const invalidRoster=await send(f,settings);assert.equal(invalidRoster.status,503);assert.equal((await invalidRoster.json()).code,'SS_ROSTER_VALIDATION');
 const g=fixture(),broken={...g.store,async save(){throw Error('Synthetic raw database detail');}};
 const failedWrite=await secretSantaRequest(request(),broken,workspace,g.identity(),settings);assert.equal(failedWrite.status,503);const value=await failedWrite.json();assert.equal(value.code,'SS_DRAW_WRITE');assert.ok(!JSON.stringify(value).includes('Synthetic raw database detail'));assert.equal(g.saves,0);
 const h=fixture();await mine(h,settings);const next=structuredClone(h.state);next.data.preferences.find(preference=>preference.key===secretSantaPrivateKey)!.definition.envelopes[0].iv='malformed';h.replace(next);
 const invalidSaved=await send(h,settings);assert.equal(invalidSaved.status,503);assert.equal((await invalidSaved.json()).code,'SS_STORED_DRAW');
});

test('the actual relational RPC and Supabase store preserve the encrypted definition and reject stale CAS writes',async()=>{
 const [{PGlite},{readFile},{supabaseStore},{stateDelta}]=await Promise.all([import('@electric-sql/pglite'),import('node:fs/promises'),import('../server/supabase-store.ts'),import('../server/relational.ts')]);
 const db=new PGlite(),f=fixture(3),settings=config();
 try{
  await db.exec('create role anon;create role authenticated;create role service_role bypassrls;create role supabase_auth_admin;grant usage on schema public to anon,authenticated,service_role,supabase_auth_admin;');
  await db.exec(await readFile(new URL('../supabase/schemas/du_equipo.sql',import.meta.url),'utf8'));
  await db.query('insert into public.du_workspaces(id,revision,payload)values($1,$2,$3)',[workspace,f.state.revision,f.state]);
  await db.exec('begin;'+await readFile(new URL('../deploy/du-relational-migration.sql',import.meta.url),'utf8')+'commit;');
  await db.exec('set role service_role');
  const calls:string[]=[];
  const transport:typeof fetch=async(input,options)=>{
   const url=new URL(typeof input==='string'?input:input instanceof URL?input.href:input.url),params=JSON.parse(options!.body as string);calls.push(url.pathname);
   if(url.pathname==='/rest/v1/rpc/du_read_state')return Response.json((await db.query<{value:State}>('select public.du_read_state($1,$2,$3) value',[params.p_workspace,params.p_history,params.p_receipts])).rows[0].value);
   assert.equal(url.pathname,'/rest/v1/rpc/du_commit_state');const delta=params as ReturnType<typeof stateDelta>,values=Object.values(delta),placeholders=values.map((_,index)=>'$'+(index+1));
   return Response.json((await db.query<{value:boolean}>('select public.du_commit_state('+placeholders.join(',')+') value',values)).rows[0].value);
  };
  const makeStore=()=>supabaseStore({supabaseUrl:'https://fixture.example.test',secretKey:'synthetic-server-only-key',relational:true},transport);
  const store=makeStore(),staleStore=makeStore(),before=await staleStore.load(workspace,{history:false,receiptIds:[]});assert.ok(before);
  const response=await secretSantaRequest(request(),store,workspace,f.identity(),settings);assert.equal(response.status,200,await response.clone().text());const first=await response.json();
  const stored=await store.load(workspace,{history:false,receiptIds:[]}),saved=stored!.data.preferences.find(preference=>preference.key===secretSantaPrivateKey)!;
  assert.equal(saved.definition.envelopes.length,3);assert.ok(saved.definition.envelopes.every((envelope:any)=>Object.keys(envelope).sort().join(',')==='accountHash,ciphertext,iv,ownerId'));
  const oldCiphertext=JSON.stringify(saved.definition.envelopes),staleNext=structuredClone(before);staleNext.revision++;staleNext.data.preferences.push(structuredClone(saved));
  assert.equal(await staleStore.save(workspace,before.revision,staleNext,'persona01'),false);
  const seen=await secretSantaRequest(request('seen'),store,workspace,f.identity(),settings);assert.equal(seen.status,200);assert.deepEqual(await seen.json(),{...first,seen:true});
  const final=await makeStore().load(workspace,{history:false,receiptIds:[]}),finalRow=final!.data.preferences.find(preference=>preference.key===secretSantaPrivateKey)!;
  assert.equal(JSON.stringify(finalRow.definition.envelopes),oldCiphertext);assert.deepEqual(finalRow.definition.seenOwnerIds,['persona01']);assert.equal(finalRow.version,2);assert.equal(final!.revision,2);
  const physical=(await db.query<{record:any}>('select record from public.du_preferences where workspace_id=$1 and id=$2',[workspace,finalRow.id])).rows;
  assert.equal(physical.length,1);assert.deepEqual(physical[0].record,finalRow);assert.ok(calls.includes('/rest/v1/rpc/du_commit_state'));
  assert.deepEqual(final!.audit,[]);assert.deepEqual(final!.snapshots,[]);
 }finally{await db.close();}
});
