// This preference is server-only: exclude it from state, exports, history and AI context.
export const secretSantaPrivateKey='secretSantaPrivate';
export const secretSantaEventId='du-amigo-invisible-2026';
export type SecretSantaAction='mine'|'seen';
export type SecretSantaReply={name:string;drawId:string;seen:boolean};
export type SecretSantaHealthCode='READY'|'DISABLED'|'KEY_MISSING'|'KEY_INVALID'|'ROSTER_INVALID'|'DRAW_RECORD_CONFLICT'|'DRAW_RECORD_INVALID';
export type SecretSantaHealth={enabled:boolean;encryptionConfigured:boolean;encryptionValid:boolean;storageReadable:true;drawStored:boolean;rosterValid?:boolean;activeMembers:number;ready:boolean;code:SecretSantaHealthCode};
export type SecretSantaFailureCode='SS_ROUTE'|'SS_METHOD'|'SS_ORIGIN'|'SS_AUTH'|'SS_STORAGE_READ'|'SS_MEMBERSHIP'|'SS_OWNERSHIP'|'SS_REQUEST_BODY'|'SS_KEY_VALIDATION'|'SS_ROSTER_VALIDATION'|'SS_DRAW_ENCRYPTION'|'SS_DRAW_WRITE'|'SS_STORED_DRAW'|'SS_RECIPIENT_DECRYPT'|'SS_SEEN_WRITE'|'SS_CONCURRENT_UPDATE';
