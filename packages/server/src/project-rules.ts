import { createHash } from 'node:crypto';
import { constants, type Stats } from 'node:fs';
import { lstat, open, realpath, type FileHandle } from 'node:fs/promises';
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { tr } from '@aflow/core';
import { requestLocale } from './language.ts';
import { sessionTime } from './session-titles.ts';

import type { ProjectRules, RulesHarness } from './project-rules.types.ts';

type Rule = ProjectRules['rules'][number];
type EvidenceEvent = ProjectRules['events'][number];
type Observations = Pick<ProjectRules, 'events' | 'notes'>;

const MAX_DOCUMENT = 128 * 1024;
const MAX_RULES = 120;
const MAX_LOG = 8 * 1024 * 1024;
const MAX_LOG_LINE = 1024 * 1024;
const MAX_EVENTS = 120;
const MAX_PENDING = 512;
const READ_ONLY = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;

// Never return a path or exception from a failed open. Match the checked inode
// after opening, and reject redirects through either the file or its ancestors.
async function openLocal(root: string, name: string) {
  const path = resolve(root, name);
  const within = relative(root, path);
  if (!within || within === '..' || within.startsWith('..' + sep) || isAbsolute(within)) return;
  const before = await lstat(path);
  if (!before.isFile() || before.nlink !== 1 || await realpath(path) !== path) return;
  const file = await open(path, READ_ONLY);
  try {
    const stat = await file.stat();
    if (stat.isFile() && stat.nlink === 1 && stat.dev === before.dev && stat.ino === before.ino &&
      await realpath(path) === path) return { file, stat };
  } catch { /* A file may disappear while being opened. */ }
  await file.close().catch(() => {});
}

const readLimit = async (file: FileHandle, size: number, limit: number, start = 0) => {
  const buffer = Buffer.allocUnsafe(Math.min(size, limit));
  let offset = 0;
  while (offset < buffer.length) {
    const { bytesRead } = await file.read(buffer, offset, buffer.length - offset, start+offset);
    if (!bytesRead) break;
    offset += bytesRead;
  }
  return buffer.subarray(0, offset);
};

const commands = [
  'npm run typecheck', 'npm run test', 'npm run lint', 'npm run build', 'npm test',
  'pnpm run typecheck', 'pnpm run test', 'pnpm run lint', 'pnpm run build', 'pnpm test',
  'yarn typecheck', 'yarn test', 'yarn lint', 'yarn build',
  'git status', 'git diff', 'git log', 'node --test', 'tsc', 'pytest',
  'cargo test', 'cargo check', 'cargo fmt', 'cargo clippy', 'go test', 'go vet',
];

function commandName(value: unknown) {
  if (typeof value !== 'string' || value.length > 1024 || /[\r\n]/.test(value)) return;
  // Allow a single simple shell command. Keep recognized names only, even
  // when an argument is public. Shell operators, assignments and expansions
  // make the association ambiguous and suppress the key.
  const command = value.trim().replace(/[ \t]+/g, ' ');
  if (!/^[\w@./-]+(?: [\w@./:=+-]+)*$/.test(command)) return;
  return commands.find(name => command === name || command.startsWith(name + ' '));
}

function exactCommand(value: unknown, name: string) {
  return typeof value === 'string' && value.trim().replace(/[ \t]+/g, ' ') === name;
}

const credentialName = /^(?:[\w.-]*[_-])?(?:api[_-]?key|access[_-]?key(?:[_-]?id)?|token|secret(?:[_-]?key)?|pass|password|passwd|passphrase|pwd|private[_-]?key|credential(?:s)?|authorization(?:[_-]?header)?|auth(?:[_-]?header)?|cookie|database[_-]?url|connection[_-]?string|dsn)$/i;
const credentialField = /(?:^|[^\w.-])([\w.-]+)\s*(?:["'\]]\s*)?[:=·]/g;
const secretValue = /(?:\bBearer\s+[\w.+/=-]{4,}|\b(?:sk[-_](?:proj[-_])?|gh[pousr]_|github_pat_|xox[baprs]-|AKIA)[A-Za-z0-9_-]{8,}|-----BEGIN |\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+\.|\b[a-z][a-z0-9+.-]*:\/\/[^/\s@]+@|(?:비밀번호|비밀키|인증키|패스워드|토큰)\s*[:=·])/i;
const authArgument = /(?:^|[^\w-])--(?:[\w-]+-)?(?:password(?:-stdin)?|passwd|passphrase|api-?key|token|secret|private-key|key-file|identity-file|cert(?:ificate)?|credentials?|authorization(?:-header)?|auth(?:-header)?|cookie(?:-jar)?|user(?:name)?|with-token|oauth2-bearer)(?=$|[^\w-])|\b(?:curl\b[^\r\n]*\s-[ubE]|ssh\b[^\r\n]*\s-i|(?:sshpass|docker\s+login|mysql|mariadb)\b[^\r\n]*\s-[up])/i;

function sensitive(value: string) {
  const plain = value.replace(/[`*]/g, '').replace(/\\([_:-])/g, '$1');
  if (/(?:^|[^\w])(?:[A-Z_][A-Z0-9_]{2,})\s*=/.test(plain)) return true;
  if (/(?:password|passwd|authtoken|accesskey|apikey|privatekey|clientsecret|secretkey|authkey|accesstoken|refreshtoken)(?:["'\]]\s*)?\s*[:=·]/i.test(plain)) return true;
  return secretValue.test(plain) || authArgument.test(plain) ||
    Array.from(plain.matchAll(credentialField)).some(([, name]) => credentialName.test(name)) ||
    (plain.match(/\b(?:[A-Z0-9]+_)+[A-Z][A-Z0-9_]*\b/g) ?? []).some(name => credentialName.test(name));
}

function sensitiveCell(value: string) {
  return sensitive(value) || credentialName.test(value.replace(/[`*]/g, '').trim()) ||
    /^(?:비밀번호|비밀키|인증키|패스워드|토큰)$/.test(value.trim());
}
const privateSection = /(?:사용자 프로필|개인 기록|개인 정보|개인정보|계정 정보|user profile|personal (?:data|details|records)|credentials|비밀값)/i;
const sampleSection = /^(?:usage )?(?:examples?|예시|예제)(?:\s|$)/i;
const condition = /^(?:if\b|when\b|unless\b|only (?:if|when)\b|provided that\b|in (?:production|staging|development)\b)|(?:경우|때에는|일 때|있으면|없으면|실패하면|성공하면|조건)/i;
const operation = /\b(?:must|shall|should|never|always|required|use|run|avoid|prefer|ensure|confirm|check|require|do not|deny|allow|limit|before|after|steps?|workflow|procedure|rules?|policy|validation|verification|build|test|deploy|commit|review|lint|setup)\b|(?:규칙|절차|단계|조건|정책|원칙|순서|실행|사용|확인|검토|검증|금지|허용|승인|필수|제한|배포|테스트|주의|않는다|한다[.!]?$)/i;

function excerpt(value: string, limit: number) {
  if (sensitive(value)) return '';
  return value
    .replace(/!?\[([^\]\n]*)\]\([^\n)]*\)/g, '$1')
    .replace(/(?:https?|wss?|file):\/\/[^\s`<>]+/gi, '[주소 생략]')
    .replace(/(?<![\w/])\/(?:Users|home|private|Volumes|var|tmp)\/[^\s`<>"']+/g, '[경로 생략]')
    .replace(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g, '[이메일 생략]')
    .replace(/\b(?:\+82[- ]?)?0\d{1,2}[- ]\d{3,4}[- ]\d{4}\b/g, '[번호 생략]')
    .replace(/<[^>]*>/g, '')
    .replace(/[\p{Cc}\p{Cf}]/gu, ' ')
    .trim()
    .slice(0, limit);
}

function markdownRules(document: string, source: string, limit: number) {
  const rules: Rule[] = [];
  const headings: { level: number; title: string; hidden: boolean; conditional: boolean }[] = [];
  const parents: { indent: number; conditional: boolean; hidden: boolean }[] = [];
  let fence: { marker: string; shell: boolean; hidden: boolean; continuation: boolean } | undefined;
  let comment = false;
  let frontmatter = false;
  let tableHeaders: string[] = [];
  let tableHidden = false;
  let conditionalList=false;
  let omitted = false;

  function candidate(line: number, raw: string, fallback: Rule['kind'], explicitCommand?: string, ordinal?: number) {
    if (headings.some(heading => heading.hidden) || parents.some(parent => parent.hidden)) return;
    const text = excerpt(raw, 360);
    if (!text) {
      omitted ||= !!raw.trim();
      return;
    }
    const commandKeys = new Set<string>();
    for (const command of [explicitCommand, ...Array.from(raw.matchAll(/`([^`]+)`/g), match => match[1])]) {
      const name = commandName(command);
      if (name && exactCommand(command, name)) commandKeys.add('command:' + name);
    }
    const section = headings.at(-1)?.title;
    const conditional = conditionalList || fallback === 'condition' || headings.some(heading => heading.conditional) || parents.some(parent => parent.conditional);
    const keys = commandKeys.size ? [...commandKeys] : [undefined];
    for (const key of keys) {
      if (rules.length >= limit) {
        omitted = true;
        break;
      }
      rules.push({
        id: source + ':' + line + (keys.length > 1 ? ':' + key : ''),
        source, line, title: section || excerpt(text.replace(/`/g, ''), 72), text,
        kind: conditional ? 'condition' : key || explicitCommand ? 'command' : fallback,
        ...(section ? { section } : {}),
        ...(ordinal !== undefined ? { ordinal } : {}),
        ...(key ? { key } : {}),
      });
    }
  }

  const lines = document.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const indent = lines[i].match(/^[ \t]*/)?.[0].replace(/\t/g, '    ').length ?? 0;
    let raw = lines[i].trim();
    const sensitiveLine = sensitive(raw);
    if (i === 0 && raw === '---') {
      frontmatter = true;
      continue;
    }
    if (frontmatter) {
      if (raw === '---') frontmatter = false;
      continue;
    }
    if (comment) {
      const end = raw.indexOf('-->');
      if (end < 0) continue;
      raw = raw.slice(end + 3).trim();
      comment = false;
    }
    if (!fence && raw.includes('<!--')) {
      const start = raw.indexOf('<!--');
      comment = raw.indexOf('-->', start) < 0;
      raw = raw.slice(0, start).trim();
    }
    const delimiter = /^(`{3,}|~{3,})\s*(.*)$/.exec(raw);
    if (fence) {
      if (delimiter && !delimiter[2] && delimiter[1][0] === fence.marker[0] && delimiter[1].length >= fence.marker.length) {
        fence = undefined;
        continue;
      }
      const command = raw.replace(/^\$ /, '');
      const continued = fence.continuation;
      fence.continuation = /\\$/.test(command);
      if (sensitiveLine) {
        omitted = true;
        continue;
      }
      if (!fence.hidden && fence.shell && command && !continued && !fence.continuation &&
        /^(?:node|npm|pnpm|yarn|git|cargo|go|make|docker|bun|tsc|pytest|python[23]?|uv|rg|ssh|cx|ocx)\s|^(?:tsc|pytest)$/.test(command)) {
        candidate(i + 1, command, 'command', command);
      }
      continue;
    }
    if (raw) while (parents.length && parents[parents.length - 1].indent >= indent) parents.pop();
    if (delimiter) {
      tableHeaders = [];
      const hidden = sensitiveLine;
      omitted ||= hidden;
      fence = { marker: delimiter[1], hidden, continuation: false, shell: /^(?:sh|shell|bash|zsh|console|shell-session)?$/i.test(delimiter[2]) };
      continue;
    }
    const heading = /^(#{1,6})\s+(.+?)\s*#*$/.exec(raw);
    const underline = raw && /^(?:=+|-{2,})$/.test(lines[i + 1]?.trim() ?? '') && !/^[|>-]/.test(raw);
    if (heading || underline) {
      conditionalList=false;
      const level = heading ? heading[1].length : lines[++i].trim().startsWith('=') ? 1 : 2;
      const title = heading ? heading[2] : raw;
      while (headings.length && headings[headings.length - 1].level >= level) headings.pop();
      const clean = sensitiveLine ? '' : excerpt(title, 110);
      if (!clean || privateSection.test(title)) omitted = true;
      headings.push({ level, title: clean, conditional: condition.test(title.replace(/^[`*_]+/, '')),
        hidden: !clean || privateSection.test(title) || sampleSection.test(title) || parents.some(parent => parent.hidden) });
      tableHeaders = [];
      continue;
    }
    const cells = (line: string) => line.replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(cell => cell.trim());
    if (raw.includes('|') && /^\|?\s*:?-{3,}[^\w]*$/.test(lines[i + 1]?.trim() ?? '')) {
      const separators = cells(lines[i + 1].trim());
      if (separators.length > 1 && separators.every(cell => /^:?-{3,}:?$/.test(cell))) {
        tableHeaders = cells(raw);
        tableHidden = sensitiveLine || tableHeaders.some(sensitiveCell);
        omitted ||= tableHidden;
        i++;
        continue;
      }
    }
    if (tableHeaders.length && raw.includes('|')) {
      const row = cells(raw);
      if (tableHidden || sensitiveLine || row.some(sensitiveCell)) {
        omitted = true;
        continue;
      }
      const pairs = row.map((cell, index) => cell && (tableHeaders[index] ? tableHeaders[index] + ' · ' + cell : cell)).filter(Boolean);
      const commandAt = tableHeaders.findIndex(cell => /^(?:commands?|명령(?:어)?)$/i.test(cell));
      candidate(i + 1, pairs.join(' / '), tableHeaders.some(cell => /^(?:condition|조건)$/i.test(cell)) ? 'condition' : 'rule',
        commandAt !== -1 ? row[commandAt]?.replace(/^`|`$/g, '') : undefined);
      continue;
    }
    tableHeaders = [];
    const item = /^(?:(\d{1,9})[.)]\s+|[-+*]\s+)(?:\[[ xX]\]\s+)?(.+)$/.exec(raw);
    const text = item?.[2] ?? raw;
    if (!text || !/[\p{L}\p{N}]/u.test(text)) continue;
    const conditional = condition.test(text.replace(/^[`*_]+/, ''));
    if(!item && !indent)conditionalList=conditional && /[:：]$/.test(text);
    const hidden = sensitiveLine;
    if (item && (conditional || hidden)) parents.push({ indent, conditional, hidden });
    if (hidden) {
      omitted = true;
      continue;
    }
    const inOperations = headings.some(heading => operation.test(heading.title));
    const inlineCommand = /^`([^`]+)`$/.exec(text)?.[1] ?? text;
    const standalone = commandName(inlineCommand);
    if (!item?.[1] && !standalone && !operation.test(text) && !conditional && !(item && inOperations)) continue;
    candidate(i + 1, text, conditional ? 'condition' : item?.[1] ? 'step' : 'rule', standalone ? inlineCommand : undefined,
      item?.[1] === undefined ? undefined : Number(item[1]));
  }
  return { rules, omitted };
}

export async function readProjectRules(project: string, home: string, harness: RulesHarness, configuredHome?: string): Promise<ProjectRules> {
  const locale = requestLocale();
  const note = (source: string, ...values: string[]) => tr(locale, source, ...values);
  const result: ProjectRules = {
    sources: [], rules: [], events: [],
    notes: [note('현재 파일에서 찾은 운영 규칙 후보입니다. 자동 로드 여부, 적용 순서, 세션 당시 판본은 확인하지 않습니다.')],
  };
  const homeRoot = await realpath(home).catch(() => undefined);
  const global = harness === 'codex' ? ['AGENTS.md', 'AGENTS.override.md'] : ['CLAUDE.md'];
  const variable = harness === 'codex' ? 'CODEX_HOME' : 'CLAUDE_CONFIG_DIR';
  const defaultDirectory = harness === 'codex' ? '.codex' : '.claude';
  const custom = configuredHome && isAbsolute(configuredHome);
  const globalRoot = custom ? resolve(configuredHome) : homeRoot;
  if (configuredHome && !custom) result.notes.push(note('{0}의 절대 경로를 확인할 수 없어 기본 위치를 읽습니다.', variable));
  const local = harness === 'codex' ? ['AGENTS.md', 'AGENTS.override.md'] : ['CLAUDE.md', '.claude/CLAUDE.md'];
  const documents = [
    ...global.map(name => custom
      ? { root: globalRoot, scope: 'global' as const, name, id: 'global:' + variable + '/' + name, label: '$' + variable + '/' + name }
      : { root: globalRoot, scope: 'global' as const, name: defaultDirectory + '/' + name,
        id: 'global:' + defaultDirectory + '/' + name, label: '~/' + defaultDirectory + '/' + name }),
    ...[...local, 'PROJECT.md'].map(name => ({ root: project, scope: 'project' as const, name, id: 'project:' + name, label: name })),
  ];
  const missing: string[] = [];
  for (const { root, scope, name, id, label } of documents) {
    if (!root) {
      result.notes.push(note('{0}의 위치를 확인할 수 없습니다.', label));
      continue;
    }
    let opened: Awaited<ReturnType<typeof openLocal>>;
    try {
      opened = await openLocal(root, name);
      if (!opened || opened.stat.size > MAX_DOCUMENT) {
        result.notes.push(note('{0}은(는) 링크, 비정상 파일 또는 읽기 한도로 인해 생략했습니다.', label));
        continue;
      }
      const bytes = await readLimit(opened.file, opened.stat.size, MAX_DOCUMENT);
      const after = await opened.file.stat();
      if (bytes.length !== opened.stat.size || after.size !== opened.stat.size || after.mtimeMs !== opened.stat.mtimeMs ||
        bytes.includes(0) || await realpath(resolve(root, name)) !== resolve(root, name)) {
        result.notes.push(note('{0}의 안정된 텍스트를 확인할 수 없습니다.', label));
        continue;
      }
      const document = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      const version = 'sha256:' + createHash('sha256').update(bytes).digest('hex');
      result.sources.push({ id, label, scope, version });
      const parsed = markdownRules(document, id, MAX_RULES);
      result.rules.push(...parsed.rules);
      if (parsed.omitted) result.notes.push(note('{0}에서 민감하거나 한도를 넘은 후보를 생략했습니다.', label));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') missing.push(label);
      else result.notes.push(note('{0}을(를) 텍스트로 읽을 수 없습니다.', label));
    } finally {
      await opened?.file.close().catch(() => {});
    }
  }
  if (missing.length) result.notes.push(note('{0}에서 후보 파일을 찾지 못했습니다.', missing.join(', ')));
  for (const scope of ['global', 'project'] as const) {
    const sources = new Set(result.sources.filter(source => source.scope === scope).map(source => source.id));
    if (!sources.size) result.notes.push(note(scope === 'global' ? '전역 규칙 문서에서 읽은 소스가 없습니다.' : '프로젝트 규칙 문서에서 읽은 소스가 없습니다.'));
    else if (!result.rules.some(rule => sources.has(rule.source))) result.notes.push(note(scope === 'global' ? '전역 문서에서 표시할 운영 규칙 후보를 찾지 못했습니다.' : '프로젝트 문서에서 표시할 운영 규칙 후보를 찾지 못했습니다.'));
  }
  return result;
}

type MatchProject = (cwd: unknown) => boolean;
type SavedCall = Pick<EvidenceEvent, 'label' | 'callId' | 'key' | 'exact' | 'mentions'>;

// Codex can wrap many tools in one JS request. Do not evaluate the JS, copy
// its strings, or equate a name in the request with an invocation.
function mentionsInWrapper(input:unknown) {
  if(typeof input!=='string'||input.length>64*1024)return [];
  const terms:[RegExp,string][]=[
    [/\bconductor\.py\s+route\b/,'Conductor route'],
    [/\bconductor\.py\s+checkpoint\b/,'Conductor checkpoint'],
    [/\bkp-lint\b/,'kp-lint'],
    [/\btools\.multi_agent_v1__spawn_agent\s*\(/,'하위 작업 위임'],
    [/\btools\.multi_agent_v1__wait_agent\s*\(/,'하위 작업 대기'],
    [/\btools\.mcp__\w+\s*\(/,'MCP'],
    [/\btools\.apply_patch\s*\(/,'패치 편집'],
    [/\bSKILL\.md\b/,'스킬 문서'],
    [/\bnpm (?:run )?test\b/,'npm test'],
    [/\bnpm run build\b/,'npm run build'],
    [/\btools\.exec_command\s*\(/,'셸 명령'],
  ];
  return terms.filter(([re])=>re.test(input)).map(([,label])=>label);
}

function wrapperExit(payload:LogObject) {
  if(!Array.isArray(payload.output)||payload.output.length!==2)return;
  const raw=fields(payload.output[1]).text;
  if(typeof raw!=='string'||raw.length>128*1024)return;
  try {
    const row=fields(JSON.parse(raw));
    if (typeof row.chunk_id==='string' && typeof row.wall_time_seconds==='number' &&
      typeof row.output==='string' && typeof row.exit_code==='number' &&
      Number.isSafeInteger(row.exit_code) && !('session_id' in row)) return row.exit_code;
  } catch { /* Non-command payloads have no exit code. */ }
}
type LogObject = Record<string, unknown>;
type Status = { outcome?: EvidenceEvent['outcome']; field: string; code?: number; conflict?: true };
type CallState = { call: SavedCall; result?: EvidenceEvent; status?: Status; priority?: number };

function fields(value: unknown): LogObject {
  return value && typeof value === 'object' ? value as LogObject : {};
}

const shellTools = new Set(['bash', 'exec', 'exec_command', 'powershell']);
const shellResultTools = new Set(['exec_command', 'write_stdin']);
const starts = new Set(['task_started', 'turn_started']);
const completions = new Set(['task_complete', 'turn_completed']);
const aborts = new Set(['task_aborted', 'turn_aborted']);

function toolStatus(isError: unknown, shell: boolean, codes: [string, unknown][]): Status | undefined {
  const exits = codes.filter((entry): entry is [string, number] => typeof entry[1] === 'number' && Number.isSafeInteger(entry[1]));
  const [field, code] = exits[0] ?? [];
  if (field !== undefined && code !== undefined) {
    if (exits.some(([, other]) => other !== code) || (shell && isError === true && code === 0)) {
      return { field, conflict: true };
    }
    return { field, code, outcome: code === 0 ? 'success' : 'failure' };
  }
  if (isError === true || (isError === false && !shell)) {
    return { outcome: isError ? 'failure' : 'success', field: 'is_error' };
  }
}

function codexOutcome(payload: LogObject, label: string) {
  const nativeShell = shellResultTools.has(label.toLowerCase());
  const shell = nativeShell || shellTools.has(label.toLowerCase());
  const header = nativeShell && typeof payload.output === 'string'
    ? /^Chunk ID: [\da-z-]{1,64}\r?\nWall time: [\d.]+ seconds?\r?\nProcess exited with code (-?\d+)\r?\n(?:Original token count: \d+\r?\n)?(?:Final output|Output):(?:\r?\n|$)/i
      .exec(payload.output.slice(0, 256))
    : undefined;
  return toolStatus(payload.is_error, shell, [['exit_code', payload.exit_code], ['output.exit_code', header ? Number(header[1]) : undefined]]);
}

function claudeOutcome(block: LogObject, label: string, toolUseResult: LogObject) {
  const shell = shellTools.has(label.toLowerCase());
  return toolStatus(block.is_error, shell, shell ? [
    ['exit_code', block.exit_code], ['exitCode', block.exitCode],
    ['toolUseResult.exitCode', toolUseResult.exitCode], ['toolUseResult.exit_code', toolUseResult.exit_code],
  ] : []);
}

function codexInput(value: unknown) {
  if (typeof value !== 'string') return fields(value);
  if (value.length > 32 * 1024) return {};
  try { return fields(JSON.parse(value)); } catch { return {}; }
}

function collectObservations(bytes: Buffer, harness: RulesHarness, matches: MatchProject, sessionFile: string, offset: number): Observations {
  const events: EvidenceEvent[] = [];
  const notes: string[] = [];
  const calls = new Map<string, CallState>();
  let owner = false;
  let pendingStart: { at: string; evidence: EvidenceEvent['evidence'] } | undefined;
  let limited = offset > 0;
  let gaps = false;
  let conflictingResults = false;

  function add(event: EvidenceEvent) {
    if (events.length === MAX_EVENTS) {
      events.shift();
      limited = true;
    }
    events.push(event);
  }

  function call(
    name: unknown, id: unknown, input: unknown, at: string, evidence: EvidenceEvent['evidence'], index: number,
  ) {
    if (typeof name !== 'string' || !/^[A-Za-z_][A-Za-z0-9_.-]{0,127}$/.test(name) || sensitive(name)) {
      gaps = true;
      return;
    }
    const args = shellTools.has(name.toLowerCase()) ? codexInput(input) : {};
    if (args.workdir !== undefined && !matches(args.workdir)) {
      if (typeof id === 'string') calls.delete(id);
      return;
    }
    const command = args.cmd ?? args.command;
    const matchedCommand = commandName(command);
    const mentions=name==='exec'&&evidence.record==='response_item.custom_tool_call'?mentionsInWrapper(input):[];
    const saved: SavedCall = {
      label: name,
      ...(mentions.length?{mentions}:{}),
      callId: 'call:' + (evidence.byteOffset??evidence.line) + ':' + index,
      ...(matchedCommand ? { key: 'command:' + matchedCommand } : {}),
      ...(matchedCommand && exactCommand(command, matchedCommand) ? { exact: true } : {}),
    };
    if (typeof id === 'string' && id.length > 0 && id.length <= 256) {
      if (calls.size >= MAX_PENDING && !calls.has(id)) {
        const oldest = calls.keys().next().value;
        if (oldest !== undefined) calls.delete(oldest);
        limited = true;
      }
      calls.set(id, { call: saved });
    }
    add({ ...saved, at, kind: 'call', evidence });
  }

  function toolResult(
    id: unknown, at: string, evidence: EvidenceEvent['evidence'],
    statusFor: (call: SavedCall) => Status | undefined, final = false, reportedExit?:number,
  ) {
    if (typeof id !== 'string') return;
    const state = calls.get(id);
    if (!state) return;
    const shell = shellTools.has(state.call.label.toLowerCase()) || shellResultTools.has(state.call.label.toLowerCase());
    if (!shell) calls.delete(id);
    const observed = statusFor(state.call);
    const previous = state.status;
    if (previous?.conflict) return;
    const conflict = observed?.conflict || (previous?.code !== undefined && observed?.code !== undefined && previous.code !== observed.code) ||
      (previous?.outcome !== undefined && observed?.outcome !== undefined && previous.outcome !== observed.outcome);
    const priority = observed?.code !== undefined ? (final ? 3 : 2) : observed ? 1 : 0;
    if (!conflict && state.result && priority <= (state.priority ?? 0)) return;
    const status: Status | undefined = conflict ? { field: observed?.field ?? '', conflict: true } : observed;
    conflictingResults ||= !!conflict;
    const result: EvidenceEvent = {
      ...state.call, at, kind: 'result',
      ...(reportedExit!==undefined&&state.call.label==='exec'?{reportedExit}:{}),
      ...(status?.outcome ? { outcome: status.outcome } : {}),
      evidence: status ? { ...evidence, record: evidence.record + '.' + status.field } : evidence,
    };
    const previousIndex = state.result ? events.indexOf(state.result) : -1;
    if (previousIndex >= 0) events.splice(previousIndex, 1);
    state.result = result;
    state.status = status;
    state.priority = priority;
    add(result);
  }

  // For long sessions start unowned. Only a new explicit cwd can establish
  // project ownership. Never label a tail-relative line as a file line.
  const first = offset ? bytes.indexOf(10) + 1 : 0;
  if (offset) notes.push('최근 8 MiB만 읽었습니다. 앞선 활동과 폴더를 확인하지 못한 구간은 제외합니다.');
  for (let start = first, line = 1; start < bytes.length; line++) {
    const location = offset ? { line, byteOffset:offset+start } : { line };
    const end = bytes.indexOf(10, start);
    if (end < 0) {
      gaps = true;
      break;
    }
    const raw = bytes.subarray(start, end);
    start = end + 1;
    if (!raw.length) continue;
    let entry: LogObject;
    try {
      if (raw.length > MAX_LOG_LINE) throw new Error();
      entry = fields(JSON.parse(raw.toString('utf8')));
    } catch {
      gaps = true;
      owner = false;
      pendingStart = undefined;
      calls.clear();
      continue;
    }
    const at = sessionTime(entry.timestamp);
    if (harness === 'codex') {
      const payload = fields(entry.payload);
      const type = typeof payload.type === 'string' ? payload.type : '';
      if (entry.type === 'session_meta' || entry.type === 'turn_context') {
        const next = matches(payload.cwd);
        if (!next || owner !== next) calls.clear();
        owner = next;
        if (owner && pendingStart) add({ ...pendingStart, kind: 'start', label: '턴 시작' });
        pendingStart = undefined;
        continue;
      }
      if (entry.type === 'event_msg' && starts.has(type)) {
        // A new turn may belong to a different project. Wait for its context.
        calls.clear();
        owner = false;
        pendingStart = at ? { at, evidence: { ...location, record: 'event_msg.' + type } } : undefined;
        continue;
      }
      if (pendingStart && (entry.type === 'response_item' ||
        (entry.type === 'event_msg' && (completions.has(type) || aborts.has(type))))) gaps = true;
      if (!at) continue;
      if (entry.type === 'event_msg' && type === 'exec_command_end') {
        const state = typeof payload.call_id === 'string' ? calls.get(payload.call_id) : undefined;
        if (state && shellResultTools.has(state.call.label.toLowerCase())) {
          toolResult(payload.call_id, at, { ...location, record: 'event_msg.exec_command_end' }, ({ label }) => codexOutcome(payload, label), true);
        }
        continue;
      }
      if (!owner) continue;
      if (entry.type === 'event_msg' && (completions.has(type) || aborts.has(type))) {
        const aborted = aborts.has(type);
        add({ at, kind: aborted ? 'abort' : 'complete', label: aborted ? '턴 중단' : '턴 종료', evidence: { ...location, record: 'event_msg.' + type } });
        if (aborted) calls.clear();
        owner = false;
      } else if (entry.type === 'response_item') {
        const evidence = { ...location, record: 'response_item.' + type };
        if (type === 'function_call' || type === 'custom_tool_call') {
          call(payload.name, payload.call_id, type==='custom_tool_call'?payload.input??payload.arguments:payload.arguments, at, evidence, 0);
        } else if (type === 'web_search_call') {
          call('web_search', payload.id, undefined, at, evidence, 0);
        } else if (type === 'function_call_output' || type === 'custom_tool_call_output') {
          toolResult(payload.call_id, at, evidence, ({ label }) => codexOutcome(payload, label),false,
            type==='custom_tool_call_output'?wrapperExit(payload):undefined);
        }
      }
      continue;
    }

    if (!at || (entry.type !== 'user' && entry.type !== 'assistant')) continue;
    const message = fields(entry.message);
    const content = Array.isArray(message.content) ? message.content : [];
    if (entry.sessionId !== undefined && entry.sessionId !== sessionFile) continue;
    if (!matches(entry.cwd)) {
      for (const block of content.map(fields)) {
        if (block.type === 'tool_use' && typeof block.id === 'string') calls.delete(block.id);
        if (block.type === 'tool_result' && typeof block.tool_use_id === 'string' && calls.delete(block.tool_use_id)) {
          gaps ||= entry.cwd === undefined;
        }
      }
      continue;
    }
    const resultBlocks = entry.type === 'user' ? content.filter(block => fields(block).type === 'tool_result').length : 0;
    const toolUseResult = resultBlocks === 1 ? fields(entry.toolUseResult) : {};
    for (const [index, rawBlock] of content.entries()) {
      const block = fields(rawBlock);
      if (entry.type === 'assistant' && block.type === 'tool_use') {
        call(block.name, block.id, block.input, at, { ...location, record: 'assistant.tool_use' }, index);
      } else if (entry.type === 'user' && block.type === 'tool_result') {
        toolResult(block.tool_use_id, at, { ...location, record: 'user.tool_result' }, ({ label }) => claudeOutcome(block, label, toolUseResult));
      }
    }
    if (entry.type === 'assistant' && (message.stop_reason === 'end_turn' || message.stop_reason === 'stop_sequence')) {
      add({ at, kind: 'complete', label: '턴 종료', evidence: { ...location, record: 'assistant.stop_reason.' + message.stop_reason } });
    }
  }
  if (limited) notes.push('세션 로그의 읽기 또는 관측 수 한도에 도달했습니다. 표시된 관측은 일부입니다.');
  if (gaps || pendingStart) notes.push('일부 세션 로그의 형식이나 작업 폴더를 확인하지 못했습니다.');
  if (conflictingResults) notes.push('종료 근거가 상충한 결과의 성공·실패는 확인하지 못했습니다.');
  const outcomes = new Set(events.filter(event => event.outcome).map(event => event.callId));
  if (events.some(event => event.kind === 'call' && !outcomes.has(event.callId))) {
    notes.push('일부 도구 호출에 성공·실패를 확인할 결과 근거가 없습니다.');
  }
  if (!events.length) notes.push('선택한 프로젝트의 세션에서 표시할 관측을 찾지 못했습니다.');
  return { events, notes };
}

export async function readSessionObservations(
  root: string, path: string, harness: RulesHarness, ownsFile: (stat: Stats) => boolean, matches: MatchProject,
): Promise<Observations> {
  let opened: Awaited<ReturnType<typeof openLocal>>;
  try {
    const name = relative(root, path);
    // The folder that holds the logs may itself be reached by a link. The logs in it may not.
    const canonical = resolve(await realpath(dirname(root)), basename(root));
    opened = await openLocal(canonical, name);
    if (opened && ownsFile(opened.stat)) {
      const start = Math.max(0, opened.stat.size-MAX_LOG);
      const bytes = await readLimit(opened.file, opened.stat.size, MAX_LOG, start);
      const after = await opened.file.stat();
      if (after.size >= opened.stat.size && bytes.length === Math.min(opened.stat.size, MAX_LOG)) {
        return collectObservations(bytes, harness, matches, basename(path, '.jsonl'), start);
      }
    }
  } catch { /* Missing and unstable logs are both unavailable observations. */ }
  finally { await opened?.file.close().catch(() => {}); }
  return { events: [], notes: ['선택한 활동과 일치하는 세션 로그를 안전하게 읽을 수 없습니다.'] };
}
