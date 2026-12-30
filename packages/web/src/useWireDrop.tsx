import {ui} from './i18n.ts';
import {numberedPort} from './diagram.ts';
import type {FlowDoc,Op} from '@aflow/core';
import {boardAcceptsInput} from './canvasKeys.ts';
import {useReactFlowStoreApi,type Connection,type FinalConnectionState,type OnConnectEnd,type OnConnectStart,type ReactFlowProps} from '@xyflow/react';
import {useEffect,useRef,useState,type RefObject} from 'react';
import {CanvasPopup} from './CanvasPopup.tsx';
import type {DiagramEdge,DiagramNode} from './CanvasElements.tsx';
import {nodeIndex} from './diagram.ts';
import {wireEdit} from './groupEdit.ts';
import {itemTitle} from './labels.ts';
import {wireChoices,type WireChoice,type WireOrigin} from './wireDrop.ts';

type WireEvent=MouseEvent|TouchEvent;
type Props={doc:FlowDoc;frame:RefObject<HTMLDivElement|null>;enabled:boolean;edit:(ops:Op[])=>boolean;announce:(s:string)=>void;
  /** A line let go over the empty canvas starts a new node there. */
  extend:(fixed:WireOrigin['fixed'],point:{x:number;y:number})=>void};
const pointOf=(e:WireEvent)=>'changedTouches' in e?e.changedTouches[0]:e;
/** A socket just beside the pointer. Half of it lies outside its card, where a hand easily slips off. */
function socketNear(frame:HTMLElement,at:{clientX:number;clientY:number},from:string){
  let found:HTMLElement|undefined,reach=16;
  for(const socket of frame.querySelectorAll<HTMLElement>('.react-flow__handle.connectable:not(.unnamed)')){
    if(socket.dataset.nodeid===from)continue;
    const box=socket.getBoundingClientRect(),away=Math.hypot(box.x+box.width/2-at.clientX,box.y+box.height/2-at.clientY);
    if(away<reach){found=socket;reach=away;}
  }
  return found;
}

export function useWireDrop({doc,frame,enabled,edit,announce,extend}:Props){
  const {optionsStore}=useReactFlowStoreApi<DiagramNode,DiagramEdge>();
  const active=useRef<{origin:WireOrigin;event:WireEvent;cancelled:boolean}|null>(null);
  const [pick,setPick]=useState<{origin:WireOrigin;title?:string;choices:WireChoice[];point:{x:number;y:number}}>();
  const now=useRef({doc,enabled,edit,announce,extend});
  now.current={doc,enabled,edit,announce,extend};
  useEffect(()=>{
    function escape(e:KeyboardEvent){
      const drag=active.current;
      if(e.key!=='Escape'||e.isComposing||e.keyCode===229||!boardAcceptsInput(frame.current)||!drag||drag.cancelled)return;
      e.preventDefault();e.stopPropagation();
      drag.cancelled=true;
      optionsStore.getState().cancelConnection();
    }
    window.addEventListener('keydown',escape,true);
    return ()=>window.removeEventListener('keydown',escape,true);
  },[optionsStore]);

  function start(event:WireEvent,origin:WireOrigin){
    setPick(undefined);
    active.current=now.current.enabled?{event,origin,cancelled:false}:null;
  }
  function commit(connection:Connection,old?:WireOrigin['old']){
    const {doc,edit,announce}=now.current,result=wireEdit(doc,connection,old);
    if(result.error!==undefined)announce(result.error);
    else if(!edit(result.ops))announce('선을 저장하지 못했습니다. 다시 시도하세요.');
  }
  /** React Flow calls this when the line ended on a socket. */
  function connect(connection:Connection,old?:WireOrigin['old']){
    if(boardAcceptsInput(frame.current)&&now.current.enabled&&!active.current?.cancelled)commit(connection,old);
  }
  function finish(event:WireEvent,state:FinalConnectionState,reconnectId?:string){
    const drag=active.current;
    // On a reconnect React Flow ends the plain connection first.
    if(!drag||drag.origin.old?.id!==reconnectId)return;
    active.current=null;
    const {origin}=drag,from=pointOf(drag.event),at=pointOf(event);
    if(!boardAcceptsInput(frame.current)||drag.cancelled||state.isValid||!now.current.enabled||!from||!at||Math.hypot(at.clientX-from.clientX,at.clientY-from.clientY)<6)return;
    const hit=document.elementFromPoint(at.clientX,at.clientY);
    if(!hit||!frame.current?.contains(hit)||hit.closest('.canvas-toolbar,.studio-panel,.canvas-search'))return;
    const over=hit.closest('.react-flow__node[data-id]'),near=over?undefined:socketNear(frame.current,at,origin.fixed.nodeId);
    const card=over??near?.closest('.react-flow__node[data-id]'),socket=(near??hit.closest<HTMLElement>('.react-flow__handle'))?.dataset.handleid;
    const point={x:at.clientX,y:at.clientY};
    if(!card){
      if(!origin.old)now.current.extend(origin.fixed,point);
      return;
    }
    const id=card.getAttribute('data-id')!,result=wireChoices(now.current.doc,origin,id,socket);
    if('error' in result)now.current.announce(result.error);
    else if(result.choices.length===1)commit(result.choices[0].connection,origin.old);
    else setPick({origin,point,choices:result.choices,title:nodeIndex(now.current.doc).get(id)?.title});
  }

  const onConnectStart:OnConnectStart=(event,{nodeId,handleId,handleType})=>{
    // A reconnect has already started with the same event.
    if(!nodeId||!handleType||(active.current?.origin.old&&active.current.event===event))return;
    start(event,{fixed:{nodeId,handleId,type:handleType}});
  };
  const onReconnectStart:NonNullable<ReactFlowProps<DiagramNode,DiagramEdge>['onReconnectStart']>=(event,edge,type)=>{
    const old={id:edge.id,source:edge.source,target:edge.target,sourceHandle:edge.sourceHandle??null,targetHandle:edge.targetHandle??null};
    start(event.nativeEvent,{fixed:{nodeId:old[type],handleId:type==='source'?old.sourceHandle:old.targetHandle,type},old});
  };
  const onConnectEnd:OnConnectEnd=(event,state)=>finish(event,state);
  const onReconnectEnd:NonNullable<ReactFlowProps<DiagramNode,DiagramEdge>['onReconnectEnd']>=(event,edge,_type,state)=>finish(event,state,edge.id);
  const picker=enabled&&pick&&frame.current&&<CanvasPopup canvas={frame.current} point={pick.point} className="edit-popup" label={ui('연결할 곳 선택')} dismiss={()=>setPick(undefined)}>
    <strong>{itemTitle(pick.title)}</strong>
    {pick.choices.map((choice,i)=><button type="button" key={i} onClick={()=>{setPick(undefined);commit(choice.connection,pick.origin.old);}}>{choice.fallback?numberedPort(choice.fallback.list,choice.fallback.index):choice.label}</button>)}
  </CanvasPopup>;
  return {onConnectStart,onReconnectStart,onConnectEnd,onReconnectEnd,connect,picker};
}
