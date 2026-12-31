import { createHash, createPublicKey, verify } from 'node:crypto';
import { ApiError } from './errors.ts';

export const sha = (value: string | Buffer) => createHash('sha256').update(value).digest();
const invalid = () => new ApiError(502, '본인 확인에 실패했습니다.', { code: 'failed' });

function bytes(value: unknown) {
  if (typeof value !== 'string' || !value || value.length > 65536) throw invalid();
  const data = Buffer.from(value, 'base64url');
  if (data.toString('base64url') !== value) throw invalid();
  return data;
}

function p256(der: Buffer) {
  const key = createPublicKey({ key: der, format: 'der', type: 'spki' });
  if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== 'prime256v1' ||
      !key.export({ type: 'spki', format: 'der' }).equals(der)) throw invalid();
  return key;
}

export function checkSignature(message: string | Buffer, publicKey: string, signature: string) {
  try {
    const key = p256(Buffer.from(publicKey, 'base64url'));
    if (!verify('sha256', Buffer.from(message), { key, dsaEncoding: 'der' }, Buffer.from(signature, 'base64url'))) throw invalid();
  } catch { throw invalid(); }
}

/** Creation uses the fixed ES256 COSE layout returned by platform authenticators. */
export function checkPasskey(origin: URL, challenge: string, body: Record<string, unknown>, known?: string) {
  try {
    const json = bytes(body.clientDataJSON), client = JSON.parse(json.toString('utf8'));
    if (client.type !== (known ? 'webauthn.get' : 'webauthn.create') || client.challenge !== challenge ||
        client.origin !== origin.origin || client.crossOrigin !== undefined && client.crossOrigin !== false || 'topOrigin' in client) throw invalid();
    const data = bytes(body.authenticatorData), flags = data[32], credential = bytes(body.credential);
    if (data.length < 37 || !sha(origin.hostname).equals(data.subarray(0, 32)) || (flags & 5) !== 5 || (flags & 24) === 16) throw invalid();
    if (known) {
      const signature = bytes(body.signature);
      checkSignature(Buffer.concat([data, sha(json)]), known, signature.toString('base64url'));
      return;
    }
    if (body.algorithm !== -7 || !(flags & 64) || data.readUInt16BE(53) !== credential.length ||
        !data.subarray(55, 55 + credential.length).equals(credential)) throw invalid();
    const key = p256(bytes(body.publicKey)).export({ format: 'jwk' });
    const cose = Buffer.concat([Buffer.from('a5010203262001215820', 'hex'), bytes(key.x), Buffer.from('225820', 'hex'), bytes(key.y)]);
    const start = 55 + credential.length;
    if (!data.subarray(start, start + 77).equals(cose) || data.length > start + 77 && !(flags & 128)) throw invalid();
  } catch { throw invalid(); }
}
