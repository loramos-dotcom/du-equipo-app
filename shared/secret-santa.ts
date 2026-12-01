// This preference is server-only: exclude it from state, exports, history and AI context.
export const secretSantaPrivateKey='secretSantaPrivate';
export const secretSantaEventId='du-amigo-invisible-2026';
export type SecretSantaAction='mine'|'seen';
export type SecretSantaReply={name:string;drawId:string;seen:boolean};
