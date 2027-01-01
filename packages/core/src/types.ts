// Agentic Flow 공통 데이터 계약. 서버·웹·MCP가 모두 이 형식을 쓴다.

export type NodeKind = 'start' | 'end' | 'task' | 'agent' | 'decision' | 'approval' | 'gate' | 'group' | 'note' | 'draft';
export const NODE_KINDS: NodeKind[] = ['start', 'end', 'task', 'agent', 'decision', 'approval', 'gate', 'group', 'note', 'draft'];
/** 'antigravity' is no longer offered. Boards drawn with it still open and ask for another model. */
export type AgentName = 'codex' | 'claude' | 'grok' | 'antigravity' | 'manual';
export const AGENT_NAMES: AgentName[] = ['codex', 'claude', 'grok', 'manual'];
/** How Codex reaches its models: by its own login, or through OpenCodex, which also offers those of others. */
export type Gateway = 'cli' | 'opencodex';
export const GATEWAYS: readonly Gateway[] = ['cli', 'opencodex'];
export interface ModelSelection {
  model?: string | null;
  effort?: string | null;
}
export interface AssistantSettings {
  agent: AgentName;
  model: string | null;
  effort: string | null;
}
export interface ModelChoice { agent: Exclude<AgentName, 'manual'>; model: string }
export interface RecapEntry {
  id: string;
  at: string;
  title: string;
  reason: string;
  result: string;
  next: string;
  state: 'done' | 'open' | 'blocked';
  source: string;
  related: string[];
  sessions: string[];
  rev: number;
}
/** Projects group boards, with or without a folder on this Mac. */
export interface BoardShelf {
  projects: { id: string; name: string }[];
  /** Board ID to project ID. A board without an entry is in none. */
  boards: Record<string, string>;
  pinned: string[];
}
/** A board that matches a search, and the nodes that say so. */
export interface BoardHit { id: string; nodes: { id: string; title: string; text?: string }[] }
/** Where Anthill lives on GitHub. */
export const STAR_REPOSITORY = 'project820/anthill';
export type StarAnswer = 'star' | 'later' | 'never' | 'opened' | 'undo';
export interface StarAsked { ask: boolean }
/** Without starred the login of the Mac could not be used, and the page of GitHub is the way. */
export interface StarReply { starred: boolean; account?: string; already?: boolean }
export interface AppSettings {
  /** What the owner said when asked for a star. account: the login that gave one from here. */
  star: { again?: number; done?: 'starred' | 'opened' | 'never'; account?: string };
  offers: boolean;
  shelf: BoardShelf;
  [key: `brain:${string}`]: import('./brainstorm.ts').BrainState;
  [key: `lab:${string}`]: import('./evidence.ts').Ledger;
  [key: `local-chat:${string}`]: ChatMessage[];
  /** The version of the board when the talk about it was last wiped out. */
  [key: `wiped:${string}`]: number;
  assistant: AssistantSettings;
  /** Who works a request out into steps. Kept apart from the one that chats, because a plan is worth a better model. */
  composer: AssistantSettings;
  imageEngine: import('./cards.ts').ImageEngine;
  mentions: MentionModels;
  gateway: Gateway;
  /** The boards from before there was a choice were looked through. */
  gatewayChecked: boolean;
  /** The models this person keeps at hand. They come first in every picker. */
  favorites: ModelChoice[];
  /** machine: the Mac that has the folder, where it is not the server. */
  projects: {flow_id:string;path:string;primary:boolean;name?:string;machine?:string}[];
  [key: `recap:${string}`]: RecapEntry[];
}
export interface ModelOption { id: string; label: string }
export interface ModelCatalog {
  harnesses: {
    /** source: who gave the list. 'default' when nobody did. */
    codex: { models: ModelOption[]; source: Gateway | 'default'; installed: boolean };
    claude: { models: ModelOption[]; installed: boolean };
    grok: { models: ModelOption[]; installed: boolean };
  };
  /** What was chosen. Where OpenCodex is not running, the list comes from Codex itself all the same. */
  gateway: Gateway;
  efforts: string[];
}
export interface SkillRef { name: string; path: string }
export interface SkillInfo extends SkillRef {
  description: string;
  source: 'project' | 'codex' | 'agents' | 'claude';
}
export type JoinMode = 'any' | 'all';
export type LayoutDir = 'LR' | 'TB';

/** 출력 검사용 JSON Schema 부분집합: type, required, properties, items, enum */
export interface JsonSchema {
  type?: string | string[];
  required?: string[];
  properties?: Record<string, JsonSchema>;
  items?: JsonSchema;
  enum?: unknown[];
  description?: string;
}

// ---------------- 스타일 ----------------
/** 노드 외형. 테마 색(종류별 기본값) 위에 덮어쓴다. 색은 모두 '#rrggbb'. */
export type NodeShape = 'rect' | 'rounded' | 'pill' | 'circle' | 'diamond' | 'hexagon' | 'parallelogram' | 'document' | 'cylinder' | 'memo' | 'bubble';
export const NODE_SHAPES: NodeShape[] = ['rect', 'rounded', 'pill', 'circle', 'diamond', 'hexagon', 'parallelogram', 'document', 'cylinder', 'memo', 'bubble'];
export type ShadowLevel = 'none' | 'float' | 'lift';
export interface NodeStyle {
  shape?: NodeShape;
  fill?: string;
  /** 'none'이면 테두리 없음 */
  border?: string;
  /** 0~6px */
  border_width?: number;
  /** 생략하면 채움색 대비로 자동(검정 또는 흰색) */
  text?: string;
  /** 10~32px */
  font_size?: number;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  align?: 'left' | 'center' | 'right';
  /** 기본 'float'(살짝 떠 있는 그림자) */
  shadow?: ShadowLevel;
  /** 'auto' 또는 고정 폭(px) */
  width?: 'auto' | number;
}

export type EdgePattern = 'solid' | 'dashed' | 'dotted' | 'dashdot' | 'long';
export const EDGE_PATTERNS: EdgePattern[] = ['solid', 'dashed', 'dotted', 'dashdot', 'long'];
export type ArrowHead = 'end' | 'start' | 'both' | 'none';
/** 선 외형. 선은 항상 곡선이다. */
export interface EdgeStyle {
  color?: string;
  /** 1~8px */
  width?: number;
  pattern?: EdgePattern;
  arrow?: ArrowHead;
}

/** 스타일 견본(라이브러리). 적용하면 값을 대상의 style에 복사한다. */
export interface StyleSwatch {
  id: string;
  name: string;
  target: 'node' | 'edge';
  node?: NodeStyle;
  edge?: EdgeStyle;
  pinned?: boolean;
}

/** 선 유형: 선에 의미를 붙이는 범례. exec=false면 실행 경로가 아닌 설명용 선이다. */
export interface EdgeType {
  id: string;
  name: string;
  description: string;
  style: EdgeStyle;
  exec: boolean;
}

export interface CanvasStyle {
  /** 생략하면 테마의 캔버스 색 */
  color?: string;
  grid?: 'none' | 'dots' | 'lines';
  /** Lines without a color of their own. auto(기본): 테마색을 배경에서 잘 보이게 보정한다. blend: 이어진 두 노드의 색을 잇는다. theme: 테마색 그대로. */
  wires?: 'auto' | 'blend' | 'theme';
  /** How nodes are drawn, by the id of a skin. Left out: classic. It never moves or resizes a node. */
  skin?: string;
}

// ---------------- 포트(입·출력 연결점) ----------------
/**
 * 노드의 입력·출력 연결점. 노드에 inputs/outputs가 없으면 암묵 포트 하나('in'/'out')가 있다.
 * 출력 포트의 when은 그 포트로 나가는 선의 조건값이다(decision·approval의 결과값, group의 출구).
 */
export interface Port {
  /** Explicit assignment and an unconfirmed outline suggestion are independent. */
  assignee?: string;
  /** True if a generated port's label was replaced with a literal caption. */
  labelLiteral?: boolean;
  /** The template named this output for a decision outcome, even when their display languages differ. */
  outcomeLabel?: boolean;
  candidate?: string;
  /** Read-only reference, never a confirmed data handoff. */
  reference?: string;
  id: string;
  label: string;
  /** 사람·LLM이 읽는 정의 */
  description?: string;
  /** 이 포트로 오가는 값의 형식 */
  schema?: JsonSchema;
  /** 출력 포트 전용: 이 결과값일 때만 이 포트의 선이 활성화된다 */
  when?: string;
  /** 입력 포트 전용: true면 이 포트로 들어오는 선이 하나 이상 있어야 한다(검사 오류) */
  required?: boolean;
}
export const IMPLICIT_INPUT = 'in';
export const IMPLICIT_OUTPUT = 'out';
/** gate 노드의 논리. or=하나라도 도착하면 통과, and=활성화된 입력이 모두 끝나면 통과 */
export type GateKind = 'or' | 'and';

/** How a quoted board came out. Worked out when it is shown, never stored. */
export type LinkState = 'shown' | 'missing' | 'loop' | 'deep' | 'large';
export const LINK_STATES: readonly LinkState[] = ['shown', 'missing', 'loop', 'deep', 'large'];
export interface BoardLink { flow: string; state?: LinkState }

export interface FlowNode {
  /** Neighbour displacements recorded while opening a group. Layout only. */
  room?: { id: string; x: number; y: number }[];
  titleLiteral?: boolean;
  roleLiteral?: boolean;
  displayTitle?:string;
  role?: string;
  basis?: string[];
  stageRef?: {map:string;step:number;topic?:string};
  id: string;
  kind: NodeKind;
  title: string;
  /** 사람과 에이전트가 읽는 지시문(Markdown) */
  body: string;
  /** 배치 트리의 주 부모. 선과 별개다. 없으면 루트. */
  parent: string | null;
  /** 형제 사이 순서 */
  order: number;
  x: number;
  y: number;
  /** 사용자가 직접 옮겨 자동 배치에서 제외할 때 true */
  pinned: boolean;
  /** The user's pin. Nothing moves this node: not dragging, not tidying up, not a neighbour that needs room. */
  fixed?: boolean;
  color?: string;
  /** note 노드 전용: 사람이 직접 적은 내용. 실행하면 이 값이 다음 단계로 넘어간다. */
  answer?: string;
  /** 이 노드에 붙인 파일. 직접 적는 노드면 다음 단계로 넘어가고, 에이전트 단계면 그 단계가 받는다. */
  files?: import('./files.ts').FileRef[];
  /** 직접 적는 노드에서 글 대신 고르거나 조절하는 입력. 고른 값은 answer에 문장으로 들어간다. */
  control?: import('./controls.ts').Control;
  // ---- 외형·구조 ----
  style?: NodeStyle;
  inputs?: Port[];
  outputs?: Port[];
  /** gate 노드 전용 */
  gate?: GateKind;
  /** 이 노드를 담은 group 노드의 ID. 최상위면 없음 */
  group?: string | null;
  /** group 노드 전용: 다른 보드를 링크한다. 내용은 저장하지 않고 원본에서 읽는다(boardLinks.ts). */
  link?: BoardLink;
  /** group 노드 전용: true면 간단히 보기(내부 숨김) */
  collapsed?: boolean;
  /** group 노드 전용: 펼쳤을 때 크기(px). 없으면 내부 노드에 맞춘다 */
  w?: number;
  h?: number;
  // ---- 실행 정책(kind별로 쓰는 것만 채운다) ----
  agent?: AgentName;            // agent, decision(rule 없음)
  model?: string;               // agent, decision(rule 없음)
  effort?: string;
  skills?: string[];            // SKILL.md frontmatter 이름
  output_schema?: JsonSchema;   // agent
  /** agent: 글 대신 이미지, 카드, 영상, 표, 후보, 발표 자료, 화면, 파일을 만든다. */
  makes?: import('./cards.ts').MakeSpec;
  /** agent: 앞 단계의 목록을 받아 항목마다 따로 일한다. */
  each?: boolean;
  /** A piece of a long text taken apart. A group with one is a section of it. */
  part?: import('./prompt.ts').PromptPart;
  /** Origin of an untouched result step. Never infer this from a visible title. */
  promptResult?: { source: string; title: string };
  tools_allow?: string[];       // agent: 에이전트에게 알려 줄 허용 도구
  tools_deny?: string[];        // agent: 금지 도구(어댑터가 CLI 옵션으로 전달)
  retry_max?: number;           // agent, task. 기본 1(재시도 없음)
  timeout_s?: number;           // agent, task. 기본 900
  run?: string[];               // task: 실행할 명령(argv). {{...}} 치환 가능
  effects?: 'none' | 'external';// task: external이면 사람 승인 후에만 실행
  rule?: string;                // decision: 예) steps.check.output.found
  outcomes?: string[];          // decision: 가능한 결과값
  /** Output conditions by port ID from the last time the node used each conditional kind. */
  savedOutputConditions?: Partial<Record<'approval' | 'decision', { id: string; when: string }[]>>;
  join?: JoinMode;              // 들어오는 선이 둘 이상일 때 필수(end는 기본 any)
  max_visits?: number;          // 되돌림 경로에 있는 노드의 방문 상한
  show?: string[];              // approval: 승인 화면에 보여 줄 값 경로
}

export interface FlowEdge {
  labelLiteral?: boolean;
  source_inner?: boolean;
  target_inner?: boolean;
  /** The handle: a hint at the side on which the line passes the cards. With mid it is an offset from the middle of its two ends, so it follows them.
   * Offsets saved without it were measured from a path that is no longer drawn, and are left out of the drawing. */
  bend?: {x:number;y:number;mid?:boolean};
  branchRef?: {map:string;step:number;link:number};
  /** In a run: the drawn lines this path follows through the sockets of groups. */
  path?: string[];
  splice?: {edge:string;target:string;port?:string};
  relation?: import('./evidence.ts').Relation;
  id: string;
  source: string;
  target: string;
  label: string;
  /** decision·approval 뒤 선의 조건값. approval은 approved|rejected */
  when?: string;
  /** 출발 노드의 출력 포트 ID. 없으면 암묵 'out' */
  source_port?: string;
  /** 도착 노드의 입력 포트 ID. 없으면 암묵 'in' */
  target_port?: string;
  style?: EdgeStyle;
  /** flow.edge_types의 ID */
  type?: string;
  /** 이 선의 의미(사람·LLM용 정의) */
  description?: string;
}

export interface Flow {
  /** Source projections already imported. Deleting a frame must not reimport it. */
  boardMaps?: string[];
  brainstorm?:boolean;
  id: string;
  title: string;
  layout: LayoutDir;
  rev: number;
  created_at: string;
  updated_at: string;
  /** themes.ts의 테마 ID. 없으면 DEFAULT_THEME */
  theme?: string;
  canvas?: CanvasStyle;
  /** 이 보드로 얻고 싶은 것. 실행할 때 모든 에이전트 단계에 함께 전한다. */
  goal?: string;
  /** 입력들의 값을 한 번에 바꾸는 묶음. */
  presets?: import('./controls.ts').Preset[];
  styles?: StyleSwatch[];
  edge_types?: EdgeType[];
  /** auto(기본): 노드 위치를 트리 정렬로 계산한다. free: 사용자가 둔 자리를 지킨다. */
  arrange?: FlowArrange;
  /** concept: 사람이 그리는 보드. 할 일을 맡긴 노드가 있으면 그대로 실행한다(runView). agentic: 시작과 끝을 직접 그린 예전 실행 보드. */
  mode?: FlowMode;
}

export type FlowArrange = 'auto' | 'free';
export const FLOW_ARRANGES: FlowArrange[] = ['auto', 'free'];
export type FlowMode = 'agentic' | 'concept';
export const FLOW_MODES: FlowMode[] = ['agentic', 'concept'];

export interface FlowDoc {
  flow: Flow;
  nodes: FlowNode[];
  edges: FlowEdge[];
}

// ---------------- 편집 연산 ----------------
type UpdateFields<T> = {
  [K in Exclude<keyof T, 'id'>]?: undefined extends T[K] ? T[K] | null : T[K];
};

export type Op =
  | { op: 'node.add'; node: Partial<FlowNode> & { id: string } }
  | { op: 'node.update'; id: string; set: UpdateFields<FlowNode> }
  | { op: 'node.delete'; id: string }
  | { op: 'edge.add'; edge: Partial<FlowEdge> & { id: string; source: string; target: string } }
  | { op: 'edge.update'; id: string; set: UpdateFields<FlowEdge> }
  | { op: 'edge.delete'; id: string }
  | {
    op: 'flow.update';
    set: Partial<Pick<Flow, 'title' | 'layout'>> & {
      [K in 'theme' | 'canvas' | 'goal' | 'styles' | 'edge_types' | 'arrange' | 'mode' | 'boardMaps' | 'presets']?: Flow[K] | null;
    };
  };

// ---------------- 주석 ----------------
export type ThreadStatus = 'open' | 'claimed' | 'proposed' | 'applied' | 'resolved' | 'rejected' | 'orphaned';
export type TargetType = 'node' | 'edge' | 'flow';

export interface ThreadAnchor {
  /** A module or branch shares a public node. Keep the chart version, step and optional link index separate. */
  module?: {map:string; step:number; link?:number};
  /** 선 위 상대 위치 0~1 (edge일 때) */
  at?: number;
  /** 작성 당시 선의 양 끝 (edge일 때) */
  source?: string;
  target?: string;
  /** 작성 당시 대상 제목·라벨 */
  quote?: string;
}

export type RoomAgent = 'Codex' | 'Claude' | 'Grok';
/** Who answers when an agent is called by name in a chat or a comment. */
export type MentionModels = Record<RoomAgent, { model: string | null; effort: string | null }>;
/** Whether one program on this computer is ready. null and 'unknown': it could not be told. */
export interface AgentConnection {
  installed: boolean; version?: string; signedIn: boolean | null;
  /** Whether its conversations can use this board. elsewhere: they are set to another address. key: sharing is on and they were given no editor key. stale: they still hold one from when it was. other: the person set up something of their own under this name. */
  tools: 'ready' | 'elsewhere' | 'key' | 'stale' | 'off' | 'none' | 'other' | 'unknown';
  /** Absent in responses from older Anthill versions. */
  skill?: 'none' | 'ready' | 'old' | 'other';
}
export interface Connections {
  codex: AgentConnection; claude: AgentConnection;
  grok: { installed: boolean; ready: boolean; tools?: AgentConnection['tools']; skill?: AgentConnection['skill'] };
  /** OpenCodex: offers a choice of models to Codex. */
  proxy: { ready: boolean; models: number; grok: boolean; /** Whether Codex is set to go through it. */ chosen?: boolean; /** Where it was looked for. */ address?: string };
  /** How many models each program offers by itself or, for Codex, through OpenCodex. */
  models?: { codex: number; claude: number; grok: number };
  /** Once sharing is on, a key has to be typed in by hand. The commands say where. */
  byHand?: { codex: string; claude: string; grok?: string };
}
export interface ItemHistoryEntry { rev: number; actor: string; ts: string; what: 'created' | 'restored' | 'deleted' | 'changed'; fields: string[]; title?: string }
export interface ItemHistory {
  created?: { actor: string; ts: string; rev: number };
  /** Newest first. */
  entries: ItemHistoryEntry[]; more: number;
  /** How often it was only moved. */
  moves: number;
  /** The log was read from the moment this person was invited. */
  partial: boolean;
}
export interface RoomMember { id: string; name: string }
export interface RoomState { /** For an editor: a linked board has work in it, though what it is stays unsaid. */ linked_work?: boolean; local?: boolean; locked?: boolean; paused?: boolean; enabled: boolean; owner: boolean; self: RoomMember; members: RoomMember[] }
export type ChatMessage = ThreadMessage & { seq: number };

export interface ThreadMessage {
  authorId?: string;
  mentions?: string[];
  agents?: RoomAgent[];
  /** model and effort: what was asked for. served: the model the program says it used, when it says so. */
  request?: ModelSelection & { agent: RoomAgent; status: 'pending' | 'offline' | 'done' | 'failed'; answer?: string; served?: string };
  id: string;
  author: string;
  body: string;
  created_at: string;
}

export interface Proposal {
  proposal_id: string;
  ops: Op[];
  summary: string;
  base_rev: number;
  by: string;
  checks: LintResult;
  created_at: string;
}

export interface Thread {
  id: string;
  flow_id: string;
  target_type: TargetType;
  target_id: string | null;
  anchor: ThreadAnchor;
  status: ThreadStatus;
  orphanedFrom?: Pick<Thread, 'claimed_by' | 'lease_until'> & { status: Exclude<ThreadStatus, 'orphaned'> };
  assignee: string | null;     // '@agent' 이면 아무 에이전트나 처리 가능
  claimed_by: string | null;
  lease_until: string | null;
  base_rev: number;
  created_by: string;
  created_at: string;
  updated_at: string;
  messages: ThreadMessage[];
  proposal: Proposal | null;
  applied_rev: number | null;
}

// ---------------- 검사 ----------------
export interface LintIssue {
  level: 'error' | 'warning';
  code: string;
  message: string;
  node?: string;
  edge?: string;
}
export interface LintResult {
  ok: boolean;          // error가 없으면 true
  issues: LintIssue[];
}

// ---------------- 플로우 어시스턴트 ----------------
export interface AssistantQuestion {
  id: string;
  text: string;
  options: string[];
  node_id: string | null;
}

export interface AssistantProposal {
  proposal_id: string;
  ops: Op[];
  summary: string;
  base_rev: number;
  checks: LintResult;
  /** How many of the last ops only give the others their places. With any, all are taken or none. */
  placed?: number;
  status: 'pending' | 'applied' | 'rejected' | 'stale';
}

export type AssistantFocusRequest = import('./evidence.ts').Point & { flow_id: string; rev: number };
type AssistantFocusNode = Pick<FlowNode, 'id' | 'title' | 'kind' | 'body'>;
/** Server-resolved snapshot shared by the question and its reply. */
export type AssistantFocus = AssistantFocusRequest & (
  | ({ type: 'node' } & AssistantFocusNode)
  | ({ type: 'edge'; source: AssistantFocusNode; target: AssistantFocusNode } &
      Pick<FlowEdge, 'label' | 'description' | 'relation' | 'when' | 'source_port' | 'target_port'>)
);

export interface AssistantMessage extends ModelSelection {
  locale?: import('./locale.ts').AppLocale;
  id: string;
  flow_id: string;
  focus?: AssistantFocus;
  role: 'user' | 'assistant';
  actor: string;
  body: string;
  intent: 'draft' | 'tidy' | 'chat';
  questions: AssistantQuestion[];
  proposal: AssistantProposal | null;
  /** Said with Submarine, whose own model answers. nodes: what the answer was about. */
  submarine?: { nodes?: string[]; edit?: import('./submarineTalk.ts').TalkEdit };
  agent: AgentName | null;
  status: 'pending' | 'done' | 'error' | 'canceled';
  error: string | null;
  created_at: string;
  updated_at: string;
}

// ---------------- 실행 ----------------
export type RunStatus = 'running' | 'waiting' | 'completed' | 'failed' | 'cancelled';
export type StepStatus =
  | 'ready'            // 수행 대기
  | 'claimed'          // 에이전트가 가져감(임대 중)
  | 'waiting_approval' // 사람 승인 대기
  | 'approved'         // 승인됨, 실행기가 곧 실행
  | 'running'          // 실행기가 task 실행 중
  | 'needs_check'      // 작업 결과 불명, 사람 확인 필요
  | 'done'
  | 'rejected'         // 승인 거절(거절 경로로 진행)
  | 'failed'
  | 'skipped'
  | 'superseded';      // 앞선 방문에서 파생되어 재시도로 대체된 단계

export interface StepArrival {
  node_id: string;
  visit: number;
  edge: string;
}

/** What an agent is doing right now, as its own CLI reports it. Never stored: it is gone when the step ends. */
export interface StepDoing {
  phase: 'thinking' | 'searching' | 'reading' | 'writing' | 'drawing' | 'each';
  /** What it has looked up so far, newest last. */
  about: string[];
}

export interface StepVisit {
  run_id: string;
  node_id: string;
  visit: number;          // 같은 노드의 몇 번째 방문인지(1부터)
  status: StepStatus;
  attempt: number;
  lease_until: string | null;
  claimed_by: string | null;
  input: unknown;
  output: unknown;
  outcome: string | null; // decision·approval 결과
  error: string | null;
  /** Localizable system failure. A user note or an external error stays in error. */
  errorText?: import('./automations.ts').AutomationMessage;
  updated_at: string;
  /** 이 방문을 활성화한 도착들. 이전 저장 형식에는 없다. */
  from?: StepArrival[];
  /** The server went away once while an agent was at it. */
  cut?: true;
  doing?: StepDoing;
}

export interface CommandInvocation {
  argv: string[];
  cwd: string;
}

export interface CommandFileIdentity {
  realpath: string;
  sha256: string;
}

export interface CommandIdentity {
  cwd_realpath: string;
  executable: CommandFileIdentity;
  files: (CommandFileIdentity & { index: number })[];
}

export interface CommandArgs extends CommandInvocation {
  identity: CommandIdentity;
}

export interface TrustedCommand extends CommandInvocation {
  identity?: CommandIdentity; // Legacy entries can be listed and revoked.
  flow_id: string;
  node_id: string;
  command_hash: string;
}

export interface Approval {
  run_id: string;
  node_id: string;
  visit: number;
  args: unknown;          // 사람에게 보여 준 실제 인자
  args_hash: string;
  status: 'pending' | 'approved' | 'rejected';
  decided_by: string | null;
  decided_at: string | null;
  trusted?: true;
  requires_reapproval?: true;
}

export interface Run {
  /** Keep the output language binding even if the schedule is later removed. */
  automated?: true;
  /** Frozen for every visit, including after approval or restart. Missing on pre-language runs. */
  locale?: import('./locale.ts').AppLocale;
  id: string;
  flow_id: string;
  flow_rev: number;
  status: RunStatus;
  inputs: Record<string, unknown>;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface RunEvent {
  run_id: string;
  seq: number;
  type: string;
  node_id: string | null;
  visit: number | null;
  actor: string;
  /** An automatic start or a runner-initiated model claim. Human names alone never imply either. */
  actorKind?: 'automation' | 'model';
  payload: unknown;
  ts: string;
}

export interface RunDetail {
  run: Run;
  snapshot: FlowDoc;
  steps: StepVisit[];
  approvals: Approval[];
  events: RunEvent[];
  /** Where it runs, when that is not the server. */
  place?: import('./machines.ts').RunPlace;
}

/** 에이전트가 받는 단계 묶음 */
/** 실행 탭이 제안하는 단계 하나. 적용하기 전까지 보드는 그대로다. */
export interface PlanStep {
  id: string;
  /** any: 갈라진 길 가운데 먼저 온 하나로 이어 가는 OR 게이트. 새 단계에만 쓴다. */
  who: 'write' | 'agent' | 'approval' | 'decision' | 'any' | 'note';
  task: string;
  /** 새로 만들 단계의 제목과 앞 단계 */
  title?: string; after?: string[];
  /** 앞의 decision에서 어떤 결과일 때 오는 길인지 */
  when?: string;
  agent?: AgentName; model?: string; effort?: string; web?: boolean;
  /** write: 부탁에서 옮긴 답. 없으면 ask로 묻는다. */
  answer?: string; ask?: string;
  outcomes?: string[];
  /** agent: 글이 아닌 결과를 만드는 단계 */
  makes?: import('./cards.ts').MakeSpec;
  /** agent: 앞 단계 목록의 항목마다 따로 */
  each?: boolean;
  /** write: 글 대신 고르거나 조절하거나 파일을 붙이는 입력 */
  control?: import('./controls.ts').Control;
  /** write: 함께 묶어 놓을 입력들의 이름 */
  section?: string;
}
export interface FlowPlan { steps: PlanStep[]; /** 부탁 가운데 할 수 없거나 다르게 하는 것 */ limits: string[]; presets?: import('./controls.ts').Preset[] }
export interface PolishedGoal { goal: string; asks: { label: string; question: string }[] }

export interface StepPacket {
  locale?: import('./locale.ts').AppLocale;
  /** The saved output language of a scheduled run takes precedence over its examples and input data. */
  automated?: true;
  run_id: string;
  node_id: string;
  visit: number;
  lease_token: string;
  lease_until: string;
  kind: NodeKind;
  title: string;
  instructions: string;
  /** 보드 전체의 목표 */
  goal?: string;
  /** 이미지 엔진에 그대로 넘길 글. 있으면 모델을 거치지 않는다. */
  brief?: string;
  /** 이 단계가 읽을 파일. 가까운 단계의 것부터. */
  files?: import('./files.ts').StepFile[];
  /** 항목마다 따로 하는 단계가 받은 목록 */
  items?: import('./works.ts').ListItem[];
  /** 그 목록이 사용자가 고른 값들이면, 고른 입력 */
  picked_in?: { id: string; title: string };
  /** 그중 지금 맡은 하나 */
  item?: import('./works.ts').ListItem & { at: number; of: number };
  /** inputs.steps에 있는 단계의 제목 */
  names?: Record<string, string>;
  inputs: Record<string, unknown>;   // run.inputs + 이전 단계 출력(steps)
  ports?: { inputs: Port[]; outputs: Port[] };
  output_schema: JsonSchema | null;  // decision이면 {outcome: enum}
  /** 글 대신 만들 것. 그림이면 무엇을 그릴지로 답하고 서버가 따로 그린다. */
  makes?: import('./cards.ts').MakeSpec;
  model?: string;
  effort?: string;
  skills: SkillRef[];
  missing_skills?: string[];
  tools_allow: string[];
  tools_deny: string[];
  submit_hint: string;
}

// ---------------- 실시간 메시지(WebSocket /ws) ----------------
export interface PresenceParticipant {
  actor: string;
  flow_id: string;
  flow_title: string;
  has_cursor: boolean;
  selection: { kind: 'node' | 'edge'; id: string; title: string }[];
}

export interface TalkView {
  id: string;
  program: 'codex' | 'claude' | 'grok';
  title: string;
  opened_at: string;
  folded: boolean;
  pages: { flow_id: string; title: string; summary: string; at: string }[];
}
export interface Follower { talk: string; program: TalkView['program']; told_at?: string }

export type ClientMsg =
  | { type: 'hello'; flow_id: string; actor: string; token?: string; observer?: boolean; talk?: string; follow?: true; rev?: number; visit?: number }
  | { type: 'told'; flow_id?: string }
  /** From a conversation that follows: it is at this stay now, and does not need those before it any more. */
  | { type: 'seen'; visit: number }
  | { type: 'ops'; ops: Op[]; client_seq: number; locale?: import('./locale.ts').AppLocale; expectedTitles?: [string,string][]; base_rev?: number; require_rev?: number }
  | { type: 'presence'; cursor: { x: number; y: number } | null; selection: string[] };

export type ServerMsg =
  | { type: 'followers'; followers: Follower[] }
  | { type: 'follow_moved'; flow_id: string }
  | { type: 'follow_ended' }
  | {type:'links_changed'}
  | {type:'projects_changed'}
  | {type:'automations_changed'}
  | {type:'machines_changed'}
  | {type:'room_changed'}
  | {type:'chat'; message:ChatMessage}
  | { type: 'snapshot'; session?:string; doc: FlowDoc; threads: Thread[]; assistant?: AssistantMessage[]; selections?: {actor:string;selection:string[]}[];
      /** For a conversation that follows: which of its stays at a board this is. It names it when its line comes back. */ visit?: number }
  /** Before a snapshot, for a conversation that lost its line: the edits since the revision it named, with who made each. */
  | { type: 'missed'; edits: Extract<ServerMsg, { type: 'ops'; rev: number }>[] }
  | { type: 'ops'; rev: number; ops: Op[]; actor: string; client_seq?: number; from?: 'screen' | 'guest' | 'program'; talk?: string }
  | { type: 'ops_rejected'; client_seq: number; error: string }
  | { type: 'threads'; threads: Thread[] }
  | { type: 'assistant'; messages: AssistantMessage[] }
  | { type: 'brain'; version:number }
  | { type: 'run'; run: RunDetail }
  | { type: 'doing'; run_id: string; node_id: string; visit: number; doing: StepDoing }
  | { type: 'presence'; observer?: boolean; actor: string; color: string; cursor: { x: number; y: number } | null; selection: string[]; roomRole?: 'owner' | 'editor' }
  | { type: 'left'; actor: string };

/** Only non-executable brainstorming boards have editable frame boundaries. */
export const isBrainCanvas = (doc: Pick<FlowDoc, 'flow'>) =>
  doc.flow.mode === 'concept' && doc.flow.brainstorm === true;
