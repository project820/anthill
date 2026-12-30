import {isBrainCanvas,type FlowDoc} from '@aflow/core';
import type {Connection} from '@xyflow/react';
import {isInside,isNamed,nodeIndex,portsOf} from './diagram.ts';
import {wireEdit} from './groupEdit.ts';

type End='source'|'target';
export type WireOrigin={fixed:{nodeId:string;handleId:string|null;type:End};old?:Connection&{id:string}};
export type WireChoice={connection:Connection;label:string;fallback?:{list:'inputs'|'outputs';index:number}};

/** Only on a brainstorming board can a line say that it uses the inner side of a group further out than its own. */
const reaches=(doc:FlowDoc,group:string,id:string)=>nodeIndex(doc).get(id)?.group===group||isBrainCanvas(doc)&&isInside(doc,id,group);

/** A line pulled from the edge of a group into that group runs on the inner side of the same socket: what comes in goes on inside. */
export function facing(doc:FlowDoc,fixed:WireOrigin['fixed'],to:{card:string}|{floor:string|null}):WireOrigin['fixed']{
  const node=nodeIndex(doc).get(fixed.nodeId);
  if(node?.kind!=='group'||fixed.handleId?.startsWith('inner:'))return fixed;
  const inward='card' in to?reaches(doc,node.id,to.card):!!to.floor&&(to.floor===node.id||isBrainCanvas(doc)&&isInside(doc,to.floor,node.id));
  if(!inward)return fixed;
  const out=fixed.type==='source';
  return {nodeId:node.id,handleId:'inner:'+(fixed.handleId??portsOf(node,out?'out':'in')[0].id),type:out?'target':'source'};
}

/** Ways to finish a line that was dropped on a card, or on a socket that does not take it as it is. */
export function wireChoices(doc:FlowDoc,{fixed:pulled,old}:WireOrigin,id:string,socket?:string|null):{choices:WireChoice[]}|{error:string}{
  const node=nodeIndex(doc).get(id),fixed=old?pulled:facing(doc,pulled,{card:id}),out=fixed.type==='target';
  if(!node)return {error:'연결할 노드를 찾을 수 없습니다.'};
  // Dropped on the group around it, a line stays inside and uses the inner side there.
  const within=node.kind==='group'&&!node.collapsed&&reaches(doc,id,fixed.nodeId);
  let error='';
  const ports=portsOf(node,out!==within?'out':'in'),aimed=ports.filter(port=>port.id===socket?.replace(/^inner:/,''));
  const choices=(aimed.length?aimed:ports).flatMap((port,i):WireChoice[]=>{
    const at=(within?'inner:':'')+port.id;
    const connection:Connection=out?{source:id,sourceHandle:at,target:fixed.nodeId,targetHandle:fixed.handleId}:
      {source:fixed.nodeId,sourceHandle:fixed.handleId,target:id,targetHandle:at};
    const result=wireEdit(doc,connection,old);
    if(result.error!==undefined){error||=result.error;return [];}
    if(isNamed(port)||port.labelLiteral&&port.label)return [{connection,label:port.label}];
    const list=out!==within?'outputs':'inputs';
    return [{connection,label:(list==='outputs'?'출력 ':'입력 ')+(i+1),fallback:{list,index:i+1}}];
  });
  return choices.length?{choices}:{error:error||'연결할 수 없습니다.'};
}
