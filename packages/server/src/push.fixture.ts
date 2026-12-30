import assert from 'node:assert/strict';
import { createDecipheriv, createECDH, createHmac, randomBytes } from 'node:crypto';

/** A browser that asked to be told, and what it reads of a message. */
export function receiver(endpoint = 'https://fcm.googleapis.com/fcm/send/example') {
  const user = createECDH('prime256v1'), publicKey = user.generateKeys(), auth = randomBytes(16);
  const subscription = { endpoint, keys: { p256dh: publicKey.toString('base64url'), auth: auth.toString('base64url') } };
  return { auth, publicKey, subscription, user };
}

export function decrypt(record: Buffer, endpoint: ReturnType<typeof receiver>) {
  assert.equal(record.readUInt32BE(16), 4096);
  assert.equal(record[20], 65);
  const sender = record.subarray(21, 86), shared = endpoint.user.computeSecret(sender);
  const hmac = (key: Buffer, data: Buffer) => createHmac('sha256', key).update(data).digest();
  const extract = hmac(endpoint.auth, shared);
  const ikm = hmac(extract, Buffer.concat([Buffer.from('WebPush: info\0'), endpoint.publicKey, sender, Buffer.of(1)]));
  const prk = hmac(record.subarray(0, 16), ikm);
  const key = hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01')).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from('Content-Encoding: nonce\0\x01')).subarray(0, 12);
  const decipher = createDecipheriv('aes-128-gcm', key, nonce);
  decipher.setAuthTag(record.subarray(-16));
  const message = Buffer.concat([decipher.update(record.subarray(86, -16)), decipher.final()]);
  assert.equal(message.at(-1), 2);
  return JSON.parse(message.subarray(0, -1).toString('utf8'));
}
