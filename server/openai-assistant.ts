import {DomainError} from '../shared/domain.ts';

export type AssistantModelReply={output:any[];text:string};
export interface AssistantProvider {
 respond(input:any[],tools:unknown[],instructions:string,signal:AbortSignal):Promise<AssistantModelReply>;
 transcribe(bytes:Uint8Array,mime:string,signal:AbortSignal):Promise<string>;
}
export type AssistantRuntime={enabled:boolean;audioEnabled:boolean;dailyLimit:number;userDailyLimit:number;provider:AssistantProvider|null};
const positive=(value:string|undefined,max:number)=>{const n=Number(value);return Number.isInteger(n)&&n>0&&n<=max?n:0;};
export function assistantRuntime(env:NodeJS.ProcessEnv,transport:typeof fetch=fetch):AssistantRuntime{
 const dailyLimit=positive(env.DU_ASSISTANT_DAILY_LIMIT,500),userDailyLimit=positive(env.DU_ASSISTANT_USER_DAILY_LIMIT,100);
 // Explicit enable + approved limits are required. A key alone never activates billing.
 const enabled=env.OPENAI_ASSISTANT_ENABLED==='true'&&!!env.OPENAI_API_KEY&&dailyLimit>0&&userDailyLimit>0;
 if(!enabled)return {enabled:false,audioEnabled:false,dailyLimit,userDailyLimit,provider:null};
 const key=env.OPENAI_API_KEY!,model='gpt-6.1-terra';
 const call=async(path:string,body:BodyInit,contentType:string|undefined,signal:AbortSignal)=>{
  let response:Response;try{response=await transport('https://api.openai.com/v1/'+path,{method:'POST',headers:{authorization:'Bearer '+key,...(contentType?{'content-type':contentType}:{})},body,signal,redirect:'error'});}catch(error){console.warn('du-assistant-provider',{endpoint:path,status:0,code:signal.aborted?'timeout':'network_error'});throw error;}
  if(!response.ok){
   let code='provider_error',parameter:string|undefined;
   try{const error=(await response.json())?.error;if(['invalid_api_key','insufficient_quota','credit_balance_exhausted','model_not_found','unsupported_parameter','invalid_request_error','invalid_function_parameters','rate_limit_exceeded','insufficient_permissions'].includes(error?.code))code=error.code;if(typeof error?.param==='string'&&/^(model|max_output_tokens|reasoning(\.effort)?|store|parallel_tool_calls|tools(\[\d{1,2}\])?(\.[a-z_]+|\[\d{1,3}\])*)$/.test(error.param))parameter=error.param;}catch{/* Never log an unreviewed provider body. */}
   // Metadata only: never keys, prompts, transcripts, record contents or raw error messages.
   console.warn('du-assistant-provider',{endpoint:path,status:response.status,code,...(parameter?{parameter}:{})});
   throw new DomainError(response.status===429?'OpenAI alcanzó el límite de uso. Reintentá más tarde.':'No pudimos completar la consulta con OpenAI. No se guardaron cambios.',response.status===429?429:503);
  }
  const raw=await response.text();if(raw.length>300000)throw new DomainError('La respuesta del asistente es demasiado extensa.',503);
  try{return JSON.parse(raw);}catch{throw new DomainError('OpenAI devolvió una respuesta no válida.',503);}
 };
 const provider:AssistantProvider={
  async respond(input,tools,instructions,signal){
   const payload={model,store:false,instructions,input,tools,parallel_tool_calls:false,max_output_tokens:1600,reasoning:{effort:'none'},tool_choice:tools.length?'auto':'none'};
   if(new TextEncoder().encode(JSON.stringify(payload)).length>65000)throw new DomainError('La conversación es demasiado extensa. Iniciá una nueva consulta.',413);
   const result=await call('responses',JSON.stringify(payload),'application/json',signal);
   if(result.status!=='completed'||!Array.isArray(result.output))throw new DomainError('La respuesta quedó incompleta. Reintentá con una consulta más concreta.',503);
   const output=result.output;
   const text=output.filter((item:any)=>item.type==='message'&&item.role==='assistant').flatMap((item:any)=>(item.content??[]).filter((part:any)=>part.type==='output_text').map((part:any)=>part.text)).join('\n');
   return {output,text};
  },
  async transcribe(bytes,mime,signal){
   const extension=mime.includes('mp4')?'mp4':mime.includes('ogg')?'ogg':mime.includes('wav')?'wav':'webm';
   const body=new FormData();body.set('model','gpt-transcribe');body.set('file',new Blob([new Uint8Array(bytes)],{type:mime}),'consulta.'+extension);
   const result=await call('audio/transcriptions',body,undefined,signal);
   if(typeof result.text!=='string'||!result.text.trim()||result.text.length>8000)throw new DomainError('No pudimos reconocer una instrucción. Podés escribirla o volver a grabar.',422);
   return result.text.trim();
  }
 };
 return {enabled:true,audioEnabled:env.OPENAI_ASSISTANT_AUDIO_ENABLED==='true',dailyLimit,userDailyLimit,provider};
}
