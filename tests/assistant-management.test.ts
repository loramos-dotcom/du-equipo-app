import {test} from 'node:test';
import assert from 'node:assert/strict';
import type {User} from '@supabase/supabase-js';
import {createAssistantManagement} from '../server/assistant-management.ts';
import type {AssistantManagementCommand} from '../server/assistant-management.ts';
import {DomainError} from '../shared/domain.ts';
import {managementPublishableKey,managementUrl} from '../shared/management-config.ts';

const projectId='00000000-0000-4000-8000-000000000001',boardId='00000000-0000-4000-8000-000000000002';
const otherId='00000000-0000-4000-8000-000000000003';
const identity={id:'fixture-du-user',email:'persona05@bue.edu.ar',provider:'google' as const,verified:true as const};
const config={origin:'https://du.example.edu',supabaseUrl:'https://du-fixture.supabase.co',publishableKey:'fixture-key',secretKey:'NEVER_SEND_DU_SECRET',workspaceId:'fixture-assistant'};
function fixture(signal?:AbortSignal){
 const data={role:'editor',areas:['fixture-area'],version:4,missingProject:false,wrongProject:false,active:true,profile:true,email:identity.email,boardId,denyInsert:false,networkAfterInsert:false,networkBeforeInsert:false,conflictAfterInsert:false,invalidInsertResponse:false,updatesFailure:false,projectReads:0,total:0,rows:[] as Record<string,any>[],calls:[] as {method:string;path:string;params:URLSearchParams;body?:any}[],authCreations:0,hangRevision:false,onStalled:null as ((signal:AbortSignal)=>void)|null,hangAuth:false,onAuthStalled:null as (()=>void)|null};
 const user=()=>data.active?{id:data.boardId,email:data.email,email_confirmed_at:'2026-12-01',identities:[{provider:'google',identity_data:{email:data.email,email_verified:true}}]} as unknown as User:null;
 const auth={user:async()=>{if(data.hangAuth){data.onAuthStalled?.();return await new Promise<never>(()=>{});}return user();},session:async()=>({access_token:'PRIVATE_FIXTURE_JWT',refresh_token:'PRIVATE_FIXTURE_REFRESH'}),login:async()=>'',exchange:async()=>{},logout:async()=>{},finish:(response:Response)=>{const headers=new Headers(response.headers);headers.set('set-cookie','fixture-refreshed=1; HttpOnly; Secure');return new Response(response.body,{status:response.status,headers});}};
 const transport:typeof fetch=async(input,init)=>{
  const url=new URL(String(input)),method=init?.method??'GET',headers=new Headers(init?.headers);
  assert.equal(url.origin,managementUrl);assert.equal(init?.redirect,'error');assert.equal(headers.get('authorization'),'Bearer PRIVATE_FIXTURE_JWT');assert.equal(headers.get('apikey'),managementPublishableKey);assert.notEqual(headers.get('apikey'),config.secretKey);
  const body=init?.body?JSON.parse(String(init.body)):undefined;data.calls.push({method,path:url.pathname,params:url.searchParams,body});
  if(url.pathname==='/rest/v1/du_management_revisions'){if(data.hangRevision){const active=init?.signal;assert.ok(active);data.onStalled?.(active);return await new Promise<never>((_resolve,reject)=>{active.addEventListener('abort',()=>reject(Error('RAW_FIXTURE_ERROR_PRIVATE_JWT')),{once:true});});}return Response.json([{projects_revision:3,portfolio_revision:1,access_revision:2}]);}
  if(url.pathname==='/rest/v1/profiles')return Response.json(data.profile?[{id:data.boardId,email:data.email,role:data.role}]:[]);
  if(url.pathname==='/rest/v1/area_permissions')return Response.json(data.areas.map(area_key=>({can_edit:true,areas:{area_key}})));
  if(url.pathname==='/rest/v1/projects'){data.projectReads++;assert.equal(url.searchParams.get('id'),'eq.'+projectId);assert.equal(url.searchParams.get('limit'),'2');return Response.json(data.missingProject?[]:[{id:data.wrongProject?otherId:projectId,name:'Proyecto de prueba',version:data.version,primary_area:{area_key:'fixture-area'},project_areas:[{area:{area_key:'fixture-second'}}]}]);}
  assert.equal(url.pathname,'/rest/v1/project_updates');
  if(method==='GET'){
   if(data.updatesFailure)return Response.json({message:'RAW_FIXTURE_ERROR_PRIVATE_JWT'}, {status:500});
   const id=url.searchParams.get('id');if(id)return Response.json(data.rows.filter(row=>row.id===id.slice(3)));
   assert.equal(url.searchParams.get('project_id'),'eq.'+projectId);assert.equal(headers.get('prefer'),'count=exact');
   assert.equal(url.searchParams.get('limit'),'10');return Response.json(data.rows.slice(0,10),{headers:{'content-range':data.rows.length?'0-'+(Math.min(10,data.rows.length)-1)+'/'+Math.max(data.total,data.rows.length):'*/0'}});
  }
  assert.equal(method,'POST');assert.equal(headers.get('prefer'),'return=representation');assert.ok(!url.searchParams.has('on_conflict'));
  assert.deepEqual(Object.keys(body),['id','project_id','report_date','update_type','detail','resolved']);
  if(data.denyInsert)return Response.json({code:'42501',message:'RAW_FIXTURE_ERROR_PRIVATE_JWT'},{status:403});
  if(data.networkBeforeInsert)throw Error('RAW_FIXTURE_ERROR_PRIVATE_JWT');
  if(data.rows.some(row=>row.id===body.id))return Response.json({code:'23505',message:'RAW_FIXTURE_ERROR_PRIVATE_JWT'},{status:409});
  data.rows.push(body);data.version++;
  if(data.networkAfterInsert)throw Error('RAW_FIXTURE_ERROR_PRIVATE_JWT');
  if(data.conflictAfterInsert)return Response.json({code:'23505',message:'RAW_FIXTURE_ERROR_PRIVATE_JWT'},{status:409});
  return Response.json(data.invalidInsertResponse?{}:[body],{status:201});
 };
 const adapter=createAssistantManagement(new Request(config.origin+'/api/assistant/message',{signal}),config,identity,{transport,makeAuth:()=>{data.authCreations++;return auth as any;},now:()=>new Date('2026-12-02T01:15:00Z')});
 return {data,adapter};
}
const prepare=(adapter:ReturnType<typeof fixture>['adapter'])=>adapter.prepare({projectId,detail:'Terminamos la revisión de prueba.'});
const writes=(data:ReturnType<typeof fixture>['data'])=>data.calls.filter(call=>call.method!=='GET');
async function rejected(action:Promise<unknown>,status:number){await assert.rejects(action,(error:unknown)=>error instanceof DomainError&&error.status===status&&!/RAW_FIXTURE_ERROR|PRIVATE_FIXTURE|NEVER_SEND/.test(error.message));}

test('preparation reads the exact canonical project, uses BA date and one shared auth without writing',async()=>{
 const {data,adapter}=fixture();const {command,preview}=await prepare(adapter);
 assert.equal(command.source,'management');assert.equal(command.projectId,projectId);assert.equal(command.projectVersion,4);assert.equal(command.actorId,boardId);assert.equal(command.actorEmail,identity.email);assert.equal(command.reportDate,'2026-12-01');assert.equal(command.updateType,'Avance');assert.equal(command.id,preview.id);assert.equal(preview.sensitive,false);assert.equal(writes(data).length,0);assert.equal(data.authCreations,1);
 assert.ok(preview.changes.some(change=>change.after==='Terminamos la revisión de prueba.'));
 assert.doesNotMatch(JSON.stringify(preview),/PRIVATE_FIXTURE|NEVER_SEND|persona05|00000000-0000-4000-8000-000000000001/);
 const finished=adapter.finish(Response.json({ok:true}));assert.match(finished.headers.get('set-cookie')??'',/fixture-refreshed/);
});

test('viewer, wrong-area and secondary-area editors cannot prepare; root and primary-area editor can',async()=>{
 for(const role of ['viewer','editor']){const {data,adapter}=fixture();data.role=role;data.areas=['unrelated'];await rejected(prepare(adapter),403);assert.equal(writes(data).length,0);}
 const root=fixture();root.data.role='root';root.data.areas=[];assert.equal((await prepare(root.adapter)).command.actorId,boardId);
 const secondary=fixture();secondary.data.areas=['fixture-second'];await rejected(prepare(secondary.adapter),403);assert.equal((await secondary.adapter.readProject(projectId)).canEdit,false);
});

test('read DTO exposes only bounded updates and reports incomplete coverage without inventing a zero',async()=>{
 const {data,adapter}=fixture();data.rows=[{id:otherId,project_id:projectId,report_date:'2026-12-01',update_type:'Avance',detail:'Contenido de prueba.',resolved:false,private_credential:'NEVER_IN_DTO',created_by:boardId}];data.total=31;
 const result=await adapter.readProject(projectId);assert.equal(result.canEdit,true);assert.equal(result.updates.available,true);assert.equal(result.updates.total,31);assert.equal(result.updates.truncated,true);assert.deepEqual(result.updates.records,[{date:'2026-12-01',type:'Avance',detail:'Contenido de prueba.',resolved:false}]);assert.doesNotMatch(JSON.stringify(result),/NEVER_IN_DTO|created_by|00000000/);
 data.updatesFailure=true;const unavailable=await adapter.readProject(projectId);assert.deepEqual(unavailable.updates,{available:false,records:[],total:0,truncated:false});
});

test('long and numerous update histories are capped before reaching assistant tool context',async()=>{
 const {data,adapter}=fixture();data.rows=Array.from({length:12},(_,index)=>({id:'00000000-0000-4000-8000-'+String(index+10).padStart(12,'0'),project_id:projectId,report_date:'2026-12-01',update_type:'Avance',detail:'x'.repeat(900),resolved:false}));
 const result=await adapter.readProject(projectId);assert.equal(result.updates.records.length,10);assert.equal(result.updates.total,12);assert.equal(result.updates.truncated,true);assert.ok(result.updates.records.every(row=>row.detail.length===800&&row.detailTruncated===true));
});

test('invalid intent, invalid dates, unknown fields and noncanonical project IDs never write',async()=>{
 const {data,adapter}=fixture();for(const intent of [{projectId:'gestion:'+projectId,detail:'Texto'},{projectId,detail:''},{projectId,detail:'x'.repeat(8001)},{projectId,detail:'Texto',reportDate:'2026-02-30'},{projectId,detail:'Texto',reportDate:null},{projectId,detail:'Texto',updateType:'Finished'},{projectId,detail:'Texto',resolved:true}])await rejected(adapter.prepare(intent as any),422);
 assert.equal(data.calls.length,0);assert.equal(writes(data).length,0);
 data.wrongProject=true;await rejected(prepare(adapter),404);data.wrongProject=false;data.missingProject=true;await rejected(prepare(adapter),404);
});

test('confirm inserts only one canonical update and retries recover before checking an advanced version',async()=>{
 const {data,adapter}=fixture();const {command}=await prepare(adapter);
 assert.deepEqual(await adapter.confirm(command),{alreadyApplied:false});assert.equal(writes(data).length,1);assert.equal(data.rows.length,1);assert.equal(data.version,5);
 assert.deepEqual(await adapter.confirm(command),{alreadyApplied:true});assert.equal(writes(data).length,1);assert.equal(data.rows.length,1);
});

test('confirmation revalidates current area permissions, deleted profile and authenticated account',async()=>{
 const cases=[(data:ReturnType<typeof fixture>['data'])=>{data.areas=[];},(data:ReturnType<typeof fixture>['data'])=>{data.profile=false;},(data:ReturnType<typeof fixture>['data'])=>{data.active=false;},(data:ReturnType<typeof fixture>['data'])=>{data.email='persona06@bue.edu.ar';},(data:ReturnType<typeof fixture>['data'])=>{data.boardId=otherId;}];
 for(const change of cases){const {data,adapter}=fixture();const {command}=await prepare(adapter);change(data);await rejected(adapter.confirm(command),403);assert.equal(writes(data).length,0);}
});

test('revoked access stays blocked even if the stable update already exists',async()=>{
 const {data,adapter}=fixture();const {command}=await prepare(adapter);await adapter.confirm(command);data.areas=[];await rejected(adapter.confirm(command),403);assert.equal(writes(data).length,1);
});

test('mismatched command owner, UUID collision or changed project version cannot insert',async()=>{
 for(const mutate of [(command:AssistantManagementCommand)=>({...command,actorId:otherId}),(command:AssistantManagementCommand)=>({...command,actorEmail:'persona06@bue.edu.ar'})]){const {data,adapter}=fixture();const {command}=await prepare(adapter);await rejected(adapter.confirm(mutate(command)),403);assert.equal(writes(data).length,0);}
 const collision=fixture();const {command}=await prepare(collision.adapter);collision.data.rows=[{id:command.id,project_id:otherId,report_date:command.reportDate,update_type:command.updateType,detail:command.detail,resolved:false}];await rejected(collision.adapter.confirm(command),409);assert.equal(writes(collision.data).length,0);
 const stale=fixture();const pending=await prepare(stale.adapter);stale.data.version++;await rejected(stale.adapter.confirm(pending.command),409);assert.equal(writes(stale.data).length,0);
});

test('ambiguous network or duplicate responses reconcile by the exact stable UUID without a second write',async()=>{
 for(const failure of ['networkAfterInsert','conflictAfterInsert','invalidInsertResponse'] as const){const {data,adapter}=fixture();const {command}=await prepare(adapter);data[failure]=true;const result=await adapter.confirm(command);assert.equal(result.alreadyApplied,failure!=='invalidInsertResponse');assert.equal(data.rows.length,1);assert.equal(writes(data).length,1);assert.deepEqual(await adapter.confirm(command),{alreadyApplied:true});assert.equal(writes(data).length,1);}
});

test('RLS denial and an uncommitted timeout never report success or reveal raw upstream errors',async()=>{
 for(const failure of ['denyInsert','networkBeforeInsert'] as const){const {data,adapter}=fixture();const {command}=await prepare(adapter);data[failure]=true;await rejected(adapter.confirm(command),failure==='denyInsert'?403:503);assert.equal(data.rows.length,0);assert.equal(writes(data).length,1);}
});

test('an already aborted request performs no native reads or writes',async()=>{
 const controller=new AbortController();controller.abort();const {data,adapter}=fixture(controller.signal);
 await rejected(prepare(adapter),503);assert.equal(data.calls.length,0);
});

test('request cancellation propagates to the native transport and cannot continue to a write',async()=>{
 const controller=new AbortController(),{data,adapter}=fixture(controller.signal);data.hangRevision=true;
 const stalled=new Promise<AbortSignal>(resolve=>{data.onStalled=resolve;}),pending=prepare(adapter),active=await stalled;controller.abort();
 await rejected(pending,503);assert.equal(active.aborted,true);assert.equal(writes(data).length,0);
});

test('the 30 second deadline bounds authentication as part of the whole operation',async context=>{
 context.mock.timers.enable({apis:['setTimeout']});const {data,adapter}=fixture();data.hangAuth=true;
 const stalled=new Promise<void>(resolve=>{data.onAuthStalled=resolve;}),pending=prepare(adapter);await stalled;
 context.mock.timers.tick(30000);await rejected(pending,503);assert.equal(data.calls.length,0);
});

test('the native transport is aborted when the shared 30 second operation deadline expires',async context=>{
 context.mock.timers.enable({apis:['setTimeout']});const {data,adapter}=fixture();data.hangRevision=true;
 const stalled=new Promise<AbortSignal>(resolve=>{data.onStalled=resolve;}),pending=prepare(adapter),active=await stalled;
 context.mock.timers.tick(30000);await rejected(pending,503);assert.equal(active.aborted,true);assert.equal(writes(data).length,0);
});
