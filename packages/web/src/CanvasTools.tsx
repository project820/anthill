import { ui } from './i18n.ts';
import {boardCaptions,linkHost,ownOps,type FlowDoc,type FlowEdge,type FlowNode,type Op} from '@aflow/core';
import {useCanvasTheme} from './canvasTheme.ts';
import {useKeyPress,useReactFlow} from '@xyflow/react';
import {useEffect,useMemo,useRef,useState,type CSSProperties,type KeyboardEvent,type ReactNode,type RefObject} from 'react';
import {lineUp,swapSibling} from './arrange.ts';
import {BasisEditor} from './BasisEditor.tsx';
import {BoardLinkPicker} from './BoardLinkPicker.tsx';
import {boxLinks,type Links} from './boardLinks.ts';
import type {Controller} from './BrainPanel.tsx';
import {CanvasPopup,type PopupPoint} from './CanvasPopup.tsx';
import {ClusterContents} from './ClusterContents.tsx';
import {boxes,canvasNumber,nodeIndex,type Target} from './diagram.ts';
import {contentsOf,insertBetween,openAncestors} from './groupEdit.ts';
import {rejoin} from './islands.ts';
import {itemTitle,whenText} from './labels.ts';
import {LineName} from './LineName.tsx';
import {copiedLinks,copyModule,hasModuleCopy,pasteModule} from './moduleClipboard.ts';
import {matchingModules} from './moduleIndex.ts';
import {canAddPort,type PortList} from './portCommands.ts';
import {foldBoard} from './promptBoard.ts';
import type {SourcesOf} from './sources.ts';
import type {useEditHistory} from './useEditHistory.ts';

export type Tools={
  history:ReturnType<typeof useEditHistory>;
  brain:Controller;
  privateIds:ReadonlySet<string>;
  /** Lines that only repeat the outline of the original text. */
  sourceEdges:ReadonlySet<string>;
  importPlan?:()=>void;
  /** Someone who edits by invitation may not change the groups and sockets of a board that runs. */
  fixedGroups?:boolean;
  /** Opens the comment box beside a node or a line. */
  comment?:(at:Element,x:number,y:number)=>boolean;
};
type Options={
  doc:FlowDoc;tools?:Tools;blocked:boolean;frame:RefObject<HTMLDivElement|null>;
  selected:Target|null;ids:string[];pick:(ids:string[])=>void;select:(t:Target|null)=>void;
  edit:(ops:Op[])=>boolean;notify:(source:string,...values:(string|number)[])=>void;sources:SourcesOf;
  rename:(id:string)=>void;reveal:(id:string)=>void;refit:()=>void;toggle:(id:string)=>void;thread:(t:Target)=>void;
  add:(mode:'child'|'sibling')=>void;socket:(id:string,list:PortList)=>void;addAt:(point?:PopupPoint)=>void;groupAt:(point?:PopupPoint)=>void;
  tidyUp:(ids:string[])=>void;wrap:()=>void;unwrap:(id:string)=>void;remove:()=>void;
  outline:boolean;showOutline:(on:boolean)=>void;
  links?:Links;/** Links a board where the user pointed. */link:(flow:string,point:PopupPoint)=>void;
};
type Panel={kind:'menu'|'sources'|'link'|'line';id?:string;point:PopupPoint}|{kind:'basis';id:string};
const lineKinds=[['solid','확정'],['dashed','후보선'],['dotted','참조']] as const;

const noBlocks:ReadonlyMap<string,string>=new Map();
/** The boards to choose from, in place of the menu that led here. */
function LinkMenu({links,pick,back}:{links:Links;pick:(id:string)=>void;back:()=>void}){
  const [blocked,block]=useState(noBlocks);
  useEffect(()=>{let live=true;void links.blocked().then(found=>{if(live)block(found);});return ()=>{live=false;};},[]);
  return <BoardLinkPicker boards={links.boards} current={links.current} blocked={blocked} pick={pick} back={back}/>;
}
/** What can be done with a linked board: everything but a change to what it shows. */
export type LinkRow={id:'original'|'fold'|'pin'|'comment'|'remove';label:string};
export const linkRows=(node:FlowNode,original=true):LinkRow[]=>[
  ...(original?[{id:'original',label:ui('원본 편집…')} as const]:[]),
  {id:'fold',label:node.collapsed?ui('펼치기'):ui('접기')},{id:'pin',label:node.fixed?ui('위치 고정 풀기'):ui('위치 고정')},{id:'comment',label:ui('주석 달기')},{id:'remove',label:ui('링크 빼기')}];

export function useCanvasTools(o:Options){
  const {doc,edit,select,selected,tools,notify,frame,ids}=o;
  const {screenToFlowPosition,setCenter,getZoom}=useReactFlow();
  const [panel,open]=useState<Panel>();
  const [needle,search]=useState('');
  const cursor=useRef(-1);
  const [snap,setSnap]=useState(()=>localStorage.getItem('anthill.snap')==='1'),[aligns,setAligns]=useState(()=>localStorage.getItem('anthill.align')!=='0');
  const option=useKeyPress('Alt',{preventDefault:false});
  const active=!!tools&&!o.blocked;
  const node=ids.length===1?nodeIndex(doc).get(ids[0]):undefined;
  const wire=selected?.type==='edge'?doc.edges.find(e=>e.id===selected.id):undefined;
  const multi=ids.length>1;
  const close=()=>{open(undefined);frame.current?.focus({preventScroll:true});};
  const apply=(ops:Op[])=>!!ops.length&&(edit(ops)||(notify('저장하지 못했습니다. 다시 시도하세요.'),false));

  function go(id:string){
    // Something inside a linked board is shown there, while the link is what gets selected.
    const ops=ownOps(doc,openAncestors(doc,id)),host=linkHost(doc,id)??id;
    if(ops.length&&!edit(ops))return;
    select({type:'node',id:host});
    if(ops.length)return o.reveal(host);
    const b=boxes(doc).get(id);
    if(b)void setCenter(b.x+b.width/2,b.y+b.height/2,{zoom:Math.max(.7,Math.min(1.2,getZoom())),duration:200});
  }
  const term=needle.trim().toLocaleLowerCase();
  const matches=useMemo(()=>!term?[]:doc.nodes.filter(n=>[n.title,n.role,n.answer,...(n.inputs??[]).map(p=>p.label),...(n.outputs??[]).map(p=>p.label)]
    .some(t=>t?.toLocaleLowerCase().includes(term))||matchingModules(o.sources(n),term).length),[term,doc,o.sources]);
  function find(){
    if(!matches.length)return;
    cursor.current=(cursor.current+1)%matches.length;
    go(matches[cursor.current].id);
  }
  function copy(){
    if(node?.kind==='group'&&tools&&copyModule(boardCaptions(doc,tools.brain.turns,false),node.id,tools.privateIds))
      notify('그룹을 복사했습니다. 다른 보드에도 붙여넣을 수 있습니다.');
  }
  const newest=useRef({doc,apply,links:o.links}),pasting=useRef(false);
  newest.current={doc,apply,links:o.links};
  function paste(point?:PopupPoint){
    const r=frame.current?.getBoundingClientRect();
    if(!r)return;
    const at=screenToFlowPosition(point??{x:r.left+r.width/2,y:r.top+r.height/2}),flows=copiedLinks();
    const put=()=>{
      const {doc,apply,links}=newest.current,item=pasteModule(doc,at,links?.read);
      if(item&&apply(item.ops)){select({type:'node',id:item.id});o.reveal(item.id);}
    };
    if(!flows.length)return put();
    // A board that is linked in the copy may not lead back here.
    if(!o.links||o.links.closed){notify(o.links?.closed??'이곳에는 링크한 보드를 붙여넣을 수 없습니다.');return;}
    if(pasting.current)return;
    pasting.current=true;
    void o.links.bring(flows).then(problem=>{if(problem)notify(problem);else put();}).finally(()=>{pasting.current=false;});
  }
  function between(edge:FlowEdge){
    const item=insertBetween(doc,edge);
    if(apply(item.ops)){select({type:'node',id:item.id});o.rename(item.id);}
  }
  function line(axis:'x'|'y'){
    const ops=rejoin(doc,lineUp(doc,ids,axis),tools?.sourceEdges);
    if(ops.length)apply(ops);
    else notify(new Set(ids.map(id=>nodeIndex(doc).get(id)?.group??null)).size>1?'같은 그룹 안의 노드끼리만 나란히 놓을 수 있습니다.':'이미 나란합니다.');
  }
  /** Holds nodes where they are. Tidying, growing branches and dragging all pass them by. */
  function pin(list:string[]){
    const nodes=list.flatMap(id=>nodeIndex(doc).get(id)??[]),on=nodes.some(n=>!n.fixed);
    if(!apply(nodes.filter(n=>!!n.fixed!==on).map(n=>({op:'node.update',id:n.id,set:on?{fixed:true,pinned:true}:{fixed:null}}))))return;
    notify(on?'위치를 고정했습니다. 정리하거나 끌어도 움직이지 않습니다.':'위치 고정을 풀었습니다.');
  }
  const {theme}=useCanvasTheme(doc.flow);
  function paint(list:string[],fill?:string){
    apply(list.flatMap(id=>{
      const n=nodeIndex(doc).get(id),{fill:old,...style}=n?.style??{};
      return n&&old!==fill?[{op:'node.update' as const,id,set:{style:fill?{...style,fill}:style}}]:[];
    }));
  }
  const colors=(list:string[])=><div className="fill-colors" role="group" aria-label={ui('색')}>{[undefined,...theme.palette.slice(0,7)].map(fill=>
    <button type="button" key={fill??''} aria-label={fill?ui('색 {0}',fill):ui('기본 색')} title={fill?undefined:ui('기본 색')} style={{'--fill':fill} as CSSProperties}
      aria-pressed={list.every(id=>nodeIndex(doc).get(id)?.style?.fill===fill)} onClick={()=>{close();paint(list,fill);}}/>)}</div>;
  const swap=(by:-1|1)=>node&&apply(swapSibling(doc,node.id,by));
  const drawn=({type,id}:Target)=>{
    const find=(name:string)=>frame.current?.querySelector(name+'="'+CSS.escape(id)+'"]');
    return type==='node'?find('.react-flow__node[data-id'):find('[data-comment-edge')??find('.react-flow__edge[data-id');
  };
  function comment(target:Target,point:PopupPoint){
    const at=drawn(target);
    if(!at||!tools?.comment?.(at,point.x,point.y))o.thread(target);
  }

  /** Names a line beside where it was pointed at, or beside its middle. */
  function nameLine(id:string,point?:PopupPoint){
    if(!active)return notify('노드가 보이게 확대한 뒤 편집하세요.');
    if(panel?.kind==='line'||linkHost(doc,id))return;
    const at=point?undefined:drawn({type:'edge',id})?.getBoundingClientRect();
    if(!point&&!at)return;
    select({type:'edge',id});
    open({kind:'line',id,point:point??{x:at!.x+at!.width/2,y:at!.y+at!.height/2}});
  }

  function key(e:KeyboardEvent<HTMLDivElement>){
    const t=e.target;
    if(!active||!(t instanceof Element)||e.nativeEvent.isComposing||e.keyCode===229||
       t.closest('input:not([data-title-ready]),textarea,select,[contenteditable=true],.basis-editor,.studio-panel'))return false;
    const cmd=e.metaKey||e.ctrlKey,lr=doc.flow.layout==='LR';
    const step=cmd&&!e.shiftKey&&!e.altKey?{[lr?'ArrowUp':'ArrowLeft']:-1,[lr?'ArrowDown':'ArrowRight']:1}[e.key]:undefined;
    let action:(()=>void)|undefined;
    if(step&&node&&nodeIndex(doc).get(node.id)?.parent)action=()=>swap(step as -1|1);
    else if(cmd&&e.code==='KeyC'&&node?.kind==='group')action=copy;
    else if(cmd&&e.code==='KeyV'&&hasModuleCopy())action=()=>paste();
    else if(cmd&&e.code==='KeyF')action=()=>frame.current?.querySelector<HTMLInputElement>('.canvas-search input')?.focus();
    else if(!cmd&&e.key==='Escape'&&panel)action=close;
    else if(!cmd&&e.key==='Enter'&&wire&&!t.closest('button'))action=()=>between(wire);
    else if(!cmd&&e.key==='F2'&&wire)action=()=>nameLine(wire.id);
    if(!action)return false;
    e.preventDefault();e.stopPropagation();
    if(!e.repeat)action();
    return true;
  }
  function menu(event:{clientX:number;clientY:number}){
    if(active&&panel?.kind!=='line')open({kind:'menu',point:{x:event.clientX,y:event.clientY}});
  }
  /** Every row closes the menu before it acts, so focus returns to the canvas. */
  const row=(label:ReactNode,run:()=>void,shortcut?:string,danger=false)=>
    <button type="button" className={danger?'is-danger':undefined} onClick={()=>{close();run();}}>{label}{shortcut&&<kbd>{shortcut}</kbd>}</button>;
  function rows(point:PopupPoint){
    const {history}=tools!;
    const more=(children:ReactNode)=><details><summary>{ui('더 보기')}</summary>{children}</details>;
    if(multi)return <>
      {!tools!.fixedGroups&&row(ui('그룹으로 묶기'),o.wrap,'⌘G')}
      {row(ids.every(id=>nodeIndex(doc).get(id)?.fixed)?ui('위치 고정 풀기'):ui('위치 고정'),()=>pin(ids))}
      {row(ui('가로로 나란히'),()=>line('x'))}
      {row(ui('세로로 나란히'),()=>line('y'))}
      {colors(ids)}
      <hr/>{row(ui('노드 {0}개 삭제',canvasNumber(ids.length)),o.remove,'⌫',true)}
    </>;
    if(wire)return <>
      {row(ui('선 이름 적기'),()=>nameLine(wire.id,point),'F2')}
      {row(ui('선에 노드 끼우기'),()=>between(wire),'Enter')}
      {row(ui('주석 달기'),()=>comment({type:'edge',id:wire.id},point))}
      {wire.bend?.mid&&row(ui('자동 경로로 되돌리기'),()=>apply([{op:'edge.update',id:wire.id,set:{bend:null}}]))}
      <div className="line-kinds" role="group" aria-label={ui('선 종류')}>{lineKinds.map(([pattern,name])=>
        <button type="button" key={pattern} data-pattern={pattern} aria-pressed={(wire.style?.pattern??'solid')===pattern}
          onClick={()=>{close();apply([{op:'edge.update',id:wire.id,set:{style:{...wire.style,pattern}}}]);}}>{ui(name)}</button>)}</div>
      <hr/>{row(ui('선 삭제'),o.remove,'⌫',true)}
    </>;
    if(node?.link){
      const {flow}=node.link,act={original:()=>o.links?.original?.(flow),fold:()=>o.toggle(node.id),pin:()=>pin([node.id]),comment:()=>comment({type:'node',id:node.id},point),remove:o.remove};
      return <>{linkRows(node,!!o.links?.original).map(({id,label})=>id==='remove'?!tools!.fixedGroups&&!(o.links&&!o.links.original)&&<div key={id}><hr/>{row(label,act[id],'⌫',true)}<p className="menu-note">{ui('이 보드에서만 빠집니다. 원본은 그대로 남습니다.')}</p></div>:
        <div key={id}>{row(label,act[id])}</div>)}</>;
    }
    if(node){
      const group=node.kind==='group',inside=group?contentsOf(doc,node.id).length:0;
      return <>
        {row(ui('이름 바꾸기'),()=>o.rename(node.id),'F2')}
        {group?<>
          {row(node.collapsed?ui('펼치기'):ui('접기'),()=>o.toggle(node.id))}
          {row(ui('안에 노드 추가'),()=>o.add('child'),'Tab')}
        </>:<>
          {row(ui('다음 노드 추가'),()=>o.add('child'),'Tab')}
          {row(ui('옆에 노드 추가'),()=>o.add('sibling'),'Enter')}
        </>}
        {row(node.fixed?ui('위치 고정 풀기'):ui('위치 고정'),()=>pin([node.id]))}
        {row(ui('주석 달기'),()=>comment({type:'node',id:node.id},point))}
        {tools!.brain.index.entries.has(node.id)&&row(ui('내 원문과 의견 보기'),()=>
          frame.current?.querySelector('.react-flow__node[data-id="'+CSS.escape(node.id)+'"]')?.dispatchEvent(new CustomEvent('anthill-show-detail',{bubbles:true})))}
        <hr/>
        {!group&&!tools!.fixedGroups&&row(ui('그룹으로 묶기'),o.wrap,'⌘G')}
        {group&&!tools!.fixedGroups&&row(ui('그룹 풀기'),()=>o.unwrap(node.id),'⌘⇧G')}
        {group&&row(ui('그룹 복사'),copy,'⌘C')}
        {colors([node.id])}
        {more(<>
          {!tools!.fixedGroups&&canAddPort(node,'inputs')&&row(ui('입력 추가'),()=>o.socket(node.id,'inputs'))}
          {!tools!.fixedGroups&&canAddPort(node,'outputs')&&row(ui('출력 추가'),()=>o.socket(node.id,'outputs'))}
          {group&&!tools!.fixedGroups&&row(ui('바깥에 그룹 하나 더'),o.wrap,'⌘G')}
          {row(ui('근거 연결'),()=>open({kind:'basis',id:node.id}))}
          {group&&row(ui('안쪽 정리'),()=>o.tidyUp([node.id,...contentsOf(doc,node.id).map(n=>n.id)]))}
          {node.parent&&row(ui('앞으로 옮기기'),()=>swap(-1),doc.flow.layout==='LR'?'⌘↑':'⌘←')}
          {node.parent&&row(ui('뒤로 옮기기'),()=>swap(1),doc.flow.layout==='LR'?'⌘↓':'⌘→')}
        </>)}
        <hr/>{row(inside?ui(inside===1?'그룹과 노드 1개 삭제':'그룹과 노드 {0}개 삭제',canvasNumber(inside)):ui('삭제'),o.remove,'⌫',true)}
      </>;
    }
    return <>
      {row(ui('새 노드'),()=>o.addAt(point))}
      {row(ui('새 그룹'),()=>o.groupAt(point),'⌘⌥G')}
      {o.links&&row(ui('보드 링크'),()=>{if(o.links!.closed)notify(o.links!.closed);else open({kind:'link',point});})}
      {hasModuleCopy()&&row(ui('붙여넣기'),()=>paste(point),'⌘V')}
      <hr/>
      {history.canUndo&&row(ui('되돌리기'),()=>{if(!history.undo())notify('다른 곳에서 바뀐 항목이라 되돌리지 못했습니다.');},'⌘Z')}
      {history.canRedo&&row(ui('편집 다시 실행'),()=>{if(!history.redo())notify('다른 곳에서 바뀐 항목이라 다시 실행하지 못했습니다.');},'⌘Y')}
      {tools!.importPlan&&row(ui('새 분석 추가'),tools!.importPlan)}
      {more(<>
        {!!tools!.sourceEdges.size&&row(o.outline?ui('원문 순서선 숨기기'):ui('원문 순서선 보기'),()=>o.showOutline(!o.outline))}
        {!snap&&row(aligns?ui('줄 맞춤 끄기'):ui('줄 맞춤 켜기'),()=>{setAligns(!aligns);localStorage.setItem('anthill.align',aligns?'0':'1');})}
        {row(snap?ui('격자 맞춤 끄기'):ui('격자에 맞추기'),()=>{setSnap(!snap);localStorage.setItem('anthill.snap',snap?'0':'1');})}
      </>)}
    </>;
  }

  // A link is one box here. What stands in it is folded, arranged and referred to on its own board.
  const own=useMemo(()=>boxLinks(doc),[doc]);
  const groups=own.nodes.filter(n=>n.kind==='group'),shut=groups.filter(g=>g.collapsed).length;
  // Folded, the board takes little room, so it is brought back into view.
  const all=(collapsed:boolean)=>{if(apply(foldBoard(own,collapsed,tools?.sourceEdges))&&collapsed)o.refit();};
  const target=panel&&'id' in panel&&panel.id?nodeIndex(doc).get(panel.id):undefined;
  const named=panel?.kind==='line'&&panel.id&&!linkHost(doc,panel.id)?doc.edges.find(e=>e.id===panel.id):undefined,ends=named&&[named.source,named.target].map(id=>nodeIndex(doc).get(id));
  // A line that comes back does not bring its open name along.
  const lost=panel?.kind==='line'&&!(active&&named);
  useEffect(()=>{if(lost)open(undefined);},[lost]);
  const brain=tools?.brain;
  const content=active&&<>
    <div className="canvas-search" role="search">
      <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><circle cx="6.5" cy="6.5" r="4.7"/><path d="m10 10 4 4"/></svg>
      <input type="search" aria-label={ui('노드 찾기')} placeholder={ui('노드 찾기')} value={needle} onChange={e=>{search(e.target.value);cursor.current=-1;}}
        onKeyDown={e=>{
          if(e.nativeEvent.isComposing||e.nativeEvent.keyCode===229)return;
          if(e.key==='Escape'){search('');close();}
          else if(e.key==='Enter'){e.preventDefault();find();}
        }}/>
      {term&&<button type="button" disabled={!matches.length} onClick={find} aria-label={ui('다음 결과')}>{ui('{0}/{1}',canvasNumber(matches.length?Math.max(1,cursor.current+1):0),canvasNumber(matches.length))}</button>}
      {groups.length>1&&<button type="button" onClick={()=>all(shut<groups.length)}>{shut<groups.length?ui('그룹 모두 접기'):ui('그룹 모두 펼치기')}</button>}
    </div>
    {panel?.kind==='basis'&&target&&<BasisEditor {...{doc:own,node:target,edit,close,go}}/>}
    {panel?.kind==='menu'&&frame.current&&<CanvasPopup canvas={frame.current} point={panel.point} label={ui('메뉴')} className="edit-popup" dismiss={()=>open(undefined)}>{rows(panel.point)}</CanvasPopup>}
    {panel?.kind==='line'&&named&&ends&&frame.current&&<LineName key={named.id} canvas={frame.current} point={panel.point} edge={named} path={ends.map(n=>itemTitle(n?.title)).join(' → ')} when={named.when&&whenText(named.when,ends[0]?.kind)}
      save={set=>edit([{op:'edge.update',id:named.id,set}])} close={back=>back?close():open(undefined)}/>}
    {panel?.kind==='link'&&o.links&&frame.current&&<CanvasPopup canvas={frame.current} point={panel.point} label={ui('링크할 보드 고르기')} className="edit-popup link-popup" dismiss={()=>open(undefined)}>
      <LinkMenu links={o.links} back={()=>open({kind:'menu',point:panel.point})} pick={flow=>{close();o.link(flow,panel.point);}}/></CanvasPopup>}
    {panel?.kind==='sources'&&target&&brain&&frame.current&&<CanvasPopup canvas={frame.current} point={panel.point} label={ui('{0} 원문',itemTitle(target.title))} className="source-popup" dismiss={()=>open(undefined)}>
      <ClusterContents b={brain} modules={o.sources(target)} query={matchingModules(o.sources(target),term).length?term:''}/>
    </CanvasPopup>}
  </>;
  return {ui:content,key,menu,/** The name of a line closes once it is saved, and stays while somebody else's words would go. */close:()=>{if(panel?.kind!=='line')close();},/** Folds everything, when something is open. */fold:tools&&shut<groups.length?()=>all(true):undefined,/** Holding Option puts a node down exactly where it is held. */snap:active&&snap&&!option,aligns:active&&aligns&&!snap&&!option,
    pin,nameLine,basis:(id:string)=>open({kind:'basis',id}),
    openSources:(id:string,at:Element)=>{const b=at.getBoundingClientRect();open({kind:'sources',id,point:{x:b.left,y:b.bottom}});}};
}
