import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { normalizeNode, type FlowDoc, type TalkEvent } from '@aflow/core';
import { createApp } from './app.ts';
import { seed } from './seed.fixture.ts';

export const date = '2026-12-27T00:00:00.000Z', auth = { 'x-human-token': 'synthetic-owner' };
export const board = (id = 'f_shop'): FlowDoc => ({
  flow: { id, title: '화분 가게', layout: 'LR', rev: 0, created_at: date, updated_at: date, mode: 'concept', arrange: 'free' },
  nodes: [['pick', '화분 고르기'], ['soil', '흙 담기'], ['ship', '보내기']].map(([key, title], i) => normalizeNode({ id: key, kind: 'draft', title, body: '비공개 본문 ' + key, x: i * 250, y: 0 })),
  edges: [{ id: 'e1', source: 'pick', target: 'soil', label: '' }, { id: 'e2', source: 'soil', target: 'ship', label: '' }],
});

/** Two notes and a line in a group. */
export const folded = (collapsed: boolean) => {
  const doc = board();
  doc.nodes.push(normalizeNode({ id: 'g', kind: 'group', title: '접힌 묶음', collapsed, x: 900, y: 0 }), ...['가', '나'].map((name, i) => normalizeNode({ id: 'in' + i, kind: 'note', title: '속제목' + name, group: 'g', x: 30 + i * 200, y: 80 })));
  doc.edges.push({ id: 'inside', source: 'in0', target: 'in1', label: '속선' });
  return doc;
};
/** A server with made-up boards, and what a window does to talk with its Submarine. */
export async function talkApp(t: TestContext, { model, docs = [board(), board('f_other')], ...more }: { model: string; docs?: FlowDoc[] } & Parameters<typeof createApp>[0]) {
  const dir = await mkdtemp(join(tmpdir(), 'talk-data-'));
  seed(dir, ...docs);
  const open = () => createApp({ dataDir: dir, humanToken: auth['x-human-token'], submarine: true, submarineTalkModel: model, listModels: async () => [], ...more,
    speechModels: { prepare: async () => {}, open() { throw new Error('소리는 시험하지 않는다'); }, close() {} } });
  let app = open(), origin = await app.listen(0, '127.0.0.1');
  t.after(async () => { await app.close(); await rm(dir, { recursive: true, force: true }); });
  const post = async (path: string, body?: unknown, signal?: AbortSignal) => fetch(origin + '/api/flows/' + path, { method: body === undefined ? 'GET' : 'POST', signal, headers: { ...auth, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const send = async (path: string, body?: unknown) => { const response = await post(path, body); return { status: response.status, json: await response.json() as any }; };
  const start = async (id = 'f_shop') => ({ session_id: (await send(id + '/submarine/start', { window_id: 'w' })).json.session_id as string, epoch: 1 });
  type Seat = Awaited<ReturnType<typeof start>>;
  const agree = (seat: Seat, more: object = {}, id = 'f_shop') => send(id + '/submarine/talk/open', { ...seat, consent: 7, model, ...more });
  /** Everything of one stream. on sees each event as it comes. */
  const say = (seat: Seat, text: string, more: Parameters<typeof sayAt>[3] = {}) => sayAt('f_shop', seat, text, more);
  async function sayAt(id: string, seat: Seat, text: string, { on, signal, ...more }: { on?: (event: TalkEvent) => void; signal?: AbortSignal; [key: string]: unknown } = {}) {
    const response = await post(id + '/submarine/talk/say', { ...seat, consent: 7, model, text, ...more }, signal), events: TalkEvent[] = [];
    if (!response.ok) return { status: response.status, json: await response.json() as any, events, said: '' };
    let rest = '';
    const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      const lines = (rest + value).split('\n');
      rest = lines.pop()!;
      for (const line of lines) { const event = JSON.parse(line) as TalkEvent; events.push(event); on?.(event); }
    }
    return { status: 200, json: undefined, events, said: events.map((event) => event.type === 'delta' ? event.text : '').join('') };
  }
  const doc = async () => (await send('f_shop')).json.doc as FlowDoc;
  return { dir, send, start, agree, say, sayAt, doc, edit: async (...ops: object[]) => { const { status, json } = await send('f_shop/ops', { ops }); assert.equal(status, 200, json.error); },
    get app() { return app; }, get origin() { return origin; }, async restart() { await app.close(); app = open(); origin = await app.listen(0, '127.0.0.1'); } };
}
export const proposed = (events: TalkEvent[]) => events.flatMap((event) => event.type === 'proposal' ? [event.proposal] : []);
