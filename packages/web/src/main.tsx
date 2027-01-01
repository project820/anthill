// First, so that it hears every key and click before the board's own shortcuts do.
import { loadInitialLanguage } from './loadLanguage.ts';
import {submarineLock} from './submarineLock.ts';
import {asBoard,renewal} from './asBoard.ts';
import {settle} from './islands.ts';
import {editableMap} from './editableMap.ts';
import {useProfile} from './modelChoice.ts';
import {useUnfold} from './unfold.ts';
import {PromptScope,UnfoldStatus,createWithPrompt,guestScope,heldText,holdText,usePromptId} from './UnfoldStart.tsx';
import {useEditHistory} from './useEditHistory.ts';
import {createDrafts,DraftScope} from './roomDrafts.ts';
import {firstTab,keepTab,workspaceTabs,waitingForBoard,type Tab} from './workspaceTabs.ts';
/// <reference types="vite/client" />
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { createRoot } from 'react-dom/client';
import { arrangeOps,expandLinks,ignoredLines,linkNode,makeRoom,namedBoard,outlineLines,ownOps,quotedBoards,publicCanvasOps,turning,newId, isWork, lint, lintMessage, withoutNoise, type TalkView, type Flow, type FlowDoc, type LayoutDir, type LintIssue, type Op, type Door, type SignedIn } from '@aflow/core';
import '@xyflow/react/dist/style.css';
import './styles.css';
import './collaboration.css';
import './commentComposer.css';
import './evidence.css';
import {EvidenceProvider,EvidencePanel,Questions} from './Evidence.tsx';
import {TitleConflictScope} from './titleConflicts.tsx';
import {NewFlow,NewFlowPaused,type CreateFlow} from './NewFlow.tsx';
import {unsavedNewFlow} from './newFlowInput.ts';
import './projects.css';
import './sketchbook.css';
import {Followers,company,KeepNotice,SketchBar,SketchList,splitSketches,type Sketch} from './Sketchbook.tsx';
import './picker.css';
import './sessions.css';
import {ApiError,clearSession,googleReturn,keepSession,makeApi,readIdentity,rememberGoogle,SESSION_KEY,type Api,type Identity} from './api.ts';
import {Account} from './Account.tsx';
import type {Intent} from './Assistant.tsx';
import {NodePopover} from './NodePopover.tsx';
import './nodePopover.css';
import './clusterContents.css';
import './canvas.css';
import './boardLink.css';
import './modelMenu.css';
import './askModes.css';
import './runGoal.css';
import {BrainPanel,useBrain} from './BrainPanel.tsx';
import { Canvas } from './Canvas.tsx';
import { autoArranged, previewDocument, readPlaces, type Target } from './diagram.ts';
import { Icon } from './icons.tsx';
import { itemTitle } from './labels.ts';
import { Appearance, ConflictEditableField, Properties } from './Properties.tsx';
import { SettingsMenu } from './Settings.tsx';
import { UpdateNote } from './Update.tsx';
import { StarAsk } from './Star.tsx';
import './star.css';
import { ApprovalDialog, ApprovalHint } from './Approval.tsx';
import './approval.css';
import { SidebarStatus, tellSync } from './SidebarStatus.tsx';
import { Help, openHelp, type HelpTab } from './Help.tsx';
import { Guide } from './Guide.tsx';
import { guidePlace, keepGuide, type GuideStep } from './guideSteps.ts';
import { ItemStory } from './ItemStory.tsx';
import { Board } from './Board.tsx';
import { Projects, type HistoryNavigation, type Project } from './Projects.tsx';
import { BoardSearch } from './BoardSearch.tsx';
import { useShelf, type ShelfView } from './shelf.ts';
import {boardReturn,canPopBoard,returnView,validReturnPoints,type ProjectView,type ReturnPoint} from './boardNavigation.ts';
import { ideaText } from './ideaTools.ts';
import {discussionFor,commentPoint,type CommentPoint,type CommentTarget} from './commentTarget.ts';
import type {PreviewSelection} from './Threads.tsx';
import {ResultCard,saidSteps} from './ResultCard.tsx';
import {NodeEditing} from './NodeInput.tsx';
import {bringFiles} from './files.tsx';
import {SideGrip,SideToggle,useNarrow,useSide} from './side.tsx';
import {boardRun,finishedInView} from './RunPlayback.ts';
import './resultCard.css';
import './deck.css';
import './files.css';
import './work.css';
import './unfold.css';
import './guide.css';
import './askHelp.css';
import './sidebarStatus.css';
import './places.css';
import './itemStory.css';
import './nodeInput.css';
import {boardPaste} from './boardPaste.ts';
import {syncOwnPushLocale, watchPushLanguage} from './push.ts';
import {getAppLocale, ui, useLanguage} from './i18n.ts';
import {receiveAutomationOpen,unsavedAutomation} from './automationNotification.ts';
import './automations.css';
import {AutomationMenu,Automations,useAutomations} from './Automations.tsx';
import type {FormStart} from './AutomationForm.tsx';
import { participantLabel, useRealtime, windowSession } from './realtime.ts';
import { MachinesProvider, MACHINES_CHANGED } from './machines.tsx';
import {useSubmarine} from './useSubmarine.ts';
import {SubmarineStage} from './SubmarineStage.tsx';
import {besideOf,wipedOut} from './submarineSide.ts';
import {INSIDE,blockedBoards,boxLinks,keepLinkSizes,linkedRun,linkOps,linkProblem,ownTarget,quotedBoardCount,readFrom,submarineTitle,useBoardLinks,type LinkCheck,type Links} from './boardLinks.ts';
import {EditOriginal} from './EditOriginal.tsx';
import {SubmarineBar,SubmarineEntry} from './SubmarineBar.tsx';

const Landing=lazy(()=>import('./landing/Landing.tsx').then(m=>({default:m.Landing})));
const Assistant=lazy(()=>import('./Assistant.tsx').then(m=>({default:m.Assistant})));
const CommentPopover=lazy(()=>import('./CommentComposer.tsx').then(m=>({default:m.CommentPopover})));
const Threads=lazy(()=>import('./Threads.tsx').then(m=>({default:m.Threads})));
const Runs=lazy(()=>import('./Runs.tsx').then(m=>({default:m.Runs})));
const RoomPanel=lazy(()=>import('./Collaboration.tsx').then(m=>({default:m.RoomPanel})));
const RuleWorkspace=lazy(()=>import('./RuleWorkspace.tsx').then(m=>({default:m.RuleWorkspace})));
const StoryView=lazy(()=>import('./StoryView.tsx').then(m=>({default:m.StoryView})));
const IdeaTools=lazy(()=>import('./IdeaTools.tsx').then(m=>({default:m.IdeaTools})));

/** Two nodes joined by a curved line ending in a socket: the same parts the canvas draws. */
function FlowMark() {
  return <span className="flow-mark" aria-hidden="true"><svg width="22" height="22" viewBox="0 0 22 22">
    <rect x="1.5" y="3" width="8" height="6" rx="1.5" fill="currentColor" />
    <rect x="12.5" y="13" width="8" height="6" rx="1.5" fill="currentColor" />
    <path d="M9.5 6 C 15 6, 7 16, 12.5 16" fill="none" stroke="currentColor" strokeWidth="1.6" />
  </svg></span>;
}

const noLines:ReadonlySet<string>=new Set();
const lab=import.meta.env?.MODE==='lab';

function FlowList({back,automation,flows,books,all,shelf,active,pick,create,loading,error,retry,remove,api,human,history,projects,open}:{
  books:TalkView[];all:Flow[];shelf:ShelfView;
  /** Opens a board, and a node on it when the search found one. */
  open:(id:string,node?:string)=>void;
  automation?:ReactNode;back?:React.ReactNode;projects:Project[];history:HistoryNavigation;api:Api;human:boolean;
  /** Throws a board away for good. Left out where that is not allowed. */
  remove?:(id:string)=>Promise<void>;flows:Flow[];active:string|null;pick:(id:string)=>void;create:CreateFlow;
  loading:boolean;error:string;retry:()=>void;
}){
  const [adding,setAdding]=useState<string>();
  const [welcome,setWelcome]=useState(false);
  const [firstVisit] = useState(() => !localStorage.getItem('anthill.welcome') && !localStorage.getItem('anthill.lastBoard')
    && !sessionStorage.getItem('anthill.active') && !new URL(location.href).searchParams.has('board'));
  const [finding,setFinding]=useState(false),[note,setNote]=useState(''),[choosing,setChoosing]=useState(false);
  useEffect(()=>{
    if(lab)return;
    const key=(e:KeyboardEvent)=>{
      if(!(e.metaKey||e.ctrlKey)||e.shiftKey||e.altKey||e.key.toLowerCase()!=='k'||document.querySelector('dialog[open]'))return;
      e.preventDefault();e.stopPropagation();setFinding(true);
    };
    window.addEventListener('keydown',key,true);
    return ()=>window.removeEventListener('keydown',key,true);
  },[]);
  const folder=projects.find(p=>p.links.some(l=>l.flow_id===active))?.path??(active&&shelf.shelf?.boards[active]||'');
  useEffect(()=>{
    // Only the very first time. Somebody who throws the last board away is not asked again.
    if(firstVisit&&!lab&&!loading&&!error&&!new URL(location.href).searchParams.has('automation')&&!localStorage.getItem('anthill.welcome')){
      try { localStorage.setItem('anthill.welcome','1'); } catch { /* keep this first visit usable */ }
      // On another browser the boards are already there. They are what this person came for.
      if(!all.length){setWelcome(true);setAdding('');}
    }
  },[firstVisit,loading,error]);
  return <aside className="sidebar" aria-label={ui("보드 탐색")}>
    <div className="brand"><FlowMark/><span>Anthill</span>{lab&&<small>{ui("개발 샘플")}</small>}</div>
    <button className="start-action primary" disabled={loading} onClick={()=>setAdding(folder)}><Icon name="plus"/>{ui("새 보드")}</button>
    {!lab&&<button type="button" className="find-board" onClick={()=>setFinding(true)}><Icon name="search"/><span>{ui("보드 찾기")}</span><kbd>⌘K</kbd></button>}
    {automation}
    {finding&&<BoardSearch api={api} flows={all} recent={flows} shelf={shelf.shelf} active={active} open={open} close={()=>setFinding(false)}/>}
    {adding!==undefined&&<NewFlow welcome={welcome} api={!lab&&human?api:undefined} projects={projects} shelf={shelf.shelf} initial={adding} close={()=>{setWelcome(false);setAdding(undefined);}} create={async(title,home,starter,long)=>{
      const group=shelf.shelf?.projects.some(p=>p.id===home)?home:undefined,id=await create(title,group?'':home,starter,long);
      // The board is there either way. Without its project it shows up in the list below.
      setNote('');
      if(group)await shelf.edit({action:'move',flow_ids:[id],project_id:group}).catch((e:Error)=>setNote(ui('보드는 만들었지만 프로젝트에 넣지 못했습니다. {0}',e.message)));
      return id;
    }}/>}
    <div className="sidebar-content">
      {back}{human&&<Questions/>}
      {(note||shelf.error)&&<p className="field-error sidebar-message" role="alert">{note||ui('프로젝트 목록을 불러오지 못했습니다. {0}',shelf.error ?? '')}</p>}
      {loading&&<p className="muted sidebar-message">{ui("목록을 불러오는 중입니다.")}</p>}
      {error&&<div className="sidebar-message"><p className="field-error" role="alert">{error}</p>
        <button onClick={retry}>{ui("다시 불러오기")}</button></div>}
      {!choosing&&<SketchList books={books} active={active} pick={pick}/>}
      <Projects shelf={shelf} choosing={choosing} setChoosing={setChoosing} add={setAdding} history={history} flows={flows} active={flows.some(f=>f.id===active)?active:null} pick={pick} api={api} human={human} loading={loading} remove={remove}
        heading={<div className="sidebar-heading"><h2>{/* Korean has no plural, so its text only keeps the empty place. */flows.length===1?ui("보드"):ui('보드{0}','')}</h2><span>{ui('{0}개',flows.length.toLocaleString(getAppLocale()))}</span>
          {shelf.shelf&&(choosing||flows.length>1)&&<button type="button" className="link-button choose-toggle" onClick={()=>setChoosing(!choosing)}>{choosing?ui('취소'):ui('선택')}</button>}</div>}/>
    </div>
    {!lab&&human&&<ApprovalHint flow={api.confirmations}/>}
    {!lab&&<SidebarStatus loading={loading} error={!!error}/>}
  </aside>;
}

function readSession<T>(key:string,fallback:T,valid:(value:T)=>boolean):T{
  try{
    const value=JSON.parse(sessionStorage.getItem(key)??'null');
    if(value&&valid(value))return value;
  }catch{ /* A malformed saved selection must not prevent opening the board. */ }
  return fallback;
}

function rememberSession(key:string,value:string){
  try{sessionStorage.setItem(key,value);}catch{/* Opening a board does not depend on navigation preferences. */}
}

type SourceTarget={flowId:string;nodeId:string;type:Target['type']};
function Workspace({ flow, api, identity, onFlow, navigation, leavable, signOut, onCreateFromChat, initialDraft, onDraftSent, onDraftChange,
  projects,flows,boards,sketch,openSource,source,sourceOpened,automate,requestedRun,runOpened,hidden }: {
  boards:Flow[];sketch?:Sketch;
  hidden:boolean; automate?:()=>void; requestedRun?:string; runOpened:()=>void;
  projects:Project[];flows:Flow[];openSource:(flowId:string,nodeId?:string)=>void;
  source?:SourceTarget; sourceOpened:()=>void;
  onDraftSent: () => void; onDraftChange: (text:string)=>void;
  onCreateFromChat: (text:string)=>Promise<void>; initialDraft?:string;
  flow: Flow; api: Api; identity: Identity; onFlow: (flow: Flow) => void; /** Whether the board may be left now. later: called once what was just typed is saved. */ navigation: RefObject<(later?:()=>void) => boolean>;
  /** Whether the page may be loaded anew. Says on the board what would be lost, and then no. */ leavable: RefObject<()=>boolean>; signOut:()=>void;
}) {
  const {
    collaboration,titleDrafts,setTitleDrafts,doc:live, confirmed, threads, runs, runsLoaded, details, people, followers, connection, pendingCount, syncError, setSyncError, linksChanged,
    edit, hasPending, reload, publishPresence, updateThread, updateRun, assistant, updateAssistant,
  } = useRealtime(flow.id, api, identity);
  const [heldBoard,holdBoard]=useState<FlowDoc|null>(null);
  const stored=live??heldBoard;
  // Boards that were made to run used to be a kind of their own. They open as what every board is now.
  const doc=useMemo(()=>stored&&asBoard(stored),[stored]);
  const outdated=!!stored&&doc!==stored;
  const {room,messages,refresh,older,more}=collaboration;
  const [drafts]=useState(createDrafts),workspace=useRef<HTMLElement>(null);
  const owner=!!identity.account?.owner||lab&&!!identity.token&&!identity.editor;
  const canEdit=owner||!!identity.desktop;
  const keep=sketch&&<KeepNotice sketch={sketch} api={api} error={setSyncError}/>;
  const chat=(canEdit||!!identity.editor)&&!lab;
  const submarine=useSubmarine({flowId:flow.id,identity,enabled:canEdit&&!identity.editor&&!lab,online:connection==='online',refresh:reload,send:api.watched}),{view:diving}=submarine;
  const addressed=useMemo(()=>room && messages.some(m=>m.mentions?.includes(room.self.id)),[room,messages]);
  const tagged=useMemo(()=>room && threads.some(t=>t.messages.some(m=>m.mentions?.includes(room.self.id))),[room,threads]);
  const [point,setPoint]=useState<CommentPoint>();
  const closeComment=useCallback(()=>setPoint(undefined),[]);
  const [target,setTarget]=useState<CommentTarget|null>(()=>readSession<CommentTarget|null>('anthill.selection.'+flow.id,null,
    v=>!!v&&(v.type==='node'||v.type==='edge')&&typeof v.id==='string'));
  useEffect(()=>{rememberSession('anthill.selection.'+flow.id,JSON.stringify(target));},[flow.id,target]);
  // Talking about a board is one tab. This says whether the talk is about changing the drawing.
  const [changing,setChanging]=useState(!!initialDraft);
  const promptId=usePromptId(flow.id);
  const [requestedTab, setTab] = useState<Tab>(() => heldText(promptId) ? 'runs' : initialDraft ? 'brain' :
    sessionStorage.getItem('anthill.runs.' + flow.id) ? 'runs' : firstTab());
  const side=useSide(),{setOpen:openSide}=side;
  // Asked for by name, the panel comes back. Picking a node leaves it as the user left it.
  const showTab=useCallback((next:Tab)=>{setTab(next);openSide(true);},[openSide]);
  const {tabs,tab}=workspaceTabs(requestedTab,chat,identity.editor);
  useEffect(()=>{if(tab!==requestedTab)setTab(tab);},[tab,requestedTab]);
  const [unsaved,setUnsaved]=useState<{id:string;title:string;body:string}[]>([]);
  useEffect(() => {
    const key = 'anthill.runs.' + flow.id;
    if (tab === 'runs') rememberSession(key, '1');
    else sessionStorage.removeItem(key);
  }, [tab, flow.id]);
  const [showIssues, setShowIssues] = useState(false);
  const [fitRequest, setFitRequest] = useState(0);
  const [focus, setFocus] = useState<Target & { request: number }>();
  const [previewSelection, setPreview] = useState<PreviewSelection | null>(null);
  const [runId, setRunId] = useState<string | null>(null);
  useEffect(()=>{
    if(!requestedRun)return;
    if(!doc)return;
    showTab('runs');setRunId(requestedRun);runOpened();
    if(matchMedia('(max-width: 640px)').matches)requestAnimationFrame(()=>document.querySelector('.editor-mount .inspector')?.scrollIntoView({block:'start'}));
  },[requestedRun,doc,showTab,runOpened]);
  const [runLoadError, setRunLoadError] = useState('');
  const [scope,setScope]=useState<string[]>();
  const [ask, setAsk] = useState<{ intent: Intent; body?: string; seq: number }>();
  const tabButtons = useRef<(HTMLButtonElement | null)[]>([]);
  // The talk of Submarine goes on in the tab of the assistant, which opens with it.
  const talking=diving.on&&!!diving.talk,beside=useMemo(()=>besideOf(diving,submarine.session),[diving,submarine.session]),narrow=useNarrow();
  const openTalk=useCallback(()=>{showTab('brain');setChanging(true);},[showTab]);
  useEffect(()=>{if(talking)openTalk();},[talking,openTalk]);
  // Wiped out here or in another window.
  // A noise that was once written down as words is not shown, and neither is what was answered to it.
  const spoken=useMemo(()=>withoutNoise(assistant),[assistant]);
  const written=useRef(assistant);
  useEffect(()=>{const before=written.current;written.current=assistant;if(wipedOut(before,assistant))submarine.session.forgotten();},[assistant,submarine.session]);
  // Its preview takes the place of the other one. That proposal stays in the list.
  useEffect(()=>{if(diving.proposal)setPreview(null);},[diving.proposal?.id]);
  // A canvas preview can come from a comment thread or from the agent conversation.
  const fromAssistant = previewSelection?.threadId.startsWith('assistant:') ?
    assistant.find((message) => 'assistant:' + message.id === previewSelection.threadId)?.proposal : undefined;
  const activeProposal = fromAssistant?.status === 'pending' ? fromAssistant :
    threads.find((thread) => thread.id === previewSelection?.threadId && thread.status === 'proposed')?.proposal;

  const leaving=useRef<()=>void>(undefined);
  useEffect(()=>()=>{leaving.current=undefined;},[]);
  useEffect(() => {
    navigation.current = later => {
      const conflict=document.querySelector<HTMLElement>('.editor-mount [data-title-conflict]');
      if(conflict){
        conflict.scrollIntoView({block:'nearest'});
        setSyncError(ui('저장되지 않은 편집 초안을 먼저 확인하세요.'));
        return false;
      }
      if(titleDrafts.length){setSyncError(ui('저장되지 않은 초안을 먼저 확인하세요.'));return false;}
      if(unsaved.length){
        setSyncError(ui('보관 중인 설명 초안을 확인하고 닫아 주세요.'));
        return false;
      }
      if (!hasPending()) return true;
      if(later){
        const until=Date.now()+4000,look=()=>{
          if(leaving.current!==later)return;
          if(hasPending()&&Date.now()<until){window.setTimeout(look,60);return;}
          leaving.current=undefined;
          if(hasPending())setSyncError(ui('편집을 동기화한 뒤 다른 보드를 열 수 있습니다.'));else later();
        };
        leaving.current=later;window.setTimeout(look,60);
        return false;
      }
      setSyncError(ui('편집을 동기화한 뒤 다른 보드를 열 수 있습니다.'));
      return false;
    };
    return () => { navigation.current = () => true; };
  }, [hasPending, navigation, setSyncError,unsaved,titleDrafts]);

  const mayLeave=()=>{
    if(!navigation.current())return false;
    if(!drafts.any()&&!workspace.current?.querySelector('[data-unsaved]')&&
      ![...document.querySelectorAll<HTMLTextAreaElement>('textarea[data-unsent]')].some(one=>one.value.trim()))return true;
    setSyncError(ui('보내지 않은 글이 있습니다. 보내거나 지운 뒤 다시 눌러 주세요.'));
    return false;
  };
  useEffect(()=>{leavable.current=mayLeave;});
  useEffect(()=>()=>{leavable.current=()=>true;},[leavable]);
  useEffect(()=>{
    if(!live)return;
    holdBoard(null);
    // The socket may clear its board before the authorization check returns.
    const keep=()=>{if(!leavable.current())holdBoard(live);};
    window.addEventListener('lab-access',keep);
    return ()=>window.removeEventListener('lab-access',keep);
  },[live,leavable]);

  const currentFlow = confirmed?.flow;
  useEffect(() => { if (currentFlow) onFlow(currentFlow); }, [currentFlow, onFlow]);

  // Boards linked here are read from their originals. A proposal can bring in one more.
  const proposed=diving.shown?.ops??(previewSelection?activeProposal?.ops:undefined);
  const linked=useMemo(()=>[...new Set([...(doc?quotedBoards(doc):[]),
    ...(proposed??[]).flatMap(op=>op.op==='node.add'&&op.node.link?[op.node.link.flow]:op.op==='node.update'&&op.set.link?[op.set.link.flow]:[])])].filter(id=>id!==flow.id),[doc,proposed,flow.id]);
  // An editor is told only whether a link has work in it, and asks again when a link comes or goes.
  const linkKey=linked.join();
  useEffect(()=>{if(identity.editor)refresh();},[linkKey,identity.editor,refresh]);
  const {read,learn,begin:beginLinkRead}=useBoardLinks(api,flow.id,linked,linksChanged);
  /** The board as it runs, with the steps of every board it links. */
  const run=useMemo(()=>doc&&linkedRun(doc,read),[doc,read]);
  const runDoc=run?.doc;
  const issues = useMemo(() => runDoc ? lint(runDoc).issues : [], [runDoc]);
  const errors = issues.filter((issue) => issue.level === 'error').length;
  const warnings = issues.length - errors;
  const overlay = useMemo(() => {
    const open=(board:FlowDoc)=>expandLinks(board,read);
    // Worked out on this very version, or not shown at all.
    if (diving.shown && diving.shown.rev === doc?.flow.rev) {
      try { return { preview: previewDocument(doc, diving.shown.ops, open) }; } catch { return {}; }
    }
    if (!previewSelection || !activeProposal || !doc || activeProposal.proposal_id!==previewSelection.proposalId ||
      (previewSelection.reviewedRev!==undefined&&previewSelection.reviewedRev!==doc.flow.rev)) return {};
    try {
      const ops = previewSelection.indexes.map((index) => activeProposal.ops[index]).filter((op): op is Op => !!op);
      return { preview: previewDocument(doc, ops, open) };
    } catch {
      return { error: ui('선택한 연산을 적용할 수 없습니다. 관련 연산을 함께 선택하거나 현재 문서를 확인해 주세요.') };
    }
  }, [previewSelection, activeProposal, doc, diving.shown, read]);
  const displayName=room?.locked?room.self.name:identity.actor;
  // Translate only Anthill’s default avatar. Never rename a participant or a custom actor.
  const avatar = !identity.account && !room?.locked && displayName === '나' && !localStorage.getItem('aflow.actor')?.trim()
    ? ui('나') : room?.locked && room.owner && displayName === '소유자' ? ui('소유자') : displayName;
  const selfLabel = room?.locked && room.enabled
    ? participantLabel({ actor: displayName, roomRole: room.owner ? 'owner' : 'editor' }, displayName) : avatar;
  const participants = Object.values(people).map((person) => ({ ...person, label: participantLabel(person, displayName, avatar) }));
  const online = connection === 'online';
  useEffect(()=>tellSync({connection,pending:pendingCount}),[connection,pendingCount]);
  useEffect(()=>()=>tellSync(),[]);
  useEffect(() => {
    if (tab !== 'runs' || !runsLoaded || !runs.length) return;
    const key = 'anthill.selectedRun.' + flow.id;
    if (!runId) {
      const saved = sessionStorage.getItem(key);
      setRunId(runs.find(run => run.id === saved)?.id ?? runs[0].id);
    } else if (runs.some(run => run.id === runId)) sessionStorage.setItem(key, runId);
  }, [tab, runs, runsLoaded, runId, flow.id]);

  useEffect(() => {
    if (!runId) return;
    let sequence = 0;
    setRunLoadError('');
    const load=()=>{
      const id=++sequence;
      void api.getRun(runId).then(({ run }) => {
        if(id!==sequence||!boardRun(run,flow.id,runId))return;
        setRunLoadError('');updateRun(run);
      }).catch((error:Error)=>{if(id===sequence)setRunLoadError(error.message);});
    };
    load();
    window.addEventListener(MACHINES_CHANGED,load);
    return () => { sequence++; window.removeEventListener(MACHINES_CHANGED,load); };
  }, [api, online, runId, updateRun, flow.id]);

  const node = target?.type === 'node' ? doc?.nodes.find((item) => item.id === target.id) : undefined;
  const edge = target?.type === 'edge' ? doc?.edges.find((item) => item.id === target.id) : undefined;
  const selection = node || edge ? target : null;

  function select(next: Target | null) {
    setTarget(ownTarget(canvasDoc,next));
    setPreview(null);
  }
  function editProperties(ops:Op[]){
    const op=ops[0];
    if(op?.op!=='node.update'||typeof op.set.body!=='string')return applyCanvas(ops);
    const draft={id:op.id,title:node?.title||ui('노드'),body:ideaText(op.set.body)};
    const accepted=applyCanvas(ops);
    if(!accepted)setUnsaved(current=>[...current.filter(d=>d.id!==draft.id),draft]);
    return accepted;
  }
  function reveal(to:CommentTarget) {
    const next=ownTarget(canvasDoc,to)!;
    select(next);
    setFocus(current=>({...next,request:(current?.request??0)+1}));
  }
  useEffect(()=>{
    if(!source || source.flowId!==flow.id || !doc) return;
    sourceOpened();
    showTab('properties');
    if((source.type==='node'?doc.nodes:doc.edges).some(n=>n.id===source.nodeId))reveal({type:source.type,id:source.nodeId});
    else setSyncError(ui('원본 항목이 없어 보드만 열었습니다.'));
  },[source,flow.id,doc,sourceOpened,setSyncError]);
  useEffect(()=>{
    if(tab!=='brain'){
      const panel=document.querySelector('.editor-mount .inspector-scroll');
      if(panel)panel.scrollTop=0;
    }
    if(focus&&matchMedia('(max-width: 640px)').matches)document.querySelector('.editor-mount .canvas')?.scrollIntoView({block:'start'});
  },[target?.id,target?.type,focus,tab]);
  const readBrain=!!confirmed&&asBoard(confirmed)===confirmed&&canEdit;
  const brain=useBrain({activate:()=>{setTab('brain');setChanging(false);},connect:(source,target,label)=>{
    if(!doc||source===target||!source||!target||!online||overlay.preview||hasPending())return false;
    if(doc.edges.some(e=>e.source===source&&e.target===target))return false;
    return applyCanvas([{op:'edge.add',edge:{id:newId('e'),source,target,label,relation:'자유',style:{arrow:'end',pattern:'solid'}}}]);
  },doc,api,enabled:readBrain,busy:!online||pendingCount>0,
    target,visible:tab==='brain'&&!changing,reveal,select});
  const draft=useMemo(()=>doc&&readBrain&&!overlay.preview?editableMap(doc,brain.projection,brain.data?.routes):undefined,
    [doc,readBrain,overlay.preview,brain.projection,brain.data?.routes]);
  const displayBoard=useMemo(()=>{
    const raw=draft?.doc??doc;
    return raw?expandLinks(namedBoard(raw,readBrain?brain.turns:[]),read):raw;
  },[draft,doc,readBrain,brain.turns,read]);
  const privateIds=useMemo(()=>new Set(brain.turns.flatMap(t=>t.outline?.parts.map(p=>p.nodeId)??[])),[brain.data]);
  const addPlan=brain.projection?.plan&&doc?.flow.boardMaps?.includes(brain.projection.source.id)&&!doc.flow.boardMaps.includes(brain.projection.plan.createdAt)
    ?()=>history.apply(editableMap(doc,brain.projection,brain.data?.routes,true).ops):undefined;
  const sourceEdges=useMemo(()=>outlineLines(brain.turns),[brain.data]);
  const ignored=useMemo(()=>ignoredLines(displayBoard??undefined,sourceEdges),[displayBoard,sourceEdges]);
  const places=useMemo(()=>{
    if(!displayBoard||!doc)return;
    const known=readPlaces(displayBoard,ignored),room=makeRoom(doc,known.doc,ignored);
    return room.ops.length?{ops:[...known.ops,...room.ops],doc:room.doc}:known;
  },[displayBoard,ignored,doc,read]);
  const canvasDoc=places?.doc;
  /** What belongs to this board, with each link as one box. Whatever stands in a link stays out of every edit and out of what an assistant is told. */
  const boxed=useMemo(()=>canvasDoc&&boxLinks(canvasDoc,read),[canvasDoc,read]);
  const shownTitles=useMemo(()=>new Map(canvasDoc?.nodes.map(n=>[n.id,itemTitle(n.title)])),[canvasDoc,getAppLocale()]);
  const groupIds=useMemo(()=>new Set(canvasDoc?.nodes.filter(n=>n.kind==='group').map(n=>n.id)),[canvasDoc]);
  // The same arrays until the board changes: what is worked out from them is kept as long.
  const seen=useMemo(()=>({nodes:boxed?.nodes.map(({id,title,kind,body,group,inputs,outputs,link})=>({id,title:submarineTitle(title,!!link),kind,body,group:group??undefined,inputs,outputs}))??[],edges:boxed?.edges??[]}),[boxed]);
  const savedRev=confirmed?.flow.rev??0,settled=!!canvasDoc&&online&&!outdated&&!pendingCount&&!titleDrafts.length&&!unsaved.length&&!waitingForBoard(readBrain,brain.data,brain.error);
  submarine.board.current=()=>({id:flow.id,rev:savedRev,...seen,stored:stored??undefined,shown:boxed,ready:settled&&!hasPending(),saving:pendingCount>0||hasPending()});
  const picked=target?.type==='node'?target.id:null;
  useEffect(()=>submarine.session.changed(),[seen,submarine.session]);
  // A save that ends changes nothing that is seen, but the talk remembers which version was known when words began.
  useEffect(()=>{if(talking)submarine.session.changed();},[talking,savedRev,pendingCount,submarine.session]);
  useEffect(()=>{if(diving.on)submarine.session.select(picked);},[diving.on,picked,submarine.session]);
  const history=useEditHistory(stored??undefined,edit);
  const reading=()=>[...(outdated?renewal(stored!):[]),...(draft?.ops??[]),...ownOps(displayBoard!,publicCanvasOps(displayBoard!,places!.ops,brain.turns))];
  // Reading an older board rewrites its groups, which only the owner may do. Save it once so that invited editors can work.
  // A board that nobody was invited to stays as it is until its first edit.
  const oldBoard=!!displayBoard&&autoArranged(displayBoard)&&displayBoard.nodes.some(n=>n.kind==='group');
  const renewed=useRef('');
  useEffect(()=>{
    // A run in progress is shown on the version it started from.
    if(!stored||!outdated||!canEdit||!online||pendingCount||overlay.preview||!runsLoaded||runs.some(r=>r.status==='running'||r.status==='waiting')||renewed.current===flow.id)return;
    renewed.current=flow.id;
    edit(renewal(stored));
  });
  const converted=useRef('');
  useEffect(()=>{
    if(!oldBoard||!owner||!room?.enabled||room.local||waitingForBoard(readBrain,brain.data,brain.error)||!online||pendingCount||overlay.preview||converted.current===flow.id)return;
    converted.current=flow.id;
    history.apply([],reading());
  });
  /** The one way to change a board: every edit brings the places it needs and can be undone as one step. */
  const applyCanvas=(ops:Op[])=>saveOn(boxed,ops);
  function saveOn(board:FlowDoc|undefined,ops:Op[]){
    if(!doc||!canvasDoc||!board||!displayBoard||!ops.length||submarineLock.phase!=='idle')return false;
    const mine=ownOps(canvasDoc,ops);
    if(!mine.length){setSyncError(INSIDE);return false;}
    let complete:Op[];
    try{complete=settle(board,mine,ignored);}
    catch{setSyncError(ui('편집할 수 없습니다. 대상이 다른 곳에서 삭제되거나 바뀌었습니다.'));return false;}
    const own=keepLinkSizes(doc,board,publicCanvasOps(canvasDoc,complete.map(o=>{
      if(o.op!=='node.update'||!('title' in o.set)||!(privateIds.has(o.id)||brain.turns.some(t=>t.targetId===o.id&&t.outline)))return o;
      const {title,...rest}=o.set;
      return {...o,set:{...rest,displayTitle:title}};
    }),brain.turns));
    if((oldBoard||outdated)&&identity.editor){setSyncError(ui('예전 형식의 보드입니다. 소유자가 한 번 편집하면 함께 편집할 수 있습니다.'));return false;}
    const accepted=history.apply(own,reading());
    if(!accepted)setSyncError(ui('편집을 저장하지 못했습니다. 연결을 확인하고 다시 시도하세요.'));
    return accepted;
  }
  const {profile}=useProfile(api,canEdit);
  /** Edits that bring their own places. */
  const applyPlaced=(ops:Op[],whole?:string)=>!!displayBoard&&!!canvasDoc&&submarineLock.phase==='idle'&&history.apply(ownOps(canvasDoc,publicCanvasOps(canvasDoc,ops,brain.turns)),reading(),whole);
  // A long text dropped on the board is meant for the board.
  useEffect(()=>{
    if(!canEdit||identity.editor)return;
    const paste=(e:ClipboardEvent)=>{
      const item=boardPaste(workspace.current,e);
      if(!item)return;
      e.preventDefault();e.stopPropagation();
      if(item.files)bringFiles({files:item.files,node:choice?.type==='node'?choice.id:undefined});
      else{holdText(promptId,item.text);showTab('runs');window.dispatchEvent(new Event('anthill-long'));}
    };
    window.addEventListener('paste',paste,true);return ()=>window.removeEventListener('paste',paste,true);
  });
  const unfolder=useUnfold({doc:boxed,apply:applyPlaced,api,fit:()=>setFitRequest(n=>n+1),profile});
  /** Guests may not change what a board with work in it does. */
  const locked=!!identity.editor&&(!!room?.linked_work||!!runDoc?.nodes.some(isWork));
  const panelNode=target?.type==='node'?canvasDoc?.nodes.find(n=>n.id===target.id):undefined;
  const panelEdge=target?.type==='edge'?canvasDoc?.edges.find(e=>e.id===target.id):undefined;
  const choice=target&&canvasDoc&&(target.type==='node'?canvasDoc.nodes:canvasDoc.edges).some(n=>n.id===target.id)?target:null;
  const direction=canvasDoc?.flow.layout;
  /** Evens out the picked nodes' own diagram, or the whole board. */
  function tidyUp(layout?:LayoutDir,ids?:string[]){
    if(!canvasDoc||!boxed||overlay.preview)return;
    const turned=turning(canvasDoc,{layout}),board=turned?boxLinks(canvasDoc,read,layout):boxed;
    const picked=ids?.length?ids:choice?.type==='node'?[choice.id]:[];
    const only=!turned&&picked.length?picked:undefined;
    // Invited editors keep the order of thoughts as it is, so a node that would change its parent just takes its place.
    const ops=arrangeOps(board,{only,layout},ignored).map((op):Op=>{
      if(!identity.editor||op.op!=='node.update'||!('parent' in op.set))return op;
      const {parent,...rest}=op.set;
      return {...op,set:{...rest,pinned:true}};
    });
    if(ops.length&&saveOn(board,ops)&&!only)setFitRequest(n=>n+1);
  }
  function showThread(next: CommentTarget) {
    if(readBrain){
      if(next.module&&brain.projection&&(brain.projection.plan??brain.projection.source).createdAt===next.module.map)
        brain.inspectMap(next.id,next.module.step,next.module.link);
      else brain.chooseNode(next);
    }
    select(next);
    showTab('threads');
  }
  const runDetail=runId?details[runId]:undefined,[card,setCard]=useState<string>(),closeCard=useCallback(()=>setCard(undefined),[]);
  const openResult=useCallback((id:string)=>{setPoint(undefined);setCard(id);},[]);
  // A run that ends while it is being watched shows what came out of it.
  const watched=useRef<string>(undefined);
  useEffect(()=>{
    if(!runDetail||!finishedInView(watched,runDetail,hidden))return;
    if(document.querySelector('dialog[open]')||document.activeElement?.matches('textarea,input:not([data-title-ready])'))return;
    const ends=saidSteps(runDetail).filter(s=>s.final);
    if(ends.length===1)setCard(ends[0].node.id);
  },[runDetail,hidden]);
  const editing=useMemo(()=>canvasDoc&&!overlay.preview?{doc:canvasDoc,edit:applyCanvas,api,guest:!!identity.editor}:undefined,[canvasDoc,overlay.preview,api,identity.editor,applyCanvas]);
  // ---- boards linked on this one ----
  const linkClosed=()=>identity.editor?ui('초대받은 편집자는 보드를 링크할 수 없습니다. 소유자에게 요청하세요.'):!canEdit?ui('이 창에서는 보드를 링크할 수 없습니다.'):
    overlay.preview?ui('제안 미리보기를 닫은 뒤 보드를 링크하세요.'):submarineLock.phase!=='idle'?ui('서브마린이 작업하는 동안에는 보드를 링크할 수 없습니다.'):
    !online?ui('연결이 끊겨 보드를 링크할 수 없습니다. 다시 연결된 뒤 시도하세요.'):undefined;
  const latest=useRef({canvasDoc,applyCanvas,linkClosed}),linking=useRef(false);
  latest.current={canvasDoc,applyCanvas,linkClosed};
  const readLink=async(id:string)=>{
    const request=beginLinkRead();
    const simple=linkProblem(flow.id,id);
    if(simple)return {error:simple};
    try{
      const reply=await api.boardLinks(flow.id,id),error=linkProblem(flow.id,id,reply);
      if(error)return {error};
      learn(reply.boards,request);
      return {error:undefined,read:readFrom(reply.boards)};
    }catch(e){return {error:ui('보드를 불러오지 못했습니다. {0}',(e as Error).message)};}
  };
  const [original,setOriginal]=useState<{id:string;others?:number}>();
  const editOriginal=(id:string)=>{
    if(!flows.some(f=>f.id===id)){setSyncError(ui('원본 보드를 열 수 없습니다. 지워졌거나 볼 권한이 없습니다.'));return;}
    setOriginal({id});
    void api.boardLinks(id).then(reply=>setOriginal(now=>now?.id===id?{id,others:quotedBoardCount(reply,flow.id)}:now),()=>undefined);
  };
  const links:Links|undefined=lab?undefined:{boards,current:flow.id,closed:linkClosed(),read,
    check:async(id):Promise<LinkCheck>=>{
      const found=await readLink(id),board=latest.current.canvasDoc;
      if(found.error!==undefined)return {error:found.error};
      if(!board)return {error:ui('보드를 불러오는 중입니다.')};
      const {w,h}=linkNode(board,{id:'link',x:0,y:0},id,found.read);
      return {w:w!,h:h!};
    },
    blocked:async()=>{try{return blockedBoards(flow.id,await api.boardLinks(flow.id));}catch{return new Map();}},
    bring:async ids=>{for(const id of ids){const found=await readLink(id);if(found.error!==undefined)return found.error;}},
    add:async(id,at,group)=>{
      if(linking.current)return {error:ui('앞서 넣은 보드를 불러오는 중입니다.')};
      linking.current=true;
      try{
        const found=await readLink(id),{canvasDoc:board,applyCanvas:apply,linkClosed:closed}=latest.current,error=found.error??closed();
        if(error!==undefined)return {error};
        if(!board||found.read===undefined)return {error:ui('보드를 불러오는 중입니다.')};
        const made=linkOps(board,id,at,group,found.read);
        return apply(made.ops)?{id:made.id}:{error:ui('보드를 넣지 못했습니다. 다시 시도하세요.')};
      }finally{linking.current=false;}
    },
    original:identity.editor?undefined:editOriginal};
  const commentTarget=point&&canvasDoc&&!overlay.preview&&(point.target.type==='edge'?canvasDoc.edges:canvasDoc.nodes)
    .some(item=>item.id===point.target.id)?point:undefined;
  const allowComments=!overlay.preview&&tabs.some(t=>t.id==='threads');
  function openComment(target:EventTarget|null,x:number,y:number){
    if(!doc||!allowComments)return false;
    const hit=commentPoint(target,x,y,canvasDoc??doc);
    if(!hit)return false;
    hit.target=ownTarget(canvasDoc,hit.target)!;
    setPoint(hit);
    return true;
  }
  useEffect(()=>{if(point&&!commentTarget)closeComment();},[point,commentTarget,closeComment]);
  const discussion=canvasDoc&&readBrain?discussionFor(canvasDoc,choice,brain.projection,brain.turns,threads):{target:selection};
  const popup=canvasDoc&&commentTarget&&readBrain?discussionFor(canvasDoc,commentTarget.target,brain.projection,brain.turns,threads):undefined;
  const subject=discussion.target;
  /** Only what is saved with the board has a story. */
  const storied=(show:(byline?:ReactNode,story?:ReactNode)=>ReactNode)=>choice&&canvasDoc
    // Being saved must not build the panel anew: someone may be typing in it.
    ?<ItemStory key={choice.type+choice.id} api={api} doc={canvasDoc} target={choice} go={reveal}
      saved={!lab&&!overlay.preview&&!!(choice.type==='node'?doc?.nodes:doc?.edges)?.some(item=>item.id===choice.id)}>{show}</ItemStory>:show();
  function chooseIssue(issue: LintIssue) {
    setShowIssues(false);
    const next = ownTarget(canvasDoc, issue.node ? { type: 'node', id: issue.node } :
      issue.edge ? { type: 'edge', id: issue.edge } : null);
    if (!next) return;
    select(next);
    showTab('properties');
    setFocus((current) => ({ ...next, request: (current?.request ?? 0) + 1 }));
  }

  return <TitleConflictScope flowId={flow.id} nodeId={panelNode?.id} edgeId={panelEdge?.id}><main ref={workspace} className="workspace">
    <header className="workspace-header">
      <div className="doc-name">
        <span className="doc-glyph" aria-hidden="true"><Icon name="flow" /></span>
        {doc ? <ConflictEditableField bare label="보드 제목" value={doc.flow.title} placeholder={ui("보드 제목")}
          save={(title) => applyCanvas([{ op: 'flow.update', set: { title: title.trim() || ui('제목 없음') } }])} /> :
          <h1>{itemTitle(flow.title)}</h1>}
      </div>
      <div className="header-tools">
        <div className="lint-control">
          <button className="lint-button" disabled={!doc} aria-expanded={showIssues} onClick={() => setShowIssues(!showIssues)}>
            <span className={errors ? 'error-text' : ''}>{ui('오류 {0}',errors)}</span><span aria-hidden="true">·</span>
            <span className={warnings ? 'warning-text' : ''}>{ui('경고 {0}',warnings)}</span>
            <span aria-hidden="true" className="chevron"><Icon name={showIssues ? 'chevronUp' : 'chevronDown'} /></span>
          </button>
          {showIssues && <section className="lint-menu" aria-label={ui("검사 결과")}>
            <div className="lint-heading"><h2>{ui("검사 결과")}</h2><button className="icon-button" aria-label={ui("검사 결과 닫기")}
              onClick={() => setShowIssues(false)}><Icon name="close" /></button></div>
            {issues.length ? <ul>{issues.map((issue, index) => <li key={index}>
              <button className="issue-row" disabled={!issue.node && !issue.edge} onClick={() => chooseIssue(issue)}>
                <span className={issue.level === 'error' ? 'error-text' : 'warning-text'}>{issue.level === 'error' ? ui('오류') : ui('경고')}</span>
                {lintMessage(issue, getAppLocale())}
              </button>
            </li>)}</ul> : <p className="positive-text">{ui("발견된 오류와 경고가 없습니다.")}</p>}
          </section>}
        </div>
        <div className="layout-tools">
          <div className="direction layout-switch" data-at={direction} role="group" aria-label={ui("배치 방향")}>
            <button type="button" disabled={!doc || !!overlay.preview} onClick={() => tidyUp('LR')}
              aria-pressed={direction === 'LR'} title={ui("가로 배치")}>{ui("가로")}</button>
            <button type="button" disabled={!doc || !!overlay.preview} onClick={() => tidyUp('TB')}
              aria-pressed={direction === 'TB'} title={ui("세로 배치")}>{ui("세로")}</button>
          </div>
          <button type="button" disabled={!doc||!!overlay.preview} onClick={()=>tidyUp()}
            title={choice?.type==='node'?ui('선택한 노드가 이어진 그림을 가지런히 놓습니다. (⌘L)'):ui('보드 전체를 가지런히 놓습니다. (⌘L)')}>{ui("정리")}</button>
        </div>
        {submarine.offer&&<SubmarineEntry on={diving.on} busy={diving.starting||!canvasDoc} reason={submarine.offer.reason}
          open={()=>{if(diving.on)submarine.session.leave();else{setPreview(null);void submarine.session.start();}}}/>}
        {!identity.editor&&<><Board locked={room?.locked} shared={room?.enabled} flowId={flow.id} people={participants} followers={followers} focus={id=>{
          const type = doc?.nodes.some(n=>n.id===id) ? 'node' : doc?.edges.some(e=>e.id===id) ? 'edge' : null;
          if (!type) return setSyncError(ui('항목이 변경됐습니다. 다시 선택해 주세요.'));
          select({ type,id });
          setFocus(last=>({ type,id,request:(last?.request??0)+1 }));
        }} />
        {!lab&&canEdit&&<UpdateNote api={api} saving={pendingCount>0} mayLeave={mayLeave} />}</>}
        <SettingsMenu lab={lab} localOnly={identity.editor} api={api} human={canEdit} owner={owner} account={identity.account} signOut={signOut} />
        {!lab&&<button type="button" className="icon-button help-button" aria-label={ui("도움말")} title={ui("도움말 · 물어보기, 따라 해보기, 단축키, 연결 점검")} onClick={()=>openHelp('ask')}>?</button>}
        <div className="presence-list" role="group" aria-label={ui("접속자")}>
          {!identity.editor&&<Followers followers={followers} flow={flow.id} api={api} error={setSyncError}/>}
          <Account account={identity.account} name={selfLabel} connection={connection} signOut={identity.account?signOut:undefined}/>
          {company(participants,followers).rest.map((person) => <span className="person-avatar" style={{ '--person-color': person.color } as CSSProperties}
            role="img" key={person.actor} title={person.label} aria-label={person.label}>{Array.from(person.label)[0]}</span>)}
        </div>
      </div>
    </header>
    {identity.editor && <div className="human-banner" role="status">{ui("노드·선 편집과 채팅·주석을 쓸 수 있습니다. 보드에 적힌 내용은 공유됩니다. AI와 나눈 대화는 소유자만 볼 수 있습니다.")}</div>}
    {syncError && <div className="sync-banner" role="alert"><span>{syncError}</span><button aria-label={ui("알림 닫기")}
      className="icon-button" onClick={() => setSyncError('')}><Icon name="close" /></button></div>}
    {titleDrafts.length>0&&<div className="idea-recovery"><label>{ui("저장 미확인 · 편집 초안")}<input readOnly value={titleDrafts[0]}/></label>
      <button onClick={()=>setTitleDrafts(old=>old.slice(1))}>{ui("초안 닫기")}</button></div>}
    {unsaved.length>0&&<div className="idea-recovery" role="status">
      <label>{ui('저장 미확인 · {0} 설명 초안',unsaved[0].title)}
        <textarea readOnly rows={2} value={unsaved[0].body} onFocus={event=>event.currentTarget.select()}/>
      </label>
      <button onClick={()=>reveal({type:'node',id:unsaved[0].id})}>{ui("노드 확인")}</button>
      <button onClick={()=>setUnsaved(current=>current.slice(1))}>{ui("초안 닫기")}</button>
    </div>}
    <div className="sketch-slot">{sketch&&<SketchBar sketch={sketch} api={api} error={setSyncError}/>}</div>
    {doc ? <div className="editor-columns" data-side={side.open?undefined:'closed'} data-sliding={side.sliding||undefined} data-submarine-draft={diving.shown?.draft??(diving.shown?.faded?'faded':undefined)} style={side.style} onClickCapture={event=>{
      if(overlay.preview||!(event.target instanceof Element)||event.target.closest('button'))return;
      const edgeId=event.target.closest<HTMLElement>('[data-comment-edge]')?.dataset.commentEdge;
      if(edgeId&&doc.edges.some(e=>e.id===edgeId))select({type:'edge',id:edgeId});
    }}>
      {commentTarget&&<DraftScope.Provider value={drafts}>
        <Suspense fallback={null}>
          <CommentPopover hidden={hidden} point={popup?.target?{...commentTarget,target:popup.target}:commentTarget} alias={popup?.alias} key={JSON.stringify([commentTarget.target,point?.x,point?.y])}
            close={closeComment} rev={commentTarget.rev} room={room} api={api} flowId={flow.id} threads={threads} canInspect={readBrain&&tab==='brain'}
            update={updateThread} view={()=>{closeComment();showThread(commentTarget.target);}}/>
        </Suspense>
      </DraftScope.Provider>}
      {waitingForBoard(readBrain,brain.data,brain.error)
        ? <div className="workspace-empty" role="status">{ui("보드 구성을 불러오는 중")}</div>
        : <NodeEditing.Provider value={editing}><Canvas hidden={hidden} openResult={openResult} brainstorm={brain.overlay} discussion={brain.discussion} doc={canvasDoc!} runDoc={runDoc&&runDoc!==doc?runDoc:undefined} links={links} selected={choice} select={t=>(readBrain?brain.chooseNode:select)(ownTarget(canvasDoc,t))}
        tools={overlay.preview?undefined:{history,fixedGroups:locked,privateIds,importPlan:addPlan,brain,sourceEdges:ignored??noLines,comment:allowComments?openComment:undefined}}
        edit={applyCanvas} tidyUp={ids=>tidyUp(undefined,ids)} propose={!sketch&&canEdit&&!lab&&!overlay.preview?ids=>{const inside=(id:string):string[]=>boxed!.nodes.find(n=>n.id===id)?.kind==='group'?boxed!.nodes.filter(n=>n.group===id).flatMap(n=>inside(n.id)):[id],steps=[...new Set(ids.flatMap(inside))];if(!steps.length)return setSyncError(INSIDE);setScope(steps);showTab('runs');}:undefined}
        fitRequest={fitRequest} threads={threads} people={participants} publish={publishPresence} issues={showIssues ? issues : []}
        focus={focus} run={runId ? details[runId] : undefined} preview={overlay.preview} openThread={showThread}
        over={diving.on?frame=><SubmarineStage frame={frame} view={diving} session={submarine.session} board={flow.id} titles={shownTitles} groups={groupIds}/>:undefined} /></NodeEditing.Provider>}
      {(diving.on||diving.asking||diving.say)&&submarine.offer&&<SubmarineBar view={diving} sound={submarine.session.sound} aside={side.open&&!narrow&&tab==='brain'&&changing} openAside={()=>{openTalk();requestAnimationFrame(()=>document.querySelector('.assistant-input')?.scrollIntoView({block:'nearest'}));}} act={{
        send:submarine.session.send,listen:submarine.session.listen,mute:submarine.session.mute,choose:submarine.session.choose,resume:submarine.session.resume,luna:submarine.session.luna,
        withdrawSaid:submarine.session.withdrawSaid,forgetNote:submarine.session.forgetNote,askAgain:submarine.session.askAgain,
        confirm:submarine.session.confirm,cancel:submarine.session.cancel,again:submarine.session.again,undo:()=>submarine.session.undo(),leave:submarine.session.leave,takeOver:()=>void submarine.session.start(true),
        // The lock gives the board back first and then tells the session. When nothing is held there is only the microphone to turn off.
        stop:()=>{if(!submarineLock.stop('button'))submarine.session.stop();}}}/>}
      {!hidden&&card&&runDetail&&<ResultCard key={runDetail.run.id} api={api} detail={runDetail} id={card} go={setCard} close={closeCard}/>}
      <UnfoldStatus of={unfolder}/>
      {original&&<EditOriginal title={read(original.id)?.title??flows.find(f=>f.id===original.id)?.title??''} others={original.others} close={()=>setOriginal(undefined)}
        open={()=>{const {id}=original;setOriginal(undefined);if(navigation.current(()=>openSource(id)))openSource(id);}}/>}
      {canEdit&&boxed&&!lab&&<Guide doc={boxed} threads={threads} details={Object.values(details)} api={api} edit={applyCanvas} show={showTab} pick={reveal}
        ready={online&&!pendingCount&&!overlay.preview&&!waitingForBoard(readBrain,brain.data,brain.error)} drew={()=>setFitRequest(n=>n+1)} updateRun={updateRun} help={openHelp}/>}
      <SideToggle open={side.open} toggle={()=>openSide(!side.open)}/>
      {!hidden&&readBrain&&tab==='brain'&&<NodePopover b={brain}/>}
      <aside className="inspector" id="board-side" aria-label={ui("보드 상세")} inert={!side.open&&!narrow}>
        <SideGrip resize={side.resize} close={()=>openSide(false)}/>
        <div className="tabs" role="tablist" aria-label={ui("상세 화면")}>
          {tabs.map(({ id, label }, index) => <button key={id} type="button" ref={(button) => { tabButtons.current[index] = button; }}
            id={id + '-tab'} role="tab" aria-selected={tab === id} aria-controls={id + '-panel'} tabIndex={tab === id ? 0 : -1}
            onClick={() => { setTab(id); keepTab(id); if (id !== 'threads' && id !== 'brain') setPreview(null); }}
            onKeyDown={(event) => {
              if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
              event.preventDefault();
              const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 :
                (index + (event.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length;
              tabButtons.current[next]?.focus();
              tabButtons.current[next]?.click();
            }}>{ui(label)}{(id==='chat'&&addressed || id==='threads'&&tagged) && <span title={ui("나를 멘션한 메시지")}> @</span>}</button>)}
        </div>
        <DraftScope.Provider value={drafts}><div className="inspector-scroll" id={tab + '-panel'} role="tabpanel" aria-labelledby={tab + '-tab'} key={tab}>
          <Suspense fallback={<p role="status" className="sidebar-message">{ui("패널을 여는 중입니다.")}</p>}>
          {tab==='brain'&&!lab&&(canEdit?<BrainPanel brain={brain} api={api} answering={beside?.name} editing={changing} setEditing={on=>{setChanging(on);if(!on)setPreview(null);}} messages={spoken}
            editor={parts=><Assistant {...parts} submarine={beside} api={api} doc={doc} messages={spoken} update={updateAssistant} human={canEdit}
              focusTarget={selection??undefined} onFocusTarget={reveal}
              quickAnchor={selection?.id} quickBlocked={!online||!!overlay.preview||pendingCount>0}
              initialDraft={initialDraft} onCreateFromChat={onCreateFromChat} onDraftSent={onDraftSent} onDraftChange={onDraftChange}
              preview={previewSelection} setPreview={setPreview} pendingEdits={pendingCount>0} request={ask} consumed={()=>setAsk(undefined)} />}/>
            :<p className="sidebar-message">{ui("이 보드를 Anthill의 로컬 주소에서 열어 주세요.")}</p>)}
          {tab==='properties'&&storied((byline,story)=><Properties byline={byline} story={story} doc={canvasDoc!} node={panelNode} edge={panelEdge} api={api}
            from={canvasDoc!.nodes.find(n=>n.id===panelEdge?.source)} to={canvasDoc!.nodes.find(n=>n.id===panelEdge?.target)} edit={editProperties} guest={!!identity.editor} locked={locked}
            link={panelNode?.link&&{original:links?.original&&(()=>editOriginal(panelNode.link!.flow)),remove:identity.editor||overlay.preview?undefined:()=>{if(applyCanvas([{op:'node.delete',id:panelNode.id}]))select(null);}}}
            ask={!overlay.preview&&!lab&&!identity.editor?()=>{setTab('brain');setChanging(true);setAsk({intent:'chat',seq:Date.now()});}:undefined}/>)}
          {tab==='style'&&<Appearance doc={canvasDoc!} node={panelNode} edge={panelEdge} edit={applyCanvas}/>}
          {owner&&selection&&!panelNode?.link&&!overlay.preview&&(tab==='properties'||lab&&tab==='brain')&&
            <EvidencePanel key={selection.type+':'+selection.id} doc={doc} p={selection} agent={tab==='brain'}
              edit={applyCanvas} busy={!online||pendingCount>0} open={openSource} threads={()=>setTab('threads')} focus={reveal}/>}
          {tab==='properties'&&!overlay.preview&&!panelEdge&&!panelNode?.link&&<IdeaTools doc={boxed!} node={panelNode} edit={applyCanvas} api={api}
            projects={projects} flows={boards} select={select} focus={reveal} openSource={openSource}/>}
          {tab==='brain'&&lab&&!selection&&<p className="lab-panel">{ui("선이나 노드를 선택해 가상 검토를 요청하세요.")}</p>}
          {tab==='chat' && collaboration.error && <p role="alert">{collaboration.error} <button onClick={()=>refresh()}>{ui("다시 확인")}</button></p>}
          {tab==='chat' && !room && !collaboration.error && <p role="status" className="sidebar-message">{ui("채팅을 불러오는 중입니다.")}</p>}
          {tab==='chat' && room && <RoomPanel insteadOfSharing={keep} api={api} flowId={flow.id} room={{...room,owner}} messages={messages}
            onSent={collaboration.append} refresh={()=>refresh()} older={older} more={more} ask={(id,agent)=>api.askRoom(flow.id,id,agent)} models={profile?.mentions} settled={mayLeave}/>}
          {tab === 'threads' && <Threads models={profile?.mentions} room={room} alias={discussion.alias} moduleTitle={discussion.title} reveal={next=>{
            if(next){showThread(next);setFocus(last=>({...next,request:(last?.request??0)+1}));}
            else select(null);
          }} api={api} doc={doc} selection={subject} threads={threads} human={canEdit}
            update={updateThread} preview={previewSelection} setPreview={setPreview} previewError={overlay.error || ''} pendingEdits={pendingCount > 0} />}
          {tab==='runs'&&keep}
          {tab==='runs'&&!sketch&&automate&&<button className="ah-shortcut" type="button" onClick={automate}><Icon name="automation"/>{ui("자동으로 실행하기")}</button>}
          {tab === 'runs' && !sketch && <Runs selectedNodeId={node?.id} onIssue={chooseIssue} api={api} doc={runDoc!} confirmedGoal={currentFlow?.goal??null} linkVersions={run?.versions} turns={brain.turns} edit={overlay.preview?undefined:applyCanvas} human={owner} desk={canEdit} scope={scope} unscope={()=>setScope(undefined)} unfolder={unfolder} drew={()=>setFitRequest(n=>n+1)} openResult={openResult} runs={runs} details={details} selected={runId}
            onNodeFocus={id=>{
              // A step of a linked board leads to the link.
              if (overlay.preview || !runDoc!.nodes.some(n=>n.id===id)) return;
              reveal({type:'node',id});
            }}
            select={setRunId} update={updateRun} pendingEdits={pendingCount > 0} loadError={runLoadError} placesReady={runsLoaded&&online&&!overlay.preview} />}
          </Suspense>
        </div></DraftScope.Provider>
      </aside>
    </div> : <div className="workspace-empty" role="status">{ui("보드를 불러오는 중입니다.")}</div>}
    {owner&&!lab&&!identity.editor&&<StarAsk api={api} completed={runs.filter(run=>run.status==='completed').length} quiet={!runsLoaded||diving.on||!!overlay.preview||runs.some(run=>run.status==='running'||run.status==='waiting')}/>}
  </main></TitleConflictScope>;
}

type Access = 'expired'|'locked';
function App({credential,leavable,blocked,signOut}:{credential:Identity;leavable:RefObject<()=>boolean>;blocked:(reason:Access)=>void;signOut:()=>void;}) {
  const locale = useLanguage();
  // Use the same public account fields as sameAccount. Invitations have no stable account.
  const [promptScope]=useState(()=>{
    const who=credential.account;
    return who?JSON.stringify(who.email?[who.email]:[who.name,who.owner]):guestScope();
  });
  const [seen,setSeen]=useState<{credential:Identity;viewer:Identity;}>();
  const identity=useMemo(()=>{
    const base=seen?.credential===credential?seen.viewer:credential;
    return {...base,session:windowSession(base.actor)};
  },[credential,seen]);
  const owner=!!identity.account?.owner||lab&&!!identity.token&&!identity.editor;
  const api=useMemo(()=>makeApi(identity,()=>{if(!lab)blocked('expired');}),[identity,blocked]);
  const canAutomate=!lab&&!identity.editor&&(owner||!!identity.desktop);
  useEffect(() => {
    if (!canAutomate) return;
    return watchPushLanguage(() => syncOwnPushLocale(api));
  }, [api, canAutomate, locale]);
  const automations=useAutomations(api,canAutomate);
  const [automation,setAutomation]=useState(()=>new URL(location.href).searchParams.get('automation'));
  const inAutomation=canAutomate&&automation!==null;
  const formMemory=useRef<FormStart>(undefined);
  const [formStart,setFormStart]=useState<FormStart>();
  const [requestedRun,requestRun]=useState<{flow:string;id:string}>();
  const runOpened=useCallback(()=>requestRun(undefined),[]);
  const [index,setIndex]=useState<Project[]>([]);
  const [view,setView]=useState<ProjectView|null>(null);
  const [source,setSource]=useState<SourceTarget>();
  const sourceOpened=useCallback(()=>setSource(undefined),[]);
  const [back,setBack]=useState(()=>readSession<ReturnPoint[]>('anthill.back',[],validReturnPoints));
  useEffect(()=>{rememberSession('anthill.back',JSON.stringify(back));},[back]);
  const [flows, setFlows] = useState<Flow[]>([]);
  const [talks,setTalks]=useState<TalkView[]>();
  const shelf=useShelf(api,!lab&&!identity.editor);
  const [draftSource,setDraftSource] = useState<{id:string;text:string}>();
  const [active, setActive] = useState<string | null>(() => new URL(location.href).searchParams.get('board') ?? sessionStorage.getItem('anthill.active') ?? localStorage.getItem('anthill.lastBoard'));
  useEffect(() => {
    if (active) {
      const url=new URL(location.href);
      if(url.searchParams.has('board')&&url.searchParams.get('board')!==active){
        url.searchParams.set('board',active);window.history.replaceState(window.history.state,'',url);
      }
      rememberSession('anthill.active',active);
      try { localStorage.setItem('anthill.lastBoard',active); } catch { /* the open board stays in this tab */ }
    }
  },[active]);
  const {books,boards,current:page}=useMemo(()=>splitSketches(flows,talks,active),[flows,talks,active]);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState('');
  const navigation = useRef<(later?:()=>void)=>boolean>(() => true);
  // Keep the board mounted and subscribed. Only a change of board can discard a draft.
  function showAutomations(board?:string,id?:string):boolean{
    // A notification that opens another tab must not also open here after syncing.
    if(inAutomation||!navigation.current(id===undefined?()=>showAutomations(board):undefined))return false;
    const url=new URL(location.href);
    window.history.replaceState(boardReturn(window.history.state,active),'');
    url.searchParams.set('automation',id??'');
    window.history.pushState({fromBoard:true},'',url);
    setFormStart(board?{board}:undefined);setAutomation(id??'');
    window.scrollTo(0,0);
    return true;
  }
  function expandAutomation(id:string){
    const url=new URL(location.href);
    if(!url.searchParams.has('automation'))return;
    url.searchParams.set('automation',id);
    window.history.replaceState(window.history.state,'',url);
    setAutomation(id);
  }
  useEffect(()=>{
    if(!canAutomate||!navigator.serviceWorker)return;
    const workers=navigator.serviceWorker;
    const hear=(event:MessageEvent)=>receiveAutomationOpen(event,{inAutomation,unsaved:unsavedAutomation,
      show:id=>!unsavedNewFlow()&&showAutomations(undefined,id),expand:expandAutomation});
    workers.addEventListener('message',hear);
    return ()=>workers.removeEventListener('message',hear);
  });
  function leaveAutomations(board=active,run?:string){
    if(!inAutomation)return;
    const url=new URL(location.href);
    url.searchParams.delete('automation');
    if(board&&url.searchParams.has('board'))url.searchParams.set('board',board);
    window.history.pushState({returnBoard:board,run},'',url);
    setAutomation(null);setFormStart(undefined);window.scrollTo(0,0);
  }
  useEffect(()=>{
    if(!canAutomate)return;
    function pop(){
      const url=new URL(location.href),next=url.searchParams.get('automation'),state=window.history.state;
      const board=state?.returnBoard;
      if(!canPopBoard(active,board,next,navigation.current,leavable.current)){
        if(automation===null)url.searchParams.delete('automation');else url.searchParams.set('automation',automation);
        if(active&&url.searchParams.has('board'))url.searchParams.set('board',active);
        window.history.pushState({returnBoard:active},'',url);return;
      }
      if(next===null&&board&&flows.some(f=>f.id===board)){
        if(active!==board){setActive(board);setView(null);}
        if(state.run)requestRun({flow:board,id:state.run});
      }
      setAutomation(next);setFormStart(undefined);
    }
    window.addEventListener('popstate',pop);
    return ()=>window.removeEventListener('popstate',pop);
  },[canAutomate,active,automation,flows]);
  const [help,setHelp]=useState<HelpTab>();
  useEffect(()=>{
    const show=(e:Event)=>setHelp((e as CustomEvent<HelpTab>).detail);
    window.addEventListener('anthill-help',show);return ()=>window.removeEventListener('anthill-help',show);
  },[]);
  const requestToken = useRef(0);

  const refresh = useCallback(async (quiet=false) => {
    const request = ++requestToken.current;
    if(!quiet)setLoading(true);
    setListError('');
    try {
      const result = await api.listFlows();
      if (request !== requestToken.current) return;
      const viewer=result.viewer;
      if(viewer){
        const editor=viewer.role==='editor',account=editor?undefined:viewer.account??credential.account;
        const actor=account?.name||viewer.actor||credential.actor,desktop=!editor&&viewer.desktop===true;
        if(editor!==!!identity.editor||actor!==identity.actor||desktop!==!!identity.desktop||viewer.role!==identity.role||
          account?.name!==identity.account?.name||account?.email!==identity.account?.email||account?.picture!==identity.account?.picture||account?.owner!==identity.account?.owner)
          setSeen({credential,viewer:{...credential,actor,editor,desktop,account,role:viewer.role}});
      }
      setFlows(result.flows);
      setTalks(result.talks);
      setBack(prev=>prev.filter(row=>result.flows.some(f=>f.id===row.id)));
      setActive((id) => result.flows.some((flow) => flow.id === id) ? id : result.flows[0]?.id ?? null);
    } catch (error) {
      if(request===requestToken.current && error instanceof ApiError && error.status===403){
        if(!lab)blocked('locked');
      }
      if (request === requestToken.current) setListError((error as Error).message);
    } finally {
      if (request === requestToken.current) setLoading(false);
    }
  }, [api,identity,credential,blocked]);
  useEffect(() => {
    void refresh();
    // Project changes include kept pages. A conversation may also draw while the app is in the background.
    let queued:number|undefined;
    const reload=()=>{window.clearTimeout(queued);queued=window.setTimeout(()=>void refresh(true),50);};
    const access=()=>{window.clearTimeout(queued);void refresh();};
    window.addEventListener('lab-access',access);
    if(!lab&&!identity.editor){
      window.addEventListener('anthill-projects',reload);
      window.addEventListener('focus',reload);
    }
    return () => {
      requestToken.current++;window.clearTimeout(queued);
      window.removeEventListener('lab-access',access);
      window.removeEventListener('anthill-projects',reload);
      window.removeEventListener('focus',reload);
    };
  }, [refresh]);

  const updateFlow = useCallback((next: Flow) => {
    setFlows((current) => current.map((flow) => flow.id === next.id ? next : flow));
  }, []);
  const shown=view && index.find(p=>p.path===view.path && p.links.some(l=>l.flow_id===active));
  useEffect(()=>{ if(view && !shown) setView(null); },[view,shown]);
  const started=useRef(false);
  useEffect(()=>{
    if(started.current || !active || !index.length || loading) return;
    started.current=true;
    const home=index.find(p=>p.links.some(l=>l.flow_id===active && l.primary));
    if (home && !view && !back.length && !sessionStorage.getItem('anthill.board.'+active) && navigation.current()) setView({path:home.path});
  },[index,active,loading,view]);
  // A newly connected project may have been created in a different window.
  useEffect(()=>{
    if(loading || !index.length)return;
    const known=new Set(flows.map(f=>f.id));
    const missing=new Set(index.flatMap(p=>p.links.map(l=>l.flow_id)).filter(id=>!known.has(id)));
    if(!missing.size)return;
    let live=true;
    void api.listFlows().then(({flows:all,talks})=>{
      if(!live)return;
      const added=all.filter(f=>missing.has(f.id));
      if(added.length){
        setTalks(talks);
        setFlows(current=>[...current,...all.filter(f=>!known.has(f.id)&&!current.some(item=>item.id===f.id))]);
      }
    }).catch((err:Error)=>{if(live)setListError(err.message);});
    return ()=>{live=false;};
  },[index,flows,loading,api]);
  useEffect(()=>{if(active&&shown)sessionStorage.removeItem('anthill.board.'+active);},[active,shown]);
  function showProject(project:Project,session?:string,archive=false){
    if (!navigation.current()) return;
    const id=(project.links.find(l=>l.primary)??project.links[0])?.flow_id;
    if (!id || !flows.some(f=>f.id===id)) return;
    leaveAutomations(id);setBack([]);setActive(id);
    setView({path:project.path,session,archive});
  }
  const history:HistoryNavigation={update:setIndex,path:shown?.path,session:view?.session,archive:view?.archive,show:showProject,
    ready:()=>!loading && navigation.current(),
    open:(projects,flow)=>{
      const group=projects.find(p=>p.links.some(l=>l.flow_id===flow.id));
      if(!group)throw new Error(ui('연결 정보가 바뀌었습니다. 목록을 새로고침하세요.'));
      started.current=true;setBack([]);
      requestToken.current++;
      setLoading(false);
      setIndex(projects);
      setFlows(list=>[flow,...list.filter(f=>f.id!==flow.id)]);
      if(navigation.current()){
        leaveAutomations(flow.id);setActive(flow.id);
        setView({path:group.path});
      }
    },
  };
  const current = flows.find((flow) => flow.id === active);
  const sketch:Sketch|undefined=page&&!identity.editor?{...page,projects:shelf.shelf?.projects??[],
    changed:()=>window.dispatchEvent(new Event('anthill-projects')),
    turn:function turn(id){
      if(!navigation.current(()=>turn(id)))return;
      setSource(undefined);setActive(id);
      // A page change mounts a new workspace. Keep the next arrow key in the strip.
      requestAnimationFrame(()=>document.querySelector<HTMLElement>('.sketch-bar')?.focus({preventScroll:true}));
    }}:undefined;
  useEffect(()=>{if(source && source.flowId!==active)setSource(undefined);},[source,active]);
  function openSource(flowId:string,nodeId?:string,type:Target['type']='node'){
    if(!navigation.current()||!flows.some(f=>f.id===flowId))return;
    started.current=true;
    if(active&&(active!==flowId||view))setBack(list=>[...list.slice(-31),{id:active,view}]);
    sessionStorage.setItem('anthill.board.'+flowId,'1');
    leaveAutomations(flowId);setSource(nodeId?{flowId,nodeId,type}:undefined);
    setView(null);
    setActive(flowId);
  }
  function openCopy(next: Flow) {
    requestToken.current++;
    setLoading(false);
    setFlows(list => [next, ...list.filter(item => item.id !== next.id)]);
    if (navigation.current()) {
      setBack([]);sessionStorage.setItem('anthill.runs.' + next.id, '1');
      leaveAutomations(next.id);setActive(next.id);
    }
  }

  async function removeBoard(id:string){
    await api.deleteFlow(id);
    // Whatever was still being typed on it goes with it, so this does not wait for a save.
    const left=flows.filter(f=>f.id!==id);
    requestToken.current++;
    setLoading(false);
    setFlows(list=>list.filter(f=>f.id!==id));
    setBack(list=>list.filter(row=>row.id!==id));
    if(guidePlace()?.flow===id)keepGuide();
    if(id===active){setView(null);setActive(left[0]?.id??null);if(!left.length)localStorage.removeItem('anthill.lastBoard');}
    if(index.some(p=>p.links.some(l=>l.flow_id===id)))window.dispatchEvent(new Event('anthill-projects'));
  }
  /** A board of its own to practise on. Nothing else is touched. */
  async function startGuide(step:GuideStep){
    if(!navigation.current())throw new Error(ui('편집 동기화가 끝난 뒤 다시 시도해 주세요.'));
    const {doc}=await api.createFlow(ui('연습 보드'),'concept','practice');
    keepGuide({flow:doc.flow.id,step});
    openCopy(doc.flow);
    sessionStorage.removeItem('anthill.runs.'+doc.flow.id);
    sessionStorage.setItem('anthill.board.'+doc.flow.id,'1');
    setView(null);
  }
  const canStart=owner||!!identity.desktop,place=help?guidePlace():undefined;
  function openBoard(){
    if(active)sessionStorage.setItem('anthill.board.'+active,'1');
    setView(null);
  }
  return <PromptScope.Provider value={promptScope}><MachinesProvider api={api} enabled={canAutomate}><EvidenceProvider api={api} human={owner} pick={q=>openSource(q.flowId,q.target.id,q.target.type)}>
    {!lab&&<ApprovalDialog flow={api.confirmations}/>}
    <div className="app-shell" data-automations={inAutomation||undefined}>
    {help&&<Help key={help} api={api} tab={help} close={()=>setHelp(undefined)} start={canStart?startGuide:undefined}
      resume={place&&place.flow!==active&&flows.some(f=>f.id===place.flow)?()=>{if(navigation.current()){setBack([]);setView(null);setActive(place.flow);}}:undefined}/>}
    {identity.editor ? <aside className="sidebar" aria-label={ui("공유 보드")}>
      <div className="brand"><FlowMark/>Anthill</div>
      <div className="sidebar-content"><h2>{current?.title}</h2>
        <p className="sidebar-message">{ui('{0} · 편집자',identity.actor)}</p>
        <p className="sidebar-message">{ui("채팅에서 대화하거나 항목을 선택해 주석을 남기세요.")}</p>
        <button onClick={signOut}>{ui("참여 종료")}</button>
      </div>
      <SidebarStatus loading={loading} error={!!listError}/>
    </aside> : <FlowList automation={canAutomate&&<AutomationMenu active={inAutomation} rows={automations.rows} open={()=>showAutomations()}/>}
      back={!inAutomation&&!!back.length&&<button className="lab-back" onClick={()=>{
      if(!navigation.current()||!back.length)return;
      const row=back.at(-1)!;
      setSource(undefined);setView(returnView(row,index));setActive(row.id);setBack(prev=>prev.slice(0,-1));
    }}>← {ui('{0}로 돌아가기',back.at(-1)?.view?(back.at(-1)?.view?.archive?ui('작업 지도'):ui('운영 규칙')):flows.find(f=>f.id===back.at(-1)?.id)?.title ?? '')}</button>} history={inAutomation?{...history,path:undefined}:history} projects={index} shelf={shelf} books={books} all={flows} flows={boards} active={inAutomation?null:active} api={api} human={owner} loading={loading} error={listError} retry={() => void refresh()}
      open={(id,node)=>openSource(id,node)}
      remove={canStart&&!lab?removeBoard:undefined}
      pick={function pick(id){if(navigation.current(()=>pick(id))){leaveAutomations(id);started.current=true;setBack([]);setView(null);setActive(id);sessionStorage.setItem('anthill.board.'+id,'1');}}}
      create={async (title,folder,starter,long) => {
        if (!navigation.current()) throw new Error(ui('편집 동기화가 끝난 뒤 다시 시도해 주세요.'));
        const machine=index.find(project=>project.path===folder)?.machine?.id;
        const next=await createWithPrompt(long,async()=>folder
          ? (await api.connectProject(folder,undefined,{title,mode:'concept',starter},machine)).flow
          : (await api.createFlow(title,'concept',starter)).doc.flow,promptScope);
        started.current=true;setBack([]);rememberSession('anthill.board.'+next.id,'1');
        setView(null);
        requestToken.current++;setLoading(false);
        setFlows(current=>[next,...current.filter(item=>item.id!==next.id)]);
        if (navigation.current()){leaveAutomations(next.id);setActive(next.id);}
        if(folder)window.dispatchEvent(new Event('anthill-projects'));
        return next.id;
      }} />}
    {inAutomation&&<Automations {...automations} flows={boards} api={api} owner={owner} start={formStart} memory={formMemory}
      expanded={automation} expand={expandAutomation} back={()=>{
        if(window.history.state?.fromBoard)window.history.back();else leaveAutomations();
      }} openRun={(flow,id)=>{
        if(!flows.some(f=>f.id===flow))return;
        // What keeps the board from being left is said on the board.
        if(!(flow===active?navigation:leavable).current()){leaveAutomations();return;}
        started.current=true;leaveAutomations(flow,id);
        sessionStorage.setItem('anthill.board.'+flow,'1');
        setSource(undefined);setView(null);setBack([]);setActive(flow);requestRun({flow,id});
      }}/>}
    <div className="editor-mount" hidden={!!shown||inAutomation} inert={!!shown||inAutomation}>
    {current ? <Workspace key={current.id} hidden={!!shown||inAutomation} flow={current} api={api} identity={identity} onFlow={updateFlow} navigation={navigation} leavable={leavable} signOut={signOut}
      automate={canAutomate?()=>showAutomations(current.id):undefined} requestedRun={requestedRun?.flow===current.id?requestedRun.id:undefined} runOpened={runOpened}
      projects={index} boards={boards} flows={flows} sketch={sketch} openSource={openSource} source={source} sourceOpened={sourceOpened}
      initialDraft={current.id===draftSource?.id ? draftSource.text : undefined}
      onDraftSent={()=>setDraftSource(prev=>prev?.id===current.id ? undefined : prev)}
      onDraftChange={text=>setDraftSource(prev=>prev?.id===current.id ? {...prev,text} : prev)}
      onCreateFromChat={async text=>{
        if (!navigation.current()) throw new Error(ui('저장이 끝나면 다시 시도하세요.'));
        const {doc} = await api.createFlow(ui('대화에서 만든 절차'),'concept');
        setDraftSource({id:doc.flow.id,text});
        requestToken.current++;setLoading(false);
        setFlows(list=>[doc.flow,...list.filter(f=>f.id!==doc.flow.id)]);
        if (navigation.current()) setActive(id=>id===current.id?doc.flow.id:id);
      }} /> :
      <main className="workspace-empty">
        <SettingsMenu lab={lab} localOnly={identity.editor || loading || !!listError} api={api} human={canStart} owner={owner} account={identity.account} signOut={signOut} />
        <FlowMark /><h1>{loading ? ui('보드를 불러오는 중입니다') : listError ? ui('서버에 연결하지 못했습니다') : ui('첫 보드를 만들어 보세요')}</h1>
        {identity.account&&<Account account={identity.account} name={identity.actor} signOut={signOut}/>}
        {!loading && !listError && <p>{ui("왼쪽의 ‘새 보드’로 시작하세요.")}</p>}
        {!loading && !listError && !lab && canStart && <button type="button" onClick={()=>openHelp()}>{ui("따라 해보기")}</button>}
      </main>}
    </div>
    <Suspense fallback={<div className="workspace-empty" role="status">{ui("프로젝트를 여는 중입니다.")}</div>}>
    {!inAutomation && shown && view?.archive && <StoryView key={shown.path} project={shown} session={view.session} api={api}
      boardName={current?.title || ui('보드')} board={openBoard} show={id=>setView({path:shown.path,session:id,archive:true})}/>}
    {!inAutomation && shown && current && !view?.archive && <RuleWorkspace key={shown.path} project={shown} flow={current}
      api={api} sessionId={view?.session} board={openBoard}
      show={id=>setView({path:shown.path,session:id})}
      archive={()=>setView({path:shown.path,archive:true,session:view?.session})}/>}
    </Suspense>
  </div></EvidenceProvider></MachinesProvider></PromptScope.Provider>;
}

const signedIdentity=({token,account}:SignedIn):Identity=>({
  token,account,actor:account.name,desktop:true,role:account.owner?'owner':'local',
});
function sameAccount(a:Identity,b:Identity){
  if(a.token===b.token)return true;
  const left=a.account,right=b.account;
  return !!(left&&right&&(left.email||right.email ? left.email&&left.email===right.email
    : left.name===right.name&&left.owner===right.owner));
}

function LoginGate(){
  useLanguage();
  const [initial]=useState(()=>({identity:readIdentity(),returned:lab?undefined:googleReturn()}));
  const [current,setCurrent]=useState<Identity|undefined>(()=>lab||initial.identity.editor?initial.identity:undefined);
  const [door,setDoor]=useState<Door>();
  const [error,setError]=useState('');
  const [busy,setBusy]=useState<'known'|'google'>();
  const [connectionError,setConnectionError]=useState('');
  const [held,setHeld]=useState(false);
  const [open,setOpen]=useState(false);
  const [locked,setLocked]=useState(false);
  const [workspaceKey,nextWorkspace]=useState(0);
  const denied=useRef<{identity:Identity;reason:Access;}>(undefined);
  const active=useRef(current),revision=useRef(0),leaving=useRef(false);
  const editable=useRef<()=>boolean>(()=>true);
  const canLeave=useCallback(()=>!unsavedNewFlow()&&editable.current()&&!unsavedAutomation(),[]);
  const show=useCallback((identity?:Identity)=>{
    active.current=identity;
    setCurrent(identity);
  },[]);
  function accept(identity:Identity,save:boolean){
    if(active.current&&!sameAccount(active.current,identity)){
      if(!canLeave())throw new Error('저장하지 않은 편집이 있습니다. 편집을 마친 뒤 다시 시도해 주세요.');
      nextWorkspace(key=>key+1);
    }
    if(save)keepSession(identity.token,identity.editor);
    denied.current=undefined;
    setHeld(false);
    setOpen(false);
    setLocked(false);
    setError('');
    show(identity);
  }
  const blocked=useCallback((identity:Identity,reason:Access)=>{
    // Whoever signs out here knows that the login ended.
    if(leaving.current)return;
    if(active.current!==identity||denied.current?.identity===identity&&denied.current.reason===reason)return;
    denied.current={identity,reason};
    if(reason==='expired'||identity.editor)clearSession(identity);
    const keep=!canLeave();
    setLocked(reason==='locked');
    setError(reason==='locked'?'공유 중입니다. 받은 초대 키를 입력해 주세요.':'로그인이 끝났습니다. 다시 로그인해 주세요.');
    setHeld(keep);
    setOpen(!keep);
    if(!keep)show();
    void makeApi({actor:identity.actor,token:'',desktop:true}).session().then(session=>{
      if(denied.current?.identity===identity)setDoor(session);
    }).catch(()=>{});
  },[canLeave,show]);

  async function check(restore=true){
    const request=++revision.current,identity=readIdentity();
    try{
      const session=await makeApi({...identity,desktop:true}).session();
      if(request!==revision.current||readIdentity().token!==identity.token)return;
      setConnectionError('');
      setDoor(session);
      if(!restore||identity.editor)return;
      if(session.account&&identity.token)accept(signedIdentity({token:identity.token,account:session.account}),false);
      else if(active.current)blocked(active.current,identity.token&&session.invited?'locked':'expired');
      else if(identity.token){
        if(session.invited){
          setLocked(true);
          setError('공유 중입니다. 받은 초대 키를 입력해 주세요.');
        }else{
          clearSession(identity);
          setError('로그인이 끝났습니다. 다시 로그인해 주세요.');
        };
      }
    }catch(e){
      if(request!==revision.current)return;
      setConnectionError((e as Error).message);
    }
  }
  useEffect(()=>{
    if(lab)return;
    function storage(event:StorageEvent){
      if((event.key===SESSION_KEY||event.key===null)&&!readIdentity().editor)void check();
    }
    function unload(event:BeforeUnloadEvent){
      if(!canLeave()){event.preventDefault();event.returnValue='';}
    }
    window.addEventListener('storage',storage);
    window.addEventListener('beforeunload',unload);
    const reply=initial.returned;
    if(reply&&'code' in reply){
      const request=++revision.current;
      setBusy('google');
      void makeApi({actor:initial.identity.actor,token:'',desktop:true}).finishGoogle(reply.code,reply.state).then(signed=>{
        if(request===revision.current)accept(signedIdentity(signed),true);
      }).catch((e:Error)=>{
        if(request===revision.current)setError(e.message);
      }).finally(()=>{
        setBusy(undefined);
        if(request===revision.current)void check(false);
      });
    }else{
      if(reply)setError(reply.error);
      // Whoever turns back at Google goes on with the login that was already here.
      void check();
    }
    return ()=>{
      revision.current++;
      window.removeEventListener('storage',storage);
      window.removeEventListener('beforeunload',unload);
    };
  },[]);

  async function enter(way:'known'|'google'){
    if(busy)return;
    if(way==='google'&&!canLeave()){
      setError('저장하지 않은 편집이 있습니다. 같은 계정으로 다른 탭에서 로그인해 주세요.');
      return;
    }
    const request=++revision.current;
    setBusy(way);
    setError('');
    setConnectionError('');
    const api=makeApi({actor:initial.identity.actor,token:'',desktop:true});
    try{
      if(way==='known'){
        const signed=await api.signIn();
        if(request===revision.current)accept(signedIdentity(signed),true);
      }else{
        const next=await api.startGoogle();
        if(request!==revision.current)return;
        rememberGoogle(next.state);
        window.location.assign(next.url);
      }
    }catch(e){if(request===revision.current)setError((e as Error).message);}
    finally{setBusy(undefined);}
  }
  async function join(token:string){
    const key=token.trim();
    if(!key.startsWith('edit_')){setError('받은 초대 키를 다시 확인해 주세요.');return;}
    const request=++revision.current;
    try{
      const identity:Identity={actor:initial.identity.actor,token:key,editor:true,role:'editor'};
      const {viewer}=await makeApi(identity).listFlows();
      if(viewer?.role!=='editor')throw new ApiError(403,'');
      if(request===revision.current)accept({...identity,actor:viewer.actor||identity.actor},true);
    }catch(e){
      if(request===revision.current)setError(e instanceof ApiError&&e.status===403?'받은 초대 키를 다시 확인해 주세요.':(e as Error).message);
    }
  }
  async function signOut(){
    const identity=active.current;
    if(!identity||leaving.current||!canLeave())return;
    leaving.current=true;
    try{
      if(!identity.editor){
        await makeApi(identity).signOut().catch(e=>{if(!(e instanceof ApiError&&e.status===401))throw e;});
      }
      leaving.current=false;
      clearSession(identity);
      if(active.current===identity){
        if(!canLeave()){blocked(identity,'expired');return;}
        show();
        setHeld(false);
        setOpen(false);
        setLocked(false);
        setError('');
        setConnectionError('');
        void check();
      }
    }catch(e){setError((e as Error).message);}
    finally{leaving.current=false;}
  }

  const ended=useCallback((reason:Access)=>{if(current)blocked(current,reason);},[current,blocked]);
  const landing=!current||open,message=connectionError||error;
  const waiting=<main className="workspace-empty" role="status">{ui('로그인을 확인하는 중입니다.')}</main>;
  return <>
    {current&&<div hidden={landing} inert={landing} style={landing?undefined:{display:'contents'}}>
      <NewFlowPaused.Provider value={held}>
        <App key={workspaceKey} credential={current} leavable={editable} blocked={ended} signOut={signOut}/>
      </NewFlowPaused.Provider>
    </div>}
    {current&&!landing&&(held||message)&&<div className="sidebar-message" role="alert" style={{position:'fixed',right:12,bottom:12,zIndex:100,padding:12,background:'var(--surface)',border:'1px solid var(--line)'}}>
      <p>{ui(message)}</p>{held&&<button type="button" onClick={()=>setOpen(true)}>{ui('로그인 화면 열기')}</button>}
      {connectionError&&<button type="button" onClick={()=>void check()}>{ui('다시 시도')}</button>}
    </div>}
    {landing&&(!door&&!message&&!busy&&initial.identity.token?waiting:<Suspense fallback={waiting}>
      <Landing door={door&&locked?{...door,invited:true}:door} busy={busy} error={message} enter={enter} join={door?.invited||locked?join:undefined}/>
      {(held||connectionError)&&<div className="sidebar-message" style={{position:'fixed',right:12,bottom:12,zIndex:100}}>
        {held&&<button type="button" onClick={()=>setOpen(false)}>{ui('편집으로 돌아가기')}</button>}
        {connectionError&&<button type="button" onClick={()=>void check()}>{ui('다시 시도')}</button>}
      </div>}
    </Suspense>)}
  </>;
}

if(!lab&&window.location.pathname==='/admin'){
  const url=new URL(window.location.href);
  url.pathname='/';
  window.history.replaceState(window.history.state,'',url);
}
void loadInitialLanguage().then(() => {
  createRoot(document.getElementById('root')!).render(<LoginGate/>);
});
