import { ui, useLanguage } from './i18n.ts';
import {useCanvasTools,type Tools} from './CanvasTools.tsx';
import {useWireDrop} from './useWireDrop.tsx';
import {basisUsage} from './basisUsage.ts';
import {type CommentTarget} from './commentTarget.ts';
import {branchInks,branchesOf} from './branchInk.ts';
import {edgeFocus,flowPalette} from './branchFocus.ts';
import {cue} from './cue.ts';
import {useCanvasWindow} from './canvasWindow.ts';
import {canvasDrag,canvasWheel} from './wheelPolicy.ts';
import {adoptionMs, adoptionOrigin, adoptionViewport, easeAdoption} from './brainMotion.ts';
import {BrainBranches, type Brainstorm} from './BrainBranches.tsx';
import {createDiscussionFit, DiscussionContext, type Discussion} from './canvasDiscussion.tsx';
import './canvasDiscussion.css';
import './idleSockets.css';
import {GLIDE, createGlide, easeGlide} from './glide.ts';
import {nodeTypes, edgeTypes, idleSockets, type DiagramNode, type DiagramEdge, type Common, type LineData, type PortAction, BridgePlanes} from './CanvasElements.tsx';
export {idleSockets} from './CanvasElements.tsx';
import {CanvasOverview} from './CanvasOverview.tsx';
import {whenMeasured,minimumZoom,largeGraph,compactAt} from './flowDisplay.ts';
import {ancestors,groupAt,moveNodes,newGroup,openAncestors,outermost,removeNodes,unwrap,wrapNodes} from './groupEdit.ts';
import {containerOf,followers,rejoin} from './islands.ts';
import {around,snapTo,type Snap,type Stop} from './snap.ts';
import {growNode} from './grow.ts';
import {borderPlaces,foldedLines,lineLook,wireCaption,wirePaths} from './wirePaths.ts';
import {aboveFloors,drawWires,type Drawn} from './wireHops.ts';
import {sourcesOf} from './sources.ts';
import {moduleAction} from './moduleKeys.ts';
import {allInView,intoView} from './submarineRing.ts';
import {useViewportStore, Background, BackgroundVariant, ReactFlow, ReactFlowProvider, NodeChangeset, SelectionMode, ViewportPortal, getViewportForBounds, useNodes, useReactFlow, useReactFlowStoreApi, useViewport, type XYPosition} from '@xyflow/react';
import {useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type HTMLAttributes, type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject, type SyntheticEvent} from 'react';
import {contrast, dashArray, linkHosts, localeTag, mix, ownOps, resolveNodeStyle, type FlowDoc, type FlowNode, type LintIssue, type Op, type RunDetail, type Thread} from '@aflow/core';
import {RANK_GAP, SIBLING_GAP, boxes, canvasNumber, displayDocument, edgePort, insertNode, isHidden, lineOf, measure, moveNode, nodeIndex, previewDocument, type Box, type Target} from './diagram.ts';
import {boardAcceptsInput, isArrow, nextNode, nudgePosition, type Arrow, type TitleMode} from './canvasKeys.ts';
import {Icon} from './icons.tsx';
import {readable, useCanvasTheme, wireInk} from './canvasTheme.ts';
import {skinLook,skinOf} from './Skin.tsx';
import {keepTitle, pendingTitles, resolveTitle, type TitleConflict} from './titleConflicts.tsx';
import {itemTitle, stepLabels, whenText} from './labels.ts';
import {runState} from './machineText.ts';
import type { Cursor, Participant } from './realtime.ts';
import {activeRun, runFit, runPlayback} from './RunPlayback.ts';
import {doingOf} from './Doing.tsx';
import {NodeEditing} from './NodeInput.tsx';
import {attachOps,bringFiles,fileNode,filesOf,hasFiles,sendFiles,takesFiles,useBroughtFiles} from './files.tsx';
import {wordsOf} from './RunProgress.tsx';
import { finalSteps, runSteps } from './work.ts';
import {asWritten,changePort,type PortChange,type PortList} from './portCommands.ts';
import {facing,type WireOrigin} from './wireDrop.ts';
import {INSIDE,linkProblem,type Links} from './boardLinks.ts';
import {BOARD_DRAG,draggedBoard} from './boardLinkDrag.ts';

const canvasAriaLabels = () => ({
  'node.a11yDescription.default': ui('방향키로 선택한 뒤 바로 입력하면 제목을 바꿉니다. Tab으로 자식을, Enter로 형제를 추가합니다. F2로 이름을 바꿉니다.'),
  'node.a11yDescription.keyboardDisabled': ui('클릭하여 노드를 선택합니다.'),
  'node.a11yDescription.ariaLiveMessage': ({ direction, x, y }: { direction: string; x: number; y: number }) => {
    const labels: Record<string, string> = { up: '위', down: '아래', left: '왼쪽', right: '오른쪽' };
    return ui('{0} 방향으로 이동했습니다. 위치 {1}, {2}', ui(labels[direction] ?? direction), canvasNumber(x), canvasNumber(y));
  },
  'edge.a11yDescription.default': ui('Enter 키로 선을 선택합니다.'),
  'controls.ariaLabel': ui('화면 배율 조절'),
  'controls.zoomIn.ariaLabel': ui('확대'),
  'controls.zoomOut.ariaLabel': ui('축소'),
  'controls.fitView.ariaLabel': ui('보드 전체 보기'),
  'controls.interactive.ariaLabel': ui('편집 잠금'),
  'minimap.ariaLabel': ui('전체 지도'),
  'handle.ariaLabel': ui('연결점'),
});

type CanvasProps = {
  hidden?:boolean;
  /** Present whenever the board can be edited. */
  tools?: Tools;
  brainstorm?: Brainstorm;
  discussion?: Discussion;
  readOnly?: boolean;
  doc: FlowDoc; selected: Target | null; select: (target: Target | null) => void;
  /** The board as it is run. What a run did is shown when it still is that board. */
  runDoc?: FlowDoc;
  /** Links other boards on this one. Left out where there is nothing to edit. */
  links?: Links;
  /** Adds the places an edit needs and saves it as one undoable step. */
  edit: (ops: Op[]) => boolean; tidyUp: (ids: string[]) => void;
  /** Asks who should do the picked nodes, and how. */
  propose?: (ids: string[]) => void; fitRequest: number;
  threads: Thread[]; people: Participant[]; publish: (cursor: Cursor, selection: string[]) => void;
  run?: RunDetail; issues: LintIssue[]; focus?: Target & { request: number };
  /** Shows what a step of the run said. */
  openResult?: (id: string) => void;
  preview?: ReturnType<typeof previewDocument>; openThread: (target: CommentTarget) => void;
  /** Drawn over the board, which it is given the measures of. */
  over?: (at: BoardFrame) => ReactNode;
};
export type BoardFrame = {
  board: RefObject<HTMLDivElement | null>; placed: ReadonlyMap<string, Box>;
  toScreen: (at: XYPosition) => XYPosition; toFlow: (at: XYPosition) => XYPosition;
  /** Whether the user is moving the view rather than pointing at something. */
  panning: () => boolean; zoom: () => number;
  /** Brings a node into view when it is not, by no more than it takes. */
  reveal: (id: string) => void;
  /** Brings all of these into view at once, above the bar of Submarine. */
  gather: (ids: readonly string[]) => void;
  /** Shows the whole board, as after evening it out, above the bar of Submarine. */
  fit: () => void;
};

/** Tells when React Flow has put new nodes on the page. That is later than when it was handed them. */
function Arrived({ tell }: { tell: (nodes: unknown) => void }) {
  const nodes = useNodes();
  useLayoutEffect(() => tell(nodes), [nodes, tell]);
  return null;
}

function ZoomReadout() {
  const { zoom } = useViewport();
  const label=useRef<HTMLSpanElement>(null);
  const previous=useRef(zoom);
  useEffect(()=>{
    const changed=Math.abs(Math.log(zoom/previous.current));
    const timer=window.setTimeout(()=>{
      previous.current=zoom;
      const frame=label.current?.closest('.canvas');
      if(changed<.17||!frame)return;
      cue(frame.querySelector<HTMLElement>('.react-flow__node.selected :is(.flow-node,.flow-group)'));
    },140);
    return ()=>window.clearTimeout(timer);
  },[zoom]);
  useLayoutEffect(()=>{
    const frame=label.current?.closest<HTMLElement>('.canvas');
    if(frame){
      frame.style.setProperty('--discussion-scale',String(Math.min(1.55,Math.max(1,1/zoom))));
      frame.toggleAttribute('data-zoomed-out',zoom<.85);
      frame.style.setProperty('--label-lift',String(Math.min(2.1,Math.max(1,.78/zoom))));
    }
  },[zoom]);
  const locale = useLanguage();
  const percent = new Intl.NumberFormat(localeTag(locale), {style:'percent',maximumFractionDigits:zoom<.01?2:zoom<.1?1:0});
  return <span ref={label} className="zoom-readout" aria-live="off">{percent.format(zoom)}</span>;
}

/** Shows what the card in hand has lined up with. */
function SnapGuides({ lines, gaps }: Pick<Snap, 'lines' | 'gaps'>) {
  const { zoom } = useViewport(), tick = 4 / zoom;
  return <svg className="snap-guides" width="1" height="1" aria-hidden="true" focusable="false" strokeWidth={1.25 / zoom}>
    {lines.map((line, i) => <line key={i} {...line}/>)}
    {gaps.map(({ x1, y1, x2, y2 }, i) => <path key={i} d={x1 === x2
      ? 'M' + x1 + ' ' + y1 + 'V' + y2 + 'M' + (x1 - tick) + ' ' + y1 + 'h' + 2 * tick + 'M' + (x1 - tick) + ' ' + y2 + 'h' + 2 * tick
      : 'M' + x1 + ' ' + y1 + 'H' + x2 + 'M' + x1 + ' ' + (y1 - tick) + 'v' + 2 * tick + 'M' + x2 + ' ' + (y1 - tick) + 'v' + 2 * tick}/>)}
  </svg>;
}

const noNodes:DiagramNode[]=[];
/** Room the search bar takes above a fitted diagram. */
/** The practice card sits above the toolbar, so what it talks about stays clear of it. */
const spaceBelow = (toolbar: number) => { const card = document.querySelector<HTMLElement>('.guide-card')?.offsetHeight; return card ? Math.max(toolbar, Math.min(card + 88, innerHeight / 2)) : toolbar; };
const SEARCH_SPACE=52;
const origins = new WeakMap<DiagramNode, DiagramNode>();
type Move = { from: XYPosition; to: XYPosition };
const GLIDE_MS = GLIDE.duration, glideEase = (t: number) => 1 - (1 - t) ** 3;
/** Whether anything on the board stands elsewhere now, or has another size. */
const moves = (now: DiagramNode[], next: DiagramNode[]) => {
  const old = new Map(now.map((node) => [node.id, node]));
  return next.length !== now.length || next.some((node) => { const was = old.get(node.id); return !was || !was.dragging && !same(was.position, node.position) || was.width !== node.width || was.height !== node.height || !!was.hidden !== !!node.hidden || was.parentId !== node.parentId; });
};
const same = (a: XYPosition, b: XYPosition) => a.x === b.x && a.y === b.y;

/**
 * Brings the document's nodes into React Flow's working copy.
 * Measured sizes carry over, and nodes the user is holding keep their place.
 * With startAt, a new node begins at a card beside the board and is returned in moves. All other ways are drawn by glide.ts.
 * force puts every node back toward its stored position, for example after a refused move.
 */
function syncNodes(current: DiagramNode[], next: DiagramNode[], options: { force?: boolean; startAt?:(node:DiagramNode)=>XYPosition|undefined } = {}) {
  const old = new Map(current.map((node) => [node.id, node]));
  const moves = new Map<string, Move>();
  const list = next.map((node) => {
    const before = old.get(node.id);
    if (!before) {
      const parent = node.data.editing ? undefined : old.get(node.data.item.parent ?? ''), from = parent && parent.parentId === node.parentId ? options.startAt?.(node) : undefined;
      if (!from) return node;
      moves.set(node.id, { from, to: node.position });
      const born = { ...node, position: from } as DiagramNode;
      origins.set(born, node);
      return born;
    }
    if (!options.force && (origins.get(before) === node || before === node)) return before;
    const held = !options.force && !!before.dragging;
    const merged = { ...node, measured: before.measured,
      ...(held && { position: before.position, dragging: before.dragging }) } as DiagramNode;
    origins.set(merged, node);
    return merged;
  });
  return { list, moves };
}

// Lines run under every card. One that goes straight to a node inside a group stays in sight above that group's floor and title row.
const LINES=100,FLOORS=150,INDOORS=190,CARDS=200;

function Surface({ doc: given, runDoc, links, tools, selected, select, edit, tidyUp, propose, fitRequest, threads, people, publish, run, readOnly=false,
  issues, focus, preview, openThread, openResult, brainstorm, discussion, over, hidden }: CanvasProps) {
  const locale = useLanguage();
  const ariaLabels = useMemo(canvasAriaLabels, [locale]);
  // Editable boards arrive with their places already read. Rules and history come straight from the server.
  const doc=useMemo(()=>tools||preview?given:displayDocument(given),[given,!!tools,!!preview]);
  const seenIdeas = useMemo(() => new Set<string>(), [doc.flow.id]);
  const root = useRef<HTMLDivElement>(null);
  const [low,setLow]=useState<SVGSVGElement|null>(null),[high,setHigh]=useState<SVGSVGElement|null>(null);
  const planes=useMemo(()=>({low,high}),[low,high]);
  const { screenToFlowPosition, flowToScreenPosition, zoomIn, zoomOut, getViewport, setViewport, viewportInitialized, getInternalNode } = useReactFlow<DiagramNode, DiagramEdge>();
  const pressed = useRef({ clientX: 0, clientY: 0 });
  const { optionsStore } = useReactFlowStoreApi<DiagramNode, DiagramEdge>();
  const fitted = useRef<{ request: number; preview: typeof preview; layout?: string; over: boolean } | null>(null);
  const reduced = useMemo(() => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches, []);
  const touch = useMemo(() => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches, []);
  const [editing, setEditing] = useState<{ id: string; mode: TitleMode } | null>(null);
  // A waiting input must never accept text for a node that is no longer selected.
  if (editing?.mode === 'ready' && (preview || selected?.type !== 'node' || selected.id !== editing.id)) setEditing(null);
  // React Flow ignores Space while an input has the focus, and a selected node keeps one ready for its name.
  const [holding, setHolding] = useState(false);
  useEffect(() => {
    if (!holding) return;
    const release = (e: Event) => {
      if (e instanceof globalThis.KeyboardEvent && e.code !== 'Space') return;
      setHolding(false);
      setEditing((current) => current ?? (boardAcceptsInput(root.current) && selected?.type === 'node' && root.current?.contains(document.activeElement) ? { id: selected.id, mode: 'ready' } : null));
    };
    window.addEventListener('keyup', release, true);
    window.addEventListener('blur', release);
    return () => { window.removeEventListener('keyup', release, true); window.removeEventListener('blur', release); };
  }, [holding, selected]);
  const flowId = doc.flow.id;
  const [conflicts, setConflicts] = useState(() => pendingTitles(flowId));
  const conflict = !readOnly && conflicts[0];
  useLayoutEffect(()=>{
    const frame=root.current;
    setConflicts(pendingTitles(flowId));
    const show=(e:Event)=>setConflicts(keepTitle(flowId, (e as CustomEvent<TitleConflict>).detail));
    const clear=(e:Event)=>setConflicts(resolveTitle(flowId, (e as CustomEvent<TitleConflict>).detail));
    frame?.addEventListener('title-conflict',show);
    frame?.addEventListener('title-resolved',clear);
    return ()=>{
      frame?.removeEventListener('title-conflict',show);
      frame?.removeEventListener('title-resolved',clear);
    };
  },[flowId]);
  useEffect(()=>{
    const el=root.current;
    const pick=(e:Event)=>{select({type:'edge',id:(e as CustomEvent<string>).detail});setPicked([]);};
    el?.addEventListener('wire-pick',pick);return ()=>el?.removeEventListener('wire-pick',pick);
  },[select]);
  const revealNode = useRef<string | null>(null);
  /** It was looked for, so it has to be readable when it is found. */
  const nearer = useRef(false);
  const [picked, setPicked] = useState<string[]>([]);
  const ids = picked.length ? picked : selected?.type === 'node' ? [selected.id] : [];
  const only = ids.length === 1 ? ids[0] : undefined;
  /** One selection for the canvas and the side panel: a single node, or a set of several. */
  function pick(list: string[]) {
    setPicked(list.length > 1 ? list : []);
    select(list.length === 1 ? { type: 'node', id: list[0] } : null);
  }
  const pointer = useRef<Cursor>(null);
  const lastCursor = useRef(0);
  const sources=useMemo(()=>sourcesOf(tools?.brain.projection),[tools?.brain.projection]);
  const [outline,showOutline]=useState(false);
  const hiddenLines=!outline&&!preview&&doc.edges.some(e=>e.branchRef)?tools?.sourceEdges:undefined;
  const view=useMemo(()=>{
    const shown=foldedLines(preview?.doc??doc);
    // Once a flow is drawn, the lines that only repeat the outline of the text step back.
    return hiddenLines?.size?{...shown,edges:shown.edges.filter(e=>!hiddenLines.has(e.id)||e.label)}:shown;
  },[preview,doc,hiddenLines]);
  const large=largeGraph(view.nodes.length,view.edges.length);
  const distant=useViewportStore(s=>compactAt(view.nodes.length,view.edges.length,s.transform[2]));
  const compact=distant&&!preview&&!(run&&activeRun(run))&&(!editing||editing.mode==='ready');
  if(compact&&editing?.mode==='ready')setEditing(null);
  const blocked=!!preview||readOnly||compact;
  const horizontal = view.flow.layout === 'LR';
  const { theme, labelInk } = useCanvasTheme(view.flow);
  const { canvas: canvasColor, dark: darkCanvas } = theme;
  const skin = skinOf(view.flow.canvas);
  const grid = view.flow.canvas?.grid ?? skin?.grid ?? theme.grid;
  const gridPitch=grid==='lines'?24:20;
  const sizes = useMemo(() => measure(view), [view]);
  const placed = useMemo(() => boxes(view, sizes), [view, sizes]);
  // What came with a linked board is shown, but the hand only ever holds the link itself.
  const quoted = linkHosts(view);
  const own = useMemo(() => quoted.size ? { ...view, nodes: view.nodes.filter(({ id }) => !quoted.has(id)), edges: view.edges.filter(({ source, target }) => !quoted.has(source) && !quoted.has(target)) } : view, [view, quoted]);
  const ownPlaces = useMemo(() => quoted.size ? new Map([...placed].filter(([id]) => !quoted.has(id))) : placed, [placed, quoted]);
  const linked = (id?: string) => id ? nodeIndex(doc).get(id)?.link : undefined;
  // Its name is that of the original.
  if (editing && linked(editing.id)) setEditing(null);
  const visible = useMemo(() => view.nodes.filter((node) => !isHidden(view, node)), [view]);

  useEffect(() => { publish(pointer.current, ids); }, [publish, ids.join()]);
  useEffect(() => { setPicked((current) => {
    const kept = current.filter((id) => doc.nodes.some((node) => node.id === id));
    return kept.length === current.length ? current : kept;
  }); }, [doc.nodes]);

  const drawnOver = !!over;
  const lastFit = useRef<{ x: number; y: number; zoom: number }>(undefined);
  const fitBoxes = useCallback((list: Box[], duration = 220, readableFloor = false, toolbarSpace = 0, along = false) => {
    const frame = root.current;
    if (!frame?.clientWidth || !frame.clientHeight || !list.length) return;
    const left = Math.min(...list.map((box) => box.x)), top = Math.min(...list.map((box) => box.y));
    const right = Math.max(...list.map((box) => box.x + box.width)), bottom = Math.max(...list.map((box) => box.y + box.height));
    if (toolbarSpace) toolbarSpace = spaceBelow(toolbarSpace);
    let viewport = getViewportForBounds({ x: left, y: top, width: right - left, height: bottom - top },
      frame.clientWidth, Math.max(1, frame.clientHeight - toolbarSpace - (toolbarSpace ? SEARCH_SPACE : 0)), large||tools?minimumZoom:.2, 1, '6%');
    if (toolbarSpace) viewport.y += SEARCH_SPACE;
    const readable = 0.6;
    if (readableFloor && viewport.zoom < readable) {
      // A tiny overview is unreadable. Keep text legible and show the flow from its start side.
      const pad = 72;
      viewport = {
        zoom: readable,
        x: horizontal ? pad - left * readable : (frame.clientWidth - (right + left) * readable) / 2,
        y: horizontal ? (frame.clientHeight - (bottom + top) * readable) / 2 : pad - top * readable,
      };
      if (horizontal && (bottom - top) * readable > frame.clientHeight - 2 * pad) viewport.y = pad - top * readable;
      if (!horizontal && (right - left) * readable > frame.clientWidth - 2 * pad) viewport.x = pad - left * readable;
    }
    lastFit.current=viewport;
    void setViewport(viewport,{duration:reduced?0:duration,...(along&&{interpolate:'linear' as const,ease:easeGlide})});
  }, [horizontal, setViewport,large,!!tools,reduced]);
  // Folded from afar the board is a speck, so it is brought near again.
  const folded = useRef(false);
  const topBoxes = useCallback(() => visible.filter((node) => !node.group).map((node) => placed.get(node.id)!), [visible, placed]);
  useEffect(() => { if (folded.current) { folded.current = false; fitBoxes(topBoxes(), 260, false, 72); } }, [topBoxes, fitBoxes]);
  useEffect(() => {
    if (hidden || !viewportInitialized || !view.nodes.length) return;
    const previous = fitted.current;
    if (previous?.request === fitRequest && previous.preview === preview) return;
    return whenMeasured(root.current,()=>{
      fitted.current = { request: fitRequest, preview, layout: view.flow.layout, over: drawnOver };
      // Submarine draws a preview with every few words. The view stays, and reveal() moves it when it has to.
      if (previous?.request === fitRequest && (drawnOver || previous.over)) return;
      if(!previous && !readOnly && !preview){
        const saved=sessionStorage.getItem('lab.view.'+doc.flow.id);
        if(saved){void setViewport(JSON.parse(saved));return;}
      }
      // The first view keeps text readable; later requests (전체 보기, preview) show the whole flow.
      const turned = !!previous?.layout && previous.layout !== view.flow.layout;
      // A big board changes over at once. On any other the view goes along with the cards on their way.
      if (turned && large && !reduced) root.current?.querySelector('.react-flow__viewport')?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 240, easing: 'ease-out' });
      fitBoxes([...topBoxes(),...(brainstorm?.destinations.values()??[])], turned ? large ? 0 : GLIDE.duration : previous ? 260 : 0, !previous&&!readOnly, tools?64:0, turned);
    });
  }, [fitRequest, fitBoxes, preview, viewportInitialized, view.nodes.length, topBoxes, readOnly, drawnOver, hidden]);
  const latestBoxes = useRef(topBoxes);
  latestBoxes.current = topBoxes;
  useEffect(() => {
    // An editable board keeps the view the user chose, except when the panel beside it would cover part of a flow that was in full view.
    const frame = root.current;
    if (!frame || readOnly || preview || typeof ResizeObserver === 'undefined') return;
    let size = { width: frame.clientWidth, height: frame.clientHeight }, wait = 0;
    const holds = (at: typeof size) => {
      const { x, y, zoom } = getViewport();
      return latestBoxes.current().every((b) => x + b.x * zoom > -2 && y + b.y * zoom > -2 && x + (b.x + b.width) * zoom < at.width + 2 && y + (b.y + b.height) * zoom < at.height + 2);
    };
    const observer = new ResizeObserver(() => {
      window.clearTimeout(wait);
      wait = window.setTimeout(() => {
        const was = size, now = getViewport(), fit = lastFit.current;
        size = { width: frame.clientWidth, height: frame.clientHeight };
        if (!size.width || !size.height || was.width === size.width && was.height === size.height || !holds(was)) return;
        // A view the user moved to stays while everything is still in it.
        if (holds(size) && !(fit && Math.abs(fit.x - now.x) + Math.abs(fit.y - now.y) < 2 && Math.abs(fit.zoom - now.zoom) < .001)) return;
        fitBoxes(latestBoxes.current(), 220, false, tools ? 64 : 0);
      }, 120);
    });
    observer.observe(frame);
    return () => { observer.disconnect(); window.clearTimeout(wait); };
  }, [fitBoxes, readOnly, preview, getViewport]);
  useEffect(() => {
    // A read-only board follows its panel.
    const frame = root.current;
    if (!frame || !readOnly || typeof ResizeObserver === 'undefined') return;
    let size = { width: frame.clientWidth, height: frame.clientHeight };
    const observer = new ResizeObserver(() => {
      const next = { width: frame.clientWidth, height: frame.clientHeight };
      const changed = Math.abs(next.width - size.width) > size.width * 0.3 || Math.abs(next.height - size.height) > size.height * 0.3;
      if (!changed || !next.width || !next.height) return;
      size = next;
      fitBoxes(latestBoxes.current(),0,false);
    });
    observer.observe(frame);
    return () => observer.disconnect();
  }, [fitBoxes,readOnly]);
  useEffect(() => {
    if (!focus || !viewportInitialized || focus.id!==selected?.id || focus.type!==selected.type) return;
    setPicked([]);
    // Someone followed a link to a node inside a closed group: open the way to it.
    const shut = focus.type === 'node' && !blocked ? ownOps(doc, openAncestors(doc, focus.id)) : [];
    if (shut.length) { revealNode.current = focus.id; edit(shut); return; }
    const box = focus.type === 'node' ? placed.get(focus.id) : undefined;
    const edge = focus.type === 'edge' ? view.edges.find((line) => line.id === focus.id) : undefined;
    const targets=box?[box]:edge?[edge.source,edge.target].flatMap(id=>placed.get(id)??[]):[];
    const frame=root.current;
    if(!targets.length || !frame)return;
    const {x,y,zoom}=getViewport();
    const x1=x+zoom*Math.min(...targets.map(b=>b.x)),x2=x+zoom*Math.max(...targets.map(b=>b.x+b.width));
    const y1=y+zoom*Math.min(...targets.map(b=>b.y)),y2=y+zoom*Math.max(...targets.map(b=>b.y+b.height));
    if(edge && (x2-x1>frame.clientWidth-40||y2-y1>frame.clientHeight-108))return fitBoxes(targets,0);
    const dx=x1<20?20-x1:Math.min(0,frame.clientWidth-20-x2);
    const dy=y1<44?44-y1:Math.min(0,frame.clientHeight-spaceBelow(64)-y2);
    if(dx||dy)void setViewport({x:x+dx,y:y+dy,zoom});
  }, [focus,viewportInitialized]);

  // Follow only keyboard navigation and new nodes. Keep the current zoom and avoid panning within the safe area.
  useLayoutEffect(() => {
    const frame = root.current;
    const id = revealNode.current;
    const box = id && placed.get(id);
    if (!id || !box || !frame || !viewportInitialized) return;
    revealNode.current = null;
    const { x, y, zoom } = getViewport(), close = nearer.current;
    nearer.current = false;
    if (close && zoom < .5) { fitBoxes([box], GLIDE_MS); return; }
    const left = x + box.x * zoom, top = y + box.y * zoom;
    const right = left + box.width * zoom, bottom = top + box.height * zoom;
    const dx = left < 24 ? 24 - left : Math.max(Math.min(0, frame.clientWidth - 24 - right), 24 - left);
    const dy = top < 64 ? 64 - top : Math.max(Math.min(0, frame.clientHeight - spaceBelow(76) - bottom), 64 - top);
    if (dx || dy) void setViewport({ x: x + dx, y: y + dy, zoom }, { duration: reduced ? 0 : GLIDE_MS, ease: glideEase });
  }, [selected, placed, viewportInitialized, getViewport, setViewport, reduced]);

  /** How much of the board the bar of Submarine covers at the bottom. */
  function underBar() {
    const frame = root.current, bar = document.querySelector('.submarine-bar')?.getBoundingClientRect();
    return frame && bar ? Math.max(76, frame.getBoundingClientRect().bottom - bar.top + 16) : undefined;
  }
  function showNode(id: string) {
    const frame = root.current, box = placed.get(id);
    if (!frame || !box || panning.current || drag.current) return;
    const { x, y, zoom } = getViewport(), bar = underBar();
    const below = bar ? Math.min(frame.clientHeight / 2, bar) : spaceBelow(76);
    const next = intoView({ x: x + box.x * zoom, y: y + box.y * zoom, width: box.width * zoom, height: box.height * zoom }, { width: frame.clientWidth, height: frame.clientHeight }, below);
    if (next.x || next.y) void setViewport({ x: x + next.x, y: y + next.y, zoom }, { duration: reduced ? 0 : GLIDE_MS, ease: glideEase });
  }

  function gather(ids: readonly string[]) {
    const frame = root.current, list = ids.flatMap((id) => placed.get(id) ?? []);
    if (!frame?.clientHeight || !list.length || panning.current || drag.current) return;
    const now = getViewport();
    const next = allInView(list, now, { width: frame.clientWidth, height: frame.clientHeight }, underBar() ?? spaceBelow(76), .35);
    if (next.zoom !== now.zoom || Math.abs(next.x - now.x) + Math.abs(next.y - now.y) > 1) void setViewport(next, { duration: reduced ? 0 : GLIDE_MS, ease: glideEase });
  }

  // Node and line components get stable callbacks, so a document change re-renders only what changed.
  const rename = useCallback<Common['rename']>((id, title, action) => {
    const { doc, edit, add, navigate } = latest.current;
    const ops: Op[] = title !== null && title !== doc.nodes.find((node) => node.id === id)?.title
      ? [{ op: 'node.update', id, set: { title } }] : [];
    if (action === 'child' || action === 'sibling') return add(action, id, ops);
    if (isArrow(action)) return navigate(id, action, ops);
    if (ops.length && !edit(ops)) return false;
    setEditing(current => current?.id === id ? null : current);
    if (action !== 'blur') root.current?.focus({ preventScroll: true });
    return true;
  }, []);
  const toggle = useCallback((id: string) => {
    const { doc, edit, select } = latest.current;
    const node = nodeIndex(doc).get(id);
    if (!node || !edit([{ op: 'node.update', id, set: { collapsed: !node.collapsed } }])) return;
    setPicked([]);setEditing(null);
    select({ type: 'node', id });
    root.current?.focus({ preventScroll: true });
    revealNode.current = id;
  }, []);
  const [filling, setFill] = useState<string | null>(null);
  // Writing in a node ends when another one is picked.
  useEffect(() => { setFill((id) => id && id === only ? id : null); }, [only]);
  const showResult = useCallback((id: string) => latest.current.openResult?.(id), []);
  const showThread = useCallback((target: CommentTarget) => latest.current.openThread(target), []);

  function selectByKeyboard(id: string) {
    revealNode.current = id;
    setPicked([]);
    setHovered(null);
    select({ type: 'node', id });
    if (linked(id)) root.current?.focus({ preventScroll: true });
    setEditing(blocked ? null : { id, mode: 'ready' });
  }
  function navigate(id: string | undefined, key: Arrow, ops: Op[] = []): boolean {
    const next = nextNode(own, ownPlaces, id, key);
    if (!next || (ops.length && !edit(ops))) return false;
    selectByKeyboard(next);
    return true;
  }
  /** Shows a node this edit created and waits for its name. */
  function name(id: string, mode: TitleMode = 'create') {
    setPicked([]);
    setHovered(null);
    select({ type: 'node', id });
    // Keep the keyboard on the canvas until React Flow mounts the next input.
    root.current?.focus({ preventScroll: true });
    revealNode.current = id;
    setEditing({ id, mode });
  }
  function centerPoint() {
    const frame = root.current?.getBoundingClientRect();
    return frame ? screenToFlowPosition({ x: frame.left + frame.width / 2, y: frame.top + frame.height / 2 }) : { x: 40, y: 40 };
  }

  function add(mode: 'root' | 'child' | 'sibling', anchorId = only, titleOps: Op[] = []): boolean {
    if (blocked) return false;
    if (mode === 'child' && linked(anchorId)) { announce(INSIDE); return false; }
    const center = centerPoint();
    const created = mode === 'root' ? insertNode(doc, null, { x: center.x - 88, y: center.y - 32 }, null, null) : growNode(doc, anchorId ?? '', mode);
    if (!created) return false;
    if (!edit([...titleOps, ...created.ops])) return false;
    name(created.id);
    return true;
  }
  /** Puts a node where the user pointed, in whatever group lies there, lined up with what stands close by. */
  function addAt(point?: { x: number; y: number }, pulled?: WireOrigin['fixed']) {
    if (blocked) return;
    const at = point ? screenToFlowPosition(point) : centerPoint(), group = groupAt(doc, at);
    const fixed = pulled && facing(doc, pulled, { floor: group });
    const from = fixed?.type === 'source' && !fixed.handleId?.startsWith('inner:') ? fixed.nodeId : null, back = fixed?.type === 'target';
    // A line keeps running the way it was drawn, so the near side of the new node sits under the pointer.
    const spot = !fixed ? { x: at.x - 88, y: at.y - 32 } : horizontal ? { x: at.x - (back ? 176 : 0), y: at.y - 32 } : { x: at.x - 88, y: at.y - (back ? 64 : 0) };
    const lined = controls.aligns ? snapTo({ ...spot, width: 176, height: 64 }, stopsIn(group, new Set()), 16, steps) : { dx: 0, dy: 0 };
    const created = insertNode(doc, from, { x: spot.x + lined.dx, y: spot.y + lined.dy }, group, null);
    if (fixed) {
      const node = created.ops.find((op) => op.op === 'node.add');
      if (node?.op === 'node.add') node.node.pinned = true;
      const handle = fixed.handleId?.replace(/^inner:/, ''), inner = !!fixed.handleId?.startsWith('inner:');
      const known = (list: FlowNode['inputs']) => list?.some((p) => p.id === handle) ? handle : undefined;
      const peer = nodeIndex(doc).get(fixed.nodeId);
      const port = known(back !== inner ? peer?.inputs : peer?.outputs);
      created.ops.push({ op: 'edge.add', edge: { id: 'e_' + created.id, ...(back
        ? { source: created.id, target: fixed.nodeId, target_port: port, ...(inner ? { target_inner: true } : {}) }
        : { source: fixed.nodeId, target: created.id, source_port: port, ...(inner ? { source_inner: true } : {}) }) } });
    }
    if (edit(rejoin(doc, created.ops, tools?.sourceEdges))) name(created.id);
  }
  const history = tools?.history;
  const [naming, setNaming] = useState<{ id: string; port: string; fresh?: { step?: object; ops: Op[] } }>();
  if (naming && (blocked || !nodeIndex(doc).has(naming.id))) setNaming(undefined);
  function changeSocket(id: string, list: PortList, change: Parameters<PortAction>[2]) {
    if (blocked) return;
    if ('edit' in change) { setNaming({ id, port: list + ':' + change.edit }); return; }
    let next: PortChange = { kind: 'add' };
    if (!('add' in change)) {
      const at = 'name' in change ? change.name : change.remove,
        // Once someone else wrote something on the new socket, it is no longer just this user's to take back.
        fresh = !!naming?.fresh && naming.id === id && naming.port === list + ':' + at && asWritten(doc, id, list, naming.fresh.ops, at);
      setNaming(undefined);
      root.current?.focus({ preventScroll: true });
      if ('name' in change && change.label !== null) next = { kind: 'rename', id: at, label: change.label };
      else if ('remove' in change) next = { kind: fresh ? 'cancel' : 'remove', id: at };
      // Escape takes a new socket back. So does leaving the only one without a name, for the node has that one anyway.
      else if (fresh && (change.cancel || nodeIndex(doc).get(id)?.[list]?.length === 1)) next = { kind: 'cancel', id: at };
      else return;
    }
    const result = changePort(doc, id, list, next), before = history?.latest();
    if (result.error !== undefined) { announce(result.error); return; }
    // Taking back the step itself also returns whatever made room for the socket.
    if (next.kind === 'cancel' && result.ops.length && naming!.fresh!.step === before && asWritten(doc, id, list, naming!.fresh!.ops) && history?.undo()) return;
    if (result.ops.length && edit(result.ops) && result.id) { setEditing(null); setNaming({ id, port: list + ':' + result.id, fresh: { step: history?.latest(), ops: result.ops } }); }
  }
  const [notice,setNotice]=useState<[string,...(string|number)[]]>(),[bringing,setBringing]=useState<string|null>(null),bring=useContext(NodeEditing),newest=useRef(doc);
  function announce(source: string, ...values: (string|number)[]) { setNotice(source ? [source, ...values] : undefined); }
  newest.current=doc;
  useBroughtFiles(({files,node,point})=>{
    const api=bring?.api;
    if(!boardAcceptsInput(root.current)||blocked||!api||bring.guest)return;
    void (async()=>{
      announce('파일을 올리는 중입니다.');
      const {refs,wrong}=await sendFiles(api,doc.flow.id,files,(at,of)=>announce('파일을 올리는 중입니다. {0} / {1}', at, of));
      announce(wrong.length?'{0}':refs.some(r=>r.reads==='none')?'내용을 읽지 못하는 파일이 있습니다. 노드를 눌러 확인해 주세요.':'', wrong.join(' '));
      const now=newest.current,onto=node?nodeIndex(now).get(node):undefined;
      if(!refs.length)return;
      if(now.flow.id!==doc.flow.id){announce('올리는 사이 보드를 옮겨 파일을 붙이지 않았습니다. 다시 놓아 주세요.');return;}
      if(takesFiles(onto)){if(edit(attachOps(now,onto!,refs)))select({type:'node',id:onto!.id});return;}
      const at=point??centerPoint(),made=insertNode(now,null,{x:at.x-88,y:at.y-32},groupAt(now,at),null),op=made.ops.find(o=>o.op==='node.add');
      if(op?.op!=='node.add')return;
      const {id,...filled}=fileNode(refs);
      Object.assign(op.node,filled,{pinned:true});
      if(edit(made.ops))select({type:'node',id:made.id});
    })();
  });
  useEffect(()=>{
    if(!notice)return;
    const expiry=window.setTimeout(()=>announce(''),4400);
    return ()=>window.clearTimeout(expiry);
  },[notice]);
  function wrap() {
    if (blocked) return;
    if (tools?.fixedGroups) { announce('이 보드의 그룹은 주인만 바꿀 수 있습니다.'); return; }
    const result = wrapNodes(doc, ids);
    if (result.error !== undefined) announce(result.error);
    else if (edit(result.ops)) name(result.id!, 'rename');
  }
  function addGroup(point?: { x: number; y: number }) {
    if (blocked) return;
    const at = point ? screenToFlowPosition(point) : centerPoint(), result = newGroup(doc, at, groupAt(doc, at));
    if (edit(result.ops)) name(result.id, 'rename');
  }
  /** at: where the upper left corner of the link goes. over: what it was let go on. */
  async function link(flow: string, at: XYPosition, over = at) {
    if (!links) return;
    announce('보드를 불러오는 중입니다.');
    const made = await links.add(flow, at, groupAt(newest.current, over));
    announce(made.error ?? '');
    if (made.error !== undefined) return;
    setPicked([]);
    setEditing(null);
    latest.current.select({ type: 'node', id: made.id });
    root.current?.focus({ preventScroll: true });
    revealNode.current = made.id;
  }
  function release(id: string) {
    if (blocked) return;
    if (tools?.fixedGroups) { announce('이 보드의 그룹은 주인만 바꿀 수 있습니다.'); return; }
    const inside = doc.nodes.filter((n) => n.group === id).map((n) => n.id), result = unwrap(doc, id);
    if (result.error !== undefined) announce(result.error);
    else if (edit(result.ops)) { setEditing(null); pick(inside); root.current?.focus({ preventScroll: true }); }
  }
  function remove() {
    if (blocked) return;
    const wire = selected?.type === 'edge' ? selected.id : undefined;
    const ops: Op[] = wire ? doc.edges.some((e) => e.id === wire) ? [{ op: 'edge.delete', id: wire }] : [] : removeNodes(doc, ids);
    if (links && !links.original && ops.some((op) => op.op === 'node.delete' && linked(op.id))) { announce('링크한 보드는 주인만 뺄 수 있습니다.'); return; }
    if (!ops.length || !edit(ops)) return;
    setEditing(null);
    pick([]);
    root.current?.focus({ preventScroll: true });
    if (ops.length > 1) announce('노드 {0}개를 지웠습니다. ⌘Z로 되돌릴 수 있습니다.', ops.length);
  }

  function beginTyping(event: SyntheticEvent<HTMLDivElement>) {
    if (event.target instanceof HTMLInputElement && event.target.hasAttribute('data-title-ready')) {
      setEditing(current => current?.mode === 'ready' ? { ...current, mode: 'typing' } : current);
    }
  }
  const wires=useWireDrop({doc,frame:root,enabled:!!tools&&!blocked,edit,announce,extend:(fixed,point)=>addAt(point,fixed)});
  const controls=useCanvasTools({doc,tools,blocked,frame:root,selected,ids,pick,edit,notify:announce,sources,
    select:t=>{setPicked([]);select(t);},rename:id=>name(id,'rename'),reveal:id=>{revealNode.current=id;nearer.current=true;},refit:()=>{folded.current=true;},toggle,thread:showThread,
    links,link:(flow,point)=>void link(flow,screenToFlowPosition(point)),
    add:mode=>void add(mode),addAt:point=>addAt(point),groupAt:addGroup,tidyUp,wrap,unwrap:release,remove,outline,showOutline,socket:(id,list)=>changeSocket(id,list,{add:true})});
  const latest = useRef({ doc, edit, openThread, openResult, add, navigate, select, controls, changeSocket });
  latest.current = { doc, edit, openThread, openResult, add, navigate, select, controls, changeSocket };
  const openSources = useCallback<Common['openSources']>((id, at) => latest.current.controls.openSources(id, at), []);
  const openBasis = useCallback((id: string) => latest.current.controls.basis(id), []);
  const port = useCallback<PortAction>((id, list, change) => latest.current.changeSocket(id, list, change), []);
  const pull = useCallback((id: string, bend: XYPosition | null) => { latest.current.edit([{ op: 'edge.update', id, set: { bend: bend && { ...bend, mid: true } } } as Op]); }, []);
  const pin = useCallback((id: string) => latest.current.controls.pin([id]), []);
  const nameLine = useCallback((id: string, at: { x: number; y: number }) => latest.current.controls.nameLine(id, at), []);

  // Undo works wherever the focus is. A text field that holds unsaved typing keeps its own undo.
  useEffect(() => {
    if (!history || preview) return;
    function key(e: globalThis.KeyboardEvent) {
      if (!boardAcceptsInput(root.current) || !(e.metaKey || e.ctrlKey) || e.altKey || e.isComposing || e.keyCode === 229) return;
      const redo = e.code === 'KeyY' || e.code === 'KeyZ' && e.shiftKey;
      if (!redo && e.code !== 'KeyZ' || document.querySelector('dialog[open]')) return;
      const field = e.target instanceof Element && e.target.closest<HTMLInputElement>('input,textarea,select,[contenteditable=true]');
      if (field && !(field.matches('.inline-title') && field.value === field.defaultValue)) return;
      e.preventDefault(); e.stopPropagation();
      if (redo ? history!.redo() : history!.undo()) { setEditing(null); announce(''); }
      else if (redo ? history!.canRedo : history!.canUndo) announce('다른 곳에서 바뀐 항목이라 되돌리지 못했습니다.');
    }
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [history, preview]);

  function keyboard(event: KeyboardEvent<HTMLDivElement>) {
    if(!boardAcceptsInput(root.current))return;
    if(event.target instanceof Element&&event.target.closest('.basis-editor,.port-editor,.canvas-search,.studio-panel'))return;
    if(controls.key(event))return;
    if (!(event.target instanceof Element) || event.target.closest('input:not([data-title-ready]),textarea,select,button,[contenteditable=true]')) return;
    // A value on a node turns with the arrows while it has the focus.
    if (event.key.startsWith('Arrow') && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey && event.target.closest('[role=slider]')) return;
    if (readOnly) {
      if (event.key === 'Escape') select(null);
      if (event.key === 'Enter' || event.key === ' ') {
        const item=event.target.closest<HTMLElement>('.react-flow__node,.react-flow__edge');
        if (item?.dataset.id) {
          event.preventDefault();
          event.stopPropagation();
          select({type:item.classList.contains('react-flow__node')?'node':'edge',id:item.dataset.id});
        }
      }
      return;
    }
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    const mod = event.metaKey || event.ctrlKey;
    const take = () => { event.preventDefault(); event.stopPropagation(); };
    if (event.key === ' ' && !mod && event.target.closest('[data-title-ready]')) { take(); setHolding(true); return; }
    if(compact&&!isArrow(event.key)&&event.key!=='Escape'){
      if(['Delete','Backspace','Enter','F2'].includes(event.key)||moduleAction(event.nativeEvent)){
        take();
        announce('노드가 보이게 확대한 뒤 편집하세요.');
      }
      return;
    }
    if (mod && event.key.toLowerCase() === 'l') { take(); if (!preview) tidyUp(ids); return; }
    if (mod && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'a') { take(); pick(visible.filter((n) => !n.group).map((n) => n.id)); return; }
    const command=moduleAction(event.nativeEvent);
    if(command){
      take();
      if(preview||event.repeat)return;
      if(command==='create')addGroup();
      else if(command==='group')wrap();
      else if(only&&nodeIndex(doc).get(only)?.kind==='group')release(only);
      else announce('풀려는 그룹을 선택하세요.');
      return;
    }
    if (preview) return;
    if (mod && event.key === 'Enter' && only && !run) { take(); setFill(only); return; }
    if (mod || event.altKey || event.shiftKey) {
      if (ids.length && isArrow(event.key)) {
        take();
        const ops = outermost(doc, ids).filter((id) => !nodeIndex(doc).get(id)!.fixed).flatMap((id) => {
          const node = nodeIndex(doc).get(id)!, position = nudgePosition(event.nativeEvent, node);
          return position ? moveNode(doc, id, position) : [];
        });
        if (ops.length && edit(ops) && only) {
          const box = placed.get(only)!;
          optionsStore.setState({ ariaLiveMessage: ariaLabels['node.a11yDescription.ariaLiveMessage']({
            direction: event.key.slice(5).toLowerCase(), x: Math.round(box.x), y: Math.round(box.y),
          }) });
        }
      }
      return;
    }
    if (event.key === 'Escape' && (selected || picked.length)) {
      if (editing?.mode === 'ready') root.current?.focus({ preventScroll: true });
      pick([]);
    } else if (isArrow(event.key) && selected?.type !== 'edge') {
      // Consume even at a boundary so React Flow never nudges the selected node.
      take();
      navigate(only, event.key);
    } else if (event.key === 'Tab' && only) {
      take();
      if (!event.repeat) add('child');
    } else if (event.key === 'Enter' && selected?.type !== 'edge' && ids.length < 2) {
      take();
      if (!event.repeat) add(only ? 'sibling' : 'root');
    } else if ((event.key === 'Delete' || event.key === 'Backspace') && (selected || picked.length)) {
      take();
      if (!event.repeat) remove();
    } else if (event.key === 'F2' && only) {
      take();
      if (linked(only)) { announce('이름은 원본 보드에서 바꿉니다.'); return; }
      setEditing({ id: only, mode: 'rename' });
    }
  }
  function sendPointer(event: PointerEvent<HTMLDivElement>) {
    if (event.target instanceof Element && event.target.closest('.canvas-toolbar,.group-bar')) return;
    pointer.current = screenToFlowPosition({ x: event.clientX, y: event.clientY });
    if (performance.now() - lastCursor.current < 45) return;
    lastCursor.current = performance.now();
    publish(pointer.current, ids);
  }

  const counts = useMemo(() => {
    const result = new Map<string, number>();
    for (const thread of threads) {
      if (!thread.target_id || !['open', 'claimed', 'proposed'].includes(thread.status)) continue;
      const ref=thread.anchor.module;
      const mapped=ref&&(ref.link===undefined?
        doc.nodes.find(n=>n.stageRef?.map===ref.map&&n.stageRef.step===ref.step):
        doc.edges.find(e=>e.branchRef?.map===ref.map&&e.branchRef.link===ref.link));
      const key=mapped?(ref!.link===undefined?'node:':'edge:')+mapped.id:thread.target_type+':'+thread.target_id;
      result.set(key, (result.get(key) || 0) + 1);
    }
    return result;
  }, [threads,doc]);
  const overlayFit = useMemo(() => run && runFit(runDoc ?? doc, run, !!preview, tools?.brain.turns), [runDoc, doc, run, preview, tools?.brain.turns]);
  const playback = useMemo(() => run && overlayFit === 'match' ? runPlayback(run) : undefined, [run, overlayFit]);
  const byId = useMemo(() => new Map(view.nodes.map((node) => [node.id, node])), [view]);
  // Cursor moves arrive many times a second; nodes and lines only care about who selected what.
  const selectionKey = JSON.stringify(people.map((person) => [person.actor, person.color, person.label, person.selection]));
  const choosers = useMemo(() => people.map(({ actor, color, label, selection }) => ({ actor, color, label, selection })), [selectionKey]);
  const nodeCache = useRef(new Map<string, { key: string; node: DiagramNode }>());
  const edgeCache = useRef(new Map<string, { key: string; edge: DiagramEdge }>());

  const basis=useMemo(()=>basisUsage(doc),[doc]);
  const hiddenIds=useMemo(()=>{const ids=new Set(view.nodes.map(n=>n.id));for(const n of visible)ids.delete(n.id);return ids;},[visible,view]);
  const idleByNode = useMemo(() => idleSockets(view, visible), [view, visible]);
  const finals = useMemo(() => run?.run.status === 'completed' ? finalSteps(runSteps(run.snapshot, run.snapshot), run.snapshot.edges) : new Set<string>(), [run]);
  const nodes = useMemo(() => {
    const issueAt = (id: string) => issues.find((item) => item.node === id && item.level === 'error')?.level ?? issues.find((item) => item.node === id)?.level;
    const chosenBy = (id: string) => choosers.filter((person) => person.selection.includes(id)) as Participant[];
    const depth = (node: FlowNode) => { let d = 0, at = node.group; while (at && d < 64) { d++; at = byId.get(at)?.group; } return d; };
    const selectedWire=selected?.type==='edge'?view.edges.find(e=>e.id===selected.id):undefined;
    const chosen=new Set(picked.length?picked:selected?.type==='node'?[selected.id]:[]);
    const inner = new Map<string, number>();
    for (const node of view.nodes) if (node.group) inner.set(node.group, (inner.get(node.group) ?? 0) + 1);
    const cache = new Map<string, { key: string; node: DiagramNode }>();
    // React Flow needs parents before their children.
    const result = [...view.nodes].sort((a, b) => depth(a) - depth(b)).map((item) => {
      const size = sizes.get(item.id)!;
      const isGroup = item.kind === 'group', inLink = quoted.has(item.id), plain = resolveNodeStyle(item, theme, canvasColor), look = skin ? skinLook(plain, item, skin, darkCanvas) : plain;
      const remote = chosenBy(item.id);
      const parentId = item.group && byId.has(item.group) ? item.group : undefined;
      // Being inside a group already says that the group uses it.
      const users=(basis.get(item.id)??[]).filter(id=>id!==item.group).length;
      const places=isGroup?borderPlaces(view,item,sizes):undefined;
      const live = run && activeRun(run) ? doingOf(playback?.visits.get(item.id), item) : undefined;
      const running = !!run && activeRun(run);
      const fill: DiagramNode['data']['fill'] = !!tools && !blocked && !running && only === item.id && !isGroup ? filling === item.id ? 'open' : 'offer' : undefined;
      const visit = playback?.visits.get(item.id), said = !!openResult && visit?.status === 'done' && item.kind !== 'gate' && !!wordsOf(visit.output);
      const state = {
        fill, free: !!tools && !blocked && !running && !inLink, said, final: said && finals.has(item.id), endpoint:selectedWire?.source===item.id?(selectedWire.target===item.id?'cycle':'source'):selectedWire?.target===item.id?'target':undefined,
        idle: idleByNode.get(item.id), usage: users||undefined, sources:sources(item).length,
        places:places&&[[...places.inputs],[...places.outputs]],
        hidden: isHidden(view, item), selected: chosen.has(item.id),
        zIndex: isGroup&&!item.collapsed ? FLOORS + depth(item) : CARDS + depth(item) + (live || fill ? 1 : 0) + (fill === 'open' ? 40 : 0), doing: live, count: counts.get('node:' + item.id) ?? 0,
        status: playback?.visits.get(item.id)?.status, owner: playback?.owners.get(item.id),
        change: preview?.nodes.get(item.id), issue: issueAt(item.id),
        editing: !preview && editing?.id === item.id && editing.mode, picked: picked.includes(item.id), children: inner.get(item.id) ?? 0,
        handy: !!tools && !blocked && !run && only === item.id, sockets: !!tools && !blocked && !run && !tools.fixedGroups && !inLink && !item.link, inLink, naming: naming?.id === item.id ? naming.port : undefined,
      };
      // An unchanged node keeps its object, so React Flow keeps its measured size and socket positions.
      const key = JSON.stringify([item, look, skin?.id, size, horizontal, parentId, !!preview, locale, state, remote.map((person) => [person.actor, person.color, person.label])]);
      const previous = nodeCache.current.get(item.id);
      if (previous?.key === key) { cache.set(item.id, previous); return previous.node; }
      const endpointLabel = state.endpoint && ui(state.endpoint==='cycle'?'되돌림':state.endpoint==='source'?'출발':'도착');
      const node = {
        id: item.id, type: isGroup ? 'flowGroup' : 'flowNode', position: { x: item.x, y: item.y },
        ...(parentId ? { parentId } : {}),
        // The title row carries a group. Its floor belongs to the canvas, so a box can be drawn there too. A link is carried by any part of it.
        ...(isGroup && !item.link ? { dragHandle: '.group-head' } : {}),
        ...(inLink ? { selectable: false, focusable: false } : {}),
        hidden: state.hidden, selected: state.selected,
        className:[state.endpoint&&'wire-'+state.endpoint,isGroup&&!item.collapsed&&'is-open-group',inLink?'is-quoted':item.link&&'is-link'].filter(Boolean).join(' ')||undefined,
        width: size.width, height: size.height, draggable: !preview && !readOnly && !item.fixed && !inLink, connectable: !preview && !readOnly && !inLink,
        ...(endpointLabel && {domAttributes:{'data-wire-endpoint':endpointLabel} as HTMLAttributes<HTMLDivElement>}),
        ariaLabel: [itemTitle(item.title), endpointLabel, item.link && ui('링크한 보드'), state.doing?.label ?? (state.status && stepLabels[state.status]), state.owner].filter(Boolean).join(' · '),
        zIndex: state.zIndex,
        data: { item, look, skin: skin?.id, idle: state.idle, usage: state.usage, horizontal, width: size.width, height: size.height, count: state.count, rename, openThread: showThread, toggle,
          places, sources:state.sources, openSources, openBasis,
          fill: state.fill, free: state.free, setFill, said: state.said, final: state.final, openResult: openResult ? showResult : undefined, status: state.status, doing: state.doing, owner: state.owner, change: state.change, issue: state.issue, remote,
          editing: state.editing, picked: state.picked, children: state.children, handy: state.handy, quoted: inLink || undefined, sockets: state.sockets, naming: state.naming, port, pin },
      } as DiagramNode;
      cache.set(item.id, { key, node });
      return node;
    });
    nodeCache.current = cache;
    return result;
  }, [locale, view, quoted, sources, visible, basis, idleByNode, byId, sizes, theme, skin, canvasColor, horizontal, counts, playback, issues, choosers, selected, picked, editing, preview, rename, showThread, toggle, readOnly, blocked, naming, run, finals, !!tools, tools?.fixedGroups, filling, only, !!openResult]);

  const [hovered, setHovered] = useState<string | null>(null);
  const [flowView, setFlowView] = useState<'focus' | 'always'>(() => localStorage.getItem('aflow.flowView.v2') === 'focus' ? 'focus' : 'always');
  useEffect(() => { localStorage.setItem('aflow.flowView.v2', flowView); }, [flowView]);
  const focusIds = useMemo(()=>{
    const ids=new Set(hovered?[hovered]:selected?.type==='node'?[selected.id]:picked);
    // Do not dim an entire diagram when its topic is separate from the flow.
    if(ids.size&&!view.edges.some(e=>ids.has(e.source)||ids.has(e.target)))ids.clear();
    return ids;
  }, [hovered, selected, picked, view.edges]);
  // Moving arrows on every line costs paint time; very large flows keep them on the lines in focus.
  const everyLine = flowView === 'always' && view.edges.length <= 250;
  const [live,setLive]=useState(nodes),latestLive=useRef(live);
  latestLive.current=live;
  // Selection, presence and measurements change React Flow's node objects
  // without moving them. Keep the route index until coordinates actually move.
  const livePositions=large&&!live.some(n=>n.dragging)?null:live;
  const settled=useMemo(()=>compact?undefined:drawWires(view,wirePaths(view)),[view,compact]);
  /** Lines are drawn again while a node moves, just as they will be once it is dropped. Large boards only redraw the lines of that node. */
  const planned=useMemo(()=>{
    if(!settled||!livePositions)return settled;
    const at=new Map(livePositions.map(n=>[n.id,n.position])),moved=new Set<string>();
    const nodes=view.nodes.map(n=>{
      const xy=at.get(n.id);
      if(!xy||n.x===xy.x&&n.y===xy.y)return n;
      moved.add(n.id);
      return {...n,...xy};
    });
    if(!moved.size)return settled;
    const goes=(id:string)=>{for(let at:string|null|undefined=id,d=0;at&&d<64;d++){if(moved.has(at))return true;at=byId.get(at)?.group;}return false;};
    if(view.edges.length<=60){const now={...view,nodes};return drawWires(now,wirePaths(now));}
    let lines=0;
    const fresh=wirePaths({...view,nodes},e=>(goes(e.source)||goes(e.target))&&lines++<40);
    return new Map<string,Drawn>([...settled,...fresh]);
  },[settled,view,livePositions,byId]);
  const lanes=useRef(planned);
  lanes.current=planned;
  const reroute=useCallback((id:string,bend:XYPosition)=>lanes.current?.get(id)?.again?.(bend),[]);
  const wireColors = view.flow.canvas?.wires, ink = wireInk(theme, wireColors);
  // Taken from the whole board, so a line keeps its color while groups are folded.
  const branches=useMemo(()=>wireColors&&wireColors!=='auto'?undefined:branchesOf(doc),[doc.nodes,doc.edges,doc.flow.edge_types,wireColors]);
  const inks=useMemo(()=>branchInks(theme),[theme]);
  const edges = useMemo(() => {
    if(compact)return [];
    const wireOf = (node: FlowNode) => readable(resolveNodeStyle(node, theme, canvasColor).fill, theme.canvas, 3);
    const issueAt = (id: string) => issues.find((item) => item.edge === id && item.level === 'error')?.level ?? issues.find((item) => item.edge === id)?.level;
    const chosenBy = (id: string) => choosers.filter((person) => person.selection.includes(id)) as Participant[];
    const parallels = new Map<string, number>(), asides = new Set(view.flow.edge_types?.filter((entry) => !entry.exec).map((entry) => entry.id));
    const relations = asides.size ? view.edges.filter((item) => item.type && asides.has(item.type) && !isHidden(view, byId.get(item.source)!) && !isHidden(view, byId.get(item.target)!)).length : 0;
    const titleOf = (id: string) => itemTitle(byId.get(id)?.title ?? '');
    // A step is above the lines it passes, wherever they run.
    const high = new Set(view.edges.filter((item) => aboveFloors(view, item)).map((item) => item.id));
    const stepsHigh = (id: string) => planned?.get(id)?.bridges?.map((bridge) => high.has(id) || bridge.over.some((under) => high.has(under)));
    const touched = (item: FlowDoc['edges'][number]) => edgeFocus(item, selected, picked) || selected?.type === 'edge' && selected.id === item.id || selected?.type !== 'edge' && (hovered === item.source || hovered === item.target);
    // Which line lies above which, as they are drawn below.
    const ranks = new Map(view.edges.map((item, i) => [item.id, (high.has(item.id) ? 4e6 : 0) + (selected?.type === 'edge' && selected.id === item.id ? 2e6 : 0) + (touched(item) ? 1e6 : 0) + i]));
    const cache = new Map<string, { key: string; edge: DiagramEdge }>();
    const result = view.edges.filter((item) => byId.has(item.source) && byId.has(item.target)).map((item) => {
      const from = edgePort(view, item, 'source'), to = edgePort(view, item, 'target');
      const sourceHandle = (from.inner ? 'inner:' : '') + from.id, targetHandle = (to.inner ? 'inner:' : '') + to.id;
      const pair = [item.source, sourceHandle, item.target, targetHandle].join('|');
      // Cards show their output names themselves. An open group has little room for a long one, so its line says it.
      const origin=byId.get(item.source)!,said=origin.kind==='group'&&!origin.collapsed?wireCaption(view,item):'';
      const caption=item.label||(said&&said.length>5?said:'');
      const inLink = quoted.has(item.source) || quoted.has(item.target), parallel = parallels.get(pair) ?? 0;
      parallels.set(pair, parallel + 1);
      const own = lineLook(item, view.flow, theme, skin), painted = !!(item.style?.color ?? (item.type && view.flow.edge_types?.find((entry) => entry.id === item.type)?.style.color));
      const blend = !painted && wireColors === 'blend' ? [item.source, item.target].map((id) => wireOf(byId.get(id)!)) as [string, string] : undefined;
      const look = painted ? own : { ...own, color: branches ? inks[(branches.get(item.id) ?? 0) % inks.length] : ink };
      const type = item.type ? view.flow.edge_types?.find((entry) => entry.id === item.type) : undefined;
      const remote = chosenBy(item.id);
      const isSelected = selected?.type === 'edge' && selected.id === item.id;
      const highlighted=edgeFocus(item,selected,picked);
      const aside=!!type&&!type.exec;
      const touches=touched(item);
      const under=planned?.get(item.id)?.beside?.filter(({id})=>ranks.get(id)!>ranks.get(item.id)!);
      // Relations explain a piece when it is looked at. All at once they would only cover the board.
      const hidden = isHidden(view, byId.get(item.source)!) || isHidden(view, byId.get(item.target)!) || aside && relations > 24 && !touches;
      const focus: LineData['focus'] = touches ? 'on' : focusIds.size || selected?.type === 'edge' ? 'off' : undefined;
      const route = playback?.edges.get(item.id);
      const motion: LineData['motion'] = route === 'working' ? 'run' : !playback && !aside && (touches || (everyLine && selected?.type!=='edge')) ? 'flow' : undefined;
      const editable = !!tools && !readOnly && !preview && !inLink, when = item.when && whenText(item.when, origin.kind);
      const state = { hidden, inLink, editable, when, aside, caption, selected: isSelected, focus, highlighted, motion, route, count: counts.get('edge:' + item.id) ?? 0,
        outline: painted && contrast(look.color, theme.canvas) < 3,
        issue: issueAt(item.id), change: preview?.edges.get(item.id), names: [titleOf(item.source), titleOf(item.target)] };
      const titles = planned?.get(item.id)?.heads?.map(({ id }) => resolveNodeStyle(byId.get(id)!, theme, canvasColor).text);
      const key = JSON.stringify([item, look, blend, titles, planned?.get(item.id), high.has(item.id), stepsHigh(item.id), under, sourceHandle, targetHandle, parallel, type, locale, state, remote.map((person) => [person.actor, person.color, person.label])]);
      const previous = edgeCache.current.get(item.id);
      if (previous?.key === key) { cache.set(item.id, previous); return previous.edge; }
      const edge: DiagramEdge = {
        id: item.id, type: 'flowEdge', source: item.source, target: item.target, sourceHandle, targetHandle, hidden,
        zIndex:high.has(item.id)?INDOORS+(state.selected?1:0):state.selected?LINES+20:LINES, selected: state.selected, reconnectable: !!tools&&state.selected&&!preview&&!readOnly,
        ariaLabel: [state.names[0], '→', state.names[1], caption, when && ui('조건 · {0}', when),
          route === 'superseded' ? ui('대체된 방문의 실행 경로') : route ? ui('기록된 실행 경로') : '']
          .filter(Boolean).join(' '),
        data: { item:caption===item.label?item:{...item,label:caption??''},planned:planned?.get(item.id),high:high.has(item.id),stepsHigh:stepsHigh(item.id), under, quoted: inLink || undefined, when, ...(editable && { pull, name: nameLine }), reroute, count: state.count, parallel, openThread: showThread, color: look.color, blend, titles, casing: view.edges.length > 250, width: look.width, direction:look.arrow,
          outline: state.outline,
          dash: dashArray(look.pattern, look.width), typeName: aside && !touches ? undefined : type?.name, typeColor: type?.style.color ?? look.color,
          remote, issue: state.issue, change: state.change, focus, highlighted, motion, route },
        ...(inLink ? { selectable: false, focusable: false } : {}),
        className: [focus && (focus === 'on' || !route) && 'focus-' + focus, inLink && 'is-quoted'].filter(Boolean).join(' ') || undefined,
      };
      cache.set(item.id, { key, edge });
      return edge;
    });
    edgeCache.current = cache;
    // Lines in focus draw last, so they sit on top of the lines they overlap.
    return focusIds.size || selected?.type === 'edge' ? [...result.filter((edge) => edge.data?.focus !== 'on'), ...result.filter((edge) => edge.data?.focus === 'on')] : result;
  }, [locale,view,quoted,planned,compact, byId, theme, skin, ink, inks, branches, wireColors, canvasColor, counts, playback, issues, choosers, selected, focusIds, picked, hovered, everyLine, preview, showThread, !!tools, readOnly]);

  const latestEdges = useRef(edges);
  latestEdges.current = edges;
  const shownEdges = useRef(edges);
  useEffect(() => { shownEdges.current = edges; }, [edges]);
  // React Flow owns positions while a node is held, so lines follow every frame. The document changes once, on drop.
  const inFrame=useCanvasWindow(compact?noNodes:live,edges,placed,large&&!compact);
  const [synced, setSynced] = useState(nodes);
  const shownFlow = useRef(view.flow.id);
  const pending = useRef<Map<string, Move> | null>(null), jumped = useRef(false);
  const glide = useMemo(createGlide, []), shownNodes = useRef<unknown>(undefined);
  /** The page shows these nodes now, so whatever changed its place can start on its way. */
  const arrived = useCallback((shown: unknown) => {
    glide.play(root.current, latestLive.current, shown, latestEdges.current, id => lanes.current?.get(id)?.d, new Set(motion.current.keys()), () => {});
    shownNodes.current = shown;
  }, [glide]);
  useEffect(() => () => glide.stop(), [glide]);
  const transfer=brainstorm?.move;
  const transferNode=transfer&&view.flow.rev===transfer.rev+1?view.nodes.find(n=>
    (transfer.node===undefined||n.id===transfer.node)&&n.parent===transfer.parent&&n.title===transfer.title):undefined;
  if (synced !== nodes) {
    // Another flow opens in place; only edits within one flow glide.
    const animate = !large&&shownFlow.current === view.flow.id;
    shownFlow.current = view.flow.id;
    if(animate&&!reduced&&moves(live,nodes))glide.take(root.current,live,nodes,shownNodes.current,shownEdges.current);
    else if(!animate){glide.drop();glide.stop();}
    const result = syncNodes(live,nodes,{startAt:node=>{
      if(!animate)return;
      const box=placed.get(node.id);
      if(!box||node.id!==transferNode?.id)return;
      return adoptionOrigin(transfer,node.data.item,view.flow.rev,box,node.position);
    }});
    setSynced(nodes);
    setLive(result.list);
    pending.current = result.moves;
    jumped.current = !animate;
  }
  const discussionFit = useMemo(createDiscussionFit, [flowId]);
  const panning = useRef(false);
  const drag = useRef<{ cancelled: boolean; over?: string | null; /** Where what is held stands on the board, lined up. */ at?: Map<string, XYPosition>; /** What comes along once it is put down, so nothing to line up with. */ along?: Set<string> } | null>(null);
  const boxing = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (doc.nodes.some(n=>n.kind==='group') || !viewportInitialized || !tools) return;
    const active = document.activeElement;
    const writing = active?.matches('input, textarea, select, [contenteditable=true]') &&
      !(active instanceof HTMLTextAreaElement && active.closest('.brain-compose') && !active.value);
    const busy = !!(writing || editing || drag.current || panning.current || picked.length > 1 ||
      readOnly || preview || run || selected?.type === 'edge');
    const targets = discussionFit(doc.nodes, discussion, busy, selected?.id);
    if (targets) fitBoxes(visible.filter(node => targets.has(node.id)).map(node => placed.get(node.id)!), GLIDE_MS, false, 72);
  }, [viewportInitialized, discussionFit, doc.nodes, discussion, editing, picked, readOnly, preview, run, selected, visible, placed, fitBoxes]);
  const motion = useRef(new Map<string, Move & { start: number }>());
  const frame = useRef(0);
  const centered=useRef<string|undefined>(undefined);
  useLayoutEffect(()=>{
    const frame=root.current,token=transfer?.node;
    if(!token||!frame||!viewportInitialized||selected?.id!==token||drag.current||centered.current===token)return;
    const box=placed.get(token);
    if(!box)return;
    centered.current=token;
    setPicked([]);
    const bar=frame.querySelector<HTMLElement>('.canvas-toolbar');
    const tools=bar?Math.max(72,frame.clientHeight-bar.offsetTop+10):72;
    const remaining=brainstorm?[...brainstorm.destinations.values()]:[];
    const next=adoptionViewport(box,getViewport(),frame.clientWidth,frame.clientHeight,tools,remaining);
    void setViewport(next,{duration:reduced?0:adoptionMs,interpolate:'linear',ease:easeAdoption});
  },[transfer?.node,selected?.id,viewportInitialized,placed,reduced,getViewport,setViewport]);
  const step = useCallback((time: number) => {
    const positions = new Map<string, XYPosition>();
    for (const [id, move] of motion.current) {
      const k = Math.max(0, Math.min(1, (time - move.start) / adoptionMs)), eased = easeAdoption(k);
      positions.set(id, { x: move.from.x + (move.to.x - move.from.x) * eased, y: move.from.y + (move.to.y - move.from.y) * eased });
      if (k >= 1) motion.current.delete(id);
    }
    frame.current = motion.current.size ? requestAnimationFrame(step) : 0;
    setLive((current) => current.map((node) => {
      const at = positions.get(node.id);
      return at && !node.dragging ? { ...node, position: at } : node;
    }));
  }, []);
  /** A picked idea travels from its card to its place on the board. One already on its way turns from where it is. */
  const adopt = useCallback((moves: Map<string, Move>) => {
    if (!moves.size) return;
    const now = performance.now();
    for (const [id, move] of moves) {
      const running = motion.current.get(id);
      if (running && same(running.to, move.to)) continue;
      let from = move.from;
      if (running) {
        const eased = easeAdoption(Math.max(0, Math.min(1, (now - running.start) / adoptionMs)));
        from = { x: running.from.x + (running.to.x - running.from.x) * eased, y: running.from.y + (running.to.y - running.from.y) * eased };
      }
      motion.current.set(id,{from,to:move.to,start:reduced?now-adoptionMs:now});
    }
    if (!frame.current) frame.current = requestAnimationFrame(step);
  }, [reduced, step]);
  useLayoutEffect(() => {
    // Cards still on their way to the old places must not carry on there.
    if (jumped.current) { jumped.current = false; motion.current.clear(); }
    if (pending.current?.size) adopt(pending.current);
    pending.current = null;
  }, [synced, adopt]);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  const [guides, setGuides] = useState<Pick<Snap, 'lines' | 'gaps'> | null>(null);
  /** The cards something in this group could line up with: the ones in sight. */
  function stopsIn(group: string | null, held: ReadonlySet<string>): Stop[] {
    const frame = root.current, { x, y, zoom } = getViewport();
    if (!frame) return [];
    return visible.filter((node) => containerOf(node) === group && !held.has(node.id)).map((node) => stopOf(node, placed.get(node.id)!))
      .filter((box) => x + box.x * zoom < frame.clientWidth && y + box.y * zoom < frame.clientHeight && x + (box.x + box.width) * zoom > 0 && y + (box.y + box.height) * zoom > 0);
  }
  const stopOf = (node: FlowNode, box: Box): Stop => horizontal ? { ...box, line: lineOf(node, box, 'LR') } : box;
  const steps = horizontal ? { x: RANK_GAP.LR, y: SIBLING_GAP.LR } : { x: SIBLING_GAP.TB, y: RANK_GAP.TB };
  /** Lines what is held up with its neighbours. React Flow keeps counting from the pointer, so a pull lets go again. */
  function lineUpHeld<Change extends { id: string; position?: XYPosition }>(changes: Change[]): Change[] {
    const hand = drag.current, held = changes.filter((change) => change.position);
    if (!hand || !held.length) return changes;
    const cards = held.flatMap((change) => {
      const node = byId.get(change.id), box = placed.get(change.id), origin = node?.group ? placed.get(node.group) : { x: 0, y: 0 };
      return node && box && origin ? [{ id: change.id, node, origin, box: stopOf(node, { ...box, x: origin.x + change.position!.x, y: origin.y + change.position!.y }) }] : [];
    });
    if (!cards.length) return changes;
    const inside = hand.over === undefined ? containerOf(cards[0].node) : hand.over, ids = cards.map((item) => item.id);
    hand.along ??= followers(doc, ids, tools?.sourceEdges);
    const { dx, dy, ...marks } = controls.aligns && !hand.cancelled ? snapTo(around(cards.map((item) => item.box)), stopsIn(inside, new Set([...ids, ...hand.along])), Math.min(16, 7 / getViewport().zoom), steps) : { dx: 0, dy: 0, lines: [], gaps: [] };
    hand.at = new Map(cards.map(({ id, box }) => [id, { x: box.x + dx, y: box.y + dy }]));
    setGuides(marks.lines.length || marks.gaps.length ? marks : null);
    return !dx && !dy ? changes : changes.map((change) => change.position ? { ...change, position: { x: change.position.x + dx, y: change.position.y + dy } } : change);
  }

  function nodeChanges(changes: NodeChangeset<DiagramNode>) {
    const outer = boxing.current;
    const picks = outer && !readOnly ? changes.getByType('select') : [];
    if (outer && picks.length) {
      // Clicks are handled below. Here a box is being drawn, and the group it started in is its backdrop.
      setPicked((current) => {
        const next = new Set(current);
        for (const change of picks) { if (change.selected && !outer.has(change.id) && !quoted.has(change.id)) next.add(change.id); else next.delete(change.id); }
        return next.size === current.length && current.every((id) => next.has(id)) ? current : [...next];
      });
    }
    const moves = readOnly || preview ? [] : changes.getByType('position').filter((change) => drag.current || !change.position);
    const local = [...changes.getByType('dimensions'), ...lineUpHeld(moves)];
    if (local.length) setLive((current) => new NodeChangeset<DiagramNode>(local).applyTo(current));
  }
  /** Sends every node back to the place the document gives it. */
  function resync() {
    if (!large && !reduced) glide.take(root.current, live, nodes, shownNodes.current, shownEdges.current);
    setLive(syncNodes(live, nodes, { force: true }).list);
  }
  /** Lights up the group that would take the nodes in hand. */
  function mark(id?: string | null) {
    const frame = root.current;
    frame?.querySelectorAll('[data-drop]').forEach((el) => el.removeAttribute('data-drop'));
    if (id) frame?.querySelector('.react-flow__node[data-id="' + CSS.escape(id) + '"]')?.setAttribute('data-drop', '');
  }
  function targetUnder(event: MouseEvent | TouchEvent, node: DiagramNode, held: DiagramNode[]) {
    if (tools?.fixedGroups) return undefined;
    const at = 'changedTouches' in event ? event.changedTouches[0] : event;
    const moving = new Set((held.length ? held : [node]).map((n) => n.id));
    const over = groupAt(doc, screenToFlowPosition({ x: at.clientX, y: at.clientY }), moving, placed);
    // Nodes from several groups moved a little keep their own groups.
    return over === containerOf(node.data.item) ? undefined : over;
  }
  function dropped(event: MouseEvent | TouchEvent, node: DiagramNode, held: DiagramNode[]) {
    const cancelled = drag.current?.cancelled, lined = drag.current?.at;
    mark();
    setGuides(null);
    drag.current = null;
    if (cancelled || !boardAcceptsInput(root.current)) { resync(); return; }
    const list = held.length ? held : [node];
    const at = new Map(list.map((item) => [item.id, lined?.get(item.id) ?? getInternalNode(item.id)?.internals.positionAbsolute ?? item.position]));
    // A refused edit puts the nodes back where the document has them.
    if (!edit(rejoin(doc, moveNodes(doc, at, targetUnder(event, node, list)), tools?.sourceEdges))) resync();
  }
  useEffect(() => {
    function key(e: globalThis.KeyboardEvent) {
      if (e.key !== 'Escape' || !boardAcceptsInput(root.current) || !drag.current || drag.current.cancelled) return;
      e.preventDefault(); e.stopPropagation();
      drag.current.cancelled = true;
      setGuides(null);
      mark();
      resync();
    }
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  });

  const editingTitle = editing && editing.mode !== 'ready';
  // The grid keeps out of the way of the lines, so it takes no color from them.
  const gridColor = mix(canvasColor, darkCanvas ? '#ffffff' : '#000000', grid === 'lines' ? (darkCanvas ? 0.085 : 0.07) : (darkCanvas ? 0.2 : 0.16));
  const canvasStyle = {
    '--canvas': canvasColor, '--canvas-ink': labelInk,
    ...flowPalette(darkCanvas),
    '--shadow-a1': darkCanvas ? 0.5 : 0.1, '--shadow-a2': darkCanvas ? 0.45 : 0.12,
    '--group-body': 'color-mix(in srgb,' + theme.ink + (darkCanvas ? ' 6%' : ' 4%') + ',transparent)',
    '--group-line': mix(canvasColor, theme.ink, darkCanvas ? 0.3 : 0.22),
  } as CSSProperties;
  const floorAt = (e: { clientX: number; clientY: number }) => groupAt(doc, screenToFlowPosition({ x: e.clientX, y: e.clientY }), undefined, placed, true);
  // ---- a board dragged here out of the list ----
  const asked = useRef<{ flow: string; error?: string; w: number; h: number }>(undefined);
  const [landing, land] = useState<{ title?: string; x: number; y: number; w: number; h?: number; error?: string }>();
  const lands = !!landing;
  function away() { asked.current = undefined; land(undefined); mark(); }
  useEffect(() => {
    if (!lands) return;
    window.addEventListener('dragend', away);
    return () => window.removeEventListener('dragend', away);
  }, [lands]);
  /** The title of the link comes to lie under the pointer. */
  const cornerAt = (e: { clientX: number; clientY: number }) => { const at = screenToFlowPosition({ x: e.clientX, y: e.clientY }, { snapToGrid: false }); return { x: at.x - 28, y: at.y - 20 }; };
  const refusal = (flow?: string) => links?.closed ?? (flow && links ? linkProblem(links.current,flow) : undefined)
    ?? (compact ? '노드가 보이게 확대한 뒤 보드를 놓으세요.' : undefined);
  function overBoard(e: DragEvent<HTMLDivElement>) {
    const board = draggedBoard(), frame = root.current;
    if (!links || !frame) return;
    e.preventDefault();
    if (board && asked.current?.flow !== board.id) {
      const flow = board.id;
      asked.current = { flow, w: 320, h: 220 };
      if (!refusal(flow)) void links.check(flow).then((found) => {
        if (asked.current?.flow === flow) asked.current = found.error !== undefined ? { ...asked.current, error: found.error } : { flow, w: found.w, h: found.h };
      });
    }
    const error = refusal(board?.id) ?? asked.current?.error, { zoom } = getViewport(), corner = cornerAt(e), rect = frame.getBoundingClientRect(), at = flowToScreenPosition(corner);
    e.dataTransfer.dropEffect = error ? 'none' : 'copy';
    const group = error ? null : groupAt(doc, screenToFlowPosition({ x: e.clientX, y: e.clientY }, { snapToGrid: false }), undefined, placed);
    mark(group);
    const next = { title: board?.title, x: Math.round(at.x - rect.left), y: Math.round(at.y - rect.top), ...(error ? { w: 240, error } : { w: Math.round((asked.current?.w ?? 320) * zoom), h: Math.round((asked.current?.h ?? 220) * zoom) }) };
    if (JSON.stringify(next) !== JSON.stringify(landing)) land(next);
  }
  function dropBoard(e: DragEvent<HTMLDivElement>) {
    const flow = e.dataTransfer.getData(BOARD_DRAG) || draggedBoard()?.id, error = refusal(flow) ?? asked.current?.error;
    e.preventDefault();
    away();
    if (!links || !flow) return;
    if (error) announce(error); else void link(flow, cornerAt(e), screenToFlowPosition({ x: e.clientX, y: e.clientY }, { snapToGrid: false }));
  }
  return <div ref={root} className={'canvas brain-canvas'+(tools?' editable-canvas':'')} tabIndex={0} role="region" aria-label={readOnly?ui('규칙 캔버스'):ui('보드 캔버스')} style={canvasStyle}
    data-bring={bringing!==null||undefined} data-skin={skin?.id} data-tone={darkCanvas?'dark':'light'}
    onDragOver={e=>{
      if(!boardAcceptsInput(root.current))return;
      if(e.dataTransfer.types.includes(BOARD_DRAG)){overBoard(e);return;}
      if(!hasFiles(e.dataTransfer)||blocked)return;
      const over=(e.target as Element).closest<HTMLElement>('.react-flow__node')?.dataset.id;
      e.preventDefault();e.dataTransfer.dropEffect=linked(over)?'none':'copy';
      const id=over&&takesFiles(nodeIndex(doc).get(over))?over:'';
      if(id===bringing)return;
      root.current?.querySelector('.react-flow__node[data-bring]')?.removeAttribute('data-bring');
      if(id)root.current?.querySelector('.react-flow__node[data-id="'+CSS.escape(id)+'"]')?.setAttribute('data-bring','');
      setBringing(id);
    }}
    onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node|null)){if(landing)away();root.current?.querySelector('.react-flow__node[data-bring]')?.removeAttribute('data-bring');setBringing(null);}}}
    onDrop={e=>{
      if(!boardAcceptsInput(root.current))return;
      if(e.dataTransfer.types.includes(BOARD_DRAG)){dropBoard(e);return;}
      if(!hasFiles(e.dataTransfer)||blocked)return;
      e.preventDefault();
      root.current?.querySelector('.react-flow__node[data-bring]')?.removeAttribute('data-bring');setBringing(null);
      const over=(e.target as Element).closest<HTMLElement>('.react-flow__node')?.dataset.id,node=over&&takesFiles(nodeIndex(doc).get(over))?over:undefined,point=screenToFlowPosition({x:e.clientX,y:e.clientY});
      if(linked(over)){announce(INSIDE);return;}
      void filesOf(e.dataTransfer).then(files=>bringFiles({files,node,point}));
    }}
    onContextMenuCapture={e=>{
      if(!tools||preview||e.shiftKey||!(e.target instanceof Element))return;
      const edge=e.target.closest<HTMLElement>('[data-comment-edge]')?.dataset.commentEdge;
      if(edge){e.preventDefault();e.stopPropagation();setPicked([]);select({type:'edge',id:edge});controls.menu(e);}
    }}
    onDoubleClick={e=>{
      if(tools&&!blocked&&e.target instanceof Element&&e.target.classList.contains('react-flow__pane'))addAt({x:e.clientX,y:e.clientY});
    }}
    onCompositionStartCapture={beginTyping} onInputCapture={beginTyping}
    onKeyDownCapture={keyboard} onPointerDownCapture={e=>{pressed.current={clientX:e.clientX,clientY:e.clientY};}} onPointerMove={sendPointer} onPointerLeave={() => {
      pointer.current = null;
      publish(null, ids);
    }}>
    <BridgePlanes.Provider value={planes}>
    <ReactFlow<DiagramNode, DiagramEdge> id={readOnly?'anthill-inspect':undefined} nodes={inFrame.nodes} edges={inFrame.edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
      ariaLabelConfig={ariaLabels} forceColorMode={darkCanvas ? 'dark' : 'light'}
      onMoveStart={event => { panning.current = !!event; }}
      onMoveEnd={(_,v)=>{panning.current = false; if(boardAcceptsInput(root.current)&&!preview&&!readOnly)sessionStorage.setItem('lab.view.'+doc.flow.id,JSON.stringify(v));}}
      minZoom={large||tools ? minimumZoom : .2} maxZoom={2.5} {...canvasWheel} {...canvasDrag(!readOnly&&!preview&&!touch&&!holding)}
      deleteKeyCode={null} multiSelectionKeyCode={hidden?null:['Meta','Control','Shift']} panActivationKeyCode={hidden?null:'Space'}
      selectionKeyCode={null} selectionMode={SelectionMode.Partial}
      // Cards, lines and group floors have fixed layers; a selected group must not cover its contents.
      elevateEdgesOnSelect={false} elevateNodesOnSelect={false} zIndexMode="manual"
      snapToGrid={controls.snap} snapGrid={controls.snap?[gridPitch,gridPitch]:undefined}
      nodeDragThreshold={3} edgesReconnectable={!!tools} reconnectRadius={11}
      onSelectionStart={e=>{
        // React Flow reports the first move. What counts is where the button went down.
        const start=floorAt(pressed.current);
        boxing.current=new Set(start?[start,...ancestors(doc,start)]:[]);
        setEditing(null);
        if(!(e.metaKey||e.ctrlKey||e.shiftKey)){setPicked([]);if(selected)select(null);}
      }}
      onSelectionEnd={()=>{boxing.current=null;setPicked(list=>{
        const top=outermost(doc,list);
        if(top.length!==1)return top;
        queueMicrotask(()=>select({type:'node',id:top[0]}));
        return [];
      });}}
      onNodeContextMenu={(e,n)=>{
        if(!tools||blocked||e.shiftKey)return;
        e.preventDefault();
        // Picking whole groups also picks what is inside them.
        if(!picked.includes(n.id)&&!ancestors(doc,n.id).some(id=>picked.includes(id)))pick([n.id]);
        controls.menu(e);
      }}
      onEdgeContextMenu={(e,n)=>{if(tools&&!blocked&&!e.shiftKey){e.preventDefault();setPicked([]);select({type:'edge',id:n.id});controls.menu(e);}}}
      onPaneContextMenu={e=>{
        if(!tools||blocked||e.shiftKey)return;
        e.preventDefault();
        const inside=floorAt(e);
        // A right-click beside several selected nodes is still about those nodes.
        if(picked.length<2)pick(inside?[inside]:[]);
        controls.menu(e);
      }}
      onReconnect={(old,c)=>wires.connect(c,{id:old.id,source:old.source,target:old.target,sourceHandle:old.sourceHandle??null,targetHandle:old.targetHandle??null})}
      onConnectStart={wires.onConnectStart} onConnectEnd={wires.onConnectEnd}
      onReconnectStart={wires.onReconnectStart} onReconnectEnd={wires.onReconnectEnd}
      nodesDraggable={!preview && !readOnly} nodesConnectable={!preview && !readOnly} elementsSelectable={!preview}
      onPaneClick={e=>{
        controls.close();
        const inside=readOnly?null:floorAt(e);
        setEditing(null);pick(inside?[inside]:[]);
        // From afar a click goes nearer: to the outermost folder here that is not yet filling the screen.
        const near=compact&&inside&&root.current?[inside,...ancestors(doc,inside)].reverse().map(id=>placed.get(id)!)
          .find(b=>Math.min(1,root.current!.clientWidth/b.width,root.current!.clientHeight/b.height)>getViewport().zoom*1.3):undefined;
        if(near)fitBoxes([near],320,false,72);
      }}
      onNodeClick={(event, node) => {
        if (preview||(event.target as Element).closest('button,select,input:not([data-title-ready])')) return;
        if (!readOnly && (event.metaKey || event.ctrlKey || event.shiftKey)) {
          pick(ids.includes(node.id)?ids.filter(id=>id!==node.id):[...ids,node.id]);
          setEditing(null);
          return;
        }
        cue((event.target as Element).closest<HTMLElement>('.flow-node,.flow-group'));
        setPicked([]);
        select({ type: 'node', id: node.id });
        // Ready to be renamed by typing, as after moving here with the arrow keys.
        if (tools && !blocked && !linked(node.id) && !(editing && editing.mode !== 'ready' && editing.id === node.id)) setEditing({ id: node.id, mode: 'ready' });
      }}
      onEdgeDoubleClick={(e, edge) => edge.data?.name?.(edge.id, { x: e.clientX, y: e.clientY })}
      onEdgeClick={(_, edge) => { if (!preview) { setPicked([]); select({ type: 'edge', id: edge.id }); } }}
      onNodeMouseEnter={(_, node) => setHovered(node.id)}
      onNodeMouseLeave={() => setHovered(null)}
      onNodeDoubleClick={(e, node) => { if (node.data.item.link) { if (tools&&!(e.target as Element).closest('button')) links?.original?.(node.data.item.link.flow); } else if (!blocked&&!(e.target as Element).closest('button,select,input:not([data-title-ready])')) setEditing({ id: node.id, mode: 'rename' }); }}
      onNodesChange={nodeChanges}
      onNodeDragStart={(event, node) => {
        glide.stop();
        drag.current = { cancelled: false };
        setEditing(null);
        if (!picked.includes(node.id)) { setPicked([]); select({ type: 'node', id: node.id }); }
      }}
      onNodeDrag={(event, node, held) => {
        if (!boardAcceptsInput(root.current) || !drag.current || drag.current.cancelled) return;
        const over = targetUnder(event as unknown as MouseEvent, node, held);
        if (over === drag.current.over) return;
        drag.current.over = over;
        mark(over);
      }}
      onNodeDragStop={(event, node, held) => dropped(event as unknown as MouseEvent, node, held)}
      onConnect={connection=>wires.connect(connection)}
      proOptions={{ hideAttribution: true }}>
      <svg className="wire-grip" width="0" height="0" aria-hidden="true"><defs><radialGradient id="wire-grip">
        <stop className="is-core" offset=".18" /><stop offset=".22" /><stop offset=".32" /><stop offset=".36" stopOpacity="0" />
      </radialGradient></defs></svg>
      {!compact&&grid !== 'none' && <Background variant={grid === 'lines' ? BackgroundVariant.Lines : BackgroundVariant.Dots}
        gap={gridPitch} size={grid === 'lines' ? 0.6 : 1.4} color={gridColor} />}
      <Arrived tell={arrived}/>
      <ViewportPortal>
        {brainstorm&&!readOnly&&!preview&&!run&&<BrainBranches board={brainstorm} nodes={live} finalBoxes={placed}
          transfer={transfer&&transferNode?{...transfer,node:transferNode.id}:undefined}
          reduced={reduced} layout={view.flow.layout} dark={darkCanvas} seen={seenIdeas}
          activeId={!editingTitle&&!drag.current&&!picked.length?only:undefined}/>}
        {guides && <SnapGuides {...guides}/>}
        {people.filter((person) => person.cursor).map((person) => <div className="remote-cursor" key={person.actor}
          style={{ left: person.cursor!.x, top: person.cursor!.y, color: person.color }}>
          <svg width="14" height="16" viewBox="0 0 14 16" aria-hidden="true"><path d="M1 1l11 7-5 1-2 5z" fill={person.color} stroke="#fff" strokeWidth="1.2" strokeLinejoin="round" /></svg>
          <b style={{ background: person.color }}>{person.label ?? person.actor}</b>
        </div>)}
        {[setLow,setHigh].map((plane,i)=><svg key={i} ref={plane} className={'bridge-plane'+(i?' is-high':'')} width="1" height="1" aria-hidden="true" focusable="false"/>)}
      </ViewportPortal>
    </ReactFlow>
    </BridgePlanes.Provider>
    {landing&&<div className="board-drop" data-refused={landing.error!==undefined||undefined} style={{left:landing.x,top:landing.y,width:landing.w,height:landing.h}}><b>{landing.title===undefined?ui('보드'):itemTitle(landing.title)}</b>{landing.error&&<span>{ui(landing.error)}</span>}</div>}
    {over?.({ board: root, placed: ownPlaces, toScreen: flowToScreenPosition, toFlow: screenToFlowPosition, panning: () => panning.current, zoom: () => getViewport().zoom, reveal: showNode, gather, fit: () => { if (!panning.current && !drag.current) fitBoxes(topBoxes(), 260, false, underBar() ?? 64); } })}
    {controls.ui}
    {wires.picker}
    {compact&&<CanvasOverview view={view} root={root} placed={placed} hidden={hiddenIds} active={selected?.id} ink={labelInk} paper={canvasColor} accent={darkCanvas?'#92baff':'#2255b6'} link={darkCanvas?'#f08fd4':'#a12a86'}/>}
    {conflict&&<div className="lab-conflict" role="alert" data-title-conflict="canvas">
      <span>{ui('다른 창에서 제목을 ‘{0}’로 바꿨습니다. 내 초안을 확인하세요.', conflict.title)}</span>
      <input readOnly aria-label={ui('내 제목 초안')} value={conflict.draft} onFocus={e=>e.currentTarget.select()}/>
      <button onClick={()=>{
        setConflicts(resolveTitle(flowId, conflict));
        setEditing(current => current?.id === conflict.id ? null : current);
      }}>{ui('원격 제목 유지')}</button>
    </div>}
    {run && <div className="canvas-run-summary" role="status">
      <span className={'badge run-' + run.run.status}>{runState(run.run.status, run.place)}</span>
      <span>{ui('실행 문서 버전 {0}', run.run.flow_rev)}</span>
      {overlayFit === 'revision' && <span className="run-version-warning">{ui('현재 {0} · 실행 경로 숨김', doc.flow.rev)}</span>}
      {overlayFit === 'edited' && <span className="run-version-warning">{ui('편집 내용이 달라 실행 경로 숨김')}</span>}
      {overlayFit === 'preview' && <span className="run-version-warning">{ui('제안 미리보기 중 실행 경로 숨김')}</span>}
      {overlayFit === 'flow' && <span className="run-version-warning">{ui('다른 보드 · 실행 경로 숨김')}</span>}
      {playback?.unknownArrivals && <span className="muted">{ui('일부 도착 경로 미확인')}</span>}
    </div>}
    {!blocked && picked.length > 1 && <div className="group-bar" role="toolbar" aria-label={ui('선택한 노드')}>
      <span>{ui('노드 {0}개 선택', canvasNumber(picked.length))}</span>
      <button type="button" onClick={wrap}><Icon name="group" />{ui('그룹으로 묶기')}</button>
      {propose && <button type="button" className="propose" onClick={() => propose(picked)}><Icon name="star" />{ui('구성 제안받기')}</button>}
    </div>}
    {notice&&<div className="module-notice" role="status">{ui(notice[0], ...notice.slice(1).map((value) => typeof value==='number'?canvasNumber(value):value))}</div>}
    {compact&&!notice&&<div className="canvas-search overview-bar"><span role="status">{ui('그룹을 누르면 가까이 갑니다')}</span>{controls.fold&&!readOnly&&<button type="button" onClick={controls.fold}>{ui('그룹 모두 접기')}</button>}</div>}
    <div className="canvas-toolbar" role="group" aria-label={ui('캔버스 도구')}>
      <button className="icon-button" title={ui('축소')} aria-label={ui('축소')} onClick={() => void zoomOut()}><Icon name="zoomOut" /></button>
      <ZoomReadout />
      <button className="icon-button" title={ui('확대')} aria-label={ui('확대')} onClick={() => void zoomIn()}><Icon name="zoomIn" /></button>
      <button className="icon-button" title={ui('보드 전체 보기')} aria-label={ui('보드 전체 보기')} onClick={() => fitBoxes([...topBoxes(),...(brainstorm?.destinations.values()??[])],220,false,tools?64:0)}><Icon name="fit" /></button>
      <button className="canvas-add" aria-pressed={flowView === 'always'} onClick={() => setFlowView(flowView === 'always' ? 'focus' : 'always')}
        title={flowView==='always'?ui('모든 선에 화살표가 흐릅니다. 누르면 선택한 노드의 선만 움직입니다.'):ui('누르면 모든 선에 화살표가 흐릅니다.')}>
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M1.5 11 C 5 11, 6 5, 9.5 5 S 13 5, 14.5 5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeDasharray="0 3.2" strokeLinecap="round" /></svg>{ui('흐름')}</button>
      {!readOnly && <>
      <span className="toolbar-divider" />
      <button className="canvas-add" disabled={blocked} onClick={() => add('root')}><Icon name="plus" />{ui('노드')}</button>
      <button type="button" className="canvas-add" disabled={blocked} aria-keyshortcuts="Meta+G Control+G"
        title={ids.length?ui('선택한 노드를 그룹으로 묶기 (⌘G)'):ui('빈 그룹 만들기 (⌘⌥G)')} onClick={()=>ids.length?wrap():addGroup()}><Icon name="group" />{ui('그룹')}</button>
      </>}
    </div>
    {tools&&!blocked && doc.nodes.length < 4 && <div className="canvas-keys" role="note">
      <span><kbd>Tab</kbd>{ui('다음')}</span><span><kbd>Enter</kbd>{ui('옆')}</span><span>{ui('빈 곳 두 번 클릭 · 새 노드')}</span><span>{ui('선 두 번 클릭 · 이름')}</span><span>{ui('끌기 · 선택')}</span><span>{ui('휠 누르고 끌기 · 이동')}</span>
    </div>}
    {preview && <div className="preview-legend"><b>{ui('제안 미리보기')}</b><span className="added">{ui('추가됨')}</span><span className="deleted">{ui('삭제')}</span><span className="updated">{ui('변경')}</span></div>}
  </div>;
}

export function Canvas(props: CanvasProps) {
  return <ReactFlowProvider>
    <DiscussionContext.Provider value={props.preview || props.run || props.readOnly ? undefined : props.discussion}>
      <Surface {...props} />
    </DiscussionContext.Provider>
  </ReactFlowProvider>;
}
