import {secretSantaPrivateKey} from './secret-santa.ts';

export const assistantPrivateKey='assistantPrivate';
export const assistantBudgetKey='assistantBudget';
export const isPrivatePreferenceKey=(key:unknown)=>key===assistantPrivateKey||key===assistantBudgetKey||key===secretSantaPrivateKey;

/** Server-owned records stay out of every client, export, snapshot and backup projection. */
export function withoutPrivatePreferenceData<T>(value:T):T{
 const privateRecord=(item:any)=>!!item&&typeof item==='object'&&(isPrivatePreferenceKey(item.key)||item.entity==='preferences'&&(isPrivatePreferenceKey(item.before?.key)||isPrivatePreferenceKey(item.after?.key)));
 const visit=(item:any):any=>{
  if(privateRecord(item))return null;
  if(Array.isArray(item))return item.filter(row=>!privateRecord(row)).map(visit);
  if(item&&typeof item==='object')return Object.fromEntries(Object.entries(item).map(([key,entry])=>[key,visit(entry)]));
  return item;
 };
 return visit(value);
}
