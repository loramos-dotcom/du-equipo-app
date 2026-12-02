import type {TeamEvent} from '../shared/calendar.ts';
import type {SharedBoardEvent} from '../shared/board-followups.ts';
import type {State} from '../shared/model.ts';
import {dateInBA} from '../shared/model.ts';
import type {createAssistantManagement} from './assistant-management.ts';

/** A projection of the shared calendar cache. Credentials never enter this contract. */
export type AssistantAgendaSnapshot={
 available:boolean;
 events:TeamEvent[];
 boardEvents:SharedBoardEvent[];
 connections:{memberId:string;syncedAt:string|null;syncError:boolean;selectedCount:number}[];
};
export type AssistantReadContext={now:Date;agenda:AssistantAgendaSnapshot};
export type AssistantAgendaLoader=(state:State)=>Promise<AssistantAgendaSnapshot>;
export type AssistantContextOptions={loadAgenda?:AssistantAgendaLoader;now?:Date;management?:ReturnType<typeof createAssistantManagement>};
export const unavailableAssistantAgenda=():AssistantAgendaSnapshot=>({available:false,events:[],boardEvents:[],connections:[]});

const hash=async(value:unknown)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(value)))),byte=>byte.toString(16).padStart(2,'0')).join('');
export const assistantAccountHash=(identity:{id:string;email:string})=>hash([identity.id,identity.email.trim().toLowerCase()]);
/** Ignore refresh timestamps when content is unchanged; revoke cached disclosures when sharing changes. */
export async function assistantAgendaHashes(snapshot:AssistantAgendaSnapshot,now:Date){
 const events=snapshot.events.map(event=>({id:event.id,title:event.title,start:event.start,end:event.end,allDay:event.allDay,memberIds:[...event.memberIds].sort()})).sort((a,b)=>a.id.localeCompare(b.id));
 const boards=snapshot.boardEvents.map(({calendarOwnerId,event})=>({owner:calendarOwnerId,id:event.id,title:event.title,start:event.start,end:event.end,allDay:event.allDay,memberIds:[...event.memberIds].sort()})).sort((a,b)=>a.owner.localeCompare(b.owner)||a.id.localeCompare(b.id));
 const connections=snapshot.connections.map(connection=>({memberId:connection.memberId,selectedCount:connection.selectedCount,error:connection.syncError,fresh:!!connection.syncedAt&&Number.isFinite(Date.parse(connection.syncedAt))&&Date.parse(connection.syncedAt)<=now.getTime()+60000&&now.getTime()-Date.parse(connection.syncedAt)<=600000})).sort((a,b)=>a.memberId.localeCompare(b.memberId));
 const scope={available:snapshot.available,connections:connections.map(({memberId,selectedCount})=>({memberId,selectedCount})),events:events.map(({id,memberIds})=>({id,memberIds})),boards:boards.map(({owner,id,memberIds})=>({owner,id,memberIds}))};
 return {scope:await hash(scope),content:await hash({available:snapshot.available,events,boards,connections,day:dateInBA(now)})};
}
