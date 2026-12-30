/** @jsxRuntime automatic */
import { ui } from './i18n.ts';
import {useContext,useMemo,useState} from 'react';
import {compilePrompt,promptRoots,type FlowDoc,type FlowNode,type Op} from '@aflow/core';
import {Icon} from './icons.tsx';
import {itemTitle} from './labels.ts';
import {runNumber} from './RunInputValues.ts';
import {NodeEditing} from './NodeInput.tsx';

/** The next value comes forward and the one in use goes to the back, so going round brings it back. */
export function nextValue(node:FlowNode,pick?:string):Op[]{
  const alts=node.part?.alts??[],value=pick??alts[0];
  if(!node.part||value===undefined)return [];
  const rest=alts.filter(a=>a!==value),old=node.answer??'';
  return [{op:'node.update',id:node.id,set:{answer:value,part:{...node.part,alts:old&&!rest.includes(old)?[...rest,old]:rest}}}];
}
export function switchPiece(node:FlowNode):Op[]{
  if(!node.part)return [];
  const {off,...part}=node.part;
  return [{op:'node.update',id:node.id,set:{part:off?part:{...part,off:true}}}];
}

/** On the piece itself: leave it out, or try another value. */
export function PieceTools({item,selected}:{item:FlowNode;selected:boolean}){
  const given=useContext(NodeEditing),alts=item.part?.alts?.length??0;
  if(!given||given.guest||!item.part||item.part.fills!==undefined&&!alts)return null;
  const act=(ops:Op[])=>(e:{stopPropagation():void})=>{e.stopPropagation();given.edit(ops);};
  if(!selected&&!alts&&!item.part.off)return null;
  return <span className="piece-tools nodrag nopan" onDoubleClick={e=>e.stopPropagation()}>
    {!!alts&&!item.part.off&&<button type="button" title={ui('다른 값으로 바꾸기: {0}',item.part.alts![0])} aria-label={ui('{0} 다른 값으로 바꾸기',itemTitle(item.title))} onClick={act(nextValue(item))}><Icon name="swap" size={11}/>{runNumber(alts+1)}</button>}
    {(selected||item.part.off)&&<button type="button" aria-pressed={!item.part.off} title={item.part.off?ui('다시 넣기'):ui('결과에서 빼기')} aria-label={ui(item.part.off?'{0} 다시 넣기':'{0} 빼기',itemTitle(item.title))} onClick={act(switchPiece(item))}><Icon name={item.part.off?'eyeOff':'eye'} size={12}/></button>}
  </span>;
}

/** In the panel: the same, with every value in full. */
export function PieceFields({node,edit}:{node:FlowNode;edit:(ops:Op[])=>boolean}){
  if(!node.part)return null;
  const alts=node.part.alts??[];
  return <>
    {alts.length>0&&<div className="field piece-alts"><span>{ui("바꿔 볼 값")}</span>{alts.map(a=><button key={a} type="button" onClick={()=>edit(nextValue(node,a))}>{a}</button>)}</div>}
    {node.part.fills===undefined&&<label className="check-row"><input type="checkbox" checked={!node.part.off} onChange={()=>edit(switchPiece(node))}/>{ui("결과에 넣기")}</label>}
    {node.part.by==='model'&&<small className="muted">{ui("원문에 없던 내용을 AI가 보탠 것입니다.")}</small>}
  </>;
}

/** What a folder of pieces says as one text, with every change in it. */
export function CompiledText({doc,node,edit}:{doc:FlowDoc;node:FlowNode;edit:(ops:Op[])=>boolean}){
  const root=promptRoots(doc).some(n=>n.id===node.id),text=useMemo(()=>node.part?compilePrompt(doc,node.id):'',[doc,node.id]),[copied,setCopied]=useState('');
  if(!node.part)return null;
  return <div className="compiled">
    <PieceFields node={root?{...node,part:{...node.part,fills:''}}:node} edit={edit}/>
    <div className="compiled-head"><span>{ui('합친 글 · {0}자',runNumber(text.length))}</span><button type="button" className="link-button" onClick={()=>void navigator.clipboard.writeText(text).then(()=>ui('복사했습니다'),()=>ui('복사하지 못했습니다')).then(said=>{setCopied(said);setTimeout(()=>setCopied(''),1600);})}>{ui(copied||'복사')}</button></div>
    <pre tabIndex={0}>{text.length>40_000?text.slice(0,40_000)+'\n…':text||ui('비어 있습니다.')}</pre>
  </div>;
}
