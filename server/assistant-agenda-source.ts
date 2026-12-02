import {mergeCalendarEvents} from '../shared/calendar.ts';
import type {CalendarChoice,TeamEvent} from '../shared/calendar.ts';
import type {State} from '../shared/model.ts';
import {primaryBoardEvents} from './board-preparation.ts';
import type {CalendarConnection,CalendarStore} from './calendar.ts';
import {unavailableAssistantAgenda} from './assistant-context.ts';
import type {AssistantAgendaSnapshot} from './assistant-context.ts';

const object=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);
const email=(value:unknown)=>typeof value==='string'?value.trim().toLowerCase():'';
const text=(value:unknown)=>typeof value==='string'?value:'';
function safeLink(value:unknown,hosts:string[]){
 try{const url=new URL(text(value));return url.protocol==='https:'&&!url.username&&!url.password&&hosts.includes(url.hostname)?url.toString():'';}catch{return '';}
}
function projectEvent(value:unknown,memberIds:Set<string>):TeamEvent|null{
 if(!object(value)||typeof value.id!=='string'||!value.id||typeof value.title!=='string'||typeof value.start!=='string'||typeof value.end!=='string'||typeof value.allDay!=='boolean')return null;
 if(value.status==='cancelled'||['private','confidential'].includes(text(value.visibility))||value.eventType&&value.eventType!=='default')return null;
 if(!Number.isFinite(Date.parse(value.start))||!Number.isFinite(Date.parse(value.end))||Date.parse(value.end)<=Date.parse(value.start))return null;
 return {id:value.id,title:value.title,start:value.start,end:value.end,allDay:value.allDay,
  location:text(value.location),url:safeLink(value.url,['calendar.google.com','www.google.com']),meetUrl:safeLink(value.meetUrl,['meet.google.com']),updated:text(value.updated),
  memberIds:Array.isArray(value.memberIds)?[...new Set(value.memberIds.filter((id):id is string=>typeof id==='string'&&memberIds.has(id)))]:[],
  ...(typeof value.primaryCalendar==='boolean'?{primaryCalendar:value.primaryCalendar}:{})};
}

/** Read the shared cache only. No credentials, synchronization or writes enter this projection. */
export async function loadAssistantAgenda(state:State,store:Pick<CalendarStore,'listCalendars'>):Promise<AssistantAgendaSnapshot>{
 try{
  const cached=await store.listCalendars(state.workspaceId);if(!Array.isArray(cached))return unavailableAssistantAgenda();
  const members=state.data.members.filter(member=>member.active===true&&member.accessSuspended!==true&&!member.deletedAt),ids=new Set(members.map(member=>member.id));
  const projected:CalendarConnection[]=[];
  const connections:AssistantAgendaSnapshot['connections']=[];
  for(const connection of cached){
   if(!object(connection)||typeof connection.memberId!=='string')continue;
   const member=members.find(member=>member.id===connection.memberId),account=email(connection.email);
   if(!member||!account||account!==email(member.email))continue;
   const choices:CalendarChoice[]=Array.isArray(connection.selected)?[...new Map(connection.selected.filter(choice=>object(choice)&&typeof choice.id==='string'&&!!choice.id).map(choice=>[choice.id,{id:choice.id,name:'',...(choice.primary===true?{primary:true}:{})}])).values()]:[];
   const syncedAt=typeof connection.syncedAt==='string'&&Number.isFinite(Date.parse(connection.syncedAt))?connection.syncedAt:null;
   connections.push({memberId:member.id,syncedAt,syncError:!!connection.syncError,selectedCount:choices.length});
   if(!choices.length)continue;
   const events=Array.isArray(connection.events)?connection.events.map(event=>projectEvent(event,ids)).filter((event):event is TeamEvent=>event!==null):[];
   // primaryBoardEvents uses only the known fields below; never pass through the source's secrets or extensions.
   projected.push({memberId:member.id,email:account,sealed:'',selected:choices,events,syncedAt,syncError:null,revision:''});
  }
  return {available:true,events:mergeCalendarEvents(projected),boardEvents:projected.flatMap(connection=>primaryBoardEvents(connection).map(event=>({calendarOwnerId:connection.memberId,event}))),connections};
 }catch{return unavailableAssistantAgenda();}
}
