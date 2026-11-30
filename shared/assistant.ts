import type {Collection} from './model.ts';

// These preferences are server-only, including in normal state/export responses.
export const assistantPrivateKey='assistantPrivate';
export const assistantBudgetKey='assistantBudget';
export const isAssistantPrivateKey=(key:unknown)=>key===assistantPrivateKey||key===assistantBudgetKey;
export function withoutAssistantPrivateData<T>(value:T):T{
 const visit=(item:any):any=>{
  if(item&&typeof item==='object'&&isAssistantPrivateKey(item.key))return null;
  if(Array.isArray(item))return item.filter(row=>!(row&&typeof row==='object'&&isAssistantPrivateKey(row.key))&&!(row?.entity==='preferences'&&(isAssistantPrivateKey(row.before?.key)||isAssistantPrivateKey(row.after?.key)))).map(visit);
  if(item&&typeof item==='object')return Object.fromEntries(Object.entries(item).map(([key,v])=>[key,visit(v)]));
  return item;
 };
 return visit(value);
}
export type AssistantStatus={enabled:boolean;audioEnabled:boolean;message:string};
export type AssistantMessage={id:string;role:'user'|'assistant';text:string;at:string};
export type AssistantReference={entity:Collection;id:string;label:string};
export type AssistantPreview={id:string;title:string;changes:{label:string;before:string;after:string}[];sensitive:boolean;expiresAt:string};
export type AssistantOperation={id:string;at:string;kind:'query'|'proposed'|'confirmed'|'cancelled'|'failed'|'transcription';summary:string;status:'completed'|'pending'|'failed'|'cancelled';references:AssistantReference[]};
export type AssistantSession={messages:AssistantMessage[];operations:AssistantOperation[];pending:AssistantPreview|null};
export type AssistantReply=AssistantSession&{references:AssistantReference[];changed:boolean};
