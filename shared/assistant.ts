import type {Collection} from './model.ts';
import {assistantPrivateKey,assistantBudgetKey,withoutPrivatePreferenceData} from './private-preferences.ts';

// These preferences are server-only, including in normal state/export responses.
export {assistantPrivateKey,assistantBudgetKey};
export const isAssistantPrivateKey=(key:unknown)=>key===assistantPrivateKey||key===assistantBudgetKey;
export function withoutAssistantPrivateData<T>(value:T):T{
 return withoutPrivatePreferenceData(value);
}
export type AssistantStatus={enabled:boolean;audioEnabled:boolean;message:string};
export type AssistantMessage={id:string;role:'user'|'assistant';text:string;at:string};
export type AssistantReference={entity:Collection;id:string;label:string};
export type AssistantPreview={id:string;title:string;changes:{label:string;before:string;after:string}[];sensitive:boolean;expiresAt:string};
export type AssistantOperation={id:string;at:string;kind:'query'|'proposed'|'confirmed'|'cancelled'|'failed'|'transcription';summary:string;status:'completed'|'pending'|'failed'|'cancelled';references:AssistantReference[]};
export type AssistantSession={messages:AssistantMessage[];operations:AssistantOperation[];pending:AssistantPreview|null};
export type AssistantReply=AssistantSession&{references:AssistantReference[];changed:boolean};
