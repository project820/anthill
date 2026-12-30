/** @jsxRuntime automatic */
import { ui } from './i18n.ts';
import {createContext,useContext,useEffect,useRef,useState,type KeyboardEvent} from 'react';
import {useReactFlow} from '@xyflow/react';
import type {FlowDoc,FlowNode,Op} from '@aflow/core';
import type {Api} from './api.ts';
import {Icon} from './icons.tsx';
import {ideaText,updateIdeaText} from './ideaTools.ts';
import {itemTitle} from './labels.ts';
import {EditableField} from './StylePanel.tsx';
import {setWork,workOf,type Work} from './work.ts';
import {WorkFields} from './WorkFields.tsx';
import {AgentMark,fullModel,makerOf} from './AgentMark.tsx';
import {effortLabels} from './harness.tsx';
import {ModelMenu} from './ModelMenu.tsx';
import type {Choice} from './modelChoice.ts';

/** What a node needs to be filled in where it stands. */
export const NodeEditing=createContext<{doc:FlowDoc;edit:(ops:Op[])=>boolean;api?:Api;guest?:boolean}|undefined>(undefined);

const asks:Partial<Record<Work,string>>={draft:'내용 적기',write:'내용 적기',agent:'할 일 적기',approval:'확인할 내용 적기',decision:'판단 기준 적기',task:'명령 적기',note:'메모 적기'};
const choices:[Work,string][]=[['draft','아직 생각'],['write','내가 적기'],['agent','에이전트가 하기'],['approval','내가 확인하기'],['decision','결과에 따라 나누기'],['note','메모']];

/** Who does the step. A click changes the model and how hard it thinks, right on the node. */
export function NodeModel({node,free}:{node:FlowNode;free:boolean}){
  const given=useContext(NodeEditing),[asked,ask]=useState(false),known=!!makerOf(node);
  const face=known?<AgentMark agent={node.agent} model={node.model}/>:<span className="agent-mark">{node.agent==='manual'?ui('직접 하기'):ui('모델 고르기')}</span>;
  if(!free||!given?.api||given.guest)return known?face:null;
  const effort=node.effort?' · '+(effortLabels[node.effort]??node.effort):'';
  return <span className="node-model-spot nodrag nopan" title={ui('{0}\n눌러서 바꾸기',(fullModel(node)||ui('모델'))+effort)} onPointerDown={e=>e.stopPropagation()} onDoubleClick={e=>e.stopPropagation()} onKeyDown={e=>e.stopPropagation()} onClick={e=>e.stopPropagation()}>
    {asked?<ModelMenu api={given.api} mark={face} label={ui('{0} 모델',itemTitle(node.title))} manual={ui('열어 둔 대화에서 하기')} value={{agent:node.agent??'codex',model:node.model??null,effort:node.effort??null} as Choice}
      save={({agent,model,effort})=>given.edit([{op:'node.update',id:node.id,set:{agent,model,effort}} as Op])}/>:
      <button type="button" className="node-model" aria-haspopup="dialog" aria-label={ui('{0} 모델 바꾸기',itemTitle(node.title))} onClick={()=>ask(true)}>{face}</button>}</span>;
}
/** What can be written on a node, in words for its button. */
export const fillLabel=(node:FlowNode)=>{
  const source=asks[workOf(node)!];
  return source===undefined?undefined:ui(source);
};

/** The same fields as in the panel, hanging from the node they belong to. */
export function NodeInput({id,setOpen,scale}:{id:string;setOpen:(id:string|null)=>void;scale:number}){
  const given=useContext(NodeEditing),box=useRef<HTMLDivElement>(null),node=given?.doc.nodes.find(n=>n.id===id),{getViewport,setViewport}=useReactFlow();
  const work=node&&workOf(node),ready=!!node&&!!asks[work!];
  useEffect(()=>{
    const field=box.current?.querySelector<HTMLTextAreaElement|HTMLInputElement>('textarea,input:not([type=hidden])');
    field?.focus({preventScroll:true});
    if(field instanceof HTMLTextAreaElement)field.setSelectionRange(field.value.length,field.value.length);
    // Brought clear of the edges and of the tools along the bottom, also when it grows.
    const clear=()=>{
    const form=box.current?.getBoundingClientRect(),frame=box.current?.closest('.canvas')?.getBoundingClientRect();
    if(!form||!frame)return;
    const {x,y,zoom}=getViewport(),up=Math.min(Math.max(0,form.bottom-(frame.bottom-84)),Math.max(0,form.top-frame.top-120));
    const side=form.left<frame.left+12?frame.left+12-form.left:Math.min(0,frame.right-12-form.right);
    if(up||side)void setViewport({x:x+side,y:y-up,zoom},{duration:matchMedia('(prefers-reduced-motion: reduce)').matches?0:200});
    };
    clear();
    if(!box.current)return;
    let tall=box.current.offsetHeight,wait=0;
    const watch=new ResizeObserver(()=>{const now=box.current?.offsetHeight??0;if(now>tall){window.clearTimeout(wait);wait=window.setTimeout(clear,60);}tall=now;});
    watch.observe(box.current);
    return ()=>{watch.disconnect();window.clearTimeout(wait);};
  },[work]);
  if(!given||!ready||!node)return null;
  const {doc,edit,api,guest}=given;
  const style={transform:'translateX(-50%) scale('+scale+')'};
  const shut=()=>{(document.activeElement as HTMLElement|null)?.blur();setOpen(null);document.querySelector<HTMLElement>('.canvas')?.focus({preventScroll:true});};
  function keys(e:KeyboardEvent){
    if(e.nativeEvent.isComposing||e.nativeEvent.keyCode===229)return;
    if(e.key==='Escape'||e.key==='Enter'&&(e.metaKey||e.ctrlKey)){e.preventDefault();e.stopPropagation();shut();return;}
    // The board has keys of its own. They wait while something is being written.
    if(!((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='z'))e.stopPropagation();
  }
  return <div ref={box} className="node-form nodrag nopan nowheel" role="group" aria-label={ui('{0} 입력',itemTitle(node.title))} style={style} onKeyDown={keys}
    onPointerDown={e=>e.stopPropagation()} onClick={e=>e.stopPropagation()} onDoubleClick={e=>e.stopPropagation()}>
    <header>{guest||work==='task'||node.part?<b>{fillLabel(node)}</b>:<select aria-label={ui('누가 할까요')} value={work} onChange={e=>edit(setWork(doc,id,e.target.value as Work))}>{choices.map(([w,text])=><option key={w} value={w}>{ui(text)}</option>)}</select>}
      <button type="button" className="icon-button" aria-label={ui('입력 닫기')} title={ui('닫기 (Esc)')} onClick={shut}><Icon name="close" size={13}/></button></header>
    {work==='draft'||work==='note'?<EditableField label={ui('내용')} value={ideaText(node.body)} rows={3} placeholder={ui('떠오른 것을 그대로 적어 보세요')} save={text=>edit([{op:'node.update',id,set:{body:updateIdeaText(node.body,text)}}])}/>:
      <WorkFields doc={doc} node={node} edit={edit} api={api} guest={guest}/>}
  </div>;
}
