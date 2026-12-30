import { ui, useLanguage } from './i18n.ts';
import { PieceTools } from './Pieces.tsx';
import {boardAcceptsInput} from './canvasKeys.ts';
import {useReactFlow,useViewportStore} from '@xyflow/react';
import {createPortal} from 'react-dom';
import {createContext,useContext,useState,useEffect,useLayoutEffect,useRef,type CSSProperties,type PointerEvent as ReactPointerEvent} from 'react';
import {EdgeLabelRenderer,Handle,Position,useUpdateNodeInternals,type Edge,type EdgeProps,type Node,type NodeProps} from '@xyflow/react';
import {LINK_TROUBLE,contrastText,controlShort,isWork,resolveNodeStyle,type FlowDoc,type FlowEdge,type FlowNode,type LintIssue,type NodeShape,type Port,type StepStatus} from '@aflow/core';
import {filesTall,GROUP_HEAD,NAME_BAND,PORT_ROW,edgePort,isNamed,portNames,portsOf,type Change,type Target} from './diagram.ts';
import { canvasNumber, numberedPort, portCaption } from './diagram.ts';
import {canAddPort,unstated,type PortList} from './portCommands.ts';
import {openPort,type borderPlaces,type wirePaths} from './wirePaths.ts';
import {isArrow,titleKey,titleEdit,type TitleAction,type TitleMode} from './canvasKeys.ts';
import {gatePath,outlineInset,shapeDetail,shapeInsets,shapePath} from './shapes.ts';
import {agentLabels,itemTitle,kindLabels,stepLabels} from './labels.ts';
import {Icon,SocketGlyph} from './icons.tsx';
import {Orb,type Doing} from './Doing.tsx';
import {AgentMark,fullModel,makerOf} from './AgentMark.tsx';
import {Aurora} from './glow.tsx';
import {NodeInput,NodeModel,fillLabel} from './NodeInput.tsx';
import {NodeFiles} from './files.tsx';
import type {TitleConflict} from './titleConflicts.tsx';
import type {RunRouteState} from './RunPlayback.ts';
import type {Participant} from './realtime.ts';
import {DiscussionMarker} from './canvasDiscussion.tsx';
import {guideOf,planBranch,type Branch} from './branchCurve.ts';
import {aim,headsOf,shorten,tipOf} from './wireTip.ts';
import type {Beside,Drawn} from './wireHops.ts';
import {FlowPulse} from './FlowPulse.tsx';
import {SkinFace,hullPath,partOf,roundBox,skinRound} from './Skin.tsx';
import './skins.css';

/** How long a group takes to open or close, together with the neighbours that make room. */

type IdleSockets = { input: boolean; output: boolean };

// Use the displayed graph: folded modules can remove edges without editing the document.
export function idleSockets(view: FlowDoc, visible: FlowNode[]) {
  const idle = new Map<string, IdleSockets>();
  const ids = new Set(visible.map(node => node.id));
  for (const node of visible) {
    idle.set(node.id, { input: unstated(node, 'inputs'), output: unstated(node, 'outputs') });
  }
  for (const edge of view.edges) {
    if (!ids.has(edge.source) || !ids.has(edge.target)) continue;
    // Inside a group its input is where a line starts, and its output where one ends.
    idle.get(edge.source)![edgePort(view, edge, 'source').inner ? 'input' : 'output'] = false;
    idle.get(edge.target)![edgePort(view, edge, 'target').inner ? 'output' : 'input'] = false;
  }
  return idle;
}

export type Common = {
  idle?: IdleSockets;
  usage?: number;
  item: FlowNode; count: number; status?: StepStatus; doing?: Doing; owner?: string; horizontal: boolean; width: number; height: number;
  remote: Participant[]; issue?: LintIssue['level']; change?: Change; editing: TitleMode | false; picked: boolean;
  look: ReturnType<typeof resolveNodeStyle>; children: number;
  /** The skin of the board. Left out for the classic look. */
  skin?: string;
  /** The one node in hand: it offers its pin and new sockets. */
  handy: boolean;
  /** It came with a linked board, so nothing about it is changed here. */
  quoted?: boolean;
  /** Sockets may be added and named here. */
  sockets: boolean;
  /** The socket being named right now. */
  naming?: string;
  port: PortAction; pin: (id: string) => void;
  /** Values can be turned, and the model changed, on the node itself. */
  free?: boolean;
  /** What the node needs can be written right here. open: it is being written now. */
  fill?: 'offer' | 'open'; setFill: (id: string | null) => void;
  /** The step said something that can be read in full. */
  said?: boolean; /** What it said is what the run was for. */ final?: boolean; openResult?: (id: string) => void;
  rename: (id: string, title: string | null, action: TitleAction) => boolean; openThread: (target: Target) => void;
  toggle: (id: string) => void;
  /** Where the ports of a group sit along its border. */
  places?: ReturnType<typeof borderPlaces>;
  /** Passages of the original text behind a generated step. */
  sources: number; openSources: (id: string, at: Element) => void; openBasis: (id: string) => void;
};
export type PortAction = (id: string, list: PortList, change: { add: true } | { edit: string } | { name: string; label: string | null; cancel?: boolean } | { remove: string }) => void;
type TileNode = Node<Common, 'flowNode'>;
type GroupNode = Node<Common, 'flowGroup'>;
export type DiagramNode = TileNode | GroupNode;
export type LineData = {
  /** It came with a linked board. */
  quoted?: boolean;
  planned?:Drawn;
  /** The colors of the two cards a line joins. It runs from one into the other. */
  blend?: [string, string];
  /** The title colors of the groups this line runs across. */
  titles?: string[];
  /** Lines step over each other where they cross. Only very large boards fall back to a band under each line. */
  casing?: boolean;
  item: FlowEdge; count: number; remote: Participant[]; change?: Change; issue?: LintIssue['level'];
  parallel: number; color: string; width: number; dash?: string; typeName?: string; typeColor?: string; outline: boolean;
  /** on: touches what the user is looking at; off: something else is in focus. */
  focus?: 'on' | 'off';
  /** Moves the handle that tells the line which way to go. null lets it find its own way again. */
  pull?: (id: string, bend: { x: number; y: number } | null) => void;
  /** Opens the box that names the line, beside where it was pointed at. */
  name?: (id: string, at: { x: number; y: number }) => void;
  /** Its condition as people read it. */
  when?: string;
  /** The line as it would run with the handle there. */
  reroute?: (id: string, bend: { x: number; y: number }) => Branch | undefined;
  direction: 'start'|'end'|'both'|'none';
  highlighted?: boolean;
  /** Triangles travel along the line: 'flow' for focus or the always-on view, 'run' for a step a run is moving through. */
  motion?: 'flow' | 'run';
  route?: RunRouteState;
  /** Runs above the floors of groups, or steps over a line that does. */
  high?: boolean; stepsHigh?: boolean[]; under?: Beside[];
  openThread: (target: Target) => void;
};
export type DiagramEdge = Edge<LineData, 'flowEdge'>;

export function CommentBadge({ count, open }: { count: number; open: () => void }) {
  if (!count) return null;
  return <button type="button" className="comment-count nodrag nopan" title={ui(count===1?'열린 주석 1개':'열린 주석 {0}개',canvasNumber(count))}
    aria-label={ui(count===1?'열린 주석 1개':'열린 주석 {0}개',canvasNumber(count))} onClick={(event) => { event.stopPropagation(); open(); }}>
    <Icon name="comment" />{count}
  </button>;
}

function Names({ people }: { people: Participant[] }) {
  if (!people.length) return null;
  return <span className="remote-names">{people.map((person) =>
    <span key={person.actor} className="remote-name" style={{ background: person.color }}>{person.label ?? person.actor}</span>,
  )}</span>;
}

function InlineTitle({ item, rename, mode }: Pick<Common, 'item' | 'rename'> & { mode: TitleMode }) {
  const input = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  const composing = useRef(false);
  const ready = mode === 'ready';
  // The browser owns the same input from the first IME event through commit. Never replay keydown as text.
  const original = useRef(item.title);
  const unresolved = useRef<TitleConflict | null>(null);
  const initial = useRef(ready || mode === 'create' && item.kind === 'draft' ? '' : item.title);
  useLayoutEffect(() => { input.current?.focus({ preventScroll: true }); input.current?.select(); }, []);
  function finish(action: TitleAction) {
    if (done.current) return;
    done.current = true;
    // Changing focus fires blur synchronously. Submit the title only once, even when creating the next node.
    const draft=input.current?.value??'';
    const title=action==='cancel'||draft===initial.current?null:titleEdit(original.current,item.title,draft);
    if(title===false){
      done.current=false;
      unresolved.current = { title: item.title, draft, id: item.id };
      input.current?.dispatchEvent(new CustomEvent('title-conflict',{bubbles:true,detail:unresolved.current}));
      return;
    }
    if (action === 'cancel' && unresolved.current) {
      input.current?.dispatchEvent(new CustomEvent('title-resolved', { bubbles: true, detail: unresolved.current }));
    }
    if (!rename(item.id, title, action)) done.current = false;
  }
  return <input className="inline-title nodrag nopan" ref={input} defaultValue={initial.current}
    aria-label={ready ? ui('{0} 선택됨. 입력하면 제목을 바꿉니다.',itemTitle(item.title)) : ui('노드 제목 편집')}
    data-title-ready={ready ? '' : undefined} tabIndex={ready ? -1 : undefined}
    placeholder={ui('노드 제목')} onDoubleClick={(event) => event.stopPropagation()}
    onCompositionStart={() => { composing.current = true; }}
    onCompositionEnd={() => { composing.current = false; }}
    onBlur={() => finish('blur')}
    onKeyDown={(event) => {
      // Let React Flow see selection modifiers until the user starts editing.
      if (!ready) event.stopPropagation();
      if (composing.current) return;
      const action = titleKey(event.nativeEvent, event.currentTarget, mode);
      if (!action) return;
      event.preventDefault();
      if (!event.repeat || isArrow(action)) finish(action);
    }} />;
}

/** Shapes whose outline a beam can follow. The others shine from their own outline. */
const boxy = new Set<NodeShape>(['rect', 'rounded', 'pill', 'document', 'memo', 'bubble']);
const ringRadius: Record<NodeShape, string> = {
  rect: '8px', rounded: '15px', pill: '999px', circle: '50%', diamond: '10px', hexagon: '10px', parallelogram: '10px', document: '10px', cylinder: '12px',
  memo: '10px', bubble: '18px',
};

function nodeVars(look: Common['look'], extra: CSSProperties = {}): CSSProperties {
  return {
    '--node-fill': look.fill, '--node-border': look.border === 'none' ? 'transparent' : look.border,
    '--node-border-width': look.border_width + 'px', '--node-text': look.text, '--node-size': look.font_size + 'px',
    '--node-weight': look.bold ? 600 : 400, '--node-style': look.italic ? 'italic' : 'normal',
    '--node-decoration': [look.underline && 'underline', look.strike && 'line-through'].filter(Boolean).join(' ') || 'none',
    '--node-align': look.align, '--socket': look.socket, '--socket-ink': contrastText(look.socket), ...extra,
  } as CSSProperties;
}

function stateClasses(data: Common, selected: boolean) {
  return [selected || data.picked ? 'is-selected' : '', data.status ? 'step-' + data.status : '', data.issue ? 'issue-' + data.issue : '',
    data.remote.length ? 'has-remote' : '', data.change ? 'preview-' + data.change : '', 'shadow-' + data.look.shadow].filter(Boolean).join(' ');
}

/** One socket handle: a circle with › pointing along the flow. */
function Socket({ id, type, position, style, look, horizontal, title, className, idle, takes = true }: {
  id: string; type: 'source' | 'target'; position: Position; style: CSSProperties; look: Common['look']; horizontal: boolean;
  title?: string; className?: string; idle?: boolean; takes?: boolean;
}) {
  return <Handle id={id} type={type} position={position} style={style} title={title} className={className} isConnectableEnd={takes}>
    <span className={'socket-glyph' + (idle ? ' idle-socket-glyph' : '')} style={{ display: 'block', transform: horizontal ? undefined : 'rotate(90deg)' }}>
      <SocketGlyph fill={look.socket} ink={contrastText(look.socket)} />
    </span>
  </Handle>;
}

/** Positions sockets along one side: labelled rows under the title, or evenly spread when the ports carry no labels. */
function portPlaces(ports: Port[], labelled: boolean, length: number, top: number) {
  return ports.map((port, index) => labelled ? top + index * PORT_ROW + PORT_ROW / 2 : (length * (index + 1)) / (ports.length + 1));
}

/** Names beside the sockets of one side. A single socket without a name shows one while it is being asked for. */
const shownNames = ({ item, naming }: Common, list: PortList) => {
  const side = list === 'inputs' ? 'in' : 'out';
  const names = portNames(item, side);
  return names ? portsOf(item,side).map((port,i)=>portCaption(port,list,i+1))
    : naming?.startsWith(list) ? [numberedPort(list,1)] : undefined;
};

/** A socket's name. Double-click to change it; a new socket asks for one right away. */
function PortName({ data, id, list, port, text }: { data: Common; id: string; list: PortList; port: Port; text: string }) {
  const done = useRef(false), input = useRef<HTMLInputElement>(null);
  const editing = data.naming === list + ':' + port.id;
  useLayoutEffect(() => { if (editing) { done.current = false; input.current?.focus({ preventScroll: true }); input.current?.select(); } }, [editing]);
  const finish = (label: string | null, cancel?: boolean) => { if (!done.current) { done.current = true; data.port(id, list, { name: port.id, label, cancel }); } };
  if (editing) return <span className="port-edit nodrag nopan"><input ref={input} className="port-name-input nodrag nopan" aria-label={list === 'inputs' ? ui('입력 이름') : ui('출력 이름')}
    defaultValue={isNamed(port)||port.labelLiteral ? port.label : ''} placeholder={text} maxLength={60}
    onDoubleClick={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()}
    onBlur={(event) => finish(event.currentTarget.value.trim() || null)}
    onKeyDown={(event) => {
      event.stopPropagation();
      if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
      if (event.key === 'Enter' || event.key === 'Tab') { event.preventDefault(); finish(event.currentTarget.value.trim() || null); }
      else if (event.key === 'Escape') { event.preventDefault(); finish(null, true); }
    }} />
    {canAddPort(data.item, list) && <button type="button" className="port-remove" title={ui('연결점 지우기')} aria-label={list === 'inputs' ? ui('입력 연결점 지우기') : ui('출력 연결점 지우기')}
      onPointerDown={(event) => { event.preventDefault(); event.stopPropagation(); }} onMouseDown={(event) => event.preventDefault()} onDoubleClick={(event) => event.stopPropagation()}
      onClick={(event) => { event.stopPropagation(); if (!done.current) { done.current = true; data.port(id, list, { remove: port.id }); } }}><Icon name="close" size={10} /></button>}</span>;
  return <span className={'port-name' + (isNamed(port)||port.labelLiteral ? '' : ' is-auto')} title={port.description || text}
    onDoubleClick={(event) => { if (!data.sockets) return; event.stopPropagation(); data.port(id, list, { edit: port.id }); }}>{text}{port.required ? ' *' : ''}</span>;
}

/** Which side of a node the pointer is at. The button it brings stays long enough to be reached. */
function useNearSocket(data: Common) {
  const [side, set] = useState<PortList>(), timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const leave = () => { window.clearTimeout(timer.current); timer.current = window.setTimeout(() => set(undefined), 320); };
  const over = (event: ReactPointerEvent<Element>) => {
    if (!data.sockets || event.buttons || event.pointerType === 'touch') return;
    const at = (event.target as Element).closest('.react-flow__handle:not(.inner),.port-add');
    if (!at) { if (side) leave(); return; }
    window.clearTimeout(timer.current);
    set(at.matches('.target,.is-inputs') ? 'inputs' : 'outputs');
  };
  return [side, { onPointerOver: over, onPointerLeave: leave, onPointerDown: (event: ReactPointerEvent<Element>) => { if (!(event.target as Element).closest('.port-add')) set(undefined); } }] as const;
}

/** One more socket, right after the last one of the side the pointer is at. */
function PortAdd({ data, id, side: list, last }: { data: Common; id: string; side?: PortList; last: (list: PortList) => number }) {
  if (!list || !data.sockets || data.naming || data.editing && data.editing !== 'ready' || !canAddPort(data.item, list)) return null;
  const name = list === 'inputs' ? ui('입력 추가') : ui('출력 추가'), at = last(list) + 11;
  return <button type="button" className={'port-add nodrag nopan is-' + list + (data.horizontal ? '' : ' is-vertical')} style={data.horizontal ? { top: at } : { left: at }}
    title={name} aria-label={name} onDoubleClick={(event) => event.stopPropagation()}
    onClick={(event) => { event.stopPropagation(); data.port(id, list, { add: true }); }}><Icon name="plus" size={11} /><span>{name}</span></button>;
}
export function PinButton({ data, id }: { data: Common; id: string }) {
  if (data.quoted || !data.item.fixed && !data.handy) return null;
  const label = data.item.fixed ? ui('위치 고정 풀기') : ui('위치 고정');
  const title = itemTitle(data.item.title);
  return <button type="button" className="pin-button nodrag nopan" aria-pressed={!!data.item.fixed} aria-label={ui(data.item.fixed?'{0} 위치 고정 풀기':'{0} 위치 고정',title)} title={label}
    onDoubleClick={(event) => event.stopPropagation()} onClick={(event) => { event.stopPropagation(); data.pin(id); }}><Icon name="pin" size={13} /></button>;
}

/** What is read or used while a board is seen from afar keeps its size. */
const useGrown = () => useViewportStore((state) => Math.round(Math.min(2.5, Math.max(1, 1 / state.transform[2])) * 10) / 10);
/** What the step is doing now, in the middle of its own card. */
function NodeLive({ data, box }: { data: Common; box: CSSProperties }) {
  const { doing, item, look, height } = data, now = doing!.about.at(-1), roomy = height >= 84;
  return <div className="node-live" style={box} data-roomy={roomy || undefined}>
    <span className="node-live-title">{itemTitle(item.title)}</span>
    <span className="node-live-now"><Orb state={doing!.orb} size={roomy ? 32 : 20} on={contrastText(look.text) === '#ffffff' ? 'light' : 'dark'} /><b>{doing!.label}</b></span>
    {roomy && now && <small>{now}</small>}
  </div>;
}

/** A finished step carries a check on its corner. When it said something, the check opens it. */
function DoneMark({ id, title, open }: { id: string; title: string; open?: (id: string) => void }) {
  if (!open) return <span className="done-mark" title={ui('완료')}><Icon name="check" size={11} /></span>;
  return <button type="button" className="done-mark nodrag nopan" aria-label={ui('{0} 결과 보기',title)} onDoubleClick={(event) => event.stopPropagation()}
    onClick={(event) => { event.stopPropagation(); open(id); }}><Icon name="check" size={11} /><span>{ui('결과 보기')}</span></button>;
}

function FillIn({ data, id }: { data: Common; id: string }) {
  return <NodeInput id={id} setOpen={data.setFill} scale={useGrown()} />;
}

function StateExtras({ data, id }: { data: Common; id: string }) {
  const card = data.item.kind !== 'group', ask = card ? fillLabel(data.item) : undefined;
  return <>
    {(data.count > 0 || card && !data.quoted && (data.item.fixed || data.handy || data.fill && ask)) && <span className="node-flags">
      <CommentBadge count={data.count} open={() => data.openThread({ type: 'node', id })} />
      {data.fill && ask && <button type="button" className="pin-button is-fill nodrag nopan" aria-expanded={data.fill === 'open'} data-empty={!data.item.body?.trim() && !data.item.answer?.trim() || undefined} aria-label={ui('{0} · {1}',itemTitle(data.item.title),ask)} title={ui('{0} (⌘ Enter)',ask)}
        onDoubleClick={(event) => event.stopPropagation()} onClick={(event) => { event.stopPropagation(); data.setFill(data.fill === 'open' ? null : id); }}><Icon name="pencil" size={12} /></button>}
      {card && <PinButton data={data} id={id} />}
    </span>}
    {data.status === 'done' ? <DoneMark id={id} title={itemTitle(data.item.title)} open={data.said ? data.openResult : undefined} /> :
      data.status && !data.doing && <span className={'step-badge step-' + data.status}>{stepLabels[data.status]}</span>}
    {data.fill === 'open' && !data.naming && data.editing !== 'rename' && data.editing !== 'create' && <FillIn data={data} id={id} />}
    <Names people={data.remote} />
    <DiscussionMarker id={id} title={itemTitle(data.item.title)}
      portGap={data.horizontal ? undefined : data.width / (portsOf(data.item, 'out').length + 1)} />
  </>;
}

// React Flow measures new nodes on mount. Refresh only when the mounted
// handles actually change, not once per node on every pan into a new tile.
function useChangedPorts(id:string,key:string){
  const refresh=useUpdateNodeInternals();
  const prior=useRef(key);
  useEffect(()=>{
    if(prior.current!==key){prior.current=key;refresh(id);}
  },[id,key,refresh]);
}

function FlowTile({ data, selected, id }: NodeProps<TileNode>) {
  useLanguage();
  const { item, look, horizontal, width: w, height: h, editing, rename } = data;
  const inputs = portsOf(item, 'in'), outputs = portsOf(item, 'out');
  const gate = item.kind === 'gate', skin = data.skin, drawn = gate && !skin;
  const [near, sockets] = useNearSocket(data);
  // A picture needs a straight edge to stand on.
  const shape: NodeShape = skin || item.files?.length && !item.style?.shape ? 'rounded' : look.shape;
  const d = drawn ? gatePath(item.gate === 'and' ? 'and' : 'or', w, h) : shapePath(shape, w, h, look.border_width / 2 + 0.5);
  const detail = drawn ? null : shapeDetail(shape, w, h, look.border_width / 2 + 0.5);
  const inset = gate ? { x: 12, y: 6 } : shapeInsets(shape, w, h);
  const namesIn = shownNames(data, 'inputs'), namesOut = shownNames(data, 'outputs');
  const rows = horizontal && !!(namesIn || namesOut);
  const titleBox = !horizontal && (namesIn || namesOut) ? { left: inset.x, right: inset.x, top: Math.max(inset.y, namesIn ? NAME_BAND + 4 : 0), bottom: Math.max(inset.y, namesOut ? NAME_BAND + 4 : 0) } : rows ? { left: inset.x, right: inset.x, top: 6, height: 34 } : { left: inset.x, right: inset.x, top: inset.y, bottom: inset.y };
  const attached = filesTall(item);
  // On a map the line runs on through the station.
  const through = skin === 'metro' && !gate, neckIn = through && inputs.length === 1 && !namesIn && !data.idle?.input, neckOut = through && outputs.length === 1 && !namesOut && !data.idle?.output;
  const hull = skin === 'colony' || skin === 'stack', round = skin ? skinRound(skin) : undefined;
  if (attached && 'bottom' in titleBox) titleBox.bottom = Number(titleBox.bottom) + attached;
  const configuredAgent = item.agent && (item.kind === 'agent' || (item.kind === 'decision' && !item.rule)) ? (item.agent === 'antigravity' ? 'Agy' : agentLabels[item.agent]) : '';
  const agent = data.owner ?? (configuredAgent && data.status === 'done' ? ui('담당 기록 없음') : configuredAgent);
  // The top edge holds the inputs when the flow runs downwards, so the tag stays short there.
  const chip = isWork(item) ? [!horizontal && item.kind === 'agent' && agent ? '' : kindLabels[item.kind], agent].filter(Boolean).join(' · ') : '';
  const maker = item.kind === 'agent' || item.kind === 'decision' && !item.rule ? makerOf(item) : undefined;
  const external = item.kind === 'task' && item.effects === 'external';
  const working = data.status === 'claimed' || data.status === 'running';
  const pointed = shape === 'diamond' || shape === 'circle';
  const remote = (data.remote.length ? { '--remote-color': data.remote[0].color } : {}) as CSSProperties;
  const inPlaces = portPlaces(inputs, rows, horizontal ? h : w, 40);
  const outPlaces = portPlaces(outputs, rows, horizontal ? h : w, 40);
  // Sockets sit on the drawn outline, so slanted and round shapes keep them on their edge.
  const side = (place: number, edge: 'start' | 'end'): CSSProperties => {
    const key = horizontal ? (edge === 'start' ? 'left' : 'right') : (edge === 'start' ? 'top' : 'bottom');
    const t = Math.min(1, Math.abs(place - h / 2) / (h / 2));
    // The OR gate's back is a concave curve: inputs sit on it, deepest at the middle.
    const inset = drawn ? (edge === 'start' && horizontal && item.gate !== 'and' ? (w - 3) * 0.11 * (1 - t * t) : 0) : outlineInset(shape, key, place, w, h);
    return horizontal ? { top: place, [key]: inset } : { left: place, [key]: inset };
  };
  // Sockets move without a new size too: while one is being named, or when the outline changes.
  useChangedPorts(id, JSON.stringify([horizontal, w, h, inputs.map((p, i) => [p.id, side(inPlaces[i], 'start')]), outputs.map((p, i) => [p.id, side(outPlaces[i], 'end')])]));

  return <div className={'flow-node kind-' + item.kind + ' ' + stateClasses(data, selected) + (pointed ? ' is-pointed' : '') + (data.doing ? ' is-live' : '') + (contrastText(look.text) === '#ffffff' ? ' is-pale' : '') + (data.final ? ' is-final' : '') + (item.part?.off ? ' is-off' : '') + (item.part?.by ? ' is-added' : '') +
    (skin ? ' skinned p-' + partOf(item).part + ' f-' + item.kind + (item.group ? ' in-group' : '') + (attached ? ' has-files' : '') + (rows ? ' has-rows' : !horizontal && (namesIn || namesOut) ? ' has-bands' : '') + (horizontal ? '' : ' is-down') + (neckIn ? ' has-neck-in' : '') + (neckOut ? ' has-neck-out' : '') : '')}
    style={round === undefined ? nodeVars(look, remote) : { ...nodeVars(look, remote), '--round': round + 'px' } as CSSProperties} title={data.owner ? chip : undefined} {...sockets}>
    {hull ? <svg className="node-shape skin-hull" width={w} height={h} viewBox={'0 0 ' + w + ' ' + h} aria-hidden="true"><path d={hullPath(w, h)} /></svg> : !skin && <svg className="node-shape" width={w} height={h} viewBox={'0 0 ' + w + ' ' + h} aria-hidden="true">
      <path d={d} />{detail && <path className="detail" d={detail} />}
    </svg>}
    {working && <Aurora outline={round === undefined ? d : roundBox(w, h, round)} radius={round !== undefined ? round : boxy.has(shape) && !drawn ? shape === 'pill' ? h / 2 : parseInt(ringRadius[shape]) - 3 : undefined} />}
    <span className="node-ring" style={{ borderRadius: drawn ? '14px' : skin === 'capsule' && !attached && !rows ? '32px' : round !== undefined ? round + 4 + 'px' : ringRadius[shape] }} />
    <Chips data={data} id={id} />
    {maker ? <span className={'kind-chip is-agent is-' + maker} title={kindLabels[item.kind] + ' · ' + fullModel(item)}>{item.kind === 'decision' && <span>{kindLabels.decision}</span>}<NodeModel node={item} free={!!data.free} /></span> :
      !skin && chip && <span className="kind-chip"><span>{chip}</span></span>}
    {item.part && !data.status && !data.quoted && <PieceTools item={item} selected={selected} />}
    {data.doing && <NodeLive data={data} box={gate ? { left: 10, right: w * 0.3, top: 0, bottom: 0 } : { left: inset.x * .6, right: inset.x * .6, top: inset.y, bottom: inset.y }} />}
    {skin ? <SkinFace item={item} gate={gate ? item.gate === 'and' ? 'AND' : 'OR' : undefined} free={!!data.free} name={itemTitle(item.title)} by={external ? ui('승인 후 실행') : undefined} box={{ left: 0, right: 0, top: horizontal ? 0 : namesIn ? NAME_BAND : 0, ...(rows ? { height: 40 } : { bottom: attached + (!horizontal && namesOut ? NAME_BAND : 0) }) }}
      title={<>{editing && <InlineTitle key={editing === 'rename' ? 'rename' : 'entry'} item={item} rename={rename} mode={editing} />}
        {(!editing || editing === 'ready') && <span className={'node-title' + (item.title.trim() ? '' : ' is-empty')} title={itemTitle(item.title)}>{item.title.trim() || kindLabels[item.kind]}</span>}</>} /> :
    <div className="node-body" style={gate ? { left: 10, right: w * 0.3, top: 0, bottom: 0 } : titleBox}>
      {editing && <InlineTitle key={editing === 'rename' ? 'rename' : 'entry'} item={item} rename={rename} mode={editing} />}
      {(!editing || editing === 'ready') && (gate ? <span className="node-title">{item.gate === 'and' ? 'AND' : 'OR'}</span> :
        <span className={'node-title' + (item.title.trim() ? '' : ' is-empty')} title={itemTitle(item.title)}>{item.title.trim() || kindLabels[item.kind]}</span>)}
      {!gate && !!item.answer?.trim() && editing !== 'rename' && <span className="node-meta node-answer" title={item.answer}>{item.control ? controlShort(item.control) || item.answer : item.answer}</span>}
      {!gate && external && <span className="node-meta">{ui('외부 작업 · 승인 후 실행')}</span>}
    </div>}
    {!gate && !!item.files?.length && <NodeFiles files={item.files} />}
    {rows && <>
      <div className="ports" style={{ left: 0, top: 40, flexDirection: 'column', width: w / 2 }}>
        {namesIn && inputs.map((port, index) => <div className="port-row" key={port.id}
          style={{ height: PORT_ROW, paddingLeft: 12 + outlineInset(shape, 'left', inPlaces[index], w, h) }}>
          <PortName data={data} id={id} list="inputs" port={port} text={namesIn[index]} /></div>)}
      </div>
      <div className="ports" style={{ right: 0, top: 40, flexDirection: 'column', width: w / 2, alignItems: 'flex-end' }}>
        {namesOut && outputs.map((port, index) => <div className="port-row" key={port.id}
          style={{ height: PORT_ROW, paddingRight: 12 + outlineInset(shape, 'right', outPlaces[index], w, h) }}>
          <PortName data={data} id={id} list="outputs" port={port} text={namesOut[index]} /></div>)}
      </div>
    </>}
    {!horizontal && ([['inputs', inputs, namesIn, inPlaces], ['outputs', outputs, namesOut, outPlaces]] as const).map(([list, ports, names, places]) =>
      names && <div className={'port-band is-' + list} key={list}>{ports.map((port, index) =>
        <div className="port-row" key={port.id} style={{ left: places[index], width: w / (ports.length + 1) - 6 }}>
          <PortName data={data} id={id} list={list} port={port} text={names[index]} /></div>)}</div>)}
    {inputs.map((port, index) => <Socket idle={data.idle?.input} key={'i' + port.id} id={port.id} type="target" horizontal={horizontal} look={look}
      position={horizontal ? Position.Left : Position.Top} style={side(inPlaces[index], 'start')} title={port.label ? portCaption(port,'inputs',index+1) : ui('입력')} />)}
    {item.kind !== 'end' && outputs.map((port, index) => <Socket idle={data.idle?.output} key={'o' + port.id} id={port.id} type="source" horizontal={horizontal} look={look}
      position={horizontal ? Position.Right : Position.Bottom} style={side(outPlaces[index], 'end')} title={port.label ? portCaption(port,'outputs',index+1) : ui('출력')} />)}
    <PortAdd data={data} id={id} side={near} last={(list) => (list === 'inputs' ? inPlaces : outPlaces).at(-1) ?? (horizontal ? h : w) / 2} />
    <StateExtras data={data} id={id} />
  </div>;
}

/** What a card rests on: the original text of a generated step, and the groups that cite it. */
function Chips({ data, id }: { data: Common; id: string }) {
  if (data.quoted || data.editing && data.editing !== 'ready' || !data.usage && !data.sources) return null;
  return <span className="node-chips nodrag nopan">
    {!!data.sources && <button type="button" onClick={(e) => { e.stopPropagation(); data.openSources(id, e.currentTarget); }}>{ui('원문 {0}',canvasNumber(data.sources))}</button>}
    {data.usage && <button type="button" onClick={(e) => { e.stopPropagation(); data.openBasis(id); }}>{ui(data.usage===1?'사용처 1곳':'사용처 {0}곳',canvasNumber(data.usage))}</button>}
  </span>;
}

/** What a linked board says of itself instead of a count: why it is not shown, or that there is nothing on it. */
export function linkNote({ link }: FlowNode, children: number): string | undefined {
  if (!link) return undefined;
  if (!link.state) return ui('원본을 불러오는 중');
  if (link.state !== 'shown') return ui(LINK_TROUBLE[link.state]);
  return children ? undefined : ui('원본 보드가 비어 있습니다');
}

/** A folder: a title row that moves everything inside, and an open floor to drop nodes on. */
function FlowGroup({ data, selected, id }: NodeProps<GroupNode>) {
  useLanguage();
  const { item, look, horizontal, width: w, height: h, editing, rename, toggle, children, places } = data;
  const inputs = portsOf(item, 'in'), outputs = portsOf(item, 'out');
  const namesIn = shownNames(data, 'inputs'), namesOut = shownNames(data, 'outputs');
  const folded = !!item.collapsed, [near, sockets] = useNearSocket(data), note = linkNote(item, children);
  const at = (port: string, input: boolean) => (input ? places?.inputs : places?.outputs)?.get(port) ?? (horizontal ? h : w) / 2;
  const portKey = [folded, horizontal, w, h, !!namesIn, !!namesOut, ...inputs.map((p) => p.id + at(p.id, true)), '|', ...outputs.map((p) => p.id + at(p.id, false))].join();
  useChangedPorts(id, portKey);
  const remote = (data.remote.length ? { '--remote-color': data.remote[0].color } : {}) as CSSProperties;
  const border = (look.border !== 'none' ? { '--group-line': look.border, '--group-line-width': Math.max(1.5, look.border_width) + 'px' } :
    item.style?.fill ? { '--group-line': look.fill, '--group-body': 'color-mix(in srgb,' + look.fill + ' 14%,transparent)' } : {}) as CSSProperties;
  const socket = (port: Port, input: boolean, index: number) => {
    const text = (input ? namesIn : namesOut)?.[index], place = at(port.id, input), named = text !== undefined, side = horizontal ? (input ? 'left' : 'right') : (input ? 'top' : 'bottom');
    // A folded card has no row for the only socket, so its name is typed next to the card.
    const lone = folded && !portNames(item, input ? 'in' : 'out');
    const along = (edge: number): CSSProperties => horizontal ? { top: place, [side]: edge, [input ? 'right' : 'left']: 'auto' } : { left: place, [side]: edge, [input ? 'bottom' : 'top']: 'auto' };
    return <span key={(input ? 'i' : 'o') + port.id}>
      <Socket id={port.id} type={input ? 'target' : 'source'} horizontal={horizontal} look={look} title={text ?? (input ? ui('입력') : ui('출력'))} idle={!named && !!(input ? data.idle?.input : data.idle?.output)}
        position={horizontal ? (input ? Position.Left : Position.Right) : (input ? Position.Top : Position.Bottom)} style={along(0)} />
      {!folded && !item.link && <Socket id={'inner:' + port.id} type={input ? 'source' : 'target'} horizontal={horizontal} look={look} idle={!named}
        title={ui('{0} 안쪽',text ?? (input ? ui('입력') : ui('출력')))} className={'inner' + (named ? '' : ' unnamed')}
        position={horizontal ? (input ? Position.Right : Position.Left) : (input ? Position.Bottom : Position.Top)}
        // Without a name of its own the inner side stays out of sight, so its lines start at the socket on the frame.
        takes={named} style={named ? { ...along(input && !horizontal ? GROUP_HEAD + 14 : 14), transform: horizontal ? 'translate(0,-50%)' : 'translate(-50%,0)' } :
          { ...along(0), transform: horizontal ? 'translate(' + (input ? -50 : 50) + '%,-50%)' : 'translate(-50%,' + (input ? -50 : 50) + '%)' }} />}
      {named && <span className={'group-port-label' + (folded ? ' is-folded' : '')}
        style={horizontal ? { [side]: folded ? 12 : 30, top: !folded ? place - 21 : lone ? h + 5 : place - 8, maxWidth: folded ? w / 2 - 16 : 54 } : folded ? { left: place, [side]: lone ? -27 : 9, transform: 'translateX(-50%)', maxWidth: w / ((input ? inputs : outputs).length + 1) - 6 } : { left: place + 10, [side]: input ? GROUP_HEAD + 6 : 6 }}><PortName data={data} id={id} list={input ? 'inputs' : 'outputs'} port={port} text={text} /></span>}
    </span>;
  };
  const hidden = (input: boolean): CSSProperties => ({ opacity: 0, pointerEvents: 'none', ...(horizontal ? { top: at(input ? openPort.in : openPort.out, input) } : { left: at(input ? openPort.in : openPort.out, input) }) });
  return <div className={'flow-group ' + stateClasses(data, selected) + (folded ? ' is-collapsed' : '') + (item.part?.off ? ' is-off' : '') + (item.part?.by ? ' is-added' : '') + (item.link ? ' is-linked' : '')} data-link-state={item.link && (item.link.state ?? 'loading')} {...sockets} style={{ ...nodeVars(look, remote), ...border }}>
    <div className="group-frame" />
    {item.link && <div className="link-frame" aria-hidden="true"><i /></div>}
    <span className="node-ring" />
    {item.part && !data.status && !data.quoted && <PieceTools item={item} selected={selected} />}
    <div className="group-head" style={folded && !horizontal && portNames(item, 'in') ? { paddingTop: 10 + NAME_BAND } : undefined}>
      <button type="button" className="group-toggle nodrag nopan" disabled={data.quoted} aria-label={ui(folded?'{0} 펼치기':'{0} 접기',itemTitle(item.title))} aria-expanded={!folded}
        title={folded ? ui('펼치기') : ui('접기')} onClick={(event) => { event.stopPropagation(); toggle(id); }}>
        <Icon name={folded ? 'chevronRight' : 'chevronDown'} />
      </button>
      <div className="group-name">
        {item.link && <span className="link-mark" role="img" aria-label={ui('링크한 보드')} title={ui('링크한 보드 · 원본이 바뀌면 함께 바뀝니다')}><Icon name="link" /></span>}
        {editing && <InlineTitle key={editing === 'rename' ? 'rename' : 'entry'} item={item} rename={rename} mode={editing} />}
        {(!editing || editing === 'ready') && <strong title={itemTitle(item.title)}>{itemTitle(item.title)}</strong>}
        {note ? <span className="link-note" title={note}>{note}</span> :
          <small>{[item.role, children ? ui(children===1?'노드 1개':'노드 {0}개',canvasNumber(children)) : ui('비어 있음')].filter(Boolean).join(' · ')}</small>}
      </div>
      <PinButton data={data} id={id} />
    </div>
    <Chips data={data} id={id} />
    {inputs.map((port, index) => socket(port, true, index))}
    {outputs.map((port, index) => socket(port, false, index))}
    {folded && !!item.inputs?.length && <Handle id={openPort.in} type="target" position={horizontal ? Position.Left : Position.Top} isConnectable={false} style={hidden(true)} />}
    {folded && !!item.outputs?.length && <Handle id={openPort.out} type="source" position={horizontal ? Position.Right : Position.Bottom} isConnectable={false} style={hidden(false)} />}
    <PortAdd data={data} id={id} side={near} last={(list) => Math.max(...(list === 'inputs' ? inputs : outputs).map((port) => at(port.id, list === 'inputs')), 0)} />
    <StateExtras data={data} id={id} />
  </div>;
}

/** Steps lie above every line. The ones that pass a line inside a group lie above the floors of groups too. */
export const BridgePlanes = createContext<{ low: SVGSVGElement | null; high: SVGSVGElement | null } | null>(null);

function FlowLine({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data, selected }: EdgeProps<DiagramEdge>) {
  const [held, hold] = useState<{ x: number; y: number }>();
  const { screenToFlowPosition } = useReactFlow();
  const planes = useContext(BridgePlanes), decks = useRef<(SVGPathElement | null)[]>([]);
  if (!data) return null;
  const { item, count, remote, issue, change, parallel, color, width, dash, typeName, typeColor, openThread, focus, motion, route, planned } = data;
  const ends=[{x:sourceX,y:sourceY},{x:targetX,y:targetY}] as const;
  const doors = held ? undefined : planned?.doors, blend = data.blend && !selected && !data.highlighted && !change && !route ? data.blend : undefined;
  const settled=planned&&Math.hypot(sourceX-planned.sx,sourceY-planned.sy)<12&&Math.hypot(targetX-planned.tx,targetY-planned.ty)<12;
  // While a card is on its way, the line keeps the same shape without looking for a way around.
  const course=(settled?held&&(held.x||held.y||item.bend)?data.reroute?.(id,held):planned:undefined)??planBranch(...ends,sourcePosition===Position.Left||sourcePosition===Position.Right,[],[],parallel);
  const reach=headsOf({width,arrow:data.direction}),{d,mid}={...course,...aim(course.d,...reach)};
  // Where lines are not planned, a handle would have nothing to say.
  const { pull } = data, pullable = selected && !!pull && !!planned;
  const {handle,control}=guideOf(...ends,held??(item.bend?.mid?item.bend:{x:0,y:0}));
  function drag(event: ReactPointerEvent<Element>) {
    if (!pullable || event.button !== 0) return;
    event.stopPropagation(); event.preventDefault();
    const x = event.clientX, y = event.clientY, grip = event.currentTarget;
    // The handle goes where the pointer is, also when the line itself is dragged.
    const at = (e: PointerEvent) => {
      const p = screenToFlowPosition({ x: e.clientX, y: e.clientY }, { snapToGrid: false });
      const bend = { x: Math.round(p.x - (sourceX + targetX) / 2), y: Math.round(p.y - (sourceY + targetY) / 2) };
      // Back in the middle means no hint at all.
      return Math.hypot(bend.x, bend.y) < 10 ? { x: 0, y: 0 } : bend;
    };
    const show = (e: PointerEvent) => { if (!boardAcceptsInput(grip)) { stop(); return; } if (Math.hypot(e.clientX - x, e.clientY - y) >= 3) hold(at(e)); };
    const stop = () => {
      window.removeEventListener('pointermove', show); window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', stop); window.removeEventListener('keydown', cancel, true);
      hold(undefined);
    };
    const end = (e: PointerEvent) => {
      stop();
      if (!boardAcceptsInput(grip) || Math.hypot(e.clientX - x, e.clientY - y) < 3) return;
      const bend = at(e);
      if (bend.x || bend.y) pull!(id, bend); else if (item.bend) pull!(id, null);
    };
    const cancel = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape') { if (boardAcceptsInput(grip)) { e.preventDefault(); e.stopPropagation(); } stop(); } };
    window.addEventListener('pointermove', show); window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', stop); window.addEventListener('keydown', cancel, true);
  }
  const halo = change ? { added: 'var(--positive)', updated: 'var(--warning)', deleted: 'var(--negative)' }[change]
    : issue ? (issue === 'error' ? 'var(--negative)' : 'var(--warning)') : selected ? 'var(--accent)' : remote[0]?.color;
  const stroke = data.highlighted && !route && !change ? 'var(--selected-wire)' : blend ? 'url(#blend-' + CSS.escape(id) + ')' : color;
  // Steps lie above every line, so the line itself leaves them out.
  const bridges = settled && !held && planes?.low && planes.high ? planned?.bridges : undefined;
  // The line stops where its head begins, so that a thick one does not cover the point.
  const tip = tipOf(width), heads = reach.map(Boolean);
  const bare = (path: string) => shorten(path, ...reach), short = bare(d);
  const head = (i: 0 | 1, rim?: boolean) => heads[i] ? 'url(#' + CSS.escape((rim ? 'rim-' : 'tip-') + i + '-' + id) + ')' : undefined;
  const headInk = [blend?.[0], blend?.[1]].map((ink) => ink ?? (blend ? color : stroke));
  // A line that is looked at says where its name goes.
  const nameless = selected && !!data.name && !item.label;
  const showLabel = item.label || item.when || typeName || count || remote.length > 0 || nameless;
  const toName = (event: { clientX: number; clientY: number; stopPropagation: () => void }) => { if (!data.name) return; event.stopPropagation(); data.name(id, { x: event.clientX, y: event.clientY }); };
  return <>
    {halo && <path d={d} fill="none" stroke={halo} strokeWidth={width + 6} strokeOpacity={0.32} strokeLinecap="round" />}
    {data.casing && <path className="edge-casing" d={d} fill="none" strokeWidth={width + 5} strokeLinecap="round" />}
    {(heads[0] || heads[1]) && <defs>{([0, 1] as const).flatMap((i) => heads[i] ? [false, ...(data.outline ? [true] : [])].map((rim) =>
      <marker key={i + String(rim)} id={(rim ? 'rim-' : 'tip-') + i + '-' + id} markerUnits="userSpaceOnUse" orient={i ? 'auto' : 'auto-start-reverse'} overflow="visible"
        markerWidth={tip.length} markerHeight={tip.half * 2} refX={0.6} refY={0}>
        <path className="wire-tip" d={'M0 ' + -tip.half + 'L' + tip.length + ' 0L0 ' + tip.half + 'Z'} fill={rim ? 'var(--canvas-ink)' : headInk[i]} stroke={rim ? 'var(--canvas-ink)' : 'none'} strokeWidth={2} strokeLinejoin="round" />
      </marker>) : [])}</defs>}
    {data.outline && <path d={short} fill="none" stroke="var(--canvas-ink)" strokeWidth={width + 2} markerStart={head(0, true)} markerEnd={head(1, true)}
      strokeDasharray={dash} strokeLinecap={dash?.startsWith('0 ') ? 'round' : 'butt'} pointerEvents="none" />}
    <path className="react-flow__edge-interaction" d={d} fill="none" strokeOpacity={0} strokeWidth={20} />
    <path id={id} className="react-flow__edge-path" d={bridges && planned?.rest ? bare(planned.rest) : short} fill="none" markerStart={head(0)} markerEnd={head(1)}
      data-tip={reach.join(' ')}
      style={{ stroke, strokeWidth: width, strokeDasharray: dash, strokeLinecap: dash?.startsWith('0 ') ? 'round' : 'butt',
        opacity: change === 'deleted' ? 0.45 : 1 }} />
    {blend && <defs><linearGradient id={'blend-' + id} gradientUnits="userSpaceOnUse" x1={sourceX} y1={sourceY} x2={targetX} y2={targetY}>
      <stop offset="8%" stopColor={blend[0]} /><stop offset="92%" stopColor={blend[1]} /></linearGradient></defs>}
    {bridges?.map((bridge, i) => createPortal(<g className={'wire-bridge' + (focus ? ' focus-' + focus : '')} data-bridge={id} opacity={change === 'deleted' ? 0.45 : undefined}>
      {bridge.shades.map((shade, k) => <g key={k}><linearGradient id={'shade-' + id + '-' + i + '-' + k} gradientUnits="userSpaceOnUse" x1={shade.from.x} y1={shade.from.y} x2={shade.to.x} y2={shade.to.y}>
        <stop offset="0" stopOpacity="0" /><stop offset=".5" stopOpacity=".62" /><stop offset="1" stopOpacity="0" /></linearGradient>
        <path d={shade.d} fill="none" stroke={'url(#' + CSS.escape('shade-' + id + '-' + i + '-' + k) + ')'} strokeWidth={width + 1} /></g>)}
      <path d={bridge.d} fill="none" stroke={stroke} strokeWidth={width} strokeDasharray={dash} strokeLinecap={dash?.startsWith('0 ') ? 'round' : 'butt'} strokeLinejoin="round" />
      <path ref={(deck) => { decks.current[i] = deck; }} className="flow-triangle" />
    </g>, planes![data.stepsHigh?.[i] ? 'high' : 'low']!, id + i))}
    {settled && data.titles && planned?.heads?.map(({ id: group, box }, i) => <g key={group}>
      <clipPath id={'head-' + id + i}><rect x={box.x} y={box.y} width={box.width} height={box.height} /></clipPath>
      <path className="wire-over-title" d={d} clipPath={'url(#' + CSS.escape('head-' + id + i) + ')'} fill="none" stroke={data.titles![i]} strokeWidth={width} strokeDasharray={dash} /></g>)}
    {settled && doors?.map((at, i) => <circle key={i} className="wire-door" cx={at.x} cy={at.y} r={3.5} stroke={data.highlighted ? 'var(--selected-wire)' : color} strokeWidth={1.6} />)}
    {pullable && <>
      <path className="pull-hit nopan nodrag" d={d} stroke="transparent" fill="none" strokeWidth={14} onPointerDown={drag} />
      <path className="pull-guide" d={'M ' + sourceX + ' ' + sourceY + ' Q ' + control.x + ' ' + control.y + ' ' + targetX + ' ' + targetY} />
      <EdgeLabelRenderer><span className="pull-dot nopan nodrag" title={ui('끌어서 지나갈 쪽 정하기 · 두 번 누르면 이름 적기 · 우클릭하면 자동')} onPointerDown={drag}
        style={{ transform: 'translate(-50%, -50%) translate(' + handle.x + 'px, ' + handle.y + 'px)' }}
        onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); if (item.bend) pull!(id, null); }}
        onDoubleClick={toName} /></EdgeLabelRenderer>
    </>}
    {route && <path className={'run-route run-route-' + route} d={short} fill="none" strokeWidth={width + 2}
      strokeLinecap="round" aria-hidden="true" />}
    {motion && change !== 'deleted' && (motion==='run'||data.direction!=='none') &&
      <FlowPulse key={data.stepsHigh?.join()} path={short} decks={decks} steps={bridges?.map(({ from, to }) => [from - reach[0], to - reach[0]])} under={settled && !held ? data.under?.map(({ from, to }) => [from - reach[0], to - reach[0]]) : undefined} active={data.highlighted} running={motion==='run'} reverse={motion!=='run'&&data.direction==='start'} both={motion!=='run'&&data.direction==='both'}/>}
    {showLabel && <EdgeLabelRenderer>
      <div onClick={e=>{if(selected)toName(e);else{e.stopPropagation();e.currentTarget.closest('.canvas')?.dispatchEvent(new CustomEvent('wire-pick',{detail:id}));}}} onDoubleClick={toName} data-comment-edge={id} className={'edge-label nodrag nopan' + (data.quoted ? ' is-quoted' : '') + (selected ? ' is-selected' : '') + (change ? ' preview-' + change : '') + (focus ? ' focus-' + focus : '')}
        title={item.description||(data.name?ui('두 번 누르면 이름을 적습니다'):undefined)}
        style={{ transform: 'translate(-50%, -50%) translate(' + mid.x + 'px, ' + (mid.y - (pullable && Math.abs(handle.x - mid.x) < 60 && Math.abs(handle.y - mid.y) < 24 ? 24 : 0)) + 'px)' }}>
        {typeName && <span className="type-dot" style={{ '--type-color': typeColor } as CSSProperties} aria-hidden="true" />}
        {item.label ? <span>{item.label}</span> : typeName ? <span>{typeName}</span> : null}
        {item.when && <code title={ui('조건 · {0}', data.when ?? item.when)}>{data.when ?? item.when}</code>}
        {nameless && <button type="button" className="edge-name" onClick={toName}>{ui('선 이름 적기')}</button>}
        <CommentBadge count={count} open={() => openThread({ type: 'edge', id })} />
        <Names people={remote} />
      </div>
    </EdgeLabelRenderer>}
  </>;
}

export const nodeTypes = { flowNode: FlowTile, flowGroup: FlowGroup };
export const edgeTypes = { flowEdge: FlowLine };
