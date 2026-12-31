import type { ConfirmAsk, ConfirmWay } from '@aflow/core';

export interface Creation {
  id:string; challenge:string; rp:PublicKeyCredentialRpEntity;
  user:{id:string;name:string;displayName:string}; exclude:string[];
}

export const decodeBytes=(value:string)=>Uint8Array.from(atob(value.replace(/-/g,'+').replace(/_/g,'/')),ch=>ch.charCodeAt(0)).buffer;
export function encodeBytes(data:ArrayBuffer){
  let value='';
  for(const byte of new Uint8Array(data))value+=String.fromCharCode(byte);
  return btoa(value).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
}
const descriptor=(value:string):PublicKeyCredentialDescriptor=>({type:'public-key',id:decodeBytes(value)});

export function creationOptions({challenge,rp,user,exclude}:Creation):PublicKeyCredentialCreationOptions{
  return {challenge:decodeBytes(challenge),rp,user:{...user,id:decodeBytes(user.id)},excludeCredentials:exclude.map(descriptor),
    pubKeyCredParams:[{type:'public-key',alg:-7}],attestation:'none',
    authenticatorSelection:{authenticatorAttachment:'platform',userVerification:'required',residentKey:'preferred'}};
}

export async function createPasskey(creation:Creation,signal:AbortSignal){
  const key=await navigator.credentials.create({publicKey:creationOptions(creation),signal}) as PublicKeyCredential;
  const response=key.response as AuthenticatorAttestationResponse,spki=response.getPublicKey();
  if(!spki||response.getPublicKeyAlgorithm()!==-7)throw new Error();
  return {id:creation.id,credential:encodeBytes(key.rawId),publicKey:encodeBytes(spki),algorithm:-7,
    authenticatorData:encodeBytes(response.getAuthenticatorData()),clientDataJSON:encodeBytes(response.clientDataJSON)};
}

export async function usePasskey(ask:ConfirmAsk,way:ConfirmWay,signal:AbortSignal){
  const key=await navigator.credentials.get({signal,publicKey:{challenge:decodeBytes(ask.challenge),
    userVerification:'required',allowCredentials:[descriptor(way.credential!)]}}) as PublicKeyCredential;
  const response=key.response as AuthenticatorAssertionResponse;
  return {credential:encodeBytes(key.rawId),authenticatorData:encodeBytes(response.authenticatorData),
    clientDataJSON:encodeBytes(response.clientDataJSON),signature:encodeBytes(response.signature)};
}
