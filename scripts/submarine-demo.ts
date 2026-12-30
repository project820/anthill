/**
 * Opens Anthill on made-up boards, apart from the boards, keys and programs of whoever runs it.
 * node --import tsx scripts/submarine-demo.ts [port] [built web folder] [on|off]
 * AFLOW_SUBMARINE_DEMO_AI=1: the AI beside the board answers too, with the Codex of this Mac over its OpenCodex. Only for made-up boards.
 */
import { lstatSync, mkdirSync, rmSync, symlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const port = Number(process.argv[2] ?? 5211);
if (!Number.isInteger(port) || port < 5200 || port > 5299) throw new Error('시연 서버는 5200~5299 포트만 씁니다.');
const webDir = resolve(root, process.argv[3] ?? 'packages/web/dist');
const dataDir = join(root, '.sandbox', 'submarine-' + port);
const home = join(dataDir, 'home');
mkdirSync(home, { recursive: true });

// Read before the folders are changed below. Only the logins in them are used, and only for the model of Submarine.
const codexHome = process.env.CODEX_HOME || join(homedir(), '.codex');
const claude = { executable: 'claude', home: homedir(), configDir: process.env.CLAUDE_CONFIG_DIR };
// A speech model on this Mac may be named, and the talk with a model may be offered. Where the model is stays with whoever starts this.
const ai = process.env.AFLOW_SUBMARINE_DEMO_AI === '1', openCodex = 'http://127.0.0.1:10100/v1';
const kept = new Set(['AFLOW_TAILNET_ORIGIN', 'AFLOW_SUBMARINE_LUNA', 'AFLOW_SUBMARINE_DIALOGUE', 'AFLOW_SUBMARINE_TALK', 'AFLOW_SUBMARINE_TALK_MODEL', ...['DELIVERY', 'ROOT', 'PYTHON', 'PYTHONPATH', 'MODEL', 'TRIAL'].map((name) => 'AFLOW_NORTHPOLE_' + name)]);
for (const name of Object.keys(process.env)) if (/^(?:AFLOW_|OPENAI_|ANTHROPIC_|CODEX_|XAI_)/.test(name) && !kept.has(name)) delete process.env[name];
process.env.HOME = home;
process.env.CODEX_HOME = join(home, '.codex');
process.env.CLAUDE_CONFIG_DIR = join(home, '.claude');
process.env.GROK_HOME = join(home, '.grok');
if (process.argv[4] !== 'off') process.env.AFLOW_SUBMARINE = '1';
// Only the login and the list of models are lent, as links, so that no skill, rule or session of the person shows on these boards.
mkdirSync(process.env.CODEX_HOME, { recursive: true });
for (const name of ['auth.json', 'opencodex-catalog.json']) {
  const link = join(process.env.CODEX_HOME, name);
  if (lstatSync(link, { throwIfNoEntry: false })?.isSymbolicLink()) rmSync(link);
  if (ai) symlinkSync(join(codexHome, name), link);
}

const { normalizeNode } = await import('@aflow/core');
const { Store } = await import('../packages/server/src/store.ts');
const { createApp } = await import('../packages/server/src/app.ts');

const store = new Store(join(dataDir, 'aflow.db'));
if (!store.flows().length) store.transaction(() => {
  const time = new Date().toISOString();
  const note = (id: string, title: string, x: number, y: number) => normalizeNode({ id, title, x, y, kind: 'draft', pinned: true });
  const save = (id: string, title: string, nodes: ReturnType<typeof note>[]) => store.saveDoc({
    flow: { id, title, mode: 'concept', arrange: 'free', layout: 'LR', rev: 0, created_at: time, updated_at: time }, nodes, edges: [],
  });
  save('practice', '서브마린 연습 보드', [note('stock', '재고 확인', 0, 0), note('order', '발주하기', 340, 0), note('notice', '고객 안내', 340, 180)]);
  save('cake', '케이크 예약 흐름', [note('receive', '케이크 예약 받기', 0, 0)]);
});
store.close();

// None of these programs exist, so nothing on these boards can reach a model unless that was asked for above. The one way out is the model
// of Submarine, which has no tools and is asked only after the person has turned it on in Submarine.
const none = join(home, 'no-such-program');
const app = createApp({
  dataDir, webDir, cwd: home, projectDir: home, activityHome: home, openCodexUrl: ai ? openCodex : 'http://127.0.0.1:9',
  executables: { codex: ai ? 'codex' : none, claude: none, grok: none },
  luna: { codexHome, executable: 'codex', proxyUrl: openCodex }, submarineClaude: claude,
});
console.log(await app.listen(port, '127.0.0.1'));
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => void app.close());
