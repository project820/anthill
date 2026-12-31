import { currentTalk, talkName } from './talk.ts';
import { codex, setFollow } from './follow.ts';
import { api, editorKey, localizeLint, mcpText, projectOnDisk } from './client.ts';
import { boundFlow, connectBoard, leave, retire } from './board.ts';
export let boardName = 'Agent';
let projectPath:string|undefined;
let automaticBoard:string|undefined;
const explicit = new Map<string,string>();
const following = new Map<string,string>();
function moved(flow:string) {
  const talk = talkName(), previous = following.get(talk);
  if (previous && previous !== flow) retire(previous);
  following.set(talk,flow);
  explicit.set(talk,flow);
}
const revisionKey = (id:string) => talkName()+'/'+id;
const seenRevisions = new Map<string, number>();
type LinkVersions = Record<string, { rev: number; version: number } | null>;
const seenLinkVersions = new Map<string, LinkVersions>();
function rememberRevision(id: string, rev: number) {
  seenRevisions.set(revisionKey(id), Math.max(rev, seenRevisions.get(revisionKey(id)) ?? rev));
}
// The server only lists the board attached to this credential. Never send
// project paths to resolve an editor's selection.
async function editorFlow(signal?:AbortSignal):Promise<string>{
  const {flows}=await api('GET','/api/flows',undefined,signal);
  if(flows.length!==1||!flows[0].id)throw new Error(mcpText('초대 키에 연결된 보드를 확인하세요.'));
  return flows[0].id;
}
export async function autoConnect(path:string) {
  if(editorKey){
    const id=await editorFlow(AbortSignal.timeout(2500));
    await connectBoard(id,boardName);
    automaticBoard=id;
    return;
  }
  projectPath=await projectOnDisk(path);
  const {flow_id}=await api('POST','/api/project-board',{cwd:projectPath},AbortSignal.timeout(2500));
  if (!flow_id) return;
  automaticBoard=flow_id;
  await connectBoard(flow_id,boardName);
}
function quickArgs(args:Record<string,unknown>){
  if (args.flow_id) return args;
  const flow_id=explicit.get(talkName()) ?? boundFlow() ?? automaticBoard;
  return {...args,flow_id,project:(!flow_id || flow_id===automaticBoard) ? projectPath : undefined};
}
export function identifyBoard(name: string) {
  boardName = /claude/i.test(name) ? 'Claude' : /codex/i.test(name) ? 'Codex' : /grok/i.test(name) ? 'Grok' : 'Agent';
}
import {
  FLOW_MODES, THEMES, type AssistantMessage, type FlowDoc, type FlowNode, type LintResult,
  type RunDetail, type StepStatus, type Thread,
} from '@aflow/core';

type Z = typeof import('zod').z;
export interface ToolDef {
  name: string;
  title: string;
  /** Distinguishes the tool's action from a status that has the same Korean label. */
  titleSource?: string;
  description: string;
  help?: readonly string[];
  input: (z: Z) => Record<string, any>;
  run: (args: any, signal?: AbortSignal) => Promise<unknown>;
}

/** 에이전트가 읽기 쉬운 압축 표현. 좌표·색은 뺀다. */
export function compactDoc(doc: FlowDoc) {
  const policy = (n: FlowNode) => Object.fromEntries(Object.entries(n).filter(([k, v]) =>
    !['x', 'y', 'pinned', 'fixed', 'room', 'color', 'order', 'id', 'title', 'kind', 'body', 'parent'].includes(k) && v !== undefined));
  const { id, title, rev, mode = 'agentic', arrange = 'auto', layout, edge_types, brainstorm } = doc.flow;
  return {
    flow: { id, title, rev, mode, arrange, layout, ...(brainstorm !== undefined && { brainstorm }), ...(edge_types && { edge_types: edge_types.map(({ id, name, exec }) => ({ id, name, exec })) }) },
    nodes: doc.nodes.map((n) => ({ id: n.id, kind: n.kind, title: n.title, ...(n.body ? { body: n.body } : {}), parent: n.parent, order: n.order, ...policy(n) })),
    edges: doc.edges.map(({ id, source, target, source_port, target_port, type, description, when, label, relation, source_inner, target_inner }) => ({
      id, from: source, to: target, source_port, target_port, type, description, when, label,
      ...(relation !== undefined && { relation }), ...(source_inner !== undefined && { source_inner }),
      ...(target_inner !== undefined && { target_inner }),
    })),
  };
}

function withProposalChecks<T extends AssistantMessage | Thread>(item: T): T {
  return !item.proposal ? item : { ...item, proposal: { ...item.proposal, checks: localizeLint(item.proposal.checks) } };
}

function withAssistantRequests(result: { requests: { message: AssistantMessage; messages: AssistantMessage[]; lint: LintResult }[] }) {
  if (!Array.isArray(result?.requests)) return result;
  return {
    ...result,
    requests: result.requests.map(request => ({
      ...request,
      message: withProposalChecks(request.message),
      messages: request.messages.map(withProposalChecks),
      lint: localizeLint(request.lint),
    })),
  };
}

async function assistantMessages(method: 'GET' | 'POST', path: string, body?: unknown) {
  const result = await api(method, path, body);
  return { ...result, messages: result.messages.map(withProposalChecks) };
}

const humanApprovalWait = '사람 승인 대기';

function pendingApprovals(detail: RunDetail) {
  return detail.approvals.filter((approval) => approval.status === 'pending' && detail.steps.some((step) =>
    step.node_id === approval.node_id && step.visit === approval.visit && step.status === 'waiting_approval',
  ));
}

function waitReason(detail: RunDetail): string | undefined {
  return pendingApprovals(detail).length ? mcpText(humanApprovalWait) : undefined;
}

const opsHelp = [
  '연산 목록(JSON 배열). 형식:',
  '{"op":"node.add","node":{"id":"check","kind":"agent","title":"…","body":"지시문","agent":"codex|claude|grok|manual","parent":"부모노드ID"}}',
  '{"op":"node.update","id":"check","set":{"title":"…"}}  {"op":"node.delete","id":"check"}',
  '{"op":"edge.add","edge":{"id":"e9","source":"a","target":"b","label":"","when":"조건값(분기·승인 뒤에만)"}}',
  '{"op":"edge.update","id":"e9","set":{"when":"true"}}  {"op":"edge.delete","id":"e9"}',
  'kind: start|end|task|agent|decision|approval|gate|group|note|draft. decision은 rule(예: steps.check.output.found) 또는 agent와 outcomes가 필요하다.',
  'node.add·node.update로 style, inputs, outputs, gate(or|and), group(소속 그룹 ID)를 설정한다. 그룹을 먼저 추가한다.',
  '개념 보드에서 kind:group과 link:{flow:원본 보드 ID}로 보드를 링크한다. 그룹 안의 항목은 원본 보드에서 읽고 고친다.',
  'agent 또는 규칙 없는 decision에는 model(담당 하네스의 모델 ID), effort(추론 강도), skills(SKILL.md 스킬 이름 배열)를 설정할 수 있다. node.update에서 null로 설정을 지운다.',
  'edge.add·edge.update로 style, source_port, target_port, type(선 유형 ID), description을 설정한다.',
  '그룹 안쪽의 진입선은 그룹 입력 포트에서 출발하고, 출구선은 그룹 출력 포트에 도착한다.',
  'flow.update의 set에 theme, canvas, styles, edge_types, mode(agentic|concept), arrange(auto|free)를 준다. null로 설정을 지운다. 테마 ID는 list_themes로 찾는다. exec=false 유형은 설명용이다.',
  'concept(기본)은 사람이 그리는 보드다. 생각은 draft, note, group으로 그리고, 실행할 일에만 agent, decision, approval, task를 쓴다. 시작과 끝은 실행할 때 자동으로 붙는다. agentic은 시작과 끝을 직접 그리는 예전 형식이며 주인이 열면 concept으로 바뀐다.',
  'approval 뒤 선의 when은 approved|rejected. task는 run(argv 배열)과 effects(none|external). 명령 실행에 앞서 사람 승인이 필요하며, 외부 작업은 매번 승인한다. 들어오는 선이 둘 이상이면 join(any|all), 되돌림 경로에는 max_visits.',
];

const flowEdit: ToolDef = {
  name: 'flow_edit', title: '플로우 편집',
  description: '사용자가 화면에 바로 반영하라고 한 편집을 원자적으로 적용한다. “이 노드”는 flow_focus로 찾고 flow_get에서 읽은 리비전을 base_rev에 전달한다. 검토가 먼저라면 thread_propose 또는 assistant_reply로 제안한다.',
  help: opsHelp,
  input: (z) => ({ flow_id: z.string(), base_rev: z.number().int().nonnegative(), ops: z.array(z.record(z.string(), z.any())) }),
  run: async ({ flow_id, ops, base_rev }) => {
    const path = `/api/flows/${encodeURIComponent(flow_id)}`;
    const r = await api('POST', path + '/ops', { ops, base_rev, require_current: true });
    rememberRevision(flow_id, r.rev);
    const lint = localizeLint(await api('GET', path + '/lint'));
    return { rev: r.rev, lint };
  },
};

export const toolDefs: ToolDef[] = [
  {
    name:'node_add', title:'Anthill 노드 하나 추가',
    description:'노드 하나 추가·삽입은 이 도구만 호출. 제목은 title, 위치는 anchor(노드 이름/ID·선 ID·root). 생략하면 현재 선택. 편집만 하며 실행·조회하지 않는다.',
    input:z=>({title:z.string().optional(),body:z.string().optional(),agent:z.enum(['manual','codex','claude','grok']).optional(),anchor:z.string().optional(),flow_id:z.string().optional(),base_rev:z.number().int().nonnegative().optional()}),
    run:async (args,signal)=>api('POST','/api/node-add',quickArgs(args),signal),
  },
  {
    name:'quick_edit', title:'Anthill 노드·연결선 바로 수정',
    description:'대상 ID 또는 고유 이름(target), 생략하면 현재 선택. rename 제목, body 설명, agent 담당 변경(담당 교체시 모델 설정 초기화).',
    input:z=>({target:z.string().optional(),rename:z.string().optional(),body:z.string().optional(),agent:z.enum(['manual','codex','claude','grok']).optional(),flow_id:z.string().optional(),base_rev:z.number().int().nonnegative().optional()}),
    run:async (args,signal)=>api('POST','/api/quick-edit',quickArgs(args),signal),
  },
  {
    name: 'board_sync', title: '공동 캔버스 연결과 변경 감지',
    description: '첫 호출은 간략한 전체 구조, 이후 같은 세션은 바뀐 행과 삭제 ID만 받는다. selection은 현재 선택, chat은 최근 4개, 본문은 320자까지만 표시한다. 상세 정책은 flow_get으로 확인한다. wait_s로 변경을 기다리고 point로 함께 볼 노드·선을 가리킨다. reset=true면 전체를 다시 받는다. flow_edit에는 최신 rev를 base_rev로 전달한다.',
    help: ['follow를 켜면 보드가 바뀔 때 알려 준다. follow.run은 Monitor로 실행한다.'],
    input: z => ({flow_id:z.string(),follow:z.boolean().optional(),wait_s:z.number().int().min(0).max(120).optional(), point:z.array(z.string()).max(30).optional(),reset:z.boolean().optional()}),
    run: async (args,signal) => {
      const result=await (await connectBoard(args.flow_id,boardName)).read(args,signal);
      explicit.set(talkName(),args.flow_id);
      rememberRevision(args.flow_id, result.rev);
      const follow = args.follow === undefined ? undefined : await setFollow(args.flow_id,args.follow,signal);
      if (args.follow === true) moved(args.flow_id);
      if (args.follow === false) {
        for (const id of new Set([args.flow_id, following.get(talkName()) ?? args.flow_id])) retire(id);
        following.delete(talkName());
      }
      const talk = currentTalk(), pending = talk?.program === 'codex' ? codex.pending(talk.id) : [];
      return {...result, ...(follow && {follow}), ...(pending.length && {pending})};
    },
  },
  {
    name: 'board_leave', title:'공동 캔버스에서 나가기',
    description:'이 세션의 변경 감지와 가리키기를 종료한다.',
    input:z=>({flow_id:z.string()}),
    run: async ({flow_id},signal) => {
      leave(flow_id);
      if (explicit.get(talkName()) === flow_id) explicit.delete(talkName());
      following.delete(talkName());
      if (currentTalk() && !editorKey) await setFollow(flow_id,false,signal);
      return {closed:true};
    },
  },
  {
    name: 'flow_focus', title: '브라우저에서 보고 있는 플로우 확인',
    description: '“이 플로우”, “이 노드”, “이 선”이 무엇인지 찾는다. 접속 중인 브라우저별 열린 플로우, 선택한 노드·선의 ID와 제목, 커서 유무를 돌려준다. flow_id로 접속 범위를 좁힐 수 있다.',
    input: (z) => ({ flow_id: z.string().optional() }),
    run: async ({ flow_id },signal) => {
      const id=flow_id??(editorKey?await editorFlow(signal):undefined);
      return api('GET','/api/presence'+(id===undefined?'':'?flow_id='+encodeURIComponent(id)),undefined,signal);
    },
  },
  {
    name: 'flow_list', title: '플로우 목록', description: '저장된 플로우의 ID, 제목, 리비전, 모드, 배치 방식을 돌려준다.',
    input: () => ({}),
    run: async () => {
      const {flows,talks = []}: {flows:FlowDoc['flow'][]; talks?:import('@aflow/core').TalkView[]} = await api('GET','/api/flows');
      const pages = new Map(talks.flatMap(book => book.pages.map(page => [page.flow_id,book.id] as const)));
      return flows.map(({id,title,rev,mode = 'agentic',arrange = 'auto'}) => {
        const talk = pages.get(id);
        return { id,title,rev,mode,arrange, ...(talk && {sketch:{talk,mine:talk===talkName()}}) };
      });
    },
  },
  {
    name: 'flow_get', title: '플로우 읽기',
    description: '논의하거나 고치려는 플로우의 현재 리비전과 노드·선을 읽는다. 검사 결과, 열린 주석 수, 노드의 agent·model·effort·skills 등 실행 정책도 포함한다.',
    input: (z) => ({ flow_id: z.string() }),
    run: async ({ flow_id }) => {
      const r = await api('GET', `/api/flows/${encodeURIComponent(flow_id)}`);
      rememberRevision(flow_id, r.doc.flow.rev);
      const result = { ...compactDoc(r.doc), lint: localizeLint(r.lint), open_threads: r.threads.filter((t: any) => !['resolved', 'applied'].includes(t.status)).length };
      if (r.expected_links) seenLinkVersions.set(revisionKey(flow_id), r.expected_links); else seenLinkVersions.delete(revisionKey(flow_id));
      return { ...result, ...(r.expected_links && { expected_links: r.expected_links }) };
    },
  },
  {
    name: 'flow_create', title: '플로우 만들기', description: '보드를 만든다. concept(기본)은 주제 노드 하나로 시작한다. agentic은 시작·끝 노드가 있는 예전 형식이다.',
    help: ['sketch에 true나 대화 번호를 넣으면 임시 그림을 만든다. summary는 한 줄에 200자까지 쓴다.'],
    input: (z) => ({ title: z.string(), mode: z.enum(FLOW_MODES).optional(), sketch:z.union([z.boolean(),z.string()]).optional(), summary:z.string().optional() }),
    run: async ({ title, mode = 'concept', sketch, summary }) => {
      const {doc,url} = await api('POST', '/api/flows', { title, mode, sketch, summary });
      const result = compactDoc(doc);
      if ((sketch === true || sketch === talkName()) && following.has(talkName())) moved(result.flow.id);
      rememberRevision(result.flow.id, result.flow.rev);
      return {...result,url};
    },
  },
  flowEdit,
  { ...flowEdit, name: 'flow_apply_ops', description: 'flow_edit의 호환 이름. 신규 호출은 flow_edit 사용.', help: undefined },
  {
    name: 'list_themes', title: '테마 목록', description: 'flow.update의 theme에 쓸 테마 ID와 이름, 분류, 다크 여부를 돌려준다.',
    input: () => ({}),
    run: async () => THEMES.map(({ id, name, group, dark }) => ({ id, name: mcpText(name), group, dark })),
  },
  {
    name: 'flow_lint', title: '플로우 검사', description: '플로우 검사 결과를 돌려준다. concept은 문서 구조만 검사한다.',
    input: (z) => ({ flow_id: z.string() }),
    run: async ({ flow_id }) => localizeLint(await api('GET', `/api/flows/${encodeURIComponent(flow_id)}/lint`)),
  },
  {
    name: 'assistant_pending', title: '어시스턴트 요청 확인', description: '지금 대기 중인 수동 응답 요청을 한 번 조회한다. 계속 들으려면 assistant_wait를 사용한다.',
    input: (z) => ({ flow_id: z.string().optional() }),
    run: async ({ flow_id }) => withAssistantRequests(await api('GET', '/api/assistant/pending' + (flow_id === undefined ? '' : '?flow_id=' + encodeURIComponent(flow_id)))),
  },
  {
    name: 'assistant_wait', title: '웹 채팅 수동 요청 기다리기',
    description: '듣기 모드에서 웹 채팅의 수동 요청이 들어올 때까지 기다린다. 대기 중인 요청과 문서·대화를 반환한다. 제한 시간에 requests가 비면 계속 기다리고, 요청이 오면 assistant_reply로 답한다.',
    input: (z) => ({ flow_id: z.string().optional(), timeout_s: z.number().int().min(0).max(600).default(45) }),
    run: async ({ flow_id, timeout_s = 45 }, signal) => {
      // Short HTTP waits back to back: no single request outlives proxy or header timeouts, and cancelling stops the next one.
      const deadline = Date.now() + timeout_s * 1000;
      for (;;) {
        const left = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
        const query = new URLSearchParams({ wait: String(Math.min(25, left)) });
        if (flow_id !== undefined) query.set('flow_id', flow_id);
        const result = await api('GET', '/api/assistant/pending?' + query, undefined, signal);
        if (result?.requests?.length || left <= 25 || signal?.aborted) return withAssistantRequests(result);
      }
    },
  },
  {
    name: 'assistant_reply', title: '어시스턴트 답변 제출', description: '수동 요청에 답변과 선택적 질문·편집 제안을 보낸다. ops 형식은 flow_edit와 같고 적용은 사람이 한다.',
    input: (z) => ({
      flow_id: z.string(), message_id: z.string(), body: z.string(), summary: z.string().optional(),
      base_rev: z.number().int().nonnegative().optional().describe(mcpText('편집 제안에 사용한 doc.flow.rev')),
      questions: z.array(z.object({ id: z.string(), text: z.string(), options: z.array(z.string()), node_id: z.string().nullable() })).optional(),
      ops: z.array(z.record(z.string(), z.any())).optional(),
    }),
    run: async ({ flow_id, message_id, ...body }) =>
      assistantMessages('POST', `/api/flows/${encodeURIComponent(flow_id)}/assistant/${encodeURIComponent(message_id)}/reply`, body),
  },
  {
    name: 'assistant_read', title: '어시스턴트 대화 읽기', description: '플로우의 대화와 제안 상태, 응답 대기 여부를 돌려준다.',
    input: (z) => ({ flow_id: z.string() }),
    run: async ({ flow_id }) => assistantMessages('GET', `/api/flows/${encodeURIComponent(flow_id)}/assistant`),
  },
  {
    name: 'thread_list', title: '주석 목록', description: '플로우의 주석 스레드를 돌려준다. status 필터(open 등)를 줄 수 있다.',
    input: (z) => ({ flow_id: z.string(), status: z.string().optional() }),
    run: async ({ flow_id, status }) => {
      const r = await api('GET', `/api/flows/${encodeURIComponent(flow_id)}/threads`);
      return r.threads.filter((thread: Thread) => !status || thread.status === status).map(withProposalChecks);
    },
  },
  {
    name: 'thread_claim', title: '주석 맡기', description: '주석 스레드를 처리하겠다고 임대한다(기본 600초). 다른 에이전트와 중복 처리를 막는다.',
    input: (z) => ({ thread_id: z.string(), lease_s: z.number().int().positive().optional() }),
    run: async ({ thread_id, lease_s }) => withProposalChecks((await api('POST', `/api/threads/${encodeURIComponent(thread_id)}/claim`, { lease_s })).thread),
  },
  {
    name: 'thread_reply', title: '주석 답글', description: '주석 스레드에 답글(질문·설명)을 단다.',
    input: (z) => ({ thread_id: z.string(), body: z.string() }),
    run: async ({ thread_id, body }) => withProposalChecks((await api('POST', `/api/threads/${encodeURIComponent(thread_id)}/messages`, { body })).thread),
  },
  {
    name: 'thread_propose', title: '수정안 제출', description: '주석에 수정안을 제출한다. ops 형식은 flow_edit와 같고 적용은 사람이 한다.',
    input: (z) => ({ thread_id: z.string(), summary: z.string(), ops: z.array(z.record(z.string(), z.any())) }),
    run: async ({ thread_id, summary, ops }) => {
      const t = (await api('POST', `/api/threads/${encodeURIComponent(thread_id)}/proposal`, { summary, ops })).thread;
      return { status: t.status, checks: t.proposal ? localizeLint(t.proposal.checks) : undefined };
    },
  },
  {
    name: 'run_start', title: '실행 시작', titleSource: '실행 시작하기', description: '보드에 그린 일을 실행한다. 할 일을 맡긴 노드(agent, decision, approval, task)만 실행된다. 확인한 문서의 rev를 expected_rev로 지정한다. 생략하면 이 세션에서 최근에 읽거나 편집한 판본을 쓴다. 링크가 있는 보드는 먼저 flow_get으로 원본의 rev와 대화 version을 확인하고, 받은 expected_links를 그대로 전달한다. 생략하면 마지막 flow_get에서 받은 값을 쓴다. 링크가 있는 보드에 확인한 원본 판이 없으면 실행을 거절한다. 할 일을 맡긴 노드가 없거나 검사 오류가 있으면 시작되지 않는다. wait_reason이 사람 승인 대기이면 기다리거나 사용자에게 알린다.',
    input: (z) => ({ flow_id: z.string(), expected_rev: z.number().int().nonnegative().optional(), expected_links: z.record(z.string(), z.union([z.object({ rev: z.number().int().nonnegative(), version: z.number().int().nonnegative() }), z.null()])).optional(), inputs: z.record(z.string(), z.any()).optional() }),
    run: async ({ flow_id, inputs, expected_rev, expected_links }, signal) => {
      const path = `/api/flows/${encodeURIComponent(flow_id)}`;
      const remembered = seenLinkVersions.get(revisionKey(flow_id));
      let doc: FlowDoc | undefined;
      if (expected_rev === undefined || expected_links === undefined && remembered === undefined)
        doc = (await api('GET', path, undefined, signal)).doc;
      const rev = expected_rev ?? seenRevisions.get(revisionKey(flow_id)) ?? doc!.flow.rev;
      const links = expected_links ?? remembered;
      if (doc?.nodes.some((node: FlowNode) => node.link) && !links)
        throw new Error(mcpText('링크한 원본 판을 확인하려면 먼저 flow_get을 호출하세요.'));
      const r: RunDetail = (await api('POST', path + '/runs', { inputs: inputs ?? {}, expected_rev: rev, ...(links && { expected_links: links }) }, signal)).run;
      return { run_id: r.run.id, status: r.run.status, wait_reason: waitReason(r) };
    },
  },
  {
    name: 'run_next_step', title: '다음 단계 받기', description: '실행에서 수행할 단계 하나를 임대한다. 반환된 skills의 SKILL.md를 먼저 읽고 지시문, 입력, 출력 스키마를 따라 수행한다. 결과는 lease_token과 함께 run_submit_step으로 제출한다. reason이 사람 승인 대기이면 기다리거나 사용자에게 알린다.',
    input: (z) => ({ run_id: z.string(), agent: z.enum(['codex', 'claude', 'grok', 'manual']).optional() }),
    run: async ({ run_id, agent }) => {
      const result = await api('POST', `/api/runs/${encodeURIComponent(run_id)}/next`, agent ? { agent } : {});
      if (!result.waiting) return result;
      return { ...result, waiting: result.waiting.map((step: { status: StepStatus; reason?: string }) =>
        step.status === 'waiting_approval' && step.reason === humanApprovalWait
          ? { ...step, reason: mcpText(humanApprovalWait) }
          : step,
      ) };
    },
  },
  {
    name: 'run_submit_step', title: '단계 결과 제출', description: '단계 결과를 제출한다. agent 단계는 output(출력 스키마에 맞는 JSON), 규칙 없는 분기는 outcome을 낸다. 실패했으면 error에 이유를 적는다. 새 제출마다 임대 토큰과 별개의 무작위 submission_id를 만들고, 같은 제출을 재전송할 때만 그 ID를 재사용한다. wait_reason이 사람 승인 대기이면 기다리거나 사용자에게 알린다.',
    input: (z) => ({ run_id: z.string(), node_id: z.string(), lease_token: z.string(), submission_id: z.string(), output: z.any().optional(), outcome: z.string().optional(), error: z.string().optional() }),
    run: async ({ run_id, node_id, ...body }) => {
      const r = await api('POST', `/api/runs/${encodeURIComponent(run_id)}/steps/${encodeURIComponent(node_id)}/submit`, body);
      const detail: RunDetail = r.run;
      return { accepted: r.accepted, reason: r.reason, run_status: detail.run.status, wait_reason: waitReason(detail) };
    },
  },
  {
    name: 'run_status', title: '실행 상태', description: '실행의 단계별 상태와 사람 승인 대기 항목을 돌려준다. 승인 대기이면 기다리거나 사용자에게 알린다.',
    input: (z) => ({ run_id: z.string() }),
    run: async ({ run_id }) => {
      const d: RunDetail = (await api('GET', `/api/runs/${encodeURIComponent(run_id)}`)).run;
      return {
        status: d.run.status,
        steps: d.steps.map((s) => ({ node: s.node_id, visit: s.visit, status: s.status, outcome: s.outcome, error: s.error })),
        pending_approvals: pendingApprovals(d).map((a) => ({
          node: a.node_id, visit: a.visit, args: a.args, reason: mcpText(humanApprovalWait),
        })),
      };
    },
  },
];
