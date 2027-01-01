import { requestFrom, withSource } from './talk.ts';
import { sketchOf, talkRoutes } from './talks.ts';
import '../../core/src/register-messages.ts';
import { Confirm, checkStep, decision as checkDecision, type Confirmation, type Sure } from './confirm.ts';
import type { TouchHelper } from './touch.ts';
import { RoomAccess, localRoom, ownerOnly, type Principal } from './room-access.ts';
import { Accounts, tailnetPerson, type AsksMac } from './accounts.ts';
import { Google } from './google.ts';
import { Discussion } from './discussion.ts';
import { createRoomModel, mentionDefaults, type RoomModel } from './room-model.ts';
import { connections, register } from './connections.ts';
import { itemHistory } from './history.ts';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { requestLocale, requestSpeechLocale, withRequestLanguage } from './language.ts';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { tr, confirmLabel, isAppLocale, localeTag, AGENT_NAMES, GATEWAYS, SERVER, IMAGE_ENGINES, brainChoice, isWork, lint, type FlowDoc, type AgentName, type AgentReceipt, type AssistantSettings, type FlowMode, type MentionModels, type ModelChoice, type RunDetail, type ServerMsg, type Account, type Door, type SignedIn } from '@aflow/core';
import { BoardLinks } from './board-links.ts';
import { Assistant } from './assistant.ts';
import { Automations } from './automations.ts';
import { backupFrom } from './backup.ts';
import { lockDataDirectory } from './data-lock.ts';
import { EvidenceLog,labState,deniedBoards } from './evidence.ts';
import { Editing, opsFrom } from './editing.ts';
import { CHECK_MS, Refusal, Submarine } from './agent-gate.ts';
import { SubmarineVoice, appleVoice, submarineVoiceRoutes, voiceLocale, type VoiceEngine, type FinalSource } from './submarine-voice.ts';
import { northpoleVoice } from './submarine-northpole.ts';
import { NorthpoleRegistry, northpoleSettings } from './submarine-registry.ts';
import { reasonSubmarine } from './submarine-context.ts';
import { SubmarineContext, type Reason } from './submarine-context-route.ts';
import type { ClaudeOptions } from './submarine-claude-line.ts';
import { askLuna, askModel, DIALOGUE_PROFILE, type LunaOptions } from './submarine-luna.ts';
import { EventLines, SubmarineTalk, type TalkMost } from './submarine-talk.ts';
import { ContractPin, SubmarineDialogue, SubmarineModelCalls } from './submarine-dialogue-route.ts';
import { converseSubmarine } from './submarine-dialogue.ts';
import { quickAdd, quickEdit } from './quick-node.ts';
import { Projects } from './projects.ts';
import { Shelf } from './shelf.ts';
import { discoverProjects } from './catalog.ts';
import { homedir, hostname } from 'node:os';
import { ApiError, integer, object, optionalText, text } from './errors.ts';
import { cliPlanner, Planner, type AskPlanner } from './planner.ts';
import { askHelp, MOST_QUESTION, readManual, readTurns } from './helper.ts';
import { MOST_TEXT, Outliner, readItems } from './outliner.ts';
import { cliModels } from './cli-models.ts';
import { checkSelection, modelCatalog, needsOpenCodex, onThisMac, openCodexUrl, type ListModels } from './models.ts';
import { Realtime } from './realtime.ts';
import { Machines } from './machines.ts';
import { Runner } from './runner.ts';
import { Runs } from './runs.ts';
import { SkillCatalog } from './skills.ts';
import { Store } from './store.ts';
import { commandOf, type AgentExecutables, type AutomaticAgent } from './adapters/index.ts';
import { FileStore, shownAs } from './files.ts';
import { pickFolder } from './folders.ts';
import { pdfOf } from './pdf.ts';
import { isTrial, type Updates } from './updates.ts';
import { isStarAnswer, Star, type StarRun } from './star.ts';
import { SMALL, engineState, type Painters } from './images.ts';
import { programHomes } from './homes.ts';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const loopback = new Set(['127.0.0.1', 'localhost', '[::1]']);
const MAX_BODY = 8 * 1024 * 1024;
const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.webp': 'image/webp', '.wasm': 'application/wasm',
};

import {Brainstorm} from './brainstorm.ts';
import {createBrainGenerator} from './brain-generator.ts';

interface Options {
  roomModel?: RoomModel;
  brainstormGenerator?: import('@aflow/core').BrainGenerator;
  lab?: boolean;
  dataDir?: string;
  webDir?: string;
  /** Lets a program in as the owner. updates.ts and tests give it. */
  humanToken?: string;
  touch?: TouchHelper;
  /** Stands in for the network addresses of this Mac. */
  addresses?: () => string[];
  /** The emails of the owners. Without them it is the account of this Mac. */
  owners?: string[];
  /** The service that asks Google who somebody is. 0 leaves Google out. */
  loginUrl?: string;
  /** Stands in for asking Tailscale and macOS who uses this Mac. */
  mac?: Partial<AsksMac>;
  planner?: AskPlanner;
  painters?: Painters;
  now?: () => number;
  cwd?: string;
  executables?: AgentExecutables;
  assistantAgent?: AgentName;
  assistantTimeoutMs?: number;
  openCodexUrl?: string;
  /** Stands in for asking Codex and Grok which models they offer. */
  listModels?: ListModels;
  projectDir?: string;
  activityHome?: string;
  /** Lets a person work on a board by voice and pointer. main.ts turns it on. Elsewhere it is off unless AFLOW_SUBMARINE=1. */
  submarine?: boolean;
  submarineCheckMs?: number;
  voiceEngine?: VoiceEngine;
  /** Stands in for the models on this Mac that write the final words. */
  speechModels?: FinalSource & { prepare(): Promise<void>; close(): void };
  /** Lets Submarine follow a conversation with a model outside this Mac, once the person allows it. Off unless AFLOW_SUBMARINE_LUNA=1. */
  submarineLuna?: boolean;
  /** How that model is reached, where it is not the way of the other programs. */
  luna?: LunaOptions;
  /** How the Claude Code of this Mac is reached for the talk of Submarine, where it is not the way of the other programs. */
  submarineClaude?: ClaudeOptions;
  /** Stands in for that model. */
  submarineReason?: Reason;
  submarineContextMs?: number;
  /** Scope 3 also needs the scope 2 switch. */
  submarineDialogue?: boolean;
  submarineDialogueAsk?: typeof askModel;
  submarineDialogueMs?: number;
  /** One talk that goes on, in place of the two ways above. main.ts turns it on. Elsewhere it is off unless AFLOW_SUBMARINE_TALK=1. */
  submarineTalk?: boolean;
  submarineTalkModel?: string;
  submarineTalkMost?: TalkMost;
  /** Stands in for the way out to the push services of Apple, Google and others. */
  pushFetch?: typeof fetch;
  /** Newer versions of this app. main.ts gives it for the background service only. */
  updates?: Updates;
  /** Stands in for GitHub's own program on this Mac. */
  starRun?: StarRun;
  /** Where Tailscale on this Mac shows the board to the person's other devices. No one else gets in by it. */
  tailnetOrigin?: string;
  /** Who gets in that way, by the name they are signed in with. Without it everyone in the tailnet does. */
  tailnetUsers?: string[];
}

interface RequestContext {
  confirmation: Confirmation;
  sure: Sure;
  user: Principal;
  desktop: boolean;
  params: string[];
  query: URLSearchParams;
  actor: string;
  body: Record<string, unknown>;
  request: IncomingMessage;
  signal: AbortSignal;
}

export interface Route {
  method: string;
  pattern: RegExp;
  /** Takes the body as it comes. */
  raw?: boolean;
  human: boolean | 'board' | ((body: RequestContext['body']) => false | 'board');
  handle: (context: RequestContext) => unknown;
}

function localOrigin(url: string): URL | undefined {
  try {
    const parsed = new URL(url);
    if (['http:', 'https:'].includes(parsed.protocol) && loopback.has(parsed.hostname) &&
        !parsed.username && !parsed.password && parsed.pathname === '/' && !parsed.search && !parsed.hash) return parsed;
  } catch { /* Invalid URL. */ }
}

/** The one address under which Tailscale on this Mac passes the board on to the person's other devices. */
function tailnetOrigin(url: string): URL {
  const parsed = URL.canParse(url) ? new URL(url) : undefined;
  if (parsed?.protocol !== 'https:' || !parsed.hostname.endsWith('.ts.net') || parsed.origin !== url.replace(/\/$/, '')) throw new Error('AFLOW_TAILNET_ORIGIN은 https://이름.ts.net:포트 형식이어야 합니다.');
  return parsed;
}
interface Tailnet { at: URL; users?: Set<string> }
/** Tailscale names who is signed in on the device, and takes that name out of what others send. Requests from the open internet carry none. */
function fromTailnet({ headers }: IncomingMessage, tailnet?: Tailnet): boolean {
  const user = headers['tailscale-user-login'];
  return !!tailnet && headers.host === tailnet.at.host && typeof user === 'string' && !!user && !('tailscale-funnel-request' in headers) && (!tailnet.users || tailnet.users.has(user.toLowerCase()));
}
/** The names as they are written in a setting. One that was meant to keep people out and holds no name stops the server. */
function emails(names: string[], setting: string): Set<string> {
  const users = new Set(names.map((name) => name.trim().toLowerCase()).filter(Boolean));
  if (!users.size || [...users].some((name) => !/^[^\s@,]+@[^\s@,]+$/.test(name))) throw new Error(setting + '에는 로그인 이메일을 쉼표로 나눠 적어 주세요.');
  return users;
}

// Where a request of a window comes from. Who is signed in there is told by its token.
// Somebody other than the owner may start and stop agents and pass a check on their results. Commands stay with the owner,
// and a run passed this way asks again even for commands that were allowed for good.
function desktopOrigin(request:IncomingMessage,tailnet?:Tailnet,dev?:string) {
  const {host,origin}=request.headers;
  if(fromTailnet(request,tailnet))return origin===tailnet!.at.origin || (request.method==='GET' && origin===undefined);
  const address=host && localOrigin('http://'+host);
  return !!address && (Number(address.port||80)===request.socket.localPort || address.origin===dev) &&
    (origin===address.origin || (request.method==='GET' && origin===undefined)) &&
    fromHere(request);
}

/** Whether this Mac itself asks, and nothing passed it on. */
const fromHere = ({ headers }: IncomingMessage) => !!headers.host && !!localOrigin('http://' + headers.host) && !('forwarded' in headers || 'x-forwarded-for' in headers || 'x-forwarded-host' in headers);

/** Bytes that go out as they are. */
class Picture { constructor(readonly type: string, readonly bytes: Buffer, readonly inline = true) {} }

function json(response: ServerResponse, status: number, data: unknown) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(data));
}

/** Sends each event as it comes. Whoever reads them may leave at any time. */
async function sendLines(response: ServerResponse, lines: EventLines) {
  response.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  await lines.run((event) => { if (!response.destroyed) response.write(JSON.stringify(event) + '\n'); });
  response.end();
}

async function readBody(request: IncomingMessage): Promise<Record<string, unknown>> {
  const parts: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > MAX_BODY) {
      request.resume();
      throw new ApiError(413, '요청 본문이 너무 큽니다.');
    }
    parts.push(chunk);
  }
  if (!bytes) return {};
  let parsed: unknown;
  try { parsed = JSON.parse(Buffer.concat(parts).toString('utf8')); }
  catch { throw new ApiError(400, '요청 본문이 올바른 JSON이 아닙니다.'); }
  return object(parsed, '요청 본문');
}

function actorFrom(request: IncomingMessage) {
  const actor = request.headers['x-actor'];
  if (typeof actor !== 'string' || !actor.trim()) return 'anonymous';
  try {
    const decoded = decodeURIComponent(actor);
    if (/[^\x00-\x7f]/.test(decoded)) return decoded;
  } catch { /* preserve non-URL-encoded header values */ }
  return actor;
}

function agentFrom(value: unknown): AgentName {
  if (!(AGENT_NAMES as readonly unknown[]).includes(value)) throw new ApiError(400, '에이전트 이름이 올바르지 않습니다.');
  return value as AgentName;
}

function agentsFrom(value: unknown): AgentName[] {
  if (!Array.isArray(value)) throw new ApiError(400, 'agents는 배열이어야 합니다.');
  return value.map(agentFrom);
}

function assistantSelection(body: Record<string, unknown>, defaults: AssistantSettings): AssistantSettings {
  const agent = body.agent === undefined ? defaults.agent : agentFrom(body.agent);
  const select = (field: 'model' | 'effort') => {
    const value = body[field];
    if (value === undefined) return agent === defaults.agent ? defaults[field] : null;
    return value === null ? null : text(value, field).trim();
  };
  const result = { agent, model: select('model') || null, effort: select('effort') || null };
  const problem = checkSelection(result);
  if (problem) throw new ApiError(400, problem);
  return result;
}

function favoritesFrom(value: unknown): ModelChoice[] {
  if (!Array.isArray(value) || value.length > 24) throw new ApiError(400, '자주 쓰는 모델은 24개까지 고를 수 있습니다.');
  return value.map((item) => {
    const { agent, model } = object(item, '모델');
    const known = agentFrom(agent);
    if (known === 'manual' || typeof model !== 'string' || !model || checkSelection({ model })) throw new ApiError(400, '모델을 다시 선택하세요.');
    return { agent: known, model };
  });
}

function flowModeFrom(value: unknown): FlowMode {
  if (value === undefined) return 'agentic';
  if (value === 'agentic' || value === 'concept') return value;
  throw new ApiError(400, '플로우 모드가 올바르지 않습니다.');
}

async function staticFile(directory: string, pathname: string, method: string, response: ServerResponse) {
  if (method !== 'GET' && method !== 'HEAD') throw new ApiError(404, '주소를 찾을 수 없습니다.');
  const index = join(directory, 'index.html');
  const path = resolve(directory, '.' + pathname);
  if (path !== directory && !path.startsWith(directory + sep)) throw new ApiError(404, '주소를 찾을 수 없습니다.');
  const read = async (name: string) => {
    try { return await readFile(name); } catch (error) {
      if (['ENOENT', 'EISDIR', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) return undefined;
      throw error;
    }
  };
  let file = path === directory ? index : path;
  let bytes = await read(file);
  if (!bytes && file !== index) { file = index; bytes = await read(file); }
  if (!bytes) throw new ApiError(404, '웹 빌드를 찾을 수 없습니다.');
  response.writeHead(200, {
    'Content-Type': CONTENT_TYPES[extname(file)] ?? 'application/octet-stream',
    'Content-Length': bytes.length, 'Referrer-Policy': 'same-origin',
    'Content-Security-Policy': "frame-ancestors 'none'; frame-src 'self' data: blob:", 'X-Frame-Options': 'DENY',
    ...(file===index && {'Cache-Control':'no-store'}),
  });
  response.end(method === 'HEAD' ? undefined : bytes);
}

/** Whether a model was picked, for a step or in the settings, that Codex only reaches through OpenCodex. */
function usesOpenCodex(store: Store): boolean {
  const mentions = store.setting('mentions');
  // A board that cannot be read says so when it is opened.
  const nodesOf = (id: string) => { try { return store.doc(id)?.nodes ?? []; } catch { return []; } };
  return [store.setting('assistant'), store.setting('composer'), ...store.setting('favorites') ?? [], mentions?.Codex && { agent: 'codex', ...mentions.Codex }].some((choice) => choice && needsOpenCodex(choice)) ||
    store.flows().some(({ id }) => nodesOf(id).some(needsOpenCodex) || needsOpenCodex({ agent: 'codex', ...store.setting(`brain:${id}`)?.config }));
}

export function createApp(options: Options = {}) {
  const dataDir = resolve(options.dataDir ?? process.env.AFLOW_DATA ?? join(root, 'data'));
  const webDir = resolve(options.webDir ?? join(root, 'packages/web/dist'));
  const humanToken = options.humanToken ?? (process.env.AFLOW_HUMAN_TOKEN || randomBytes(24).toString('base64url'));
  if (!humanToken.trim()) throw new Error('humanToken은 비워 둘 수 없습니다.');
  const tokenBytes = Buffer.from(humanToken);
  const now = options.now ?? Date.now;
  const wantedAgent = options.assistantAgent ?? process.env.AFLOW_ASSISTANT_AGENT, givenAgent = wantedAgent === undefined ? undefined : agentFrom(wantedAgent);
  const proxyUrl = options.openCodexUrl ?? openCodexUrl(), proxyGiven = !!(options.openCodexUrl || process.env.AFLOW_OPENCODEX_URL);
  // Commands were allowed for this folder and conversations name it, so it stays the same from version to version.
  const home = options.updates?.home ?? root, cwd = options.cwd ?? home;
  const installed = (agent: AutomaticAgent) => onThisMac(options.executables?.[agent] ?? commandOf(agent));
  /** Codex goes by its own login unless somebody chose OpenCodex. Giving its address when starting the server is such a choice too. */
  const gateway = () => store.setting('gateway') ?? (proxyGiven ? 'opencodex' : 'cli');
  const models = modelCatalog(proxyUrl, now, { installed, gateway, list: options.listModels ?? cliModels(options.executables) });
  /** The address of OpenCodex while it is chosen and runs. Without it Codex goes by its own login. */
  const proxy = async () => { if (gateway() === 'cli') return; await models.ready(); return models.here ? proxyUrl : undefined; };
  /** The program that works when nobody chose one: Codex, unless only another is here. */
  const worker = (): AutomaticAgent => (['codex', 'claude', 'grok'] as const).find(installed) ?? 'codex';
  /** A model of Codex by name, where it is offered. Otherwise its own default. */
  const offered = (model: string) => !models.codex || models.codex.some(({ id }) => id === model) ? model : '';
  const choiceOf = (saved?: AssistantSettings) => brainChoice(saved, { agent: worker(), codex: offered('gpt-6.3-astra') });
  const skills = new SkillCatalog(resolve(options.projectDir ?? root), now);
  mkdirSync(dataDir, { recursive: true });
  const laboratory=options.lab===true, listening = !laboratory && (options.submarine ?? process.env.AFLOW_SUBMARINE === '1');
  // Read before anything is opened: half a setting stops the server here.
  const northpole = listening && !options.speechModels ? northpoleSettings(process.env) : undefined;
  const tailnetAt = options.tailnetOrigin ?? process.env.AFLOW_TAILNET_ORIGIN, who = options.tailnetUsers ?? process.env.AFLOW_TAILNET_USERS?.split(','),
    tailnet: Tailnet | undefined = tailnetAt ? { at: tailnetOrigin(tailnetAt), ...(who && { users: emails(who, 'AFLOW_TAILNET_USERS') }) } : undefined;
  const ownersAt = options.owners ?? process.env.AFLOW_OWNERS?.split(','), owners = ownersAt && emails(ownersAt, 'AFLOW_OWNERS');
  const lock = lockDataDirectory(dataDir);
  let store: Store;
  try {
    store = new Store(join(dataDir, 'aflow.db'), now);
    try {
      store.transaction(() => {
        store.migrateConceptBoards();
        // Decided once. Boards from before there was a choice may hold models that only OpenCodex has, and go on as they were.
        if (!store.setting('gatewayChecked')) {
          if (!store.setting('gateway') && usesOpenCodex(store)) store.setSetting('gateway', 'opencodex');
          store.setSetting('gatewayChecked', true);
        }
      });
      store.markFolds();
    } catch (error) {
      store.close();
      throw error;
    }
  } catch (error) {
    lock.close();
    throw error;
  }
  const devOrigin = process.env.AFLOW_DEV_ORIGIN ? localOrigin(process.env.AFLOW_DEV_ORIGIN)?.origin : undefined;
  function allowed(request: IncomingMessage): boolean {
    const { host, origin } = request.headers;
    if (fromTailnet(request, tailnet)) return origin === undefined || origin === tailnet!.at.origin;
    // Tailscale leaves the Host as it was sent, so whoever it passes on could name this Mac itself.
    if (tailnet && 'x-forwarded-for' in request.headers) return false;
    if (!host || !localOrigin('http://' + host)) return false;
    if (origin === undefined) return true;
    const browserOrigin = localOrigin(origin);
    return !!browserOrigin && (browserOrigin.origin === devOrigin ||
      (browserOrigin.protocol === 'http:' && Number(browserOrigin.port || 80) === request.socket.localPort));
  }
  const accounts = new Accounts(store.sessions, { now, owners, host: tailnet?.at.hostname, mac: options.mac }), google = new Google(now, options.loginUrl);
  /** A Mac is added by its own command, for the owner and nobody else. */
  const joins = (request: IncomingMessage): { ok: true } | { ok: false; reason: string } => {
    if (fromHere(request)) return { ok: true };
    const email = fromTailnet(request, tailnet) ? tailnetPerson(request)?.email : undefined;
    if (accounts.owns(email)) return { ok: true };
    void accounts.look();
    if (!accounts.ownerKnown()) return { ok: false, reason: '이 Anthill의 주인 계정을 아직 확인하지 못했습니다. 잠시 뒤 다시 실행해 주세요.' };
    return { ok: false, reason: '이 Anthill의 주인만 Mac을 연결할 수 있습니다.' + (email ? ' 이 Mac은 Tailscale에 ' + email + ' 계정으로 로그인되어 있습니다.' : '') };
  };
  /**
   * Whether a window of the app asks. Programs of a person's other Macs, such as the MCP server, come through the tailnet too.
   * They send none of what a browser adds and have no more rights than a program on this Mac. fetch in Node sends sec-fetch-mode as well, so that says nothing.
   */
  const isScreen = (request: IncomingMessage) => !laboratory && ('x-anthill-desktop' in request.headers ||
    fromTailnet(request, tailnet) && ['origin', 'sec-fetch-site', 'sec-fetch-dest'].some((name) => name in request.headers));
  const realtime = new Realtime(now);
  const denied = () => laboratory ? deniedBoards(store) : new Set<string>();
  const links = new BoardLinks(store);
  const linksChanged = (id: string) => {
    for (const host of links.hosts(id, denied())) realtime.broadcast(host, { type: 'links_changed' });
  };
  const boardLint = (doc: FlowDoc, user: Principal) =>
    lint(user.role !== 'editor' && doc.nodes.some(node => node.link) ? links.run(doc, denied()) : doc, requestLocale());
  const imagesDir = join(dataDir, 'images'), files = new FileStore(join(dataDir, 'files'));
  const machines: Machines = new Machines(store, {
    now, addresses: options.addresses, files, imagesDir, opencodex: () => gateway() === 'opencodex', changed: () => { realtime.machinesChanged(); realtime.automationsChanged(); }, came: () => { if (!laboratory) void automations.look(); },
    onRun: (run) => ranOn(run), onDoing: (flowId, step) => broadcast(flowId, { type: 'doing', ...step }), onActivity: () => realtime.projectsChanged(), joins, allowedOf: (id) => automations.allowedOf(id),
    backup: backupFrom(store, dataDir),
  });
  const projects = new Projects(store,dataDir,()=>{realtime.projectsChanged();machines.boardsChanged();},options.activityHome,machines);
  const broadcast = (id: string, message: ServerMsg) => {
    realtime.broadcast(id, message);
    if (message.type === 'ops') {
      links.record(id, message.ops);
      linksChanged(id);
      talk?.edited(id);
      // A quoted page is temporary no longer. Other screens still list it as one.
      if (message.ops.some(op => op.op === 'node.add' ? op.node.link : op.op === 'node.update' && op.set.link)) realtime.projectsChanged();
    }
    if (message.type === 'brain') linksChanged(id);
  };
  const access = new RoomAccess(store, tokenBytes, accounts);
  const discussion = new Discussion(store,now,options.roomModel ?? createRoomModel({
    // The same command every other step runs.
    proxyUrl, proxy, executables:{claude:'claude',grok:commandOf('grok'),...options.executables}, timeoutMs:options.assistantTimeoutMs,
  }),broadcast,()=>mentionModels());
  const editing = new Editing(store, now, broadcast, links, denied);
  const assistant = new Assistant(store, editing, { now, broadcast, proxyUrl: proxy, executables: options.executables, timeoutMs: options.assistantTimeoutMs });
  const ranOn = (run: RunDetail) => { broadcast(run.run.flow_id, { type: 'run', run }); if (!laboratory) automations.told(run); };
  const here = new Runner(store, {
    now, cwd, proxyUrl: proxy, skills, executables: options.executables, imagesDir, files, painters: options.painters, folderOf: (id) => projects.folderOf(id), smallModel: () => offered(SMALL) || undefined,
    passes: (...step) => automations.passes(...step),
    onChange: ranOn,
    onDoing: (flowId, step) => broadcast(flowId, { type: 'doing', ...step }),
  });
  const runner = new Runs(store, here, machines, files);

  /** The board as it runs now, with what it links to. Throws when nobody was asked to do anything on it. */
  const runnable = (id: string, expectedLinks?: Record<string, unknown>) => {
    store.talks.keptOnly(id);
    const doc = editing.doc(id), snapshot = links.run(doc, denied(), expectedLinks);
    if (doc.flow.mode === 'concept' && !snapshot.nodes.some(isWork)) {
      const checks = lint(snapshot, requestLocale());
      if (checks.issues.some(issue => issue.level === 'error' && issue.code.startsWith('link_')))
        throw new ApiError(400, '플로우 검사에 오류가 있습니다.', { issues: checks.issues });
      throw new ApiError(409, '할 일을 맡긴 노드가 없습니다. 실행 탭에서 누가 할지 먼저 정하세요.');
    }
    return snapshot;
  };
  const push = laboratory ? undefined : store.push({ keyFile: join(dataDir, 'push-key.pem'), now, fetch: options.pushFetch });
  const confirm = laboratory ? undefined : new Confirm(dataDir, now, machines, (name, added) => {
    realtime.machinesChanged();
    const source = added ? '승인 기기가 더해졌습니다. {0}' : '승인 기기를 뺐습니다. {0}';
    push?.tell({ title: 'Anthill', body: tr('ko', source, name), bodyText: { source, values: [name] }, url: '/', tag: randomUUID() });
  }, options.touch);
  const automations: Automations = new Automations(store, runner, { now, serverName: () => machines.serverName(), snapshot: (id) => runnable(id), changed: () => realtime.automationsChanged(), tell: (news) => push?.tell(news), quiet: (tag) => push?.quiet(tag) });

  const routes: Route[] = [];
  const route = (method: string, pattern: RegExp, handle: Route['handle'], human: Route['human'] = false, raw = false) =>
    routes.push({ method, pattern, human, handle, raw });

  if (confirm) {
    route('GET', /^\/confirm$/, ({ confirmation }) => confirm.state(confirmation), true);
    route('POST', /^\/confirm\/asks\/([^/]+)\/(mac|passkey)$/, ({ params: [id, kind], confirmation, body }) => confirm.answer(confirmation, id, kind, body), true);
    route('DELETE', /^\/confirm\/asks\/([^/]+)$/, ({ params: [id], confirmation }) => confirm.withdraw(confirmation, id), true);
    route('POST', /^\/confirm\/devices$/, ({ confirmation, body }) => confirm.add(confirmation, body), true);
    route('POST', /^\/confirm\/devices\/finish$/, ({ confirmation, body }) => confirm.finish(confirmation, body), true);
    route('DELETE', /^\/confirm\/devices\/([^/]+)$/, ({ params: [id], confirmation }) => confirm.remove(confirmation, id), true);
  }
  const voiceDir = join(dataDir, 'submarine-voice');
  /** Writes the final words where it was set up. Apple's are used without it and whenever it fails. */
  const speech = listening ? options.speechModels ?? (northpole && new NorthpoleRegistry({ ...northpole, dir: voiceDir, start: northpoleVoice })) : undefined;
  const voice = listening ? new SubmarineVoice(options.voiceEngine ?? appleVoice(voiceDir), { final: speech, onFinal: northpole && ((record) => { if (record.by === 'draft') console.warn('서브마린: Apple이 문장을 확정했습니다 ·', record.why, '· 소리', record.soundMs, 'ms · 모델', record.ms, 'ms'); }) }) : undefined;
  const talkOn = !!voice && (options.submarineTalk ?? process.env.AFLOW_SUBMARINE_TALK === '1');
  const lunaOn = !!voice && !talkOn && (options.submarineLuna ?? process.env.AFLOW_SUBMARINE_LUNA === '1');
  const dialogueOn = lunaOn && (options.submarineDialogue ?? process.env.AFLOW_SUBMARINE_DIALOGUE === '1');
  const calls = dialogueOn ? new SubmarineModelCalls() : undefined;
  const pin = lunaOn ? new ContractPin(() => store.agents) : undefined;
  const submarine = voice && new Submarine(store, editing, now, (session) => {
    voice.end(session);
    context?.stop();
    dialogue?.stop();
    if (talk?.of(session)) talk.close();
    pin?.release(session);
  }, (id) => realtime.watched(id));
  const readSubmarine = (id: string) => ({ doc: editing.doc(id), turns: store.setting(`brain:${id}`)?.turns });
  /** The ways before the talk know no boundary, so they ask no model about a board where anything is or was folded away. */
  const readUnfolded = (id: string) => {
    const { n, aside } = store.fold(id);
    // Their window keeps what was said, and wiping out the talk beside the board does not reach it.
    if (aside || n) throw new Refusal('model', '접힌 곳이 있거나 있었던 보드에서는 대화 모델에 묻지 않습니다.');
    return readSubmarine(id);
  };
  const context = submarine && lunaOn ? new SubmarineContext(submarine,
    readUnfolded,
    options.submarineReason ?? ((input) => reasonSubmarine(input, (question, more) => askLuna(question, { executable: options.executables?.codex ?? commandOf('codex'), proxyUrl, ...options.luna, ...more }))),
    options.submarineContextMs, pin, calls) : undefined;
  const openSubmarineProposal = (flowId: string, sessionId: string) => {
    // This row can outlive the server and need not have been mentioned by the client.
    const reader = new DatabaseSync(join(dataDir, 'aflow.db'), { readOnly: true });
    try {
      const row = reader.prepare("SELECT id FROM agent_receipts WHERE flow_id = ? AND state = 'open' AND json_extract(json, '$.session_id') = ? LIMIT 1")
        .get(flowId, sessionId);
      return typeof row?.id === 'string' ? row.id : undefined;
    } finally {
      reader.close();
    }
  };
  const dialogue = submarine && dialogueOn
    ? new SubmarineDialogue(submarine, readUnfolded, (input) => converseSubmarine(input,
      (question, { schema }) => (options.submarineDialogueAsk ?? askModel)(DIALOGUE_PROFILE, question, {
        schema,
        executable: options.luna?.executable ?? options.executables?.codex ?? commandOf('codex'),
        codexHome: options.luna?.codexHome ?? (process.env.CODEX_HOME || join(homedir(), '.codex')),
        proxyUrl: options.luna?.proxyUrl ?? proxyUrl,
      })), DIALOGUE_PROFILE.model, options.submarineDialogueMs ?? DIALOGUE_PROFILE.timeoutMs, pin, store.agents, calls, openSubmarineProposal)
    : undefined;
  const talk = submarine && talkOn ? new SubmarineTalk(submarine, readSubmarine, { fold: (id) => store.fold(id), wiped: (id) => store.setting(`wiped:${id}`) ?? -1, past: (id) => { const fold = store.fold(id); return { messages: assistant.lately(id, 20), turns: fold.thoughts ? [] : readSubmarine(id).turns ?? [], left: store.saidBefore(id, fold) }; }, note: (id, message) => assistant.note(id, message), settled: (id, proposal, state) => assistant.settled(id, proposal, state) }, {
    executable: options.luna?.executable ?? options.executables?.codex ?? commandOf('codex'),
    codexHome: options.luna?.codexHome ?? (process.env.CODEX_HOME || join(homedir(), '.codex')),
    proxyUrl: options.luna?.proxyUrl ?? proxyUrl,
    claude: options.submarineClaude ?? { executable: options.executables?.claude ?? commandOf('claude'), home: homedir(), configDir: process.env.CLAUDE_CONFIG_DIR },
  }, options.submarineTalkModel ?? (process.env.AFLOW_SUBMARINE_TALK_MODEL || undefined), options.submarineTalkMost) : undefined;
  const checking = submarine && setInterval(() => submarine.check(), options.submarineCheckMs ?? CHECK_MS);
  checking?.unref();
  // Language changes never trigger a download. Check the target and owner again before installation.
  route('GET', /^\/speech-model$/, async ({ user }) => {
    if (!voice || access.locked) return { enabled: false };
    const locale = requestSpeechLocale(), state = await voice.state(locale);
    if (access.locked) return { enabled: false };
    return { enabled: true, locale, target: hostname(), owner: user.role === 'owner', ...state,
      ...(!state.ready && { reason: tr(requestLocale(), state.reason) }) };
  }, 'board');
  route('POST', /^\/speech-model$/, async ({ user, body, signal, request }) => {
    if (!voice || access.locked || user.role !== 'owner') throw new ApiError(403, '이 창에서 사용할 수 없는 기능입니다.');
    const locale = voiceLocale(body.locale);
    if (body.accepted !== true || locale !== request.headers['x-anthill-speech'] || body.target !== hostname())
      throw new ApiError(400, '음성 모델과 설치할 Mac을 다시 확인하세요.');
    const state = await voice.state(locale);
    if (access.locked || signal.aborted) throw new ApiError(403, '이 창에서 사용할 수 없는 기능입니다.');
    const result = !state.ready && state.code === 'model' ? await voice.install(locale) : state;
    return { enabled: true, locale, target: hostname(), owner: true, ...result,
      ...(!result.ready && { reason: tr(requestLocale(), result.reason) }) };
  }, true);
  route('POST', /^\/speech-model\/release$/, async ({ user, body, signal, request }) => {
    if (!voice || access.locked || user.role !== 'owner') throw new ApiError(403, '이 창에서 사용할 수 없는 기능입니다.');
    const locale = voiceLocale(body.locale), selected = voiceLocale(body.selected);
    if (body.accepted !== true || locale === selected || locale !== request.headers['x-anthill-speech'] || body.target !== hostname())
      throw new ApiError(400, '해제할 예약을 다시 확인하세요.');
    const allowed = () => !access.locked && !signal.aborted;
    const state = await voice.state(locale);
    if (!allowed()) throw new ApiError(403, '이 창에서 사용할 수 없는 기능입니다.');
    if (state.ready || state.code !== 'reservation' || !state.releasable?.includes(selected) || !await voice.releaseReservation(locale, selected, allowed)) {
      if (!allowed()) throw new ApiError(403, '이 창에서 사용할 수 없는 기능입니다.');
      throw new ApiError(409, '예약 상태가 바뀌었습니다. 목록을 다시 확인하세요.');
    }
    // Releasing a reservation never authorizes a subsequent download.
    return { released: selected };
  }, true);
  if (submarine) {
    route('GET', /^\/flows\/([^/]+)\/submarine$/, ({ params: [id], query }) => {
      const status = submarine.status(id, query.get('window_id') ?? undefined);
      // Asked again when a board is opened: a model that was not used for a while has been let go.
      if (requestSpeechLocale() === 'ko-KR') void speech?.prepare().catch(() => {});
      if (talk) return status.available ? { ...status, talk: talk.offer } : status;
      return context && status.available
        ? { ...status, luna: true, ...(dialogue && { dialogue: { model: DIALOGUE_PROFILE.model } }) } : status;
    }, 'board');
    for (const action of ['start', 'stop', 'propose', 'withdraw', 'confirm'] as const)
      route('POST', new RegExp('^/flows/([^/]+)/submarine/' + action + '$'), ({ params: [id], body, request }) => {
        if (action === 'start' || action === 'stop') return submarine[action](id, body);
        const seat = dialogue && store.agents.session();
        const current = seat?.id === body.session_id && seat?.flow_id === id;
        // Not a refusal of the card: it stays, and the button works once the answer is over.
        const before = action === 'confirm' ? talk?.of(body.session_id)?.settled(body.proposal_id) : undefined;
        try {
          const result = submarine[action](id, body), told = talk?.of(body.session_id);
          let made: number | undefined;
          if (action === 'confirm') {
            const { type, receipt_id } = result as AgentReceipt, { command } = store.agents.get(id, receipt_id)!;
            if (command.type === 'undo' || command.type === 'redo') {
              const state = type === 'undo' ? 'undone' : 'saved';
              told?.decided(command.receipt_id!, state);
              // Also when the talk is over: the button for it stays.
              assistant.settled(id, command.receipt_id!, state);
              made = store.agents.get(id, command.receipt_id!)?.receipt?.rev;
            }
          }
          if (before) told?.saved(result as AgentReceipt, before, made);
          else if (action === 'withdraw') told?.cancelled(body.proposal_id); else told?.replaced();
          if (action !== 'propose' || request.headers['x-submarine-proposal'] !== '1') return result;
          // Bind this preview, including its display fields, to one request.
          // The gate's separate confirmation digest stays unchanged.
          const binding = createHash('sha256').update(JSON.stringify(['submarine-proposal-v1', id, body, result])).digest('hex');
          return { ...result, binding };
        } catch (error) {
          if (action === 'confirm' && error instanceof ApiError && error.details.code !== 'stale_epoch') talk?.of(body.session_id)?.refused(error.message);
          throw error;
        } finally {
          // A failed proposal can still replace the open card, and a failed confirmation can close it.
          if (current) dialogue?.cardChanged();
        }
      }, 'board');
    route('POST', /^\/flows\/([^/]+)\/submarine\/interrupt$/, ({ params: [id], body }) => {
      const result = submarine.interrupt(id, body);
      dialogue?.interrupt(result.epoch);
      talk?.of(body.session_id)?.interrupted(result.epoch);
      return result;
    }, 'board');
    if (dialogue) route('POST', /^\/flows\/([^/]+)\/submarine\/dialogue$/, ({ params: [id], body, signal }) => dialogue.ask(id, body, signal), 'board');
    if (talk) {
      route('POST', /^\/flows\/([^/]+)\/submarine\/talk\/open$/, ({ params: [id], body, signal }) => talk.open(id, body, signal), 'board');
      route('POST', /^\/flows\/([^/]+)\/submarine\/talk\/alive$/, ({ params: [id], body }) => talk.alive(id, body), 'board');
      route('POST', /^\/flows\/([^/]+)\/submarine\/talk\/say$/, ({ params: [id], actor, body, signal }) => talk.say(id, actor, body, signal), 'board');
      route('POST', /^\/flows\/([^/]+)\/submarine\/talk\/close$/, ({ body }) => talk.leave(body), 'board');
    }
    if (context) route('POST', /^\/flows\/([^/]+)\/submarine\/context$/, ({ params: [id], body, signal }) => context.ask(id, body, signal), 'board');
    submarineVoiceRoutes(route, voice, ({ request }: RequestContext) => submarine.seat(String(request.headers['x-submarine-session'] ?? '')));
  }
  /** Where Submarine is on, programs keep to reading, unless they come from this screen or the owner. */
  const outside = ({ user, desktop }: Pick<RequestContext, 'user' | 'desktop'>) => !!submarine && !desktop && user.role !== 'owner';
  /** For edits that find their board on their own. */
  const editingFor = (context: RequestContext): Editing => !outside(context) ? editing : Object.create(editing, {
    edit: { value: (...edit: Parameters<Editing['edit']>) => { submarine!.refuseOutside(edit[0]); return editing.edit(...edit); } },
  });
  const brain=new Brainstorm(store,editing,options.brainstormGenerator??createBrainGenerator({
    proxyUrl:proxy,executables:options.executables,timeoutMs:options.assistantTimeoutMs,
  }),now,(id,version)=>broadcast(id,{type:'brain',version}),()=>{const {agent='codex',model,effort}=choiceOf(assistantSettings());return {agent,model,effort};});
  if(!laboratory){
    route('GET',/^\/flows\/([^/]+)\/brainstorm$/,async({params:[id]})=>{await models.ready();return {...brain.read(id),defaults:brain.defaults()};},'board');
    route('POST',/^\/flows\/([^/]+)\/brainstorm$/,async({params:[id],actor,body})=>{await models.ready();return {...brain.command(id,actor,body),defaults:brain.defaults()};},'board');
  }
  route('GET',/^\/flows\/([^/]+)\/room$/,({params:[id],user,desktop})=>{
    store.flowHeader(id);
    const state = desktop ? localRoom() : access.state(id,user);
    return user.role === 'editor' && links.has(id) ? { ...state, linked_work: links.work(editing.doc(id), denied()) } : state;
  });
  route('POST',/^\/flows\/([^/]+)\/room$/,({params:[id],user,sure})=>{
    const board=store.flowHeader(id);
    store.talks.keptOnly(id);
    if(!store.rooms.enabled(id)){
      sure({kind:'share',flow:id,board:confirmLabel(board.title)},board.title);
      access.enable(id);
      submarine?.leave(id);
      realtime.secure();
      broadcast(id,{type:'room_changed'});
    }
    return access.state(id,user);
  },true);
  route('DELETE',/^\/flows\/([^/]+)\/room$/,({params:[id],user})=>{
    if(!store.rooms.enabled(id))throw new ApiError(409,'공유 중인 보드가 아닙니다.');
    store.transaction(()=>store.rooms.pause(id));
    realtime.stopSharing(id);
    discussion.stop(id);
    broadcast(id,{type:'room_changed'});
    return access.state(id,user);
  },true);
  /** Back to one person on this Mac, without keys. Only the owner can say so, and only once nothing is shared. */
  route('DELETE',/^\/sharing$/,()=>{
    if(!store.transaction(()=>store.rooms.unlock()))throw new ApiError(409,'공유 중인 보드가 있습니다. 먼저 그 보드의 공유를 중지하세요.');
    access.locked=false;
    realtime.reopen();
    return {ok:true};
  },true);
  route('POST',/^\/flows\/([^/]+)\/room\/members$/,({params:[id],body,sure})=>{
    if(!store.rooms.enabled(id))throw new ApiError(409,'먼저 협업을 켜세요.');
    const name=text(body.name,'name').trim().normalize('NFC');
    if(!/^[\p{L}\p{N}_-][\p{L}\p{M}\p{N}_-]{0,23}$/u.test(name) || /^(소유자|나|owner|agent|manual|codex|claude|grok|agy|antigravity)$/i.test(name))
      throw new ApiError(400,'예약어를 제외한 문자, 숫자, 밑줄, 붙임표로 24자 이내의 이름을 입력하세요.');
    if(confirm!.invited(id,name))throw new ApiError(409,'이미 사용한 이름입니다. 다른 이름을 입력하세요.');
    const board=store.flowHeader(id);
    sure({kind:'invite',flow:id,board:confirmLabel(board.title),name},board.title);
    const result=access.issue(id,name);
    broadcast(id,{type:'room_changed'});
    return result;
  },true);
  route('DELETE',/^\/flows\/([^/]+)\/room\/members\/([^/]+)$/,({params:[id,member]})=>{
    if(!store.rooms.revoke(id,member))throw new ApiError(404,'참여자를 찾을 수 없습니다.');
    realtime.revoke(member);
    broadcast(id,{type:'room_changed'});
    return {ok:true};
  },true);
  route('GET',/^\/flows\/([^/]+)\/room\/chat$/,({params:[id],query,user,desktop})=>{
    if(!desktop && user.role==='local')throw new ApiError(403,'보드에서 채팅을 열어 주세요.');
    store.flowHeader(id);
    return discussion.page(id,query.has('before')?integer(Number(query.get('before')),'before'):undefined,desktop);
  });
  route('POST',/^\/flows\/([^/]+)\/room\/chat$/,({params:[id],actor,body,desktop,user})=>{
    if(!desktop && user.role==='local')throw new ApiError(403,'보드에서 채팅을 열어 주세요.');
    return discussion.post(id,actor,body.body,desktop);
  });
  route('POST',/^\/flows\/([^/]+)\/room\/ask$/,async({params:[id],body,desktop})=>{await models.ready();return discussion.ask(id,body,desktop);},'board');

  const log=new EvidenceLog(store,editing,laboratory);
  const labInstance=randomUUID();
  route('GET',/^\/lab$/,()=>labState(store,laboratory),true);
  route('GET',/^\/lab\/([^/]+)$/,({params:[id],query})=>log.source(id,text(query.get('flowId'),'보드'),text(query.get('nodeId'),'원본')),true);
  route('POST',/^\/lab\/([^/]+)$/,({params:[id],actor,body})=>{
    const event=log.record(id,actor,body);
    if(laboratory&&event.kind==='access'&&event.source){
      if(event.value==='제한')realtime.dropFlow(event.source.flowId);
      linksChanged(event.source.flowId);
      realtime.projectsChanged();
    }
    return event;
  },true);
  // A model that is no longer offered gives way to the default.
  const assistantSettings = (): AssistantSettings => {
    const saved = store.setting('assistant');
    return saved && AGENT_NAMES.includes(saved.agent) ? saved : { agent: givenAgent ?? worker(), model: null, effort: null };
  };
  const savedFavorites = () => store.setting('favorites')?.filter((item) => AGENT_NAMES.includes(item.agent));

  const askPlanner = options.planner ?? cliPlanner({ proxyUrl: proxy, executables: options.executables });
  const planner = new Planner(askPlanner), outliner = new Outliner(askPlanner);
  const starred: ModelChoice[] = [{ agent: 'codex', model: 'gpt-6.3-astra' }, { agent: 'codex', model: 'gpt-6.1-terra' }, { agent: 'claude', model: 'opus' }, { agent: 'claude', model: 'sonnet' }];
  route('POST', /^\/flows\/([^/]+)\/plan$/, async ({ params: [id], body, signal }) => {
    const doc = editing.doc(id), turns = store.setting(`brain:${id}`)?.turns ?? [], goal = (optionalText(body.goal, 'goal') ?? '').trim();
    if (goal.length > 20_000) throw new ApiError(400, '20,000자까지 다듬고 구성할 수 있습니다. 더 긴 글은 ‘구조로 펼치기’를 써 주세요.');
    const who = choiceOf(await composer()), { agent = 'codex', model } = choiceOf(assistantSettings()), mine = { agent: who.agent ?? 'codex', model: who.model, effort: who.effort ?? 'medium' };
    if (body.action === 'polish') {
      if (!goal) throw new ApiError(400, '다듬을 글을 먼저 적어 주세요.');
      return planner.polish(doc, turns, goal, mine, signal);
    }
    if (body.action !== 'plan') throw new ApiError(400, '요청 유형이 올바르지 않습니다.');
    const ids = body.ids === undefined ? undefined : (Array.isArray(body.ids) ? body.ids : []).map((item) => text(item, 'ids'));
    // This person's own model comes first, also when it is the default of the program and has no name here.
    const here = (item: ModelChoice) => item.agent === 'codex' ? installed('codex') && !!offered(item.model) : item.agent === 'antigravity' || installed(item.agent);
    const models = [{ agent, model }, ...(savedFavorites()?.length ? savedFavorites()! : starred).filter(here)]
      .filter((item, i, all) => all.findIndex((other) => other.agent === item.agent && other.model === item.model) === i).slice(0, 8) as ModelChoice[];
    return planner.plan(doc, turns, goal, ids, models, mine, signal, imageEngine());
  }, 'board');
  /** The parts of taking a long text apart that need a model. The board itself is changed by the window that asks, step by step. */
  route('POST', /^\/flows\/([^/]+)\/outline$/, async ({ params: [id], body, signal }) => {
    editing.doc(id);
    const best = choiceOf(await composer()), chosen = choiceOf(assistantSettings());
    const quick = { agent: chosen.agent ?? 'codex', model: chosen.model, effort: chosen.effort ?? 'low' }, careful = { agent: best.agent ?? 'codex', model: best.model, effort: best.effort ?? 'medium' };
    const goal = (optionalText(body.goal, 'goal') ?? '').slice(0, 1000), strings = (value: unknown, most: number) => (Array.isArray(value) ? value : []).slice(0, most).map((item) => String(item).slice(0, 300));
    if (body.action === 'survey') {
      const source = text(body.text, 'text');
      if (source.length > MOST_TEXT) throw new ApiError(400, tr(requestLocale(), '{0}자까지 펼칠 수 있습니다.', MOST_TEXT.toLocaleString(localeTag(requestLocale()))));
      return outliner.survey(source, readItems(body.items, 240), Math.max(0, Math.min(14, Number(body.topics) || 0)), careful, signal);
    }
    if (body.action === 'names') return { names: await outliner.names(goal, readItems(body.items), quick, signal) };
    if (body.action === 'links') return { links: await outliner.links(goal, readItems(body.items, 400), careful, signal) };
    if (body.action === 'grow') {
      const topics = strings(body.topics, 6);
      if (!topics.length) throw new ApiError(400, '주제가 필요합니다.');
      return { topics: await outliner.grow(goal, text(body.section, 'section'), topics, Math.max(3, Math.min(20, Number(body.per) || 10)), strings(body.said, 80), strings(body.others, 20), quick, signal) };
    }
    throw new ApiError(400, '요청 유형이 올바르지 않습니다.');
  }, 'board');
  /** About Anthill itself. The question, what was said before and the manual go to the model, and nothing of any board. */
  route('POST', /^\/help$/, async ({ body, signal }) => {
    const question = (optionalText(body.question, 'question') ?? '').trim();
    if (!question) throw new ApiError(400, '무엇이 궁금한지 적어 주세요.');
    if (question.length > MOST_QUESTION) throw new ApiError(400, tr(requestLocale(), '{0}자까지 물을 수 있습니다.', MOST_QUESTION.toLocaleString(localeTag(requestLocale()))));
    await models.ready();
    const { agent = 'codex', model, effort } = choiceOf(assistantSettings());
    return askHelp(askPlanner, { agent, model, effort: effort ?? 'low' }, question, readTurns(body.before), readManual(join(root, 'README.md'), requestLocale()), signal, requestLocale());
  }, 'board');
  /** Another Mac of this person, where one is named. */
  const machineIn = (value: unknown) => value === undefined || value === null || value === SERVER ? undefined : text(value, 'machine');
  route('GET', /^\/models$/, ({ query }) => { const machine = machineIn(query.get('machine')); return machine && machines.saidOf(machine, 'models') || models(); });
  route('GET', /^\/skills$/, ({ query }) => { const machine = machineIn(query.get('machine')); return { skills: machine ? machines.saidOf(machine, 'skills') ?? [] : skills.list() }; });
  if (!laboratory) {
    route('GET', /^\/machines$/, ({ request }) => ({ ...machines.list(request), ...(tailnet && { address: tailnet.at.origin }) }), 'board');
    route('POST', /^\/machines\/([^/]+)$/, ({ params: [id], body }) => machines.rename(id, body.name), true);
    route('DELETE', /^\/machines\/([^/]+)$/, ({ params: [id] }) => { machines.remove(id); projects.linksChanged(); return { ok: true }; }, true);
    route('POST', /^\/flows\/([^/]+)\/place$/, ({ params: [id], body, user }) => { machines.setPlace(id, body.machine, user.role === 'owner'); return { machine: machines.placeOf(id) ?? SERVER }; }, 'board');
  }
  /** A plan is worth a careful model. Without one of its own it takes the best this computer offers. */
  const composer = async (): Promise<AssistantSettings> => {
    const saved = store.setting('composer');
    if (saved && AGENT_NAMES.includes(saved.agent)) return saved;
    await models.ready();
    const mine = store.setting('assistant');
    // Somebody who chose another program for everything has not asked for Codex here.
    if (mine?.agent !== 'claude' && mine?.agent !== 'grok' && worker() === 'codex' && offered('gpt-6.3-astra')) return { agent: 'codex', model: 'gpt-6.3-astra', effort: 'medium' };
    const { agent = 'codex', model } = choiceOf(assistantSettings());
    return { agent, model: model || null, effort: 'medium' };
  };
  const imageEngine = () => { const saved = store.setting('imageEngine'); return saved && IMAGE_ENGINES.includes(saved) ? saved : !installed('codex') && installed('grok') ? 'grok' : 'codex'; };
  const mentionModels = (): MentionModels => {
    const saved = store.setting('mentions');
    const own = { ...mentionDefaults.Codex, model: offered(mentionDefaults.Codex.model!) || null };
    return { Codex: saved?.Codex ?? own, Claude: saved?.Claude ?? mentionDefaults.Claude, Grok: saved?.Grok ?? { ...mentionDefaults.Grok, model: models.grok?.[0]?.id ?? null } };
  };
  const settings = async () => (await models.ready(), { assistant: assistantSettings(), favorites: savedFavorites(), composer: await composer(), imageEngine: imageEngine(), mentions: mentionModels(), worker: choiceOf(assistantSettings()).agent ?? 'codex', gateway: gateway() });
  let engines: { at: number; state: ReturnType<typeof engineState> } | undefined;
  route('GET', /^\/engines$/, async () => {
    if (!engines || now() - engines.at > 5000) engines = { at: now(), state: engineState(options.executables?.grok) };
    return { grok: await engines.state };
  });
  const reach = (request: IncomingMessage) => ({ root: home, address: 'http://127.0.0.1:' + request.socket.localPort, executables: options.executables, models, locked: access.locked, proxyUrl });
  let looked: { at: number; locked: boolean; state: ReturnType<typeof connections> } | undefined;
  route('GET', /^\/connections$/, ({ request, query }) => {
    if (query.has('again')) models.forget();
    // Asking takes a few programs. Two windows opened together share one answer.
    if (!looked || query.has('again') || looked.locked !== access.locked || now() - looked.at > 5000) looked = { at: now(), locked: access.locked, state: connections(reach(request)) };
    return looked.state;
  }, 'board');
  route('POST', /^\/connections$/, async ({ request, body }) => {
    const agent = agentFrom(body.agent);
    if (agent !== 'codex' && agent !== 'claude' && agent !== 'grok') throw new ApiError(400, 'Codex, Claude 또는 Grok을 고르세요.');
    looked = undefined;
    return register(agent, reach(request));
  }, 'board');
  route('GET', /^\/settings$/, settings);
  route('PUT', /^\/settings$/, async ({ body }) => {
    const favorites = body.favorites === undefined ? undefined : favoritesFrom(body.favorites);
    if (body.composer !== undefined) store.setSetting('composer', assistantSelection(object(body.composer, 'composer'), await composer()));
    if (body.imageEngine !== undefined) {
      const engine = IMAGE_ENGINES.find((name) => name === body.imageEngine);
      if (!engine) throw new ApiError(400, '이미지 엔진이 올바르지 않습니다.');
      store.setSetting('imageEngine', engine);
    }
    if (body.mentions !== undefined) {
      const given = object(body.mentions, 'mentions'), next = { ...mentionModels() };
      for (const [name, agent] of [['Codex', 'codex'], ['Claude', 'claude'], ['Grok', 'grok']] as const) {
        if (given[name] === undefined) continue;
        const { model, effort } = assistantSelection({ ...object(given[name], name), agent }, { agent, ...next[name] });
        // An answer always says which model gave it, so one is named wherever a name is known.
        next[name] = { model: model ?? (name === 'Codex' ? offered(mentionDefaults.Codex.model!) || null : name === 'Claude' ? mentionDefaults.Claude.model : models.grok?.[0]?.id ?? null), effort };
      }
      store.setSetting('mentions', next);
    }
    if (body.gateway !== undefined) {
      const way = GATEWAYS.find((name) => name === body.gateway);
      if (!way) throw new ApiError(400, 'Codex 연결 방식이 올바르지 않습니다.');
      store.setSetting('gateway', way);
      machines.boardsChanged();
    }
    if (body.assistant !== undefined || !favorites && body.composer === undefined && body.imageEngine === undefined && body.mentions === undefined && body.gateway === undefined)
      store.setSetting('assistant', assistantSelection(object(body.assistant, 'assistant'), assistantSettings()));
    if (favorites) store.setSetting('favorites', favorites);
    return settings();
  }, 'board');
  route('GET', /^\/presence$/, ({ query }) => {
    const flowId = query.get('flow_id') ?? undefined;
    if (flowId !== undefined) editing.doc(flowId);
    return { participants: realtime.participants(store, flowId) };
  });

  route('GET', /^\/flows$/, ({user,desktop}) => {
    const hidden=denied();
    return {flows:store.flows().filter(f=>!hidden.has(f.id)&&(user.role!=='editor'||f.id===user.flow)),
      ...(user.role!=='editor' && {talks:store.talks.views(hidden)}),
      viewer:{role:user.role,actor:access.actor(user,''),...(desktop && {desktop:true}),...(user.role!=='editor' && user.account && {account:user.account})} };
  });
  const shelf = new Shelf(store, () => realtime.projectsChanged());
  route('GET', /^\/shelf$/, () => shelf.read(), 'board');
  route('POST', /^\/shelf$/, ({ body }) => shelf.command(body), 'board');
  route('GET', /^\/search$/, ({ query }) => shelf.search((query.get('q') ?? '').slice(0, 200), denied()), 'board');
  route('GET', /^\/projects$/, () => {
    const hidden=denied();
    return {projects:projects.list().projects.map(p=>({...p,links:p.links.filter(l=>!hidden.has(l.flow_id))})).filter(p=>p.links.length)};
  },true);
  route('GET', /^\/projects\/rules$/, ({ query }) => projects.rules(query.get('path'), query.get('harness'), query.get('session')), true);
  route('GET', /^\/projects\/catalog$/, ({ query }) => { const machine = machineIn(query.get('machine')); return machine ? machines.ask(machine, 'catalog', {}, 60_000) : discoverProjects(options.activityHome ?? homedir(), programHomes(options.activityHome)); },true);
  route('POST', /^\/projects\/connect$/, async ({body}) => {
    if(options.lab&&(!body.board||!store.setting('projects')?.some(l=>l.path===body.path&&!denied().has(l.flow_id))))
      throw new ApiError(400,'실험실의 가상 프로젝트만 선택할 수 있습니다.');
    const board=body.board===undefined ? undefined : object(body.board,'board');
    const machine = machineIn(body.machine), path = await projects.at(body.path, machine);
    const result = projects.connect(editing,path,optionalText(body.name,'name'),board && {
      title:text(board.title,'title'), mode:flowModeFrom(board.mode), starter:board.starter, worker:choiceOf(assistantSettings()).agent,
    },machine);
    if (result.created) { links.record(result.flow.id); linksChanged(result.flow.id); }
    return result;
  },true);
  route('POST', /^\/projects\/folder$/, async ({body,signal})=>{
    const machine = machineIn(body.machine);
    if (machine) return { path: await machines.ask<string | null>(machine, 'pick', {}, 130_000) };
    return { path: await pickFolder(signal) };
  },true);
  route('POST', /^\/recap$/, ({ body }) => ({ entry: projects.saveRecap(body.path, body.entry) }), true);
  route('POST', /^\/projects$/, async ({body})=>{
    const id=text(body.flow_id,'flow_id');
    if (body.path !== null) store.talks.keptOnly(id);
    const machine=machineIn(body.machine), path=body.path===null ? null : await projects.at(body.path,machine);
    editing.doc(id);
    return projects.update(id,path,body.primary===true,body.path!==null,machine);
  },true);
  const projectBoard=(path:string,request:IncomingMessage)=>projects.resolve(path,fromTailnet(request,tailnet));
  route('POST', /^\/project-board$/, ({body,request})=>({flow_id:projectBoard(text(body.cwd,'cwd'),request)}));
  function quickTarget({body,request}:RequestContext){
    if (!body.project) return body;
    const id=projectBoard(text(body.project,'project'),request);
    if (!id && !body.flow_id) throw new ApiError(409,'프로젝트에 기본 보드를 연결하거나 flow_id를 지정하세요.');
    if (body.flow_id && body.flow_id!==id) throw new ApiError(409,'프로젝트 연결이 바뀌었습니다. 보드를 다시 지정하세요.');
    return {...body,flow_id:id};
  }
  route('POST', /^\/node-add$/, (context) =>
    quickAdd(editingFor(context), () => realtime.participants(store), context.actor, quickTarget(context), context.user.role==='editor'));
  route('POST', /^\/quick-edit$/, (context) =>
    quickEdit(editingFor(context), () => realtime.participants(store), context.actor, quickTarget(context), context.user.role==='editor'));
  route('POST', /^\/flows$/, ({ body, request }) => {
    const sketch = sketchOf(body,store,denied());
    const doc = editing.newDocument(text(body.title, 'title'), flowModeFrom(body.mode), body.starter, choiceOf(assistantSettings()).agent);
    store.transaction(() => {
      store.saveDoc(doc);
      if (sketch) store.talks.add(doc.flow.id, sketch.talk, sketch.summary);
    });
    links.record(doc.flow.id);
    linksChanged(doc.flow.id);
    if (sketch && sketch.talk === requestFrom()?.talk) realtime.follow(sketch.talk, doc, true);
    // The lists of the windows that are open show it at once, wherever it was drawn.
    realtime.projectsChanged();
    const origin = fromTailnet(request,tailnet) ? tailnet!.at.origin : 'http://' + request.headers.host;
    return { doc, url: origin + '/?board=' + encodeURIComponent(doc.flow.id) };
  });
  route('GET', /^\/flows\/([^/]+)$/, ({ params: [id], user }) => {
    const doc = editing.doc(id);
    if (requestFrom()?.from === 'screen') store.talks.opened(id);
    // Sent back with a run, so that an original that changed since is not run unseen.
    const versions = user.role !== 'editor' && doc.nodes.some(node => node.link) && links.versions(doc, denied());
    return { doc, threads: store.threads(id), lint: boardLint(doc, user), ...(versions && { expected_links: versions }) };
  });
  route('GET', /^\/flows\/([^/]+)\/links$/, ({ params: [id], query }) =>
    links.list(editing.doc(id), query.get('with'), denied()), 'board');
  /** Whoever may empty a board may also throw it away. An editor who was invited may not. */
  function deleteFlow(id:string, user:Principal) {
    editing.doc(id);
    // Links to folders on this Mac are the owner's to undo.
    if (user.role !== 'owner' && store.setting('projects')?.some((link) => link.flow_id === id))
      throw new ApiError(403, 'Mac 폴더에 연결된 보드입니다. 이 Anthill의 주인만 삭제할 수 있습니다.');
    const automated = store.automations.all().filter(({ flow_id, trigger }) => flow_id === id || trigger.kind === 'board' && trigger.flow_id === id);
    runner.deleteFlow(id);
    for (const one of automated) if (one.flow_id === id) push?.quiet(one.id);
    if (automated.length) realtime.automationsChanged();
    links.record(id);
    linksChanged(id);
    projects.update(id,null,false);
    shelf.forget(id);
    brain.stop(id);
    discussion.stop(id);
    assistant.abortFlow(id);
    realtime.dropFlow(id);
    submarine?.leave(id);
    return { ok: true };
  }
  route('DELETE', /^\/flows\/([^/]+)$/, ({params:[id], user}) => deleteFlow(id,user), 'board');
  talkRoutes(route, store, shelf, realtime, deleteFlow);
  route('POST', /^\/flows\/([^/]+)\/ops$/, ({ params: [id], actor, body, user }) => {
    const rev = body.base_rev === undefined ? undefined : integer(body.base_rev, 'base_rev');
    if (body.require_current === true && editing.doc(id).flow.rev !== rev)
      throw new ApiError(409, '캔버스가 변경됐습니다. board_sync로 변경점을 읽고 다시 편집하세요.');
    return editing.edit(id, opsFrom(body.ops), actor, rev,undefined,user.role==='editor');
  });
  route('GET', /^\/flows\/([^/]+)\/lint$/, ({ params: [id], user }) => boardLint(editing.doc(id), user));
  route('GET', /^\/flows\/([^/]+)\/oplog$/, ({ params: [id], query, user }) => {
    editing.doc(id);
    const since = integer(Number(query.get('since') ?? -1), 'since');
    const after=user.role==='editor'?Math.max(since,store.rooms.historyStart(user.member.id)):since;
    return { entries: store.oplog(id, after) };
  });

  route('GET', /^\/flows\/([^/]+)\/history\/([^/]+)$/, ({ params: [id, item], user }) => {
    editing.doc(id);
    return itemHistory(store, id, item, user.role === 'editor' ? store.rooms.historyStart(user.member.id) : -1);
  });

  route('GET', /^\/assistant\/pending$/, ({ query, signal }) => {
    const wait = integer(Number(query.get('wait') ?? 0), 'wait');
    if (wait < 0 || wait > 600) throw new ApiError(400, 'wait는 0~600초여야 합니다.');
    return assistant.wait(query.get('flow_id') ?? undefined, wait, signal);
  });
  route('GET', /^\/flows\/([^/]+)\/assistant$/, ({ params: [id] }) => assistant.read(id));
  route('POST', /^\/flows\/([^/]+)\/assistant$/, ({ params: [id], actor, body }) => {
    const selection = assistantSelection(body, assistantSettings());
    if (body.target === undefined) return assistant.start(id, actor, selection, body);
    if (body.focus !== undefined) throw new ApiError(400, '대화 대상을 하나만 지정하세요.');
    const target = object(body.target, 'target');
    const focus = { flow_id: id, rev: editing.doc(id).flow.rev, ...target };
    return assistant.start(id, actor, selection, { ...body, focus });
  }, (body) =>
    (body.agent === undefined ? assistantSettings().agent : agentFrom(body.agent)) !== 'manual' && 'board');
  route('POST', /^\/flows\/([^/]+)\/assistant\/([^/]+)\/apply$/, ({ params: [id, msg], actor, body }) =>
    assistant.apply(id, msg, actor, text(body.proposal_id, 'proposal_id'), body.op_indexes,body.confirmed_execution), 'board');
  route('POST', /^\/flows\/([^/]+)\/assistant\/([^/]+)\/reject$/, ({ params: [id, msg] }) =>
    assistant.reject(id, msg), 'board');
  route('POST', /^\/flows\/([^/]+)\/assistant\/([^/]+)\/reply$/, ({ params: [id, msg], actor, body }) =>
    assistant.reply(id, msg, actor, body));
  route('POST', /^\/flows\/([^/]+)\/assistant\/cancel$/, ({ params: [id] }) => assistant.cancel(id));
  route('POST', /^\/flows\/([^/]+)\/assistant\/clear$/, ({ params: [id] }) => {
    const result = assistant.clear(id);
    talk?.forget(id);
    return result;
  }, 'board');

  function moduleComment(body:Record<string,unknown>){
    return !!body.anchor && typeof body.anchor==='object' && 'module' in body.anchor;
  }
  route('GET', /^\/flows\/([^/]+)\/threads$/, ({ params: [id] }) => {
    editing.doc(id);
    return { threads: store.threads(id) };
  });
  route('POST', /^\/flows\/([^/]+)\/threads$/, ({ params: [id], actor, body, user, desktop }) => {
    if(moduleComment(body)){
      if(!desktop && user.role!=='owner')throw new ApiError(403,'그룹 주석은 보드에서 작성하세요.');
      brain.read(id); // Reconcile detached stages and branches before attaching the comment.
    }
    return {thread:editing.createThread(id,actor,body,user.role==='owner'||desktop,desktop)};
  });
  route('POST', /^\/threads\/([^/]+)\/messages$/, ({ params: [id], actor, body, desktop }) =>
    ({ thread: editing.reply(id, actor, text(body.body, 'body'),desktop) }));
  route('POST', /^\/threads\/([^/]+)\/claim$/, ({ params: [id], actor, body }) =>
    ({ thread: editing.claim(id, actor, body.lease_s === undefined ? 600 : integer(body.lease_s, 'lease_s')) }));
  route('POST', /^\/threads\/([^/]+)\/proposal$/, ({ params: [id], actor, body }) =>
    ({ thread: editing.propose(id, actor, opsFrom(body.ops), text(body.summary, 'summary')) }));
  route('POST', /^\/threads\/([^/]+)\/accept$/, ({ params: [id], actor, body }) => editing.accept(id, actor, text(body.proposal_id, 'proposal_id'), body.op_indexes,body.confirmed_execution,body.reviewed_rev), 'board');
  route('POST', /^\/threads\/([^/]+)\/reject$/, ({ params: [id], actor, body }) =>
    ({ thread: editing.reject(id, actor, text(body.proposal_id, 'proposal_id'), optionalText(body.reason, 'reason')) }), 'board');
  route('POST', /^\/threads\/([^/]+)\/resolve$/, ({ params: [id] }) => ({ thread: editing.resolve(id) }), 'board');

  route('POST', /^\/flows\/([^/]+)\/runs$/, ({ params: [id], actor, body }) => {
    editing.doc(id);
    const inputs = body.inputs === undefined ? {} : object(body.inputs, 'inputs');
    const snapshot = runnable(id, body.expected_links === undefined ? undefined : object(body.expected_links, 'expected_links'));
    const expectedRev = body.expected_rev === undefined ? undefined : integer(body.expected_rev, 'expected_rev');
    return { run: runner.create(snapshot, inputs, actor, expectedRev, { ...(body.agents !== undefined && { agents: agentsFrom(body.agents) }) }) };
  }, (body) => body.agents !== undefined && 'board');
  route('GET', /^\/flows\/([^/]+)\/runs$/, ({ params: [id] }) => {
    store.flowHeader(id);
    return { runs: store.runs(id) };
  });
  route('GET', /^\/flows\/([^/]+)\/trusted$/, ({ params: [id] }) => {
    editing.doc(id);
    return runner.trusted(id).then((trusted) => ({ trusted }));
  }, true);
  route('DELETE', /^\/flows\/([^/]+)\/trusted\/([^/]+)\/([a-f0-9]{64})$/, async ({ params: [id, node, hash] }) => {
    editing.doc(id);
    await runner.revoke(id, node, hash);
    return { ok: true };
  }, true);
  route('GET', /^\/runs\/([^/]+)$/, ({ params: [id] }) => ({ run: runner.get(id) }));
  route('POST', /^\/runs\/([^/]+)\/next$/, ({ params: [id], actor, body }) =>
    runner.next(id, actor, body.agent === undefined ? undefined : agentFrom(body.agent)));
  route('POST', /^\/runs\/([^/]+)\/steps\/([^/]+)\/submit$/, ({ params: [id, node], actor, body }) =>
    runner.submit(id, node, actor, {
      lease_token: text(body.lease_token, 'lease_token'), submission_id: text(body.submission_id, 'submission_id'),
      output: body.output, outcome: optionalText(body.outcome, 'outcome'), error: optionalText(body.error, 'error'),
    }));
  route('POST', /^\/runs\/([^/]+)\/approvals\/([^/]+)\/decide$/, async ({ params: [id, node], actor, body, user, sure }) => {
    const { decision, args_hash, visit, always_allow, note } = body;
    if (decision !== 'approved' && decision !== 'rejected') throw new ApiError(400, '승인 결정이 올바르지 않습니다.');
    if (always_allow !== undefined && typeof always_allow !== 'boolean') throw new ApiError(400, 'always_allow는 참 또는 거짓이어야 합니다.');
    // Everybody who works on the board may look at a result. Letting a command run is the owner's.
    if (user.role !== 'owner' && (always_allow || runner.isCommand(id, node))) throw ownerOnly();
    const said = optionalText(note, 'note');
    if (said && said.length > 4000) throw new ApiError(400, '하고 싶은 말은 4,000자까지 적을 수 있습니다.');
    const hash = text(args_hash, 'args_hash'), at = integer(visit, 'visit');
    if (user.role === 'owner') checkDecision(runner.get(id), node, at, hash, decision === 'approved', always_allow === true, machines, sure);
    return { run: await runner.decide(id, node, actor, decision, hash, at, always_allow, said, user.role !== 'owner') };
  }, 'board');
  route('POST', /^\/runs\/([^/]+)\/steps\/([^/]+)\/confirm$/, async ({ params: [id, node], actor, body, sure }) => {
    const { result, note, visit } = body;
    if (result !== 'done' && result !== 'failed') throw new ApiError(400, '확인 결과가 올바르지 않습니다.');
    const at = integer(visit, 'visit'), message = optionalText(note, 'note');
    checkStep(runner.get(id), node, at, machines, sure);
    return { run: await runner.confirm(id, node, actor, result, at, message) };
  }, true);
  route('GET', /^\/runs\/([^/]+)\/images\/([\w-]+\.(?:png|jpg|webp|mp4))$/, async ({ params: [id, name] }) => {
    const { run } = runner.get(id);
    const bytes = await readFile(join(imagesDir, run.id, name)).catch(() => undefined);
    if (!bytes) throw new ApiError(404, '이미지를 찾을 수 없습니다.');
    return new Picture(CONTENT_TYPES[extname(name)] ?? (name.endsWith('.mp4') ? 'video/mp4' : 'image/webp'), bytes);
  });
  if (!laboratory) {
    // A folder is read by agents, so it is the owner's to give, as it is for a project.
    const mayRead = (user: Principal, trigger: unknown) => {
      if (user.role !== 'owner' && (trigger as { kind?: unknown } | undefined)?.kind === 'folder') throw ownerOnly();
    };
    const keptAutomation = (id:string | undefined, body:Record<string,unknown>) => {
      const saved = id ? store.automations.get(id) : undefined;
      const flow = saved?.flow_id ?? body.flow_id;
      if (typeof flow === 'string') store.talks.keptOnly(flow);
      const trigger = (body.trigger ?? saved?.trigger) as {kind?:unknown;flow_id?:unknown} | undefined;
      if (trigger?.kind === 'board' && typeof trigger.flow_id === 'string') store.talks.keptOnly(trigger.flow_id);
    };
    route('GET', /^\/automations$/, () => ({ automations: automations.list() }), 'board');
    route('POST', /^\/automations$/, async ({ body, actor, user }) => { mayRead(user, body.trigger); keptAutomation(undefined,body); return { automation: await automations.create(body, actor) }; }, 'board');
    route('GET', /^\/automations\/([^/]+)$/, ({ params: [id] }) => automations.detail(id), 'board');
    route('POST', /^\/automations\/([^/]+)$/, async ({ params: [id], body, user }) => { mayRead(user, body.trigger); keptAutomation(id,body); return { automation: await automations.update(id, body) }; }, 'board');
    route('DELETE', /^\/automations\/([^/]+)$/, ({ params: [id] }) => { automations.remove(id); return { ok: true }; }, 'board');
    route('POST', /^\/automations\/([^/]+)\/run$/, ({ params: [id], body }) => { keptAutomation(id,{}); return { automation: automations.runNow(id, body.again) }; }, 'board');
    route('POST', /^\/automations\/([^/]+)\/stop$/, ({ params: [id], body, actor }) => ({ automation: automations.stop(id, body.run_id, actor) }), 'board');
    route('POST', /^\/automations\/([^/]+)\/allow$/, ({ params: [id], body, sure }) => automations.allow(id, body, sure), true);
    route('GET', /^\/push$/, () => push!.state(), 'board');
    route('POST', /^\/push\/devices$/, ({ body }) => push!.add(body), 'board');
    route('DELETE', /^\/push\/devices\/([^/]+)$/, ({ params: [id] }) => { push!.remove(id); return { ok: true }; }, 'board');
    route('POST', /^\/push\/test$/, ({ body }) => push!.test(optionalText(body.id, 'id')), 'board');
  }
  const updates = options.updates, update = () => ({ ...(updates?.read(requestLocale()) ?? { state: 'off' as const }), running: store.runningRuns() });
  route('GET', /^\/update$/, update, 'board');
  route('POST', /^\/update\/check$/, async () => { await updates?.look(true); return update(); }, 'board');
  route('POST', /^\/update\/restart$/, async ({ body }) => {
    if (!updates) throw new ApiError(409, '자동 실행으로 켠 Anthill에서만 업데이트할 수 있습니다.');
    const free = () => {
      // A step that is cut off begins again, or waits for a person when it was a command.
      const running = store.runningRuns();
      if (running && body.stop_runs !== true) throw new ApiError(409, '실행 중인 보드가 있습니다. 끝난 뒤에 다시 시작하거나, 끊고 다시 시작하세요.', { running });
    };
    free();
    await updates.prove(body.commit, (folder) => store.copyForTrial(join(folder, 'aflow.db')));
    // Somebody may have started one meanwhile.
    free();
    updates.restart(body.commit);
    return update();
  }, 'board');
  if (!laboratory) {
    const star = new Star(store, now, options.starRun);
    route('GET', /^\/star$/, () => star.state(), true);
    route('POST', /^\/star$/, ({ body }) => {
      if (!isStarAnswer(body.answer)) throw new ApiError(400, '스타 요청에 대한 답이 올바르지 않습니다.');
      return star.answer(body.answer);
    }, true);
    route('POST', /^\/pdf$/, async ({ body, signal }) => {
      const side = (value: unknown, or: number) => typeof value === 'number' && value >= 100 && value <= 4000 ? value : or;
      return new Picture('application/pdf', await pdfOf(text(body.html, 'html'), { width: side(body.width, 595), height: side(body.height, 842), margin: body.margin === 0 ? 0 : 44 }, signal), false);
    }, 'board');
    route('POST', /^\/flows\/([^/]+)\/files$/, async ({ params: [id], query, request }) => { editing.doc(id); return { file: await files.take(request, query.get('name')) }; }, 'board', true);
    // look: what a model sees of it, for a small picture on the board.
    route('GET', /^\/flows\/([^/]+)\/files\/([a-f0-9]{64})$/, async ({ params: [id, file], query, user, desktop }) => {
      const doc = editing.doc(id);
      const find = (board: FlowDoc) => board.nodes.flatMap(node => node.files ?? []).find(one => one.id === file);
      const known = find(doc) ?? (user.role === 'owner' || desktop ? find(links.shown(doc, denied())) : undefined);
      const name = known?.name ?? query.get('name') ?? '';
      if (user.role === 'editor' && !known) throw new ApiError(404, '파일을 찾을 수 없습니다.');
      const path = query.has('look') ? (await files.read(file, name).catch(() => undefined))?.pictures[0] : files.path(file), bytes = path && await readFile(path).catch(() => undefined);
      if (!bytes) throw new ApiError(404, '파일을 찾을 수 없습니다.');
      const type = query.has('look') ? shownAs(CONTENT_TYPES[extname(path)] ?? 'image/jpeg') : await files.typeOf(file, name);
      return new Picture(type, bytes, type !== 'application/octet-stream');
    });
  }
  route('POST', /^\/runs\/([^/]+)\/cancel$/, ({ params: [id], actor }) => ({ run: runner.cancel(id, actor) }), 'board');
  route('POST', /^\/runs\/([^/]+)\/auto$/, async ({ params: [id], body }) => {
    await runner.startAuto(id, body.agents === undefined ? [...AGENT_NAMES] : agentsFrom(body.agents));
    return { started: true };
  }, 'board');

  /** Who comes in, and how. Everything else asks for the token that this gives. */
  async function signing(request: IncomingMessage, response: ServerResponse, method: string, path: string): Promise<(Door & { account?: Account }) | SignedIn | { url: string; state: string } | { ok: true }> {
    const given = request.headers['x-human-token'], token = typeof given === 'string' ? given : '';
    const from = laboratory || !desktopOrigin(request, tailnet, devOrigin) ? undefined : fromTailnet(request, tailnet) ? 'tailnet' as const : 'here' as const;
    /** While boards are shared, everybody but the owner comes with an invitation. */
    const enters = (account?: Account) => account && (account.owner || !access.locked) ? account : undefined;
    const known = async () => {
      if (from === 'here') return accounts.here();
      // After a restart nobody at this Mac may have asked yet, and the owner may only ever come from another device.
      if (from) { await accounts.glance(); return tailnetPerson(request); }
    };
    if (method === 'GET' && path === '/session') {
      const person = await known(), [{ name, form = 'desktop' }] = machines.list().machines;
      const device = enters(person && accounts.account(person, from!));
      let user: Principal | undefined;
      try { user = access.authenticate(token); } catch { /* Nobody who may see the boards. */ }
      const account = user?.role === 'editor' ? undefined : user?.account ?? (user?.role === 'owner' ? { name: '주인', owner: true } : undefined);
      return { ...(device && { known: device }), google: !laboratory && google.on, invited: access.locked, server: { name, form }, ...(account && { account }) };
    }
    if (method === 'DELETE' && path === '/session') { const session = accounts.signOut(token); confirm?.forget(token === humanToken ? 'token' : session); realtime.signOut(session); return { ok: true }; }
    if (method !== 'POST' || !['/session', '/session/google', '/session/google/finish'].includes(path)) throw new ApiError(404, 'API 주소를 찾을 수 없습니다.');
    if (!from || request.headers['x-anthill-desktop'] !== '1' || request.headers['sec-fetch-site'] !== 'same-origin') throw new ApiError(403, 'Anthill 화면에서 로그인해 주세요.');
    const body = await readBody(request), origin = request.headers.origin!;
    if (path === '/session/google') return google.start(origin, isAppLocale(request.headers['x-anthill-locale']) ? requestLocale() : undefined);
    const invitedOnly = () => new ApiError(403, '공유 중에는 초대 키로 들어와 주세요.');
    if (path === '/session') {
      const person = await known();
      if (!person) throw new ApiError(403, '이 기기의 계정을 확인하지 못했습니다.');
      if (!enters(accounts.account(person, from))) throw invitedOnly();
      return accounts.signIn(person, from);
    }
    const left = new AbortController();
    response.once('close', () => left.abort());
    const person = await google.finish(origin, text(body.code, 'code'), text(body.state, 'state'), left.signal);
    await accounts.look();
    if (from === 'here') accounts.keepOwner(person.email);
    // Through the tailnet the device was already let in, and at this Mac only an account that is meant to come is.
    if (!accounts.owns(person.email) && !(tailnet?.users ? tailnet.users.has(person.email) : from === 'tailnet'))
      throw new ApiError(403, tr(requestLocale(), '{0} 계정은 이 Anthill에 들어올 수 없습니다. 다른 계정으로 로그인해 주세요.', person.email));
    if (!enters(accounts.account(person, 'google'))) throw invitedOnly();
    return accounts.signIn(person, 'google');
  }

  const server = createServer((request, response) => withRequestLanguage(request.headers, async () => {
    try {
      if (!allowed(request)) throw new ApiError(403, '로컬 요청만 허용됩니다.');
      const url = new URL(request.url ?? '/', 'http://127.0.0.1');
      const method = request.method ?? 'GET';
      if (url.pathname !== '/api' && !url.pathname.startsWith('/api/')) {
        await staticFile(webDir, decodeURIComponent(url.pathname), method, response);
        return;
      }
      const path = url.pathname.slice(4).replace(/\/$/, '');
      if (!laboratory && path.startsWith('/machine/')) return await machines.serve(request, response, path, url.searchParams);
      if (path === '/session' || path.startsWith('/session/')) return json(response, 200, await signing(request, response, method, path));
      if (options.lab) {
        const hidden=path==='/lab'?new Set<string>():denied();
        const [group,raw]=path.slice(1).split('/');
        const id=decodeURIComponent(raw??'');
        const restrictedProject=(key:unknown)=>store.setting('projects')?.some(l=>l.path===key&&hidden.has(l.flow_id));
        if((['lab','flows'].includes(group)&&hidden.has(id))||
          (group==='threads'&&hidden.has(store.thread(id)?.flow_id??''))||
          (path==='/projects/rules'&&restrictedProject(url.searchParams.get('path'))))
          throw new ApiError(403,'가상 보드 열람이 제한되었습니다.');
        // Never reach adapters, the project picker, a command runner or a real home in the lab.
        if (method === 'GET' && path === '/models') return json(response,200,{harnesses:{},efforts:[]});
        if (method === 'GET' && path === '/skills') return json(response,200,{skills:[]});
        const read = /^\/(projects(\/rules)?|settings|presence|flows(\/[^/]+(\/(runs|assistant|threads|oplog|lint|links))?)?|lab(\/[^/]+)?)$/;
        const write = /^\/(projects\/connect|flows(\/[^/]+\/(ops|threads))?|threads\/[^/]+\/(messages|claim|proposal|accept|resolve|reject)|lab\/[^/]+)$/;
        if (!(method==='GET' && read.test(path) || method==='POST' && write.test(path)))
          throw new ApiError(400,'개발 샘플에서는 실제 실행과 외부 연결을 지원하지 않습니다.');
      }
      for (const route of routes) {
        if (route.method !== method) continue;
        const match = route.pattern.exec(path);
        if (!match) continue;
        const supplied=request.headers['x-editor-token'] ?? request.headers['x-human-token'];
        const identify=()=>access.authenticate(supplied,request.headers['x-editor-token']!==undefined,isScreen(request));
        // A window of 1.6 waits here for the new version and has no login yet. It is told which one runs, so that it opens again.
        if(path==='/update'&&method==='GET')try{identify();}catch{return json(response,200,{state:'off',version:updates?.read().version,running:0});}
        const desktopRequest=!laboratory && request.headers['x-anthill-desktop']==='1' &&
          request.headers['sec-fetch-site']==='same-origin' && desktopOrigin(request,tailnet,devOrigin);
        const desktopAllowed=()=>desktopRequest && !access.locked && request.headers['x-editor-token']===undefined;
        const requireHuman = () => {
          if(identify().role!=='owner')throw ownerOnly();
        };
        if (route.human === true || (route.human==='board' && !desktopAllowed())) requireHuman();
        if(path==='/lab'&&method==='GET'){
          const tag='"'+labInstance+'-'+requestLocale()+'-'+store.changeStamp()+'"';
          response.setHeader('ETag',tag);
          response.setHeader('Vary','x-human-token, x-anthill-locale');
          if(request.headers['if-none-match']===tag){
            response.writeHead(304,{'Cache-Control':'no-store'});response.end();return;
          }
        }
        const body = !route.raw && (method === 'POST' || method === 'PUT') ? await readBody(request) : {};
        const user=identify();
        if (route.human === true && user.role !== 'owner') throw ownerOnly();
        // A room can become protected while an incoming body is still streaming.
        const desktop=desktopAllowed();
        if(route.human==='board' && !desktop && user.role!=='owner')throw new ApiError(403,'보드 편집이 제한되었습니다.');
        const params=match.slice(1).map(decodeURIComponent);
        access.authorize(user,method,path,params,body,url.searchParams);
        if (typeof route.human === 'function' && route.human(body) && !desktop) requireHuman();
        if (method !== 'GET' && outside({ user, desktop }))
          submarine!.refuseOutside(path.startsWith('/flows/') ? params[0] : path.startsWith('/threads/') ? store.thread(params[0])?.flow_id : undefined);
        if (response.destroyed) return;
        const controller = new AbortController();
        response.once('close', () => controller.abort());
        const success = new Map<string, string>();
        const confirmation: Confirmation = {
          request, signal: controller.signal, session: user.role === 'owner' ? user.session ?? 'token' : '',
          origin: fromTailnet(request, tailnet) ? tailnet?.at : undefined,
          owner: requireHuman, header: (name, value) => success.set(name, value),
        };
        const data = await withSource(user, isScreen(request) || !!request.headers.origin, request.headers['x-anthill-talk'], () => route.handle({
          confirmation, sure: (about, scope) => confirm!.sure(confirmation, about, scope),
          user, desktop, params, actor: access.actor(user,actorFrom(request)), body, request, query: url.searchParams, signal: controller.signal,
        }));
        identify(); // A long poll may predate enabling collaboration or signing out.
        if (response.destroyed) return;
        for (const [name, value] of success) response.setHeader(name, value);
        if (data instanceof Picture) {
          response.writeHead(200, { 'Content-Type': data.type, 'Content-Length': data.bytes.length, 'Cache-Control': 'private, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox", ...(!data.inline && { 'Content-Disposition': 'attachment' }) });
          response.end(data.bytes);
        } else if (data instanceof EventLines) await sendLines(response, data);
        else json(response, 200, data);
        return;
      }
      throw new ApiError(404, 'API 주소를 찾을 수 없습니다.');
    } catch (error) {
      if (response.destroyed) return;
      if (error instanceof ApiError) json(response, error.status, { ...error.details, error: tr(requestLocale(), error.message) });
      else if (error instanceof URIError) json(response, 400, { error: tr(requestLocale(), '주소 인코딩이 올바르지 않습니다.') });
      else {
        console.error('서버 요청 오류');
        json(response, 500, { error: tr(requestLocale(), '서버가 요청을 처리하지 못했습니다.') });
      }
    }
  }));
  realtime.attach(server, editing, store, assistant, allowed,access,id=>!denied().has(id),
    request=>!laboratory && !!request.headers.origin && desktopOrigin(request,tailnet,devOrigin), request=>!laboratory && !!request.headers.origin, id=>submarine?.refuseOutside(id));
  if (!laboratory) machines.attach(server, allowed);
  let closing: Promise<void> | undefined;
  let starting = false;

  function close() {
    closing ??= (async () => {
      brain.close();
      clearInterval(checking);
      voice?.close();
      context?.stop();
      dialogue?.stop();
      speech?.close();
      log.close();
      projects.close();
      confirm?.close();
      machines.close();
      realtime.close();
      const stopped = server.listening ? new Promise<void>((resolve) => server.close(() => resolve())) : Promise.resolve();
      server.closeAllConnections();
      try {
        // Nothing starts any more before what runs is stopped.
        await automations.close();
        await Promise.all([stopped, runner.close(), assistant.close(), discussion.close(), talk?.end(), options.updates?.close()]);
        await push?.close();
      } finally {
        try { store.close(); } finally { lock.close(); }
      }
    })();
    return closing;
  }

  return {
    server,
    humanToken,
    get protectedRooms(){return access.locked;},
    async listen(port = Number(process.env.AFLOW_PORT ?? 4848), host = process.env.AFLOW_HOST ?? '127.0.0.1') {
      if (closing || starting || server.listening) throw new Error('서버를 시작할 수 없습니다.');
      starting = true;
      try {
        const hostname = host === '::1' ? '[::1]' : host;
        if (!loopback.has(hostname)) throw new Error('AFLOW_HOST는 루프백 주소여야 합니다.');
        await new Promise<void>((resolve, reject) => {
          const fail = (error: Error) => reject(error);
          server.once('error', fail);
          server.listen(port, host === '[::1]' ? '::1' : host, () => {
            server.removeListener('error', fail);
            resolve();
          });
        });
        // So that the first screen already knows whose Mac this is.
        if (!laboratory && !isTrial(dataDir)) void accounts.look();
        store.rooms.recover();
        store.talks.keepUsed();
        runner.recover();
        assistant.recover();
        if (!laboratory && !isTrial(dataDir)) { automations.start(); push?.resume(); }
        const address = server.address();
        if (!address || typeof address === 'string') throw new Error('서버 포트를 확인할 수 없습니다.');
        // Only where a model was set up. Nothing waits for it: Apple's words are used until it is ready.
        void speech?.prepare().catch(() => {});
        return `http://${hostname}:${address.port}`;
      } catch (error) {
        await close();
        throw error;
      } finally {
        starting = false;
      }
    },
    close,
    /** So that the first answers already know what this Mac has. */
    warm: () => { void models().catch(() => {}); },
  };
}
