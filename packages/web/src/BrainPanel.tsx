import { ui, getAppLocale } from './i18n.ts';
import {isHarness} from './harness.tsx';
import {Orb} from './Doing.tsx';
import {wireCaption} from './wirePaths.ts';
import {partUsage} from './partUsage.ts';
import {useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState,useSyncExternalStore,type ReactNode} from 'react';
import {brainAnchor,requestFor} from './brainInput.ts';
import {brainDraft} from './brainDraft.ts';
import {AskModes,type AskMode} from './AskModes.tsx';
import {ModelMenu} from './ModelMenu.tsx';
import {agentNames,useProfile,type Choice} from './modelChoice.ts';
import {References} from './References.tsx';
import {focusSourceCaption,restoreFocus} from './moduleIndex.ts';
import {composerEnter} from './assistantComposer.ts';
import {owningPart} from './brainModules.ts';
import {FocusPanel} from './FocusPanel.tsx';
import {boardSource,stageFor,turnsAt,structureFor} from './unifiedPlan.ts';
import {OutlineView} from './BrainOutline.tsx';
import {discussionIndex,hasStructure,nextIssue,turnLabel} from './brainDiscussion.ts';
import {boardCaptions,thinkable,defaultBrain,brainRequest,type BrainConfig,type MappedPart,emptyBrain,brainKinds,type BrainState,type BrainTurn,type BrainCommand,type AssistantMessage,type BrainLens,type FlowDoc,type Point} from '@aflow/core';
import type {Api} from './api.ts';
import type {Brainstorm,OfferGroup} from './BrainBranches.tsx';
import {continuation,mayFollow,type Adoption} from './brainMotion.ts';
import type {Box} from './diagram.ts';
import {Icon} from './icons.tsx';
import './brain.css';
import {LinksButton,ProgramNote} from './ProgramNote.tsx';
import {editStates, submarineSummary} from './submarineSide.ts';
import './discussion.css';

const count = (value: number) => new Intl.NumberFormat(getAppLocale()).format(value);
const askHints:Record<BrainLens,string>={explore:'예: 비가 오면 뭘 하면 좋을까?',challenge:'예: 이 일정에서 무리한 곳이 있을까?',narrow:'예: 예산은 50만 원, 아이가 둘이야'};
type Act='adopt'|'hold'|'restore'|'undo';
type Options={connect:(from:string,to:string,label:string)=>boolean;activate:()=>void;doc?:FlowDoc|null;api:Api;enabled:boolean;busy:boolean;visible:boolean;target:Point|null;
  select:(p:Point|null)=>void;reveal:(p:Point)=>void};
type WithoutVersion<T>=T extends BrainCommand?Omit<T,'rev'|'version'>:never;
function cached(key:string){
  try{return sessionStorage.getItem(key)??'';}catch{return '';}
}

export function useBrain({activate,connect,doc:stored,api,enabled,busy,visible,target,reveal,select}:Options){
  const id=stored?.flow.id;
  const [data,setData]=useState<BrainState>();
  const [error,setError]=useState('');
  const [saving,setSaving]=useState(false);
  const positions=useRef(new Map<string,Box>());
  const destinations=useRef(new Map<string,Box>());
  const [move,track]=useState<Adoption>();
  const followed=useRef<string|undefined>(undefined);
  const focusOnce=useRef<string|undefined>(undefined);
  const navigation=useRef(0);
  const [highlight,inspect]=useState<string>();
  const [viewNote,openNote]=useState<{id:string}>();
  const [picked,choose]=useState<string>();
  const [deep,setDeep]=useState(false);
  const [moduleId,openModules]=useState<string>();
  const [point,pointAt]=useState<{turnId:string;start:number;end:number;nodeId:string;title:string}>();

  const [mapFocus,setMapFocus]=useState<{usage?:boolean;source:string;step?:number;link?:number;nodeId:string}>();

  const lock=useRef(false);
  const latestTarget=useRef(target);
  latestTarget.current=target;
  // The personal model can change without a new version of the board's own conversation.
  const merge=useCallback((next:BrainState)=>setData(old=>!old||old.version<next.version?next:
    old.version===next.version&&JSON.stringify(old.defaults)!==JSON.stringify(next.defaults)?{...old,defaults:next.defaults}:old),[]);
  const refresh=useCallback(async()=>{
    if(!id||!enabled)return;
    try{
      merge(await api.brainRead(id));
      setError(previous=>previous==='대화를 불러오지 못했습니다. 연결을 확인하세요.'?'':previous);
    }
    catch{setError('대화를 불러오지 못했습니다. 연결을 확인하세요.');}
  },[id,api,enabled,merge]);
  const turns=data?.turns??[];
  const doc=useMemo(()=>stored&&enabled&&data?boardCaptions(stored,data.turns):stored,[stored,enabled,data]);
  const pending=turns.find(t=>t.status==='pending');
  const nodes=useMemo(()=>doc?.nodes.filter(thinkable)??[],[doc?.nodes]);
  const index=useMemo(()=>discussionIndex(data?.turns??[],nodes),[data,nodes]);
  const config=data?.config??data?.defaults??defaultBrain;
  const frame=target?.type==='node'?doc?.nodes.find(n=>n.id===target.id&&n.kind==='group'):undefined;
  const branch=target?.type==='edge'?doc?.edges.find(e=>e.id===target.id):undefined;
  const frameOwner=frame??(branch&&doc?.nodes.find(n=>n.id===branch.source));
  const anchor=frameOwner&&nodes.find(n=>n.id===frameOwner.basis?.[0]);
  const current=brainAnchor(nodes,target)??anchor??(frameOwner&&nodes.find(n=>n.group===frameOwner.id));
  const targetId=current?.id;
  const projection=useMemo(()=>enabled?boardSource(turns,moduleId):undefined,[enabled,data,moduleId]);
  const usage=useMemo(()=>doc&&projection?partUsage(projection,doc,data?.references):undefined,[doc,projection,data?.references]);
  const moduleTurn=projection?.source;
  const line=point&&moduleTurn&&point.turnId===moduleTurn.id&&targetId===point.nodeId?point:undefined;
  const stage=mapFocus&&mapFocus.nodeId===targetId&&!line&&projection?.source.id===mapFocus.source?
    stageFor(projection,targetId,mapFocus.step,mapFocus.link):undefined;
  const step=stage&&projection?.graph?.steps[stage.step];
  const connection=stage?.link!==undefined?projection?.graph?.links[stage.link]:undefined;
  const lineTitle=line&&focusSourceCaption(turns,line);
  const activeTitle=lineTitle??line?.title??(branch&&doc?(wireCaption(doc,branch)||branch.when||ui('이름 없는 연결')):undefined)??frame?.title??connection?.label??step?.title??current?.displayTitle??current?.title;

  const shown=turnsAt(turns,targetId,picked,stage,line);
  useLayoutEffect(()=>{navigation.current++;},[line?.turnId,line?.start,line?.end,moduleId,stage?.step,stage?.link,stage?.turnId]);
  const parent=continuation(turns,current);
  const awaitingNode=!!move?.node&&!!doc&&doc.flow.rev<=move.rev;
  useLayoutEffect(()=>{navigation.current++;},[target?.type,target?.id,visible,picked]);
  const first=!!doc&&emptyBrain(doc,current,turns);
  const retryIds=useRef(new Map<string,string>());
  const key='anthill.brain.draft.'+id+'.'+targetId+(line?'.range.'+line.turnId+'.'+line.start+'.'+line.end:stage?'.step.'+stage.turnId+'.'+stage.step+'.'+(stage.link??''):'');
  const slot=useMemo(()=>brainDraft(key),[key]);
  const snapshot=useSyncExternalStore(slot.subscribe,slot.read,slot.read);
  const {text:draft,lens}=snapshot;
  const change=slot.change,setLens=slot.lens;
  const structured=structureFor(!!stage,!!line,snapshot.structure,hasStructure(draft));
  const request=brainRequest(config,lens,deep);
  const origin=targetId?index.entries.get(targetId):undefined;
  const canBrowse=projection?.source;
  const useMap=!!projection?.graph;
  function clearContext(){
    setMapFocus(undefined);pointAt(undefined);openNote(undefined);choose(undefined);inspect(undefined);
  }
  function chooseNode(next:Point|null){
    navigation.current++;
    clearContext();select(next);
  }
  function pickLine(start:number,end:number,title:string){
    activate();
    const source=moduleTurn;
    if(!source?.outline||!source.text.slice(start,end).trim())return;
    const part=owningPart(source.text,source.outline.parts,start,end);
    const nodeId=part?.nodeId??source.targetId;
    if(!nodes.some(n=>n.id===nodeId))return;
    navigation.current++;
    setMapFocus(undefined);pointAt({turnId:source.id,start,end,nodeId,title});
    choose(undefined);inspect(undefined);openNote(undefined);
    select({type:'node',id:nodeId});
  }
  function inspectMap(nodeId:string,step?:number,link?:number,usage=false){
    activate();
    if(!projection||!nodes.some(n=>n.id===nodeId))return;
    navigation.current++;
    clearContext();
    setMapFocus({source:projection.source.id,nodeId,step,link,usage});
    select({type:'node',id:nodeId});
  }
  const remapIds=useRef(new Map<string,string>());
  async function mapExisting(){
    if(!projection||pending||projection.graph||projection.detached||!projection.parts.every(p=>index.entries.has(p.nodeId)))return;
    const t=projection.source;
    const key=JSON.stringify([t.id,request,lens]);
    const requestId=remapIds.current.get(key)??crypto.randomUUID();
    remapIds.current.set(key,requestId);
    const context=navigation.current;
    const next=await command({action:'ask',structure:true,sourceTurn:t.id,targetId:t.targetId,text:t.text,
      requestId,lens,deep,expected:request});
    if(!next)return;
    remapIds.current.delete(key);
    setDeep(false);
    if(navigation.current===context){openModules(undefined);pointAt(undefined);jump(t.targetId,t.id);}
  }
  const input=useRef<HTMLTextAreaElement>(null);
  const firstFocus=useRef(false);
  const initialSelection=useRef(cached('anthill.selection.'+id));
  useEffect(()=>{
    if(data&&!saving&&snapshot.suggested&&origin?.part.decision!=='discuss')slot.withdraw();
  },[data,snapshot,slot,origin,saving]);
  useEffect(()=>{
    if(!id||!enabled)return;
    const receive=(e:Event)=>{if((e as CustomEvent).detail.flowId===id)void refresh();};
    window.addEventListener('anthill-brain',receive);
    window.addEventListener('focus',refresh);
    window.addEventListener('anthill-model',refresh);
    return ()=>{window.removeEventListener('anthill-brain',receive);window.removeEventListener('focus',refresh);window.removeEventListener('anthill-model',refresh);};
  },[id,enabled,refresh]);
  useEffect(()=>{void refresh();},[refresh,doc?.flow.rev,busy]);
  useEffect(()=>{
    if(!pending)return;
    const timer=setInterval(()=>void refresh(),2500);
    return ()=>clearInterval(timer);
  },[pending?.id,refresh]);
  useEffect(()=>{
    if(!visible||!enabled||!id||!data||firstFocus.current)return;
    firstFocus.current=true;
    if(!target&&nodes.length===1)select({type:'node',id:nodes[0].id});
    else if(!target&&!initialSelection.current){
      const last=turns.findLast(t=>t.status==='done'&&t.outline&&!t.outline.undone);
      if(last&&nodes.some(n=>n.id===last.targetId))select({type:'node',id:last.targetId});
    }
    if(!turns.length)requestAnimationFrame(()=>input.current?.focus({preventScroll:true}));
  },[visible,id,enabled,data]);
  useEffect(()=>{inspect(undefined);},[targetId,shown?.id]);
  async function command(cmd:WithoutVersion<BrainCommand>){
    if(!enabled||!doc||!id||!data||lock.current||busy||awaitingNode)return;
    lock.current=true;setSaving(true);setError('');
    try{
      const next=await api.brainCommand(id,{...cmd,version:data.version,rev:doc.flow.rev});
      merge(next);
      return next;
    }catch(e){
      setError(e instanceof Error?e.message:'변경을 저장하지 못했습니다.');
      await refresh();
    }finally{lock.current=false;setSaving(false);}
  }
  async function send(manual=false,followUp?:string){
    const structure=!manual&&!followUp&&structured;
    const message=structure?draft:(followUp??draft).trim();
    if((line&&manual)||!targetId||!message.trim()||(!manual&&pending)||(followUp&&draft.trim()))return;
    const context=navigation.current;
    const focus=line?{turnId:line.turnId,start:line.start,end:line.end}:undefined;
    const askedStage=!structure&&!manual?stage:undefined;
    const retryKey=key+'.retry';
    const request=requestFor(retryIds.current.get(retryKey)??cached(retryKey),manual,targetId,message,lens,manual?undefined:{structure,focus,stage:askedStage,request:brainRequest(config,lens,deep)});
    const {requestId}=request;
    const encoded=JSON.stringify(request);
    retryIds.current.set(retryKey,encoded);
    try{sessionStorage.setItem(retryKey,encoded);}catch{/* Memory still protects retries. */}
    const next=await command(manual?{action:'write',targetId,text:message,requestId}:
      {action:'ask',targetId,text:message,lens,requestId,deep,structure,focus,stage:askedStage,expected:brainRequest(config,lens,deep)});
    if(!next)return;
    if(!manual)setDeep(false);
    if(structure)openModules(undefined);

    if(!slot.complete(snapshot))return;
    retryIds.current.delete(retryKey);
    if(navigation.current===context&&latestTarget.current?.id===targetId){
      if(!manual){choose(undefined);openNote(undefined);}
      input.current?.focus({preventScroll:true});
    }
  }
  async function act(t:BrainTurn,action:Act,ideaId:string){
    const before=t.ideas.find(c=>c.id===ideaId);
    if(!before||!doc||lock.current||busy||awaitingNode)return;
    const context=navigation.current;
    const flight:Adoption|undefined=action==='adopt'&&current?{idea:ideaId,parent:t.targetId,title:before.title,rev:doc.flow.rev,
      previous:current.id,turn:t.id,origin:positions.current.get(ideaId)}:undefined;
    if(flight)track(flight);
    const next=await command({action,turnId:t.id,ideaId});
    if(!next||navigation.current!==context){if(flight)track(undefined);return;}
    if(flight){
      const node=next.turns.find(row=>row.id===t.id)?.ideas.find(c=>c.id===ideaId)?.nodeId;
      track(node?{...flight,node}:undefined);
    }
    if(action==='undo'&&before?.nodeId===latestTarget.current?.id)jump(t.targetId,t.id);
    if(action==='restore'||action==='undo')choose(t.id);
    inspect(undefined);
  }
  function jump(nodeId:string,turnId?:string,fromMap=false){
    if(!nodes.some(n=>n.id===nodeId)){setError('이 생각은 보드에서 사라졌습니다. 대화는 남아 있습니다.');return;}
    navigation.current++;
    const prior=turnId?turns.find(t=>t.id===turnId):undefined;
    if(prior?.focus){
      const restored=restoreFocus(turns,prior);
      if(!restored){setError('원문과 연결이 끊겼습니다. 대화 기록에서 질문을 확인하세요.');return;}
      openModules(restored.turnId);pointAt(restored);choose(turnId);
      inspect(undefined);openNote(undefined);setMapFocus(undefined);
      select({type:'node',id:nodeId});
      return;
    }
    pointAt(undefined);
    if(prior?.stage){
      const owner=turns.find(t=>t.id===prior.stage!.turnId);
      if(!owner?.graph){setError('이전 흐름이 변경되어 해당 단계에 다시 연결할 수 없습니다.');return;}
      const sourceId=owner.sourceTurn??owner.id;
      openModules(sourceId);
      setMapFocus({source:sourceId,nodeId,step:prior.stage.step,link:prior.stage.link});
      choose(turnId);inspect(undefined);openNote(undefined);select({type:'node',id:nodeId});return;
    }
    if(prior?.outline||prior?.sourceTurn)openModules(prior?.sourceTurn??prior.id);
    if(!fromMap)setMapFocus(undefined);
    openNote(!turnId&&(projection||index.entries.has(nodeId))?{id:nodeId}:undefined);
    choose(turnId);inspect(undefined);
    reveal({type:'node',id:nodeId});
  }
  useLayoutEffect(()=>{
    if(!move)return;
    if(move.node&&followed.current===move.node){
      if(!visible||target?.type!=='node'||target.id!==move.node)track(undefined);
      return;
    }
    if(!mayFollow(move,target,visible)){track(undefined);return;}
    if(!move.node||!doc||doc.flow.rev<=move.rev)return;
    const child=nodes.find(n=>n.id===move.node&&n.parent===move.parent);
    if(!child){track(undefined);return;}
    followed.current=move.node;
    focusOnce.current=move.node;
    clearContext();
    select({type:'node',id:child.id});
  },[move,doc,visible,target]);
  useLayoutEffect(()=>{
    if(!visible)focusOnce.current=undefined;
    if(current&&current.id===move?.node&&visible&&focusOnce.current===current.id){
      focusOnce.current=undefined;
      input.current?.focus({preventScroll:true});
    }
  },[move?.node,current?.id,visible]);
  const disabled=awaitingNode||saving||busy||!data;
  const groups:OfferGroup[]=[];
  if(visible&&enabled&&current){
    for(const turn of [parent,shown]){
      if(!turn||(turn.status!=='done'&&turn.status!=='pending')||turn.manual)continue;
      groups.push({turnId:turn.id,anchorId:turn.targetId,
        parentId:nodes.find(n=>n.id===turn.targetId)?.parent??undefined,
        ideas:move&&doc&&doc.flow.rev<=move.rev?turn.ideas.map(c=>c.id===move.idea?{...c,status:'open'}:c):turn.ideas,
        pending:turn.status==='pending',busy:disabled,highlight,
        onAdopt:i=>void act(turn,'adopt',i),onHold:i=>void act(turn,'hold',i),onInspect:inspect});
    }
  }
  const latestPlan=turns.findLast(t=>t.outline&&!t.outline.undone&&t.status==='done');
  const discussion=enabled&&visible?{markers:index.markers,fitKey:latestPlan?.id,fitNodeIds:latestPlan?.outline?.parts.map(p=>p.nodeId),onPick:(nodeId:string)=>jump(nodeId)}:undefined;
  const [discussionStart,waitForFocus]=useState<{id:string;message:string}>();
  useLayoutEffect(()=>{
    if(!discussionStart||!visible||!current||current.id!==discussionStart.id)return;
    waitForFocus(undefined);
    if(discussionStart.message)slot.suggest(discussionStart.message);
    input.current?.focus({preventScroll:true});
    if(matchMedia('(max-width:640px)').matches)input.current?.scrollIntoView({block:'center'});
  },[discussionStart,visible,current?.id,slot]);
  async function onNodeAction(nodeId:string,action:'select'|'discuss'|'keep'|'open'|'next',step?:number,link?:number){
    activate();
    const row=index.entries.get(nodeId);
    const following=row&&nextIssue(row.turn.outline!.parts,nodeId,index.entries);
    if(action==='next'){if(following)jump(following.nodeId);return;}
    if(action==='select'||action==='discuss'){
      if(projection&&(step!==undefined||link!==undefined))inspectMap(nodeId,step,link);
      else jump(nodeId);
      if(action==='discuss'){
        const comment=row?.part.comment;
        waitForFocus({id:nodeId,message:comment?ui('이 부분을 같이 검토해 줘. {0}', comment):''});
        if(row&&row.part.mark!=='none'&&row.part.decision!=='discuss'&&!pending)
          await command({action:'mark',turnId:row.turn.id,nodeId,decision:'discuss'});
      }
      return;
    }
    if(!row)return;
    const context=navigation.current;
    const next=await command({action:'mark',turnId:row.turn.id,nodeId,decision:action});
    if(!next||navigation.current!==context)return;
    if(current?.id===nodeId)slot.withdraw();
    if(action==='keep'&&following)jump(following.nodeId);
  }
  const mark=(turn:BrainTurn,part:MappedPart,decision:'keep'|'discuss'|'open')=>onNodeAction(part.nodeId,decision);
  const overlay:Brainstorm|undefined=visible&&enabled?{groups,positions:positions.current,destinations:destinations.current,move}:undefined;
  const nextStep=ui({explore:'이 생각을 한 단계 더 구체화할 서로 다른 가능성을 제안해 주세요.',
    challenge:'이 방향에서 놓친 전제와 이를 확인할 방법을 제안해 주세요.',
    narrow:'앞서 말한 제약을 지키면서 바로 시도할 첫 단계와 그 이유를 알려 주세요.'}[lens]);
  return {data,frame,branch,usage,connect,turns,canBrowse,moduleTurn,line,pickLine,projection,useMap,mapFocus,inspectMap,mapExisting,stage,step,connection,activeTitle,chooseNode,onNodeAction,shown,first,discussion,origin,index,mark,viewNote,deep,setDeep,config,request,structured,
    reference:(turnId:string,from:string,to:string,enabled:boolean)=>command({action:'reference',turnId,from,to,enabled}),
    route:(turnId:string,link:number,step:number,nodeId:string|null)=>command({action:'route',turnId,link,step,nodeId}),
    /** null goes back to the model this person uses on every board. */
    saveModel:async(config:BrainConfig|null)=>!!await command({action:'config',config}),
    setMapping:slot.format,
    undoOutline:(t:BrainTurn)=>command({action:'undoOutline',turnId:t.id}),
    highlight,inspect,jump,act,send,current,overlay,pending,disabled,error,parent,nextStep,
    browsing:()=>{navigation.current++;track(undefined);inspect(undefined);},
    retry:()=>{setError('');void refresh();},cancel:()=>pending&&void command({action:'cancel',turnId:pending.id}),
    input,lens,setLens,draft,change,nodes};
}

export type Controller=ReturnType<typeof useBrain>;

/** The one place to talk about a board: thinking further about a node, or having the board changed. */
export function BrainPanel({brain:b,api,editing,setEditing,messages,editor,answering}:{
  brain:Controller;api:Api;editing:boolean;setEditing:(on:boolean)=>void;messages:AssistantMessage[];
  editor:(parts:{modes:ReactNode;choice?:Choice})=>ReactNode;
  /** The model of Submarine, while what is typed here goes to it. */
  answering?:string;
}){
  const composing=useRef(false);
  const spoken=editing&&!!answering;
  const {shown,current,turns,pending}=b;
  const {profile,save:saveProfile}=useProfile(api);
  const own=b.data?.config,answers:Choice={agent:b.config.agent??'codex',model:b.config.model||null,effort:b.config.effort};
  const choice=own||!editing?answers:profile?.assistant;
  async function chooseModel(next:Choice,onlyHere:boolean){
    if(onlyHere&&isHarness(next.agent))
      return b.saveModel({agent:next.agent,model:next.model??'',effort:(next.effort??'high') as BrainConfig['effort'],locked:true});
    // Letting go of the board's own model brings the personal one back. It does not replace it.
    if(own)return b.saveModel(null);
    await saveProfile({assistant:next});
    return true;
  }
  const asked=messages.filter(m=>m.role==='user').length;
  const mode:AskMode=editing?'edit':b.structured?'map':b.lens;
  function pickMode(next:AskMode){
    setHistory(false);setEditing(next==='edit');
    if(next==='edit')return;
    b.setMapping(next==='map');
    if(next!=='map')b.setLens(next);
    requestAnimationFrame(()=>b.input.current?.focus({preventScroll:true}));
  }
  const modes=<AskModes value={mode} pick={pickMode} without={[...(b.line||b.stage?['map' as const]:[])]}/>;
  const partner=agentNames[answers.agent];
  const log=useRef<HTMLDivElement>(null);
  const [browsing,setHistory]=useState(false),history=browsing&&!spoken;

  useLayoutEffect(()=>{
    if(!b.line)return;
    setHistory(false);
    if(log.current)log.current.scrollTop=0;
  },[b.line?.turnId,b.line?.start,b.line?.end]);
  useEffect(()=>{
    if(b.viewNote&&b.viewNote.id===current?.id){
      setHistory(false);
      if(log.current)log.current.scrollTop=0;
    }
  },[b.viewNote]);
  useLayoutEffect(()=>{
    if(!b.highlight)return;
    if(history){setHistory(false);return;}
    const row=log.current?.querySelector<HTMLDetailsElement>('[data-inspected="true"]');
    if(row){
      const outer=row.parentElement?.closest('details');
      if(outer)outer.open=true;
      row.open=true;row.scrollIntoView({block:'nearest'});
    }
  },[b.highlight,history]);
  useEffect(()=>{setHistory(false);if(log.current)log.current.scrollTop=0;},[shown?.id,current?.id,b.stage?.step,b.stage?.link]);
  const records=[...turns.map(turn=>({at:turn.createdAt,turn,message:undefined})),...messages.filter(m=>m.status!=='pending').map(message=>({at:message.created_at,turn:undefined,message}))]
    .sort((x,y)=>y.at.localeCompare(x.at));
  const first=b.first;
  const others=turns.filter(t=>t.id!==shown?.id).reverse();
  const manual=others.find(t=>t.manual&&t.targetId===current?.id&&t.ideas.length>0);
  const adoptedParent=b.parent;
  const chosen=adoptedParent?.ideas.find(c=>c.nodeId===current?.id);
  const previous=shown?.ideas.filter(c=>c.status==='adopted'&&c.nodeId).at(-1);
  const fromParent=!!adoptedParent?.ideas.some(c=>c.id===b.highlight);
  function options(turn:BrainTurn){
    return turn.ideas.map(c=>{
      const adopted=c.status==='adopted',held=c.status==='held';
      const exists=adopted&&b.nodes.find(n=>n.id===c.nodeId);
      return <details className="brain-option" key={c.id} data-inspected={b.highlight===c.id}
        data-state={c.status} onToggle={e=>{if(!e.currentTarget.open&&b.highlight===c.id)b.inspect(undefined);}}>
        <summary><span>{adopted?ui('채택함'):held?ui('보류 중'):ui(brainKinds[c.kind])}</span>{exists?exists.title:c.title}</summary>
        {c.why&&<p>{c.why}</p>}
        <div className="brain-actions">
          {adopted?(exists?<><button onClick={()=>b.jump(c.nodeId!)}>{ui("여기서 이어가기")}</button>
            <button disabled={b.disabled} onClick={()=>void b.act(turn,'undo',c.id)}>{ui("되돌리기")}</button></>:<small>{ui("보드에서 삭제됨")}</small>):
            turn.status==='stale'?<small>{ui("바뀐 내용으로 다시 물어보세요.")}</small>:
            held?<button disabled={b.disabled} onClick={()=>void b.act(turn,'restore',c.id)}>{ui("다시 펼치기")}</button>:
            <><button disabled={b.disabled} onClick={()=>void b.act(turn,'adopt',c.id)}>{ui("가지로 추가")}</button>
              <button disabled={b.disabled} onClick={()=>void b.act(turn,'hold',c.id)}>{ui("보류")}</button></>}
        </div>
      </details>;
    });
  }
  return <div className="brain-panel">
    <div className="brain-head">
      {spoken?<strong className="brain-answering" title={ui("서브마린이 켜져 있는 동안 여기 쓰는 글을 받습니다")}>{ui('서브마린 · {0}', answering)}</strong>:<ModelMenu api={api} value={choice??answers} only={!!own} disabled={b.disabled||!!pending} label={ui("답할 모델")} manual={editing&&!own?ui('열어 둔 대화에서 답변'):undefined} save={chooseModel}/>}
      {!!(turns.length+asked)&&!spoken&&<button aria-pressed={history} onClick={()=>{b.browsing();setHistory(!history);}}>{history?ui('돌아가기'):ui('기록 {0}', count(turns.length+asked))}</button>}
    </div>
    {!spoken&&<ProgramNote agent={(choice??answers).agent}/>}
    {editing&&!history?editor({modes,choice:own||profile?choice:undefined}):<>
    <div className="brain-log" ref={log}>
      {history?<>{records.map(({turn:t,message:m})=>m?<article className="brain-archive" key={m.id}>
        <button className="link-button" onClick={()=>{setHistory(false);setEditing(true);}}>{m.submarine?m.role==='user'?ui('서브마린에게 한 말'):ui('서브마린의 답'):m.role==='user'?ui('고치기 요청'):ui('고치기 답변')} ↗</button>
        {m.body&&<p>{m.body}</p>}{m.proposal&&<small className="brain-origin">{m.proposal.summary}{m.proposal.status==='applied'?' · '+ui('적용함'):m.proposal.status==='rejected'?' · '+ui('거절함'):''}</small>}
        {m.submarine?.edit&&<small className="brain-origin">{submarineSummary(m.submarine.edit.summary)} · {editStates[m.submarine.edit.state]}</small>}
      </article>:t&&<article className="brain-archive" key={t.id}>
        <button className="link-button" onClick={()=>{setHistory(false);setEditing(false);b.jump(t.targetId,t.id);}}>{t.targetTitle} ↗</button>
        {t.stage&&<small className="brain-origin">{turns.find(r=>r.id===t.stage!.turnId)?.graph?.steps[t.stage.step]?.title??ui('이전 작동 단계')}</small>}
        {t.focus&&<small className="brain-origin">{focusSourceCaption(turns,restoreFocus(turns,t))??ui('이전 원문 선택')}</small>}
        <small className="brain-origin">{turnLabel(t)}</small>
        {t.sourceTurn?<p>{ui("원문으로 작동 흐름 그리기")}</p>:<p>{t.text}</p>}{t.reply&&<p>{t.reply}</p>}{t.error&&<small>{ui(t.error)}</small>}{options(t)}
      </article>)}</>:<>
        {b.line&&<FocusPanel b={b}/>}
        {current&&!b.line&&!chosen&&(!shown?.structure||b.stage)&&
          <section className="branch-chat">
            <small>{b.branch||b.connection?ui('선택한 연결'):b.frame?b.frame.role?ui('{0} · 선택한 단계', b.frame.role):ui('선택한 그룹'):b.step?ui('{0} · 선택한 단계', b.step.actor):ui('선택한 생각')}</small>
            <h2>{b.activeTitle}</h2>
            <References b={b}/>
            {b.origin?.part.mark&&b.origin.part.mark!=='none'&&b.origin.part.comment&&
              <button className="link-button" onClick={()=>void b.onNodeAction(current.id,'discuss',b.stage?.step,b.stage?.link)}>
                <Icon name="comment" size={13}/>{ui("이 쟁점 논의하기")}</button>}
          </section>}
        {!b.line&&adoptedParent&&<button className="link-button brain-up" onClick={()=>b.jump(adoptedParent.targetId,adoptedParent.id)}>← {adoptedParent.targetTitle}</button>}
        {!b.line&&chosen&&current&&adoptedParent&&!shown&&<section className="brain-next">
          <div className="brain-next-caption"><span>{ui("선택한 가지")}</span>
            <button type="button" className="link-button" disabled={b.disabled} onClick={()=>void b.act(adoptedParent,'undo',chosen.id)}>{ui("되돌리기")}</button>
          </div>
          <h2>{current.title}</h2>
          <p>{current.body||chosen.why}</p>
          <button type="button" className="next-proposal" disabled={b.disabled||!!pending||!!b.draft.trim()} title={b.nextStep}
            onClick={()=>void b.send(false,b.nextStep)}><Icon name="plus" size={14}/>
            {b.lens==='challenge'?ui('놓친 점 짚어 보기'):b.lens==='narrow'?ui('첫 시도 제안받기'):ui('다음 가지 제안받기')}</button>
        </section>}
        {!b.line&&!b.origin&&!shown&&!chosen&&(!current||!turns.length)&&<section className="brain-empty">
          <h2>{!current?ui('어느 노드에서 이어갈까요?'):!turns.length?ui('무엇이 떠오르세요?'):ui('여기서 더 생각해 볼까요?')}</h2>
          <p>{!current?ui('보드에서 노드 하나를 고르세요.'):!turns.length?ui('짧은 생각은 한 줄로, 이미 구상한 계획은 통째로 적어도 됩니다.'):ui('새로운 조건을 말하거나, 놓친 부분이 있는지 물어보세요.')}</p>
          {!current&&b.nodes[0]&&<button className="link-button" onClick={()=>b.jump(b.nodes[0].id)}>{ui("첫 생각으로 돌아가기")}</button>}
          {!turns.length&&<p className="brain-hint">{ui("아래 버튼에 마우스를 올리면 무엇을 해 주는지 보여 줍니다.")}</p>}
        </section>}
        {previous?.nodeId&&b.nodes.some(n=>n.id===previous.nodeId)&&<button className="next-proposal" onClick={()=>b.jump(previous.nodeId!)}>{ui('‘{0}’에서 이어가기', previous.title)} <Icon name="arrowRight" size={14}/></button>}
        {shown&&<article key={shown.id}>
          {shown.structure?<details className="brain-source"><summary>{ui('내가 쓴 원문 · {0}자', count(shown.text.length))}</summary>
            <p>{shown.text}</p></details>:<div className="brain-you">{shown.text}</div>}
          <small className="brain-origin">{turnLabel(shown)}</small>
          {shown.status==='pending'&&<p role="status" className="brain-thinking"><Orb state={shown.structure?'connecting':'solving'}/>{shown.structure?ui('원문에서 생각의 관계와 논의할 곳을 찾고 있어요.'):ui('이 생각에서 가지를 찾고 있어요.')}</p>}
          {shown.status==='done'&&<>
            {shown.outline&&<OutlineView key={shown.id} b={b} turn={shown}/>}
            {!shown.outline&&shown.understanding&&<div className="brain-reading"><small>{ui("제가 이해한 방향")}</small><p>{shown.understanding}</p></div>}
            {!shown.outline&&shown.reply&&<p className="brain-reply">{shown.reply}</p>}
          </>}
          {['stale','error','canceled'].includes(shown.status)&&<div className="brain-reading">
            <p>{shown.error?<>{ui(shown.error)}{/Codex|Claude|Grok/.test(shown.error)&&<> <LinksButton/></>}</>:(shown.status==='canceled'?ui('제안 요청을 멈췄습니다.'):ui('원래 생각이 바뀌었습니다.'))}</p>
            <button disabled={!!b.draft} onClick={()=>{b.change(shown.text);b.setMapping(!!shown.structure);b.setLens(shown.lens);b.input.current?.focus();}}>{ui("질문 다시 쓰기")}</button>
          </div>}
          {!!shown.ideas.length&&<div className="brain-option-list">
            <small>{ui("가지를 눌러 이유 보기")}</small>{options(shown)}
          </div>}
        </article>}
        {chosen&&adoptedParent&&adoptedParent.ideas.length>1&&<details key={adoptedParent.id} className="brain-others" open={fromParent||undefined}>
          <summary>{ui('이전 갈림길의 다른 제안 · {0}', count(adoptedParent.ideas.length-1))}</summary>
          {options({...adoptedParent,ideas:adoptedParent.ideas.filter(c=>c.id!==chosen.id)})}
        </details>}
        {!b.line&&manual&&manual!==shown&&<div className="brain-option-list"><small>{ui("직접 적은 가지")}</small>{options(manual)}</div>}
      </>}
    </div>
    <form className="brain-compose" onSubmit={e=>{e.preventDefault();if(!composing.current)void b.send();}}>
      {b.error&&<div role="alert">{ui(b.error)} <button type="button" onClick={b.retry}>{ui("다시 확인")}</button></div>}
      {b.projection?.attempt?.status==='pending'&&<small role="status">{ui("기존 항목에서 작동 흐름을 찾고 있어요.")}</small>}
      {pending&&<button type="button" className="brain-stop" disabled={b.disabled} onClick={b.cancel}>{ui("제안 요청 멈추기")}</button>}
      {current&&!chosen&&!b.structured&&!!turns.length&&!pending&&!b.draft.trim()&&
        <button type="button" className="quick-continue" disabled={b.disabled}
          onClick={()=>void b.send(false,b.nextStep)} title={b.nextStep}>
          <Icon name="plus" size={14}/>{b.lens==='challenge'?ui('놓친 점 짚어 보기'):b.lens==='narrow'?ui('첫 시도 제안받기'):ui('다음 가지 제안받기')}</button>}
      {modes}
      <div className="brain-compose-box">
        <div className="brain-anchor"><Icon name="pin" size={13}/><span>{b.activeTitle||ui('대상 선택')}</span></div>
        <textarea key={b.line?b.line.turnId+b.line.start:b.stage?JSON.stringify(b.stage):current?.id} rows={b.structured?4:3} ref={b.input} value={b.draft} disabled={!current} readOnly={b.disabled} maxLength={12000}
          onCompositionStart={()=>{composing.current=true;}} onCompositionEnd={()=>{composing.current=false;}}
          aria-label={ui("떠오른 생각")} placeholder={b.line?ui('여기를 바꾸면 어디에 영향을 줄까요?'):b.structured?ui('계획과 아직 정하지 않은 부분까지 그대로 적어 주세요.'):first?ui('말하듯 편하게 적어 보세요'):chosen&&!shown?ui('이 생각에 조건을 더하거나 질문해 보세요'):ui(askHints[b.lens])}
          onChange={e=>b.change(e.target.value)} onKeyDown={e=>{
            if(!composerEnter(e,composing.current))return;
            if(b.structured&&!e.ctrlKey&&!e.metaKey)return;
            e.preventDefault();if(!pending)void b.send();
          }}/>
        <div className="brain-actions">
          {!b.line&&<button type="button" disabled={!current||b.disabled||!b.draft.trim()} onClick={()=>void b.send(true)}>{first?ui('주제로 놓기'):ui('직접 붙이기')}</button>}
          <button className="primary" disabled={!current||b.disabled||!!pending||!b.draft.trim()}>{pending?ui('답변 대기'):b.line?ui('이 부분 논의하기'):b.structured?ui('그리기'):ui('제안 받기')}<Icon name="arrowRight" size={13}/></button>
        </div>
      </div>
      <small>{pending?(b.line?ui('선택한 원문을 검토하고 있어요.'):ui('기다리는 동안 직접 가지를 붙일 수 있어요.')):b.structured?ui('적은 글을 {0}에 보냅니다. ⌘ Enter로 보내기', partner):
        ui(b.line?'고른 원문과 최근 대화를 {0}에 보냅니다.':'고른 생각과 주변 제목, 최근 대화를 {0}에 보냅니다.', partner)}</small>
    </form></>}
  </div>;
}
