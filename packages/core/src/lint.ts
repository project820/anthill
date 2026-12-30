import { automationMessageText, type AutomationMessage } from './automations.ts';
import {isBrainCanvas} from './types.ts';
import { endpointPorts, executionEdges, isConditional, projectExecution } from './exec.ts';
import { checkRule, ruleMessage } from './rule.ts';
import type { AppLocale } from './locale.ts';
import { tr } from './messages.ts';
import { IMPLICIT_INPUT, IMPLICIT_OUTPUT, type FlowDoc, type FlowEdge, type LinkState, type LintIssue, type LintResult } from './types.ts';

/** Why the board a group quotes is not shown. */
export const LINK_TROUBLE: Record<Exclude<LinkState, 'shown'>, string> = {
  missing: '링크한 보드를 볼 수 없습니다. 지워졌거나 볼 권한이 없습니다.',
  loop: '링크한 보드가 이 보드를 다시 링크합니다.',
  deep: '링크가 너무 여러 겹입니다.',
  large: '링크한 보드가 커서 모두 펼칠 수 없습니다.',
};

const lintSources = {
  empty_model: '모델 ID를 비워 둘 수 없습니다.',
  empty_effort: '추론 강도를 비워 둘 수 없습니다.',
  makes_manual: '글이 아닌 결과를 만드는 단계는 열어 둔 대화에 맡길 수 없습니다. 모델을 고르거나 결과물을 글로 바꾸세요.',
  each_form: '항목마다 따로 하는 단계는 결과 형식을 직접 정하거나 열어 둔 대화에 맡길 수 없습니다. 둘 중 하나를 꺼 주세요.',
  empty_skill: '스킬 이름을 비워 둘 수 없습니다.',
  dangling_edge: '선의 양 끝 노드가 없습니다.',
  group_cycle: '그룹을 자기 자신이나 하위 그룹에 넣을 수 없습니다.',
  unknown_port: '노드에 포트 "{0}"가 없습니다.',
  bad_parent: '배치 트리의 부모 노드가 없습니다.',
  bad_group: '소속 그룹이 없거나 그룹 노드가 아닙니다.',
  bad_gate: '게이트의 종류는 or 또는 and여야 합니다.',
  duplicate_port: '입력 또는 출력에 같은 ID를 가진 포트가 있습니다.',
  port_required: '필수 입력 포트 "{0}"에 들어오는 선이 없습니다.',
  port_when_ignored: '분기·승인 노드가 아닌 곳의 출력 포트 조건은 실행에서 무시됩니다.',
  group_port_open: '그룹 포트 "{0}"의 안쪽과 바깥쪽에 모두 선을 연결해야 합니다.',
  start_count: '시작 노드가 정확히 1개여야 합니다(현재 {0}개).',
  no_end: '끝 노드가 1개 이상 필요합니다.',
  draft_node: '{0}의 종류를 정해야 합니다.',
  note_edges: '설명 노드 {0}에 연결된 선은 실행에서 무시됩니다.',
  start_incoming: '시작 노드로 들어오는 선이 있으면 안 됩니다.',
  end_outgoing: '끝 노드에서 나가는 선이 있으면 안 됩니다.',
  no_incoming: '{0}로 들어오는 선이 없습니다.',
  no_outgoing: '{0}에서 나가는 선이 없습니다.',
  missing_join: '{0}로 선이 {1}개 들어옵니다. 합류 방식(any/all)을 정해야 합니다.',
  empty_answer: '{0}에 적을 내용이 비어 있습니다.',
  task_no_run: '작업 {0}에 실행할 명령이 없습니다.',
  agent_missing: '에이전트 단계 {0}의 담당 에이전트를 정해야 합니다.',
  agent_retired: '{0}의 모델을 다시 골라 주세요. Antigravity는 이제 쓰지 않습니다.',
  when_not_allowed: '조건은 분기·승인 노드에서 나가는 선에만 쓸 수 있습니다.',
  no_outcomes: '분기 {0}의 결과값 목록이 비어 있습니다.',
  bad_rule: '분기 규칙 오류: {0}',
  decision_no_rule: '분기 {0}에 규칙이나 판단할 에이전트가 필요합니다.',
  when_missing: '분기에서 나가는 선마다 조건값이 필요합니다.',
  when_unknown: '조건값 "{0}"이 결과값 목록에 없습니다.',
  outcome_uncovered: '결과 "{0}"로 가는 선이 없습니다. 이 결과가 나오면 실행이 실패합니다.',
  approval_when: '승인 노드에서 나가는 선의 조건은 approved 또는 rejected여야 합니다.',
  approval_no_approved: '승인 {0}에 approved 경로가 없습니다.',
  approval_no_rejected: '승인 {0}에 rejected 경로가 없습니다. 거절하면 실행이 실패로 끝납니다.',
  unreachable: '{0}는 시작에서 닿지 않습니다.',
  dead_end: '{0}에서 끝 노드로 갈 수 없습니다.',
  unbounded_cycle: '되돌아가는 경로({0})에 방문 상한(max_visits)이 없습니다.',
  cycle_max_visits: '{0}의 방문 상한(max_visits)은 1회입니다. 되돌아오면 실행이 중단됩니다.',
  link_missing: LINK_TROUBLE.missing,
  link_loop: LINK_TROUBLE.loop,
  link_deep: LINK_TROUBLE.deep,
  link_large: LINK_TROUBLE.large,
} as const;

type LintCode = keyof typeof lintSources;
type Location = Pick<LintIssue, 'node' | 'edge'>;
type Report = (code: LintCode, at?: Location, ...values: (string | number)[]) => void;

// Keep live lint diagnostics structured without changing the public LintIssue shape.
const liveIssueTexts = new WeakMap<Pick<LintIssue, 'code' | 'message'>, AutomationMessage>();

const escapePattern = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const savedPatterns = new Map(
  (Object.entries(lintSources) as [LintCode, string][])
    .filter(([, source]) => source.includes('{0}'))
    .map(([code, source]) => [
      code,
      new RegExp('^' + source.split(/\{\d+\}/).map(escapePattern).join('([\\s\\S]*)') + '$'),
    ]),
);

/** Return live message data, or recover a known template from older Korean issues. */
export function lintIssueText(issue: Pick<LintIssue, 'code' | 'message'>): AutomationMessage | undefined {
  const live = liveIssueTexts.get(issue);
  if (live) return live;
  if (!Object.hasOwn(lintSources, issue.code)) return;
  const code = issue.code as LintCode, source = lintSources[code], pattern = savedPatterns.get(code);
  if (!pattern) return issue.message === source ? { source } : undefined;
  const match = pattern.exec(issue.message);
  if (!match || match[0] !== issue.message) return;
  return { source, values: code === 'bad_rule' ? [{ source: ruleMessage(match[1], 'ko') }] : match.slice(1) };
}

/** Displays a saved Korean lint issue and preserves any unrecognized strings. */
export function lintMessage<T extends Pick<LintIssue, 'code' | 'message'>>(issue: T, locale: AppLocale): string {
  const text = lintIssueText(issue);
  return text ? automationMessageText(text, (source, ...values) => tr(locale, source, ...values)) : issue.message;
}

function lintStructure(doc: FlowDoc, err: Report, warn: Report) {
  const concept = doc.flow.mode === 'concept';
  const editable=isBrainCanvas(doc);
  const nodes = new Map(doc.nodes.map((node) => [node.id, node]));
  for (const node of doc.nodes) {
    const at = { node: node.id };
    if (node.model !== undefined && !node.model.trim()) err('empty_model', at);
    if (node.effort !== undefined && !node.effort.trim()) err('empty_effort', at);
    if (node.kind === 'agent' && node.makes && node.agent === 'manual') err('makes_manual', at);
    if (node.kind === 'agent' && node.each && (node.agent === 'manual' || node.output_schema && Object.keys(node.output_schema).length)) err('each_form', at);
    if (node.skills?.some((name) => !name.trim())) err('empty_skill', at);
  }
  if (concept) {
    for (const edge of doc.edges) {
      if (!nodes.has(edge.source) || !nodes.has(edge.target)) {
        err('dangling_edge', { edge: edge.id });
      }
    }
  }
  const checkedGroups = new Set<string>();
  for (const node of doc.nodes) {
    if (node.kind !== 'group') continue;
    const chain = new Set<string>();
    let id: string | null | undefined = node.id;
    while (id != null && nodes.get(id)?.kind === 'group' && !checkedGroups.has(id)) {
      if (chain.has(id)) {
        err('group_cycle', { node: id });
        break;
      }
      chain.add(id);
      id = nodes.get(id)?.group;
    }
    for (const group of chain) checkedGroups.add(group);
  }

  type PortFace = 'input' | 'output' | 'innerInput' | 'innerOutput';
  type PortUse = Partial<Record<PortFace, Set<string>>>;
  const portUse = new Map<string, PortUse>();
  for (const edge of executionEdges(doc)) {
    const source = nodes.get(edge.source);
    const target = nodes.get(edge.target);
    if (!source || !target) continue;
    const from = endpointPorts(source, target, 'source',editable?edge.source_inner:undefined);
    const to = endpointPorts(target, source, 'target',editable?edge.target_inner:undefined);
    for (const [node, endpoint, explicit, face] of [
      [source, from, edge.source_port, from.inside ? 'innerInput' : 'output'],
      [target, to, edge.target_port, to.inside ? 'innerOutput' : 'input'],
    ] as const) {
      const id = explicit ?? endpoint.ports?.[0]?.id ?? endpoint.implicit;
      if (endpoint.ports?.length ? !endpoint.ports.some((port) => port.id === id) : id !== endpoint.implicit) {
        err('unknown_port', { node: node.id, edge: edge.id }, id);
        continue;
      }
      const use = portUse.get(node.id) ?? {};
      (use[face] ??= new Set()).add(id);
      portUse.set(node.id, use);
    }
  }

  for (const node of doc.nodes) {
    const at = { node: node.id };
    const use = portUse.get(node.id);
    if (concept && node.parent != null && !nodes.has(node.parent)) {
      err('bad_parent', at);
    }
    if (node.group != null) {
      if (nodes.get(node.group)?.kind !== 'group') err('bad_group', at);
    }
    if (node.link?.state && node.link.state !== 'shown') err(`link_${node.link.state}`, at);
    if (node.kind === 'gate' && node.gate !== undefined && node.gate !== 'or' && node.gate !== 'and') {
      err('bad_gate', at);
    }
    for (const ports of [node.inputs, node.outputs]) {
      if (ports && new Set(ports.map((port) => port.id)).size !== ports.length) {
        err('duplicate_port', at);
      }
    }
    if (!concept) {
      for (const port of node.inputs ?? []) {
        if (port.required && (node.kind !== 'group' || use) && !use?.input?.has(port.id)) {
          err('port_required', at, port.id);
        }
      }
      if (!isConditional(node) && node.outputs?.some((port) => port.when !== undefined)) {
        warn('port_when_ignored', at);
      }
    }
    if (node.kind === 'group' && !editable) {
      for (const [ports, implicit, outside, inside] of [
        [node.inputs, IMPLICIT_INPUT, 'input', 'innerInput'],
        [node.outputs, IMPLICIT_OUTPUT, 'output', 'innerOutput'],
      ] as const) {
        const ids = ports?.length ? ports.map((port) => port.id) : [implicit];
        for (const id of ids) {
          if (Boolean(use?.[outside]?.has(id)) !== Boolean(use?.[inside]?.has(id))) {
            err('group_port_open', at, id);
          }
        }
      }
    }
  }
}

/** 문서 구조를 검사하고 agentic 모드에서는 실행 규칙도 검사한다. */
export function lint(original: FlowDoc, locale?: AppLocale): LintResult {
  const issues: LintIssue[] = [];
  const seen = new Set<string>();
  const add = (level: LintIssue['level']): Report => (code, at = {}, ...values) => {
    const key = JSON.stringify([code, at.node, at.edge]);
    if (seen.has(key)) return;
    seen.add(key);
    const source = lintSources[code];
    const displayValues = code === 'bad_rule' && locale ? [ruleMessage(String(values[0]), locale)] : values;
    const issue = { level, code, message: tr(locale ?? 'ko', source, ...displayValues), ...at };
    const messageValues = code === 'bad_rule' ? [{ source: ruleMessage(String(values[0]), 'ko') }] : values;
    liveIssueTexts.set(issue, { source, ...(messageValues.length && { values: messageValues }) });
    issues.push(issue);
  };
  const err = add('error');
  const warn = add('warning');

  lintStructure(original, err, warn);
  if (original.flow.mode === 'concept') return { ok: !issues.some((issue) => issue.level === 'error'), issues };
  const { doc, origins } = projectExecution(original);
  const annotations = new Set(original.flow.edge_types?.filter(t => !t.exec).map(t => t.id));
  const connected = new Set(original.edges.flatMap(({ source, target, type }) =>
    type && annotations.has(type) ? [] : [source, target]));
  const atEdge = (edge: FlowEdge) => ({ edge: origins.get(edge) ?? edge.id });
  const nodes = new Map(doc.nodes.map((n) => [n.id, n]));
  const outs = new Map<string, FlowEdge[]>();
  const ins = new Map<string, FlowEdge[]>();
  for (const e of doc.edges) {
    if (!nodes.has(e.source) || !nodes.has(e.target)) { err('dangling_edge', atEdge(e)); continue; }
    (outs.get(e.source) ?? outs.set(e.source, []).get(e.source)!).push(e);
    (ins.get(e.target) ?? ins.set(e.target, []).get(e.target)!).push(e);
  }
  const label = (id: string) => `"${nodes.get(id)?.title || id}"`;

  const starts = doc.nodes.filter((n) => n.kind === 'start');
  const ends = doc.nodes.filter((n) => n.kind === 'end');
  if (starts.length !== 1) err('start_count', undefined, starts.length);
  if (ends.length < 1) err('no_end');

  for (const n of doc.nodes) {
    const o = outs.get(n.id) ?? [];
    const i = ins.get(n.id) ?? [];
    const at = { node: n.id };
    if (n.kind === 'draft') err('draft_node', at, label(n.id));
    if (n.kind === 'note') {
      if (connected.has(n.id)) warn('note_edges', at, label(n.id));
      continue;
    }
    if (n.kind === 'start' && i.length) err('start_incoming', at);
    if (n.kind === 'end' && o.length) err('end_outgoing', at);
    if (n.kind !== 'end' && n.kind !== 'start' && i.length === 0) err('no_incoming', at, label(n.id));
    if (n.kind !== 'end' && o.length === 0) err('no_outgoing', at, label(n.id));
    if (i.length >= 2 && n.kind !== 'end' && !n.join) err('missing_join', at, label(n.id), i.length);
    if (n.answer !== undefined && !n.answer.trim() && !n.files?.length && !n.control?.optional) err('empty_answer', at, label(n.id));
    if (n.kind === 'task') {
      if (!n.run?.length) err('task_no_run', at, label(n.id));
    }
    if (n.kind === 'agent' && !n.agent) err('agent_missing', at, label(n.id));
    if (n.agent === 'antigravity' && (n.kind === 'agent' || (n.kind === 'decision' && !n.rule)))
      err('agent_retired', at, label(n.id));
    const conditional = isConditional(n);
    if (!conditional) for (const e of o) if (e.when) err('when_not_allowed', atEdge(e));
    if (n.kind === 'decision') {
      if (!n.outcomes?.length) err('no_outcomes', at, label(n.id));
      if (n.rule) { const r = checkRule(n.rule); if (r) err('bad_rule', at, r); }
      else if (!n.agent) err('decision_no_rule', at, label(n.id));
      for (const e of o) {
        if (!e.when) err('when_missing', atEdge(e));
        else if (n.outcomes?.length && !n.outcomes.includes(e.when)) err('when_unknown', atEdge(e), e.when);
      }
      for (const oc of n.outcomes ?? []) if (!o.some((e) => e.when === oc)) warn('outcome_uncovered', at, oc);
    }
    if (n.kind === 'approval') {
      for (const e of o) if (e.when !== 'approved' && e.when !== 'rejected') err('approval_when', atEdge(e));
      if (!o.some((e) => e.when === 'approved')) err('approval_no_approved', at, label(n.id));
      if (!o.some((e) => e.when === 'rejected')) warn('approval_no_rejected', at, label(n.id));
    }
  }

  // 도달성: 시작에서 닿는지, 끝에 닿을 수 있는지
  const exec = doc.nodes.filter((n) => n.kind !== 'note');
  if (starts.length === 1) {
    const seen = reach([starts[0].id], (id) => (outs.get(id) ?? []).map((e) => e.target));
    for (const n of exec) if (!seen.has(n.id)) err('unreachable', { node: n.id }, label(n.id));
  }
  if (ends.length) {
    const back = reach(ends.map((n) => n.id), (id) => (ins.get(id) ?? []).map((e) => e.source));
    for (const n of exec) if (!back.has(n.id)) err('dead_end', { node: n.id }, label(n.id));
  }

  for (const cycle of cyclicNodes(exec.map((n) => n.id), (id) => (outs.get(id) ?? []).map((e) => e.target))) {
    if (!cycle.some((id) => (nodes.get(id)?.max_visits ?? 0) > 0)) {
      err('unbounded_cycle', { node: cycle[0] }, cycle.map(label).join(' → '));
    }
    for (const id of cycle) {
      if ((nodes.get(id)?.max_visits ?? 1) < 2) {
        warn('cycle_max_visits', { node: id }, label(id));
      }
    }
  }
  return { ok: !issues.some((x) => x.level === 'error'), issues };
}

function reach(from: string[], next: (id: string) => string[]): Set<string> {
  const seen = new Set<string>();
  const st = [...from];
  while (st.length) {
    const x = st.pop()!;
    if (seen.has(x)) continue;
    seen.add(x);
    st.push(...next(x));
  }
  return seen;
}

export function cyclicNodes(ids: string[], next: (id: string) => string[]) {
  return sccs(ids, next).filter(component =>
    component.length > 1 || next(component[0]).includes(component[0]));
}

/** Tarjan 강연결요소 */
function sccs(ids: string[], next: (id: string) => string[]): string[][] {
  const idx = new Map<string, number>(), low = new Map<string, number>(), on = new Set<string>(), st: string[] = [], out: string[][] = [];
  let i = 0;
  const valid = new Set(ids);
  const visit = (v: string) => {
    idx.set(v, i); low.set(v, i); i++; st.push(v); on.add(v);
    for (const w of next(v)) {
      if (!valid.has(w)) continue;
      if (!idx.has(w)) { visit(w); low.set(v, Math.min(low.get(v)!, low.get(w)!)); }
      else if (on.has(w)) low.set(v, Math.min(low.get(v)!, idx.get(w)!));
    }
    if (low.get(v) === idx.get(v)) {
      const comp: string[] = [];
      let w: string;
      do { w = st.pop()!; on.delete(w); comp.push(w); } while (w !== v);
      out.push(comp);
    }
  };
  for (const v of ids) if (!idx.has(v)) visit(v);
  return out;
}
