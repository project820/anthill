import { createHash } from 'node:crypto';
import { basename } from 'node:path';
import { executableDoc, type AppLocale, type AutomationGate, type AutomationMessage, type AutomationNext, type CommandArgs, type CommandIdentity, type FlowDoc, type FlowEdge, type FlowNode } from '@aflow/core';
import { codeVaries, commandHash, goneFolder, inspectCommand, isFolder, resolveExecutable } from './commands.ts';
import { errorMessage } from './errors.ts';

/*
 * What a person allows beforehand is a step as it stands: the command with its blanks, the program and the script behind it,
 * the folder it works in. For an approval it is everything that comes after a yes, up to the next one.
 * Its digest is made anew when the step is reached. Whatever has changed since asks again.
 */
/** of: the digest of each part, so what is another since can be named. */
export interface Allowed { hash: string; of: Record<string, string> }

const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const blank = /\{\{\s*([^}]*?)\s*\}\}/g;
const hasBlank = (arg: string) => arg.includes('{{');

function whole(parts: [string, unknown][]): Allowed {
  const of = Object.fromEntries(parts.map(([name, value]): [string, string] => [name, digest(value)]).sort(([a], [b]) => a < b ? -1 : 1));
  return { hash: digest(of), of };
}
function changedIn(was: Allowed, now: Allowed, describe: (part: string) => string | AutomationMessage) {
  const labels = new Map<string, AutomationMessage | undefined>();
  for (const part of Object.keys({ ...was.of, ...now.of })) {
    if (was.of[part] === now.of[part]) continue;
    const label = describe(part), name = typeof label === 'string' ? label : label.source;
    if (!labels.has(name)) labels.set(name, typeof label === 'string' ? undefined : label);
  }
  const changedText = Object.fromEntries([...labels.values()].flatMap((label, i) => label ? [[i, label]] : []));
  return { changed: [...labels.keys()], ...(Object.keys(changedText).length && { changedText }) };
}

const LOCALE = '#언어';
const localePart = (locale: AppLocale | undefined): [string, unknown][] => locale ? [[LOCALE, locale]] : [];

const commandAllowed = (node: FlowNode, cwd: string, { cwd_realpath, executable, files }: CommandIdentity, locale?: AppLocale) =>
  whole([['명령', [node.run, node.effects ?? null]], ['작업 폴더', [cwd, cwd_realpath]], ['프로그램 파일', executable], ['스크립트 파일', files], ...localePart(locale)]);

/** Commands whose arguments or route to execution can change with the output language. */
function languageScopedCommands(doc: FlowDoc): Set<string> {
  const external = doc.nodes.filter(node => node.kind === 'task' && node.effects === 'external');
  if (!external.length) return new Set();
  const output = new Set<string>(), outcome = new Set<string>();
  const readers = doc.nodes.flatMap(node => {
    if (node.agent && node.agent !== 'manual' && (node.kind === 'agent' || node.kind === 'decision' && !node.rule)) {
      output.add(node.id);
      if (node.kind === 'decision') outcome.add(node.id);
    }
    if (node.kind === 'task') {
      const paths = (node.run ?? []).flatMap(arg => [...arg.matchAll(/\{\{\s*([A-Za-z_][\w.-]*)\s*\}\}/g)].map(([, path]) => path));
      return paths.length ? [{ id: node.id, into: output, paths }] : [];
    }
    const path = node.kind === 'decision' ? node.rule?.match(/^\s*([A-Za-z_][\w.-]*)/)?.[1] : undefined;
    return path ? [{ id: node.id, into: outcome, paths: [path] }] : [];
  });
  const affected = (path: string) => {
    const [root, id, field] = path.split('.');
    if (root !== 'steps') return false;
    if (id === undefined) return output.size > 0 || outcome.size > 0;
    return (field === undefined || field === 'output') && output.has(id) ||
      (field === undefined || field === 'outcome') && outcome.has(id);
  };
  // A command can transform an affected value, and a rule can route by the result.
  // Iterate to cover references across parallel branches and loop visits.
  let changed: boolean;
  do {
    changed = false;
    for (const { id, into, paths } of readers) {
      if (into.has(id) || !paths.some(affected)) continue;
      into.add(id);
      changed = true;
    }
  } while (changed);

  const scoped = new Set(external.filter(({ id }) => output.has(id)).map(({ id }) => id));
  const outgoing = new Map<string, FlowEdge[]>();
  for (const edge of doc.edges) {
    const edges = outgoing.get(edge.source) ?? [];
    edges.push(edge);
    outgoing.set(edge.source, edges);
  }
  for (const decision of doc.nodes) {
    if (decision.kind !== 'decision' || !outcome.has(decision.id)) continue;
    const edges = outgoing.get(decision.id) ?? [];
    const choices = new Set([...(decision.outcomes ?? []), ...edges.map(edge => edge.when)]);
    if (choices.size < 2) continue;
    const reachable = [...choices].map(choice => {
      const seen = new Set([decision.id]);
      for (const edge of edges) if (edge.when === choice) seen.add(edge.target);
      for (const id of seen) {
        if (id !== decision.id) for (const edge of outgoing.get(id) ?? []) seen.add(edge.target);
      }
      return seen;
    });
    for (const { id } of external) {
      if (reachable.some(path => path.has(id)) && reachable.some(path => !path.has(id))) scoped.add(id);
    }
  }
  return scoped;
}

/** What a step does, apart from how it looks, which model does it and how often it is tried. */
const deed = ({ id, kind, title, body, agent, run, effects, tools_allow, tools_deny, skills, gate, rule, outcomes, join, inputs, outputs, output_schema, makes, each, control, files, answer, max_visits }: FlowNode) =>
  [id, kind, title, body, agent, run, effects, tools_allow, tools_deny, skills, gate, rule, outcomes, join, inputs, outputs, output_schema, makes, each, control, files?.map((file) => [file.id, file.name]), answer, max_visits].map((value) => value ?? null);

/** The step, everything that comes after a yes to it up to the next approval, in the order it comes, and every line that leads there. */
function after(doc: FlowDoc, node: FlowNode) {
  const nodes = new Map(doc.nodes.map((one) => [one.id, one])), met = new Set<string>(), order: string[] = [];
  const goes = ({ source, when }: FlowEdge) => source === node.id ? when !== 'rejected' : nodes.get(source)?.kind !== 'approval';
  const follow = (id: string) => {
    met.add(id);
    for (const { target } of doc.edges.filter((edge) => edge.source === id && goes(edge)).reverse()) if (!met.has(target)) follow(target);
    order.unshift(id);
  };
  follow(node.id);
  // What only a no leads to never happens. Any other line from elsewhere brings in something that was not there when it was allowed.
  const into = new Set(doc.edges.map(({ target }) => target)), lives = new Set(doc.nodes.filter(({ id, kind }) => kind === 'start' || !into.has(id)).map(({ id }) => id));
  for (const id of lives) for (const { source, target, when } of doc.edges) if (source === id && (id !== node.id || when !== 'rejected')) lives.add(target);
  const lines = doc.edges.filter((edge) => met.has(edge.source) && goes(edge) || met.has(edge.target) && edge.target !== node.id && edge.source !== node.id && lives.has(edge.source));
  return { order, lines, nodes };
}

const titled = (node: FlowNode) => node.title.trim() || '이름 없는 단계';
const words = (run: string[]) => run.map((arg) => /[\s"'\\]/.test(arg) || !arg ? JSON.stringify(arg) : arg).join(' ');

const LINES = '#선', SHOWN = '#보기', BOARD = '#보드';
function approvalAllowed({ order, lines, nodes }: ReturnType<typeof after>, doc: FlowDoc, node: FlowNode, cwd: string, locale?: AppLocale): Allowed {
  return whole([...order.map((id): [string, unknown] => [id, deed(nodes.get(id)!)]), [LINES, lines.map(({ source, target, when }) => JSON.stringify([source, target, when ?? null])).sort()],
    [SHOWN, node.show ?? []], [BOARD, [cwd, doc.flow.goal ?? null]], ...localePart(locale)]);
}

/** What goes on by itself after a yes, the way it is shown before somebody says it. */
const named = (node: FlowNode) => node.kind === 'end' ? { source: '끝' } : node.title.trim() || { source: '이름 없는 단계' };

function next(doc: FlowDoc, node: FlowNode): AutomationNext[] {
  const { order, lines, nodes } = after(doc, node), name = (id: string) => titled(nodes.get(id)!);
  return order.map((id) => nodes.get(id)!).filter((one) => one !== node && ['agent', 'task', 'decision', 'gate', 'note'].includes(one.kind)).map((one, i, all) => {
    const { kind, agent, each, tools_allow, tools_deny, skills, files } = one, from = [...new Set(lines.filter(({ target }) => target === one.id).map(({ source }) => source))], into = from.length;
    const paths = kind === 'decision' ? doc.edges.flatMap(({ source, target, when }) => {
      if (source !== one.id || !when) return [];
      const label = named(nodes.get(target)!);
      return [typeof label === 'string' ? { when, title: label } : { when, title: label.source, titleText: label }];
    }) : [];
    const unnamedFrom = from.flatMap((id, i) => nodes.get(id)!.title.trim() ? [] : [i]);
    return {
      title: titled(one), ...(!one.title.trim() && { unnamed: true }), kind, external: one.effects === 'external', text: kind === 'task' ? words(one.run ?? []) : one.rule || [one.body.trim(), one.answer?.trim()].filter(Boolean).join('\n'),
      ...(agent && kind !== 'task' && { agent }), ...(each && { each }), ...(into > 1 && { all: kind === 'gate' ? one.gate === 'and' : one.join === 'all' }),
      ...(tools_allow?.length && { tools_allow }), ...(tools_deny?.length && { tools_deny }), ...(skills?.length && { skills }), ...(files?.length && { files: files.map((file) => file.name) }), ...(paths.length && { paths }),
      ...((into > 1 || from[0] !== (all[i - 1] ?? node).id) && { from: from.map(name), ...(unnamedFrom.length && { unnamedFrom }) }),
    };
  });
}

/** Whether this step was allowed just as it is now. command: what is about to run, as it was looked at. */
export function allowedNow(snapshot: FlowDoc, node: FlowNode, cwd: string, hash: string, command?: CommandArgs, locale: AppLocale = 'ko'): boolean {
  if (node.kind === 'approval') {
    const doc = executableDoc(snapshot), downstream = after(doc, node), scoped = languageScopedCommands(doc);
    return hash === approvalAllowed(downstream, doc, node, cwd, downstream.order.some(id => scoped.has(id)) ? locale : undefined).hash;
  }
  if (node.kind !== 'task' || !command || refusal(node, command)) return false;
  const scopeLocale = node.effects === 'external' && languageScopedCommands(executableDoc(snapshot)).has(node.id) ? locale : undefined;
  return hash === commandAllowed(node, cwd, command.identity, scopeLocale).hash;
}

/** Words from a run may fill in what a command works on. They may not become what is run. */
function refusal(node: FlowNode, { argv, identity }: CommandArgs): string | undefined {
  if (codeVaries(argv, (at) => hasBlank(node.run?.[at] ?? ''), identity))
    return '실행할 내용 자체가 매번 달라지는 명령이라 미리 허용할 수 없습니다.';
  if (node.run?.some((arg) => /^(?:-|--[^=]*)\{\{/.test(arg))) return '명령의 옵션 자체가 매번 달라져 미리 허용할 수 없습니다.';
  // What fills a blank is something to work on. Written like a switch it would tell the program to do something else, and like @name to send a file of that name.
  const file = basename(identity.executable.realpath) === 'curl' ? /(?:^|=)[@<]/ : /(?:^|=)@/;
  if (node.run?.some((arg, at) => at > 0 && (arg.startsWith('{{') && /^--?[a-z]/i.test(argv[at] ?? '') || /(?:^|=)\{\{/.test(arg) && file.test(argv[at] ?? ''))))
    return '채워 넣은 값이 명령의 옵션이나 파일을 가리키는 말처럼 시작합니다.';
}

/** The steps of a board that stop for a person, in the order they are drawn. */
export function gatesOf(snapshot: FlowDoc, cwd: string, allowed: Record<string, Allowed>, always: (nodeId: string, hash: string) => boolean, locale: AppLocale = 'ko'): (AutomationGate & { of?: Allowed['of'] })[] {
  const doc = executableDoc(snapshot), scoped = languageScopedCommands(doc);
  const stands = (was: Allowed | undefined, now: Allowed, name: (part: string) => string | AutomationMessage) =>
    !was ? { ...now, state: 'ask' as const } : was.hash === now.hash ? { ...now, state: 'allowed' as const } : { ...now, state: 'changed' as const, ...changedIn(was, now, name) };
  return doc.nodes.flatMap((node): ReturnType<typeof gatesOf> => {
    const base = { node_id: node.id, title: titled(node), ...(!node.title.trim() && { unnamed: true }), external: node.effects === 'external', varies: [] };
    if (node.kind === 'agent' && node.agent === 'manual') return [{ ...base, kind: 'manual', state: 'never', about: node.body.trim(), problem: '사람이 직접 하는 단계입니다. 자동으로 실행해도 여기에서 기다립니다.' }];
    const was = allowed[node.id];
    if (node.kind === 'approval') {
      const downstream = after(doc, node), scopeLocale = downstream.order.some(id => scoped.has(id)) ? locale : undefined;
      const name = (part: string) => {
        const one = doc.nodes.find(({ id }) => id === part);
        return part === LOCALE ? { source: '결과물 언어' } : part === LINES ? { source: '단계를 잇는 선' } : part === SHOWN ? { source: '승인할 때 보여 줄 값' } :
          part === BOARD ? { source: '보드의 목표나 작업 폴더' } : one ? named(one) : { source: '지금은 이어지지 않는 단계' };
      };
      return [{ ...base, kind: 'approval', then: next(doc, node), about: node.body.trim(), ...(node.show?.length && { show: node.show }), ...(scopeLocale && { scopeLocale }), ...stands(was, approvalAllowed(downstream, doc, node, cwd, scopeLocale), name) }];
    }
    if (node.kind !== 'task') return [];
    const scopeLocale = scoped.has(node.id) ? locale : undefined;
    const run = node.run ?? [], gate = { ...base, kind: 'command' as const, about: words(run), ...(scopeLocale && { scopeLocale }),
      varies: [...new Set(run.flatMap((arg) => [...arg.matchAll(blank)].map(([, path]) => path)))] };
    try {
      if (!run[0] || hasBlank(run[0])) throw new Error('실행할 프로그램이 정해져 있지 않아 미리 허용할 수 없습니다.');
      if (!isFolder(cwd)) throw new Error(goneFolder(cwd));
      const command = inspectCommand({ argv: [resolveExecutable(run[0], cwd), ...run.slice(1)], cwd }), problem = refusal(node, command);
      if (problem) throw new Error(problem);
      const now = commandAllowed(node, cwd, command.identity, scopeLocale), { cwd_realpath, executable, files } = command.identity;
      return [{ ...gate, ...stands(was, now, (part) => ({ source: part === LOCALE ? '결과물 언어' : part })), cwd: cwd_realpath, files: [...new Set([executable, ...files].map(({ realpath }) => realpath))], ...(!gate.external && !gate.varies.length && always(node.id, commandHash(command)) && { state: 'always' as const }) }];
    } catch (error) { return [{ ...gate, state: was ? 'changed' : 'ask', problem: errorMessage(error) }]; }
  });
}
