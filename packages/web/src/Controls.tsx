/** @jsxRuntime automatic */
import { ui } from './i18n.ts';
import {useEffect,useMemo,useRef,useState} from 'react';
import {levelOf,linkHosts,onScale,type Control,type FlowDoc,type FlowNode,type Op,type Preset,type ScaleControl} from '@aflow/core';
import type {Api} from './api.ts';
import {anyOf,controlOps,eachOps,followers,inputNodes,picking,presetOf,presetOps,shuffleOps} from './inputs.ts';
import {FileFields} from './files.tsx';
import {PickList} from './PickList.tsx';
import {isRunComposition,runNumber} from './RunInputValues.ts';
import {Icon} from './icons.tsx';
import {ideaText} from './ideaTools.ts';
import {itemTitle} from './labels.ts';
import {EditableField} from './StylePanel.tsx';

function Scale({control,save,name}:{control:ScaleControl;save:(value:number)=>unknown;name:string}){
  const [live,setLive]=useState<number>(),value=live??control.value,now={...control,value};
  // Written once, when it comes to rest.
  const done=()=>{if(live===undefined)return;setLive(undefined);if(live!==control.value)save(live);};
  return <div className="scale-field"><input type="range" aria-label={name} aria-valuetext={runNumber(value)+(control.unit??'')} min={control.min} max={control.max} step={control.step} value={value}
    onChange={e=>setLive(onScale(control,Number(e.target.value)))} onPointerUp={done} onKeyUp={done} onBlur={done}/>
    <small>{runNumber(value)+(control.unit??'')}{levelOf(now)&&' · '+levelOf(now)!.text}</small></div>;
}
/** The control itself: what a person touches to use the board. */
export function ControlField({doc,node,edit,api}:{doc:FlowDoc;node:FlowNode;edit:(ops:Op[])=>boolean;api?:Api}){
  const c=node.control;
  if(c?.kind==='pick')return <div className="pick-chips" role="group" aria-label={itemTitle(node.title)}>{c.options.map((o,i)=><button key={i} type="button" aria-pressed={c.picked.includes(i)} title={o.text} onClick={()=>edit(controlOps(node,picking(c,i)))}>{o.name}</button>)}</div>;
  if(c?.kind==='scale')return <Scale control={c} name={itemTitle(node.title)} save={value=>edit(controlOps(node,{...c,value}))}/>;
  if((!c||c.kind==='text')&&!node.files?.length)return <EditableField bare label={itemTitle(node.title)} rows={2} value={node.answer??''} placeholder={ideaText(node.body).trim()||ui('적기')} save={answer=>edit([{op:'node.update',id:node.id,set:{answer}}])}/>;
  return <FileFields doc={doc} node={node} edit={edit} api={api}/>;
}

const readLevels=(text:string)=>text.split('\n').flatMap(l=>{const m=/^\s*(-?\d+(?:\.\d+)?)\s*[:：]\s*(.+)$/.exec(l);return m?[{from:Number(m[1]),text:m[2].trim()}]:[];});
/** The node whose way of asking was just changed. Its fields are built anew, and go on where the hand was. */
let switched:string|undefined;
/** How it is asked for: words, a pick, a scale, or a file. */
export function ControlSetup({doc,node,edit}:{doc:FlowDoc;node:FlowNode;edit:(ops:Op[])=>boolean}){
  const c=node.control,kind=c&&c.kind!=='text'?c.kind:'words',[just]=useState(()=>switched===node.id),left=useRef(false);
  useEffect(()=>{switched=undefined;},[]);
  const start=(to:string)=>edit(controlOps(node,to==='pick'?{kind:'pick',options:(node.answer?.split('\n').map(l=>l.trim()).filter(Boolean).slice(0,20)??[]).map(name=>({name:name.slice(0,80)})).concat(node.answer?.trim()?[]:[{name:ui('보기 {0}',1)},{name:ui('보기 {0}',2)}]),picked:[0]}:to==='scale'?{kind:'scale',min:0,max:100,step:10,value:50}:to==='file'?{kind:'file'}:null));
  return <details className="control-setup" open={just||undefined}><summary>{ui('입력 방식 · {0}',ui(({words:'글',pick:'고르기',scale:'정도',file:'파일'})[kind]))}</summary>
    <div className="segmented" role="group" aria-label={ui("입력 방식")}>{([['words','글'],['pick','고르기'],['scale','정도'],['file','파일']] as const).map(([k,text])=><button key={k} type="button" aria-pressed={kind===k} onClick={()=>{if(k===kind)return;switched=node.id;left.current=true;if(!start(k)){switched=undefined;left.current=false;}}}>{ui(text)}</button>)}</div>
    {c?.kind==='pick'&&<><PickList key={node.id} control={c} begin={just} save={next=>/* A list that is taken away hands over its last words. They must not bring it back. */left.current||edit(controlOps(node,next))}/>
      <label className="check-row"><input type="checkbox" checked={!!c.many} disabled={!!c.each} onChange={e=>{const {many,...rest}=c;edit(controlOps(node,e.target.checked?{...rest,many:true}:{...rest,picked:rest.picked.slice(0,1)}));}}/>{ui("여러 개 고르기")}</label></>}
    {c?.kind==='scale'&&<><div className="field-row">{([['min','부터'],['max','까지'],['step','간격']] as const).map(([k,text])=><EditableField key={k} label={ui(text)} type="number" value={String(c[k])} save={value=>edit(controlOps(node,{...c,[k]:Number(value)}))}
        validate={value=>{const next={...c,[k]:Number(value)};if(!value.trim()||!Number.isFinite(Number(value))||next.min>=next.max||next.step<=0||next.step>next.max-next.min)throw new Error(ui('범위를 확인해 주세요.'));}}/>)}</div>
      <EditableField label={ui("값마다 넘길 문장")} rows={3} value={c.levels?.map(l=>l.from+': '+l.text).join('\n')??''} placeholder={ui('0: 입자 없음\n40: 적당한 필름 입자\n80: 크고 거친 입자')} hint={ui("‘값: 문장’으로 적으면 그 값부터 이 문장이 넘어갑니다. 비워 두면 숫자가 넘어갑니다.")} save={text=>edit(controlOps(node,{...c,levels:readLevels(text)}))}/></>}
    {<label className="check-row"><input type="checkbox" checked={!!c?.optional} onChange={e=>{if(!c||c.kind==='text')return void edit(controlOps(node,e.target.checked?{kind:'text',optional:true}:null));const {optional,...rest}=c;edit(controlOps(node,e.target.checked?{...rest,optional:true} as Control:rest as Control));}}/>{ui("비워 두어도 실행하기")}</label>}
  </details>;
}
export function EachRow({doc,node,edit}:{doc:FlowDoc;node:FlowNode;edit:(ops:Op[])=>boolean}){
  const c=node.control;
  return c?.kind==='pick'&&followers(doc,node).size>0?<label className="check-row" title={ui("고른 값마다 다음 단계를 한 번씩 실행해 나란히 보여 줍니다")}><input type="checkbox" checked={!!c.each} onChange={e=>edit(eachOps(doc,node,e.target.checked))}/>{ui("고른 것마다 따로 만들기")}</label>:null;
}

/** Everything on the board that is there to be set, as one form. */
export function InputsPanel({doc,edit,api,focus}:{doc:FlowDoc;edit:(ops:Op[])=>boolean;api:Api;focus?:(id:string)=>void}){
  const nodes=useMemo(()=>inputNodes(doc),[doc]),presets=doc.flow.presets??[],[naming,setNaming]=useState(false);
  // What a linked board asks for is shown, and set on the original.
  const quoted=linkHosts(doc),own=useMemo(()=>quoted.size?{...doc,nodes:doc.nodes.filter(n=>!quoted.has(n.id))}:doc,[doc,quoted]),mine=nodes.filter(n=>!quoted.has(n.id));
  const picks=mine.filter(n=>n.control?.kind==='pick'&&!n.control.locked).length,many=mine.filter(n=>n.control?.kind==='pick'||n.control?.kind==='scale').length;
  const sections=useMemo(()=>{const by=new Map<string,FlowNode[]>();for(const n of nodes)(by.get(n.group??'')??by.set(n.group??'',[]).get(n.group??'')!).push(n);return [...by].map(([id,list])=>[id,doc.nodes.find(n=>n.id===id)?.title??'',list] as const);},[doc,nodes]);
  const savePresets=(next:Preset[])=>edit([{op:'flow.update',set:{presets:next.length?next:null}}]);
  const now=JSON.stringify(presetOf(own,'').values),same=(p:Preset)=>Object.entries(p.values).every(([id,v])=>{const c=nodes.find(n=>n.id===id)?.control;return c?.kind==='pick'?JSON.stringify(c.picked.map(i=>c.options[i]?.name))===JSON.stringify(v.picked):c?.kind==='scale'?c.value===v.value:!c&&doc.nodes.find(n=>n.id===id)?.answer===v.answer;});
  if(!nodes.length)return null;
  return <section className="field-group inputs-panel controls">
    <header><h3>{ui("입력")}</h3>{picks>1&&<button type="button" className="ghost" onClick={()=>edit(shuffleOps(own))}><Icon name="swap" size={13}/>{ui("모두 무작위로")}</button>}</header>
    {(presets.length>0||many>2)&&<div className="preset-row" role="group" aria-label={ui("프리셋")}>{presets.map(p=><button key={p.id} type="button" aria-pressed={same(p)} onClick={()=>edit(presetOps(doc,p))} onContextMenu={e=>{e.preventDefault();savePresets(presets.filter(x=>x!==p));}} title={ui("눌러서 적용 · 우클릭으로 지우기")}>{p.name}</button>)}
      {naming?<input autoFocus aria-label={ui("프리셋 이름")} placeholder={ui("이름")} onBlur={()=>setNaming(false)} onKeyDown={e=>{if(isRunComposition(e.nativeEvent))return;if(e.key==='Escape')setNaming(false);if(e.key!=='Enter')return;const name=e.currentTarget.value.trim();if(name)savePresets([...presets,presetOf(own,name)]);setNaming(false);}}/>:
        <button type="button" className="ghost" disabled={now==='{}'} onClick={()=>setNaming(true)}><Icon name="plus" size={12}/>{' '}{ui("지금 값 저장")}</button>}</div>}
    {sections.map(([id,title,list])=>{const rows=list.map(n=>{const c=n.control;if(quoted.has(n.id))return <div className="control-row" key={n.id} data-input={n.id}><header><b title={ideaText(n.body)||undefined}>{itemTitle(n.title)}</b></header>
      <fieldset disabled className="quoted-fields"><ControlField doc={doc} node={n} edit={edit}/></fieldset><small className="muted">{ui("링크한 보드의 입력입니다. 원본에서 바꿉니다.")}</small></div>;return <div className="control-row" key={n.id} data-input={n.id}>
      <header><b title={ideaText(n.body)||undefined}>{itemTitle(n.title)}</b>
        {(c?.kind==='pick'||c?.kind==='scale')&&<button type="button" aria-pressed={!!c.locked} aria-label={ui(c.locked?'{0} 잠금 풀기':'{0} 잠그기',itemTitle(n.title))} title={c.locked?ui('잠금 풀기'):ui('잠그기 · 무작위와 프리셋에도 바뀌지 않습니다')} onClick={()=>{const {locked,...rest}=c;edit(controlOps(n,(locked?rest:{...rest,locked:true}) as Control));}}><Icon name="lock" size={13}/></button>}
        {c?.kind==='pick'&&!c.locked&&c.options.length>1&&<button type="button" aria-label={ui('{0} 무작위로',itemTitle(n.title))} title={ui("무작위로")} onClick={()=>edit(controlOps(n,anyOf(c)))}><Icon name="swap" size={13}/></button>}
        {c?.kind==='pick'&&c.options.length>1&&followers(doc,n).size>0&&<button type="button" aria-pressed={!!c.each} aria-label={ui('{0} 고른 것마다 따로 만들기',itemTitle(n.title))} title={ui("고른 것마다 따로 만들기 · 여러 값을 고르면 값마다 하나씩 나란히 만듭니다")} onClick={()=>edit(eachOps(doc,n,!c.each))}><Icon name="split" size={13}/></button>}
        {focus&&<button type="button" aria-label={ui('{0} 보드에서 보기',itemTitle(n.title))} title={ui("보드에서 보기")} onClick={()=>focus(n.id)}><Icon name="arrowRight" size={13}/></button>}</header>
      <ControlField doc={doc} node={n} edit={edit} api={api}/>{c?.kind==='pick'&&c.each&&<small className="muted">{ui(c.picked.length===1?'고른 값에 대해 하나 만듭니다.':'고른 {0}개를 하나씩 따로 만듭니다.',runNumber(c.picked.length))}</small>}</div>;});return title&&sections.length>1?<details key={id} className="input-section" open><summary>{title}<small>{runNumber(list.length)}</small></summary><div className="controls">{rows}</div></details>:<div key={id} className="controls">{rows}</div>;})}
  </section>;
}
