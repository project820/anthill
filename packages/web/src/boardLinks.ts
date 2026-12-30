import {useCallback,useEffect,useRef,useState} from 'react';
import {boxLinks as closeLinks,expandLinks,linkHost,linkNode,newId,quotedBoards,quotes,type FlowDoc,type Op,type ReadBoard} from '@aflow/core';
import {ApiError,type Api,type LinkBoard,type LinkReply,type LinkVersions} from './api.ts';
import {boxes,frameInset,nodeIndex,type Target} from './diagram.ts';

/*
 * A board linked on this one. core/boardLinks.ts puts its contents in place each
 * time the board is shown. Here they are fetched, and an edit is kept off them.
 */
export const INSIDE='링크한 보드의 안쪽은 원본 보드에서 바꿉니다.';
export type LinkCheck={error:string}|{error?:undefined;w:number;h:number};
/** What the canvas needs to link boards. */
export type Links={
  boards:{id:string;title:string;updated_at?:string}[];current:string;
  /** Why nothing can be linked right now. */
  closed?:string;
  /** Whether a board may come in, and how large it will be. */
  check:(flow:string)=>Promise<LinkCheck>;
  /** The boards that may not come in, and why. */
  blocked:()=>Promise<ReadonlyMap<string,string>>;
  /** at: where its upper left corner goes on the board. */
  add:(flow:string,at:{x:number;y:number},group:string|null)=>Promise<{error:string}|{error?:undefined;id:string}>;
  /** Fetches the boards that something copied links. Says why it cannot be put here. */
  bring:(flows:string[])=>Promise<string|undefined>;
  read:ReadBoard;
  /** Asks, and then opens the original. */
  original?:(flow:string)=>void;
};

// ---------------- the boards that were read ----------------

type Held=ReadonlyMap<string,{board:LinkBoard|null;/** Which request it came with, counted in the order they were sent. */request:number}>;
const older=(a:LinkBoard,b:LinkBoard)=>a.rev<b.rev||a.rev===b.rev&&a.version<b.version;
const same=(a:LinkBoard,b:LinkBoard)=>a.rev===b.rev&&a.version===b.version&&a.title===b.title&&JSON.stringify(a.doc)===JSON.stringify(b.doc)&&JSON.stringify(a.runDoc)===JSON.stringify(b.runDoc);
/** A board that has not changed stays the same object: everything worked out from it is kept as long. An answer that comes after that of a later request is left out. */
export function keepBoards(old:Held,boards:LinkReply['boards'],request=0):Held{
  let next:Map<string,{board:LinkBoard|null;request:number}>|undefined;
  for(const [id,board] of Object.entries(boards)){
    const was=old.get(id);
    if(was&&request<was.request)continue;
    // The same answer to a later request still counts as the later one.
    if(was&&(was.board&&board?older(board,was.board)||same(board,was.board):was.board===board)){was.request=request;continue;}
    (next??=new Map(old)).set(id,{board,request});
  }
  return next??old;
}
/** What could not be read counts as not there. A board seen before stays, unless it may no longer be seen. */
export const loseBoards=(old:Held,flows:readonly string[],refused:boolean,request=0):Held=>
  keepBoards(old,Object.fromEntries(flows.filter(id=>refused||!old.has(id)).map(id=>[id,null])),request);
export const readFrom=(boards:LinkReply['boards']):ReadBoard=>flow=>boards[flow];
export const submarineTitle=(title:string,linked:boolean)=>linked?'링크한 보드':title;
export const quotedBoardCount=(reply:LinkReply,except?:string)=>reply.quotedBy.filter(board=>board.id!==except).length;

type ReadLink=(flow:string)=>LinkBoard|null|undefined;

/** The run and the exact versions of the originals read to build it. */
export function linkedRun(doc:FlowDoc,source:ReadLink){
  const seen=new Map<string,LinkVersions[string]>();
  const expanded=expandLinks(doc,id=>{
    const board=source(id);
    seen.set(id,board?{rev:board.rev,version:board.version}:null);
    return board?.runDoc?{title:board.title,doc:board.runDoc}:board;
  },{run:true});
  return {doc:expanded,versions:Object.fromEntries(seen)};
}

/** Reads the boards linked here, and again whenever one of them changed. A board without links asks for nothing. */
export function useBoardLinks(api:Api,id:string,flows:readonly string[],changed:number){
  const [held,hold]=useState<Held>(()=>new Map());
  const requests=useRef(0);
  const begin=useCallback(()=>++requests.current,[]);
  const learn=useCallback((boards:LinkReply['boards'],request:number)=>hold(old=>keepBoards(old,boards,request)),[]);
  const key=flows.join('\n');
  useEffect(()=>{
    if(!key)return;
    let live=true;
    const request=begin();
    const wanted=key.split('\n');
    void (async()=>{
      try{
        const boards={...(await api.boardLinks(id)).boards};
        // One that was only just put here may not be saved yet.
        for(const flow of wanted)if(!(flow in boards))Object.assign(boards,(await api.boardLinks(id,flow)).boards);
        if(live)learn(boards,request);
      }catch(error){
        if(live)hold(old=>loseBoards(old,wanted,error instanceof ApiError&&error.status===403,request));
      }
    })();
    return ()=>{live=false;};
  },[api,id,key,changed,begin,learn]);
  const read=useCallback<ReadLink>(flow=>held.get(flow)?.board,[held]);
  return {read,learn,begin};
}

// ---------------- what may be linked ----------------

/** Why a board cannot be linked on this one. */
export function linkProblem(current:string,flow:string,reply?:LinkReply):string|undefined{
  if(flow===current)return '지금 보고 있는 보드는 자기 자신에 링크할 수 없습니다.';
  if(!reply)return;
  if(!reply.boards[flow])return '링크할 보드가 지워졌거나 볼 권한이 없습니다.';
  if(reply.quotedBy.some(board=>board.id===flow)||quotes(flow,current,id=>{const board=reply.boards[id];return board?quotedBoards(board.doc):[];}))
    return '그 보드가 이미 이 보드를 링크하고 있어서 넣을 수 없습니다. 서로 되돌아오게 됩니다.';
}
export const blockedBoards=(current:string,reply:LinkReply):ReadonlyMap<string,string>=>
  new Map([[current,'지금 보고 있는 보드입니다'],...reply.quotedBy.map(({id})=>[id,'이 보드를 링크하고 있어 넣을 수 없습니다'] as const)]);

/** Puts a board on this one, with its upper left corner at an absolute place. */
export function linkOps(doc:FlowDoc,flow:string,at:{x:number;y:number},group:string|null,read:ReadBoard):{id:string;ops:Op[]}{
  const holder=group?nodeIndex(doc).get(group):undefined,origin=holder?boxes(doc).get(holder.id)!:{x:0,y:0};
  const inset=holder?frameInset(holder,doc.flow.layout):{x:-Infinity,y:-Infinity};
  const node=linkNode(doc,{id:newId('g'),x:Math.max(inset.x,Math.round(at.x-origin.x)),y:Math.max(inset.y,Math.round(at.y-origin.y)),...(holder&&{group:holder.id})},flow,read);
  return {id:node.id,ops:[...(holder?.collapsed?[{op:'node.update' as const,id:holder.id,set:{collapsed:false}}]:[]),{op:'node.add',node:{...node,pinned:true}}]};
}

// ---------------- the board with its links on it ----------------

/** What is taken hold of here: the whole link, for anything that came with it. */
export function ownTarget<T extends Target>(shown:FlowDoc|undefined,target:T|null):T|Target|null{
  const host=shown&&target&&linkHost(shown,target.id);
  return host?{type:'node',id:host}:target;
}
/** The board with every link as one closed box. layout: the way the board is about to run, which changes the size of each link. */
export function boxLinks(shown:FlowDoc,read:ReadBoard=()=>undefined,layout=shown.flow.layout):FlowDoc{
  const boxed=closeLinks(shown);
  if(layout===shown.flow.layout||boxed===shown)return boxed;
  return {...boxed,nodes:boxed.nodes.map(node=>{
    if(node.link?.state!=='shown')return node;
    const {w,h}=linkNode({...shown,flow:{...shown.flow,layout}},{id:node.id,x:0,y:0},node.link.flow,read);
    return {...node,w,h};
  })};
}
/** A link that is moved or folded also saves how large it is now. The server makes room for it by that. */
export function keepLinkSizes(stored:FlowDoc,boxed:FlowDoc,ops:Op[]):Op[]{
  if(boxed===stored||!boxed.nodes.some(node=>node.link))return ops;
  return ops.map((op):Op=>{
    if(op.op!=='node.update'||!['x','y','group','collapsed'].some(field=>field in op.set))return op;
    const now=nodeIndex(boxed).get(op.id),was=nodeIndex(stored).get(op.id);
    if(now?.link?.state!=='shown'||!was||was.w===now.w&&was.h===now.h)return op;
    return {...op,set:{...op.set,w:now.w,h:now.h}};
  });
}
