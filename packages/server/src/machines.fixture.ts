import { confirmedFetch, fakeTouch } from './confirm.fixture.ts';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { chmodSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { connect, createServer, type AddressInfo, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { normalizeEdge, normalizeNode, type FlowDoc, type FlowNode, type MachinesReply, type RunDetail } from '@aflow/core';
import { createApp } from './app.ts';
import { Machine, type MachineOptions } from './machine.ts';
import { seed } from './seed.fixture.ts';
import { Store } from './store.ts';

/** Keep every test listener on the development range. */
export async function listenTest(server?: Server) {
  const listener = server ?? createServer(), first = Math.floor(Math.random() * 100);
  for (let i = 0; i < 100; i++) {
    const port = 5300 + (first + i) % 100;
    const ready = once(listener, 'listening');
    listener.listen(port, '127.0.0.1');
    try { await ready; }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EADDRINUSE') continue;
      throw error;
    }
    if (!server) await new Promise<void>((done, fail) => listener.close((error) => error ? fail(error) : done()));
    return port;
  };
  throw new Error('시험 포트 5300~5399를 열 수 없습니다.');
}

/** The way from a Mac to the server. It can be cut, and it can lose what one side says while both believe it is there. */
export async function road(t: TestContext) {
  const lines = new Set<Socket>(), lost = { up: false, down: false };
  let to = 0, open = true;
  const server = createServer((from) => {
    if (!open) return void from.destroy();
    const on = connect(to, '127.0.0.1'), both: [Socket, Socket, 'up' | 'down'][] = [[from, on, 'up'], [on, from, 'down']];
    for (const [one, other, way] of both) {
      lines.add(one);
      one.on('data', (part) => { if (!lost[way]) other.write(part); });
      one.on('error', () => {});
      one.on('close', () => { lines.delete(one); other.destroy(); });
    }
  });
  await listenTest(server);
  const cut = () => { open = false; for (const line of lines) line.destroy(); };
  t.after(() => { cut(); server.close(); });
  return {
    url: 'http://127.0.0.1:' + (server.address() as AddressInfo).port, cut, lost,
    leads: (url: string) => { to = Number(new URL(url).port); },
    mend: () => { lost.up = lost.down = false; open = true; },
  };
}

/** Stands in for claude, and for a command that something outside would notice. Both write down what they did, and wait at the step that is held. */
export function hands(folder: string, name: string) {
  const log = join(folder, name + '.log'), sent = join(folder, name + '.sent'), hold = join(folder, name + '.hold'), claude = join(folder, name + '-claude'), send = join(folder, name + '-send');
  const waits = 'const wait=()=>new Promise(done=>{const look=()=>fs.readFileSync(' + JSON.stringify(hold) + ',"utf8")===name?setTimeout(look,20):done();look();});';
  for (const file of [log, sent, hold]) writeFileSync(file, '');
  writeFileSync(claude, '#!' + process.execPath + '\nconst fs=require("node:fs"),text=fs.readFileSync(0,"utf8"),name=/단계: (.*)/.exec(text)[1];' + waits + 'fs.appendFileSync(' + JSON.stringify(log) + ',name+"\\n");wait().then(()=>console.log(JSON.stringify({structured_output:{locale:/Output locale: ([a-zA-Z-]+)/.exec(text)?.[1],answer:name+" 결과"}})));');
  writeFileSync(send, '#!' + process.execPath + '\nconst fs=require("node:fs"),name="보내기";' + waits + 'fs.appendFileSync(' + JSON.stringify(sent) + ',process.argv.slice(2).join(" ")+"\\n");wait();');
  for (const file of [claude, send]) chmodSync(file, 0o755);
  const lines = (path: string) => readFileSync(path, 'utf8').split('\n').filter(Boolean);
  return { claude, send, asked: () => lines(log), sent: () => lines(sent), hold: (step = '') => writeFileSync(hold, step) };
}

export const board = (id: string, nodes: Partial<FlowNode>[]): FlowDoc => ({ flow: { id, title: id, layout: 'LR', rev: 0, mode: 'concept', created_at: '', updated_at: '' },
  nodes: nodes.map((node) => normalizeNode({ kind: 'agent', agent: 'claude', title: node.id, ...node } as FlowNode)),
  edges: nodes.slice(1).map((node, i) => normalizeEdge({ id: 'e' + i, source: nodes[i].id!, target: node.id!, ...(nodes[i].kind === 'approval' && { when: 'approved' }) })) });

export async function until(done: () => unknown, what = '기다린 일이 일어나지 않았습니다.', tries = 400) {
  for (let i = 0; i < tries; i++) { if (await done()) return; await new Promise((next) => setTimeout(next, 25)); }
  throw new Error(what);
}
export const rest = (ms = 200) => new Promise((done) => setTimeout(done, ms));

export const owner = 'fixture-owner', png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
export const daily = { kind: 'time', schedule: { every: 'week', days: [0, 1, 2, 3, 4, 5, 6], at: '08:00' } };

/** A server, a Mac that runs boards for it, and the way between them. */
export async function pair(t: TestContext, docs: FlowDoc[], more: Partial<MachineOptions> = {}, tailnetUsers?: string[]) {
  const folder = realpathSync(await mkdtemp(join(tmpdir(), 'aflow-pair-'))), way = await road(t), here = hands(folder, 'server'), mac = hands(folder, 'mac'), dataDir = join(folder, 'server'), macDir = join(folder, 'mac');
  const inbox = join(folder, '받은 견적서');
  mkdirSync(inbox);
  seed(dataDir, ...docs);
  let time = Date.parse('2026-12-30T07:00:00+09:00');
  const now = () => time, logs: string[] = [];
  const opened = async () => {
    const app = createApp({ touch: fakeTouch, dataDir, humanToken: owner, now, listModels: async () => [], executables: { claude: here.claude }, activityHome: folder, projectDir: folder, openCodexUrl: 'http://127.0.0.1:1/v1', pushFetch: async () => assert.fail(),
      ...(tailnetUsers && { tailnetOrigin: 'https://board.example.ts.net', tailnetUsers, owners: ['owner@example.com'], mac: { tailscale: async () => [] } }) });
    way.leads(await app.listen(await listenTest()));
    return app;
  };
  let app = await opened(), machine: Machine | undefined, key = '';
  const start = (set: Partial<MachineOptions> = {}) => {
    machine = new Machine({ touch: fakeTouch, server: way.url, key, dataDir: macDir, now, listModels: async () => [], executables: { claude: mac.claude }, activityHome: folder, openCodexUrl: 'http://127.0.0.1:1/v1', hardware: 'first', aloneMs: 60_000, againMs: [20, 100], log: (line) => logs.push(line), ...more, ...set });
    machine.start();
    return machine;
  };
  const stop = async () => { const was = machine; machine = undefined; await was?.close(); };
  t.after(async () => { here.hold(); mac.hold(); await stop(); await app.close(); await rm(folder, { recursive: true, force: true }); });
  // People and programs reach the server by a way of their own.
  const at = () => 'http://127.0.0.1:' + (app.server.address() as { port: number }).port;
  const ask = async <T>(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST', status = 200) => {
    const response = await confirmedFetch(at() + '/api' + path, { method, headers: { 'content-type': 'application/json', 'x-human-token': owner, 'x-actor': 'me' }, ...(body !== undefined && { body: JSON.stringify(body) }) });
    const data = await response.json() as T & { error?: string };
    assert.equal(response.status, status, method + ' ' + path + ': ' + (data.error ?? ''));
    return data;
  };
  const machines = () => ask<MachinesReply>('/machines'), online = async () => (await machines()).machines.some((one) => !one.server && one.online);
  const added = await ask<{ id: string; key: string; }>('/machine/join', { name: 'MacBook' });
  key = added.key;
  const run = async (flow: string, agents = ['claude'], status = 200) => (await ask<{ run: RunDetail }>('/flows/' + flow + '/runs', { inputs: {}, agents }, 'POST', status)).run;
  const look = async (id: string) => (await ask<{ run: RunDetail }>('/runs/' + id)).run;
  return {
    folder, dataDir, macDir, inbox, way, here, mac, logs, ask, machines, online, run, look, start, stop, at, key: () => key, id: added.id,
    clock: (text: string) => { time = Date.parse(text + '+09:00'); },
    comes: async (set?: Partial<MachineOptions>) => { const one = start(set); await until(online, '연결되지 않았습니다.'); return one; },
    gives: (flow: string, to = added.id) => ask('/flows/' + flow + '/place', { machine: to }),
    /** Its first step is being done. */
    works: (id: string) => until(async () => mac.asked().length && (await look(id)).steps.some(({ status }) => status === 'claimed')),
    /** The line breaks and comes back, and the server looks at once at what is due. */
    bounce: async () => { const { length } = logs; way.cut(); way.mend(); await until(() => logs.slice(length).some((line) => line.startsWith('서버에 연결했습니다'))); await rest(); },
    ends: (id: string, as = 'completed') => until(async () => (await look(id)).run.status === as, as + '(으)로 끝나지 않았습니다.'),
    closes: async () => { await app.close(); }, opens: async () => { app = await opened(); },
    /** What a program of its own sees in the folder of the Mac. */
    kept: <T>(read: (store: Store) => T): T => { const store = new Store(join(macDir, 'aflow.db')); try { return read(store); } finally { store.close(); } },
  };
}
