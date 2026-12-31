import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { request } from 'node:http';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto';
import type { ConfirmAsk, ConfirmDevice } from '@aflow/core';
import type { TouchHelper } from './touch.ts';

const pair = () => generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const spki = (key: KeyObject) => key.export({ type: 'spki', format: 'der' });
const sha = (data: string | Buffer) => createHash('sha256').update(data).digest();

export class FakeTouch implements TouchHelper {
  readonly keys = new Map<string, KeyObject>();
  async create() {
    const { publicKey, privateKey } = pair(), key = randomBytes(32).toString('base64url');
    this.keys.set(key, privateKey);
    return { key, public: spki(publicKey).toString('base64url') };
  }
  async sign({ key, text }: Parameters<TouchHelper['sign']>[0], _signal: AbortSignal) {
    return { signature: sign('sha256', Buffer.from(text), this.keys.get(key)!).toString('base64url') };
  }
}

export function fakePasskey(origin: string) {
  const { privateKey, publicKey } = pair(), der = spki(publicKey), credential = randomBytes(32);
  const cose = Buffer.concat([Buffer.from('a5010203262001215820', 'hex'), der.subarray(-64, -32), Buffer.from('225820', 'hex'), der.subarray(-32)]);
  return (challenge: string, create = false, client = {}, flags = create ? 69 : 5, rp = new URL(origin).hostname) => {
    const json = Buffer.from(JSON.stringify({ origin, type: create ? 'webauthn.create' : 'webauthn.get', challenge, ...client }));
    const data = Buffer.concat([sha(rp), Buffer.from([flags, 0, 0, 0, 0]), ...(create ? [Buffer.alloc(17), Buffer.from([32]), credential, cose] : [])]);
    return { credential: credential.toString('base64url'), authenticatorData: data.toString('base64url'), clientDataJSON: json.toString('base64url'),
      algorithm: -7, publicKey: der.toString('base64url'), signature: sign('sha256', Buffer.concat([data, sha(json)]), privateKey).toString('base64url') };
  };
}

export async function enrolled(origin: string, headers: HeadersInit): Promise<ConfirmDevice> {
  const url = origin + '/api/confirm', state = await fetch(url, { headers });
  assert.equal(state.status, 200);
  const known = (await state.json()).devices.find((device: ConfirmDevice) => device.here);
  if (known) return known;
  const response = await fetch(url + '/devices', { headers, method: 'POST', body: '{"kind":"mac"}' });
  assert.equal(response.status, 200);
  return (await response.json()).device;
}

/** Reissue only a request the server explicitly challenged. */
export async function sure(fetchCall: (extra: Record<string, string>) => Promise<Response>, headers: HeadersInit): Promise<Response> {
  const response = await fetchCall({});
  if (response.status !== 403) return response;
  const { confirm } = await response.clone().json();
  if (!confirm) return response;
  const origin = new URL(response.url).origin;
  if (confirm.needs) {
    await enrolled(origin, headers);
    return sure(fetchCall, headers);
  }
  const ask: ConfirmAsk = confirm, device = ask.ways.find(way => way.here)!;
  const answer = await fetch(origin + '/api/confirm/asks/' + ask.id + '/mac', { headers, method: 'POST', body: JSON.stringify({ device: device.device }) });
  assert.equal(answer.status, 200);
  return fetchCall({ 'x-anthill-confirm': ask.id });
}

export const confirmedFetch = (url: string, init: RequestInit = {}) => sure(extra => {
  const headers = new Headers(init.headers);
  for (const [key, value] of Object.entries(extra)) headers.set(key, value);
  return fetch(url, { ...init, headers });
}, init.headers ?? {});

export function checkAllow(about: import('@aflow/core').ConfirmAbout) {
  assert.equal(about.kind, 'allow');
  assert.ok(about.hash && about.automation && about.flow && about.node);
}

// Reopening the same data directory still finds its simulated enclave.
export const fakeTouch = new FakeTouch();

// A killed server starts from main.ts and cannot receive an injected Mac helper.
// Keep its passkey in the parent process and use only loopback for the simulated tailnet.
export const phoneOrigin = 'https://fixture.example.ts.net';
export function phoneFetch(dir: string, token: string) {
  const key = fakePasskey(phoneOrigin);
  return async (url: string, init: RequestInit) => {
    const fetchCall = (extra: Record<string, string>) => fetch(url, { ...init, headers: { ...init.headers, ...extra } });
    const first = await fetchCall({});
    if (first.status !== 403) return first;
    let { confirm } = await first.clone().json();
    if (!confirm) return first;
    const post = (path: string, body: object) => new Promise<any>((resolve, reject) => {
      const headers = { host: new URL(phoneOrigin).host, origin: phoneOrigin, 'tailscale-user-login': 'test@example.com', 'x-human-token': token };
      const req = request({ host: '127.0.0.1', port: new URL(url).port, path: '/api/confirm/' + path, method: 'POST', headers }, response => {
        let data = '';
        response.on('data', chunk => { data += chunk; });
        response.on('end', () => response.statusCode === 200 ? resolve(JSON.parse(data)) : reject(new Error(path + ' ' + response.statusCode)));
      });
      req.on('error', reject);
      req.end(JSON.stringify(body));
    });
    if (confirm.needs) {
      writeFileSync(join(dir, 'confirm-open.json'), JSON.stringify({ until: Date.now() + 900_000 }), { mode: 0o600 });
      const { creation } = await post('devices', { kind: 'passkey', name: '휴대폰' });
      await post('devices/finish', { id: creation.id, ...key(creation.challenge, true) });
      confirm = (await (await fetchCall({})).json()).confirm;
    }
    await post('asks/' + confirm.id + '/passkey', key(confirm.challenge));
    return fetchCall({ 'x-anthill-confirm': confirm.id });
  };
}

// Runner unit tests use an in-memory Store and have no HTTP listener.
export async function decideCommand(runner: import('./runner.ts').Runner, ...args: Parameters<import('./runner.ts').Runner['decide']>) {
  const [run, node, , outcome, hash, visit, always] = args;
  if (outcome !== 'approved' || !runner.isCommand(run, node)) return runner.decide(...args);
  const { Confirm, decision } = await import('./confirm.ts');
  const dir = mkdtempSync(join(tmpdir(), 'runner-confirm-'));
  const machines = {
    list: () => ({ here: 'server', machines: [{ id: 'server', name: 'Mac', online: true, boards: 1 }], boards: {} }),
    checkRun() {}, serverName: () => 'Mac', placeOf: () => undefined,
  } as unknown as import('./machines.ts').Machines;
  const confirm = new Confirm(dir, Date.now, machines, () => {}, new FakeTouch());
  const request = { headers: {} } as import('node:http').IncomingMessage;
  const ctx = { session: 'token', signal: new AbortController().signal, request, owner() {}, header() {} };
  try {
    const saved = await confirm.add(ctx, { kind: 'mac' });
    assert.ok('device' in saved);
    const check = () => decision(runner.get(run), node, visit, hash, true, !!always, machines, (about, scope) => confirm.sure(ctx, about, scope));
    let id: string | undefined;
    assert.throws(check, (error: import('./errors.ts').ApiError) => {
      id = (error.details.confirm as ConfirmAsk)?.id;
      return error.status === 403 && !!id;
    });
    await confirm.answer(ctx, id!, 'mac', { device: saved.device.id });
    request.headers['x-anthill-confirm'] = id;
    check();
    return runner.decide(...args);
  } finally { confirm.close(); rmSync(dir, { recursive: true, force: true }); }
}
