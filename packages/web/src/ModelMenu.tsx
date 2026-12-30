import { ui, getAppLocale, useLanguage } from './i18n.ts';
import {useId,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import type {Api} from './api.ts';
import {effortLabels,harnesses,useCatalog,type Harness} from './harness.tsx';
import {Icon} from './icons.tsx';
import {agentNames,favoritesOf,hasFast,isFast,modelName,offProxy,offeredModels,plainModel,sameModel,useProfile,type Choice,type Offered} from './modelChoice.ts';
import {anchorPanel,useAnchoredPanel} from './popover.ts';
import {absent,LinksButton} from './ProgramNote.tsx';
import {machineError,machineName} from './machineText.ts';
import {useMachines} from './machines.tsx';
import {SERVER} from '@aflow/core';

const levels=['low','medium','high','xhigh','max'];

/** Who answers: one button that names the model, and one short list behind it. The same everywhere a model can be chosen. */
export function ModelMenu({api,value,save,only,manual,agent:one,disabled,label=ui('모델 선택'),status,mark,machine}:{
  /** Shown instead of the usual button, for a place that already names the model. The list opens right away. */
  mark?:ReactNode;
  api:Api;value:Choice;save:(next:Choice,onlyHere:boolean)=>unknown;
  /** Whether this board has a choice of its own. Left out where there is no such thing. */
  only?:boolean;
  /** Only the models of this program. */
  agent?:Harness;
  /** Offers to leave the work to a conversation the user has open. */
  manual?:string;
  disabled?:boolean;label?:string;status?:string;machine?:string;
}){
  useLanguage();
  const id=useId(),trigger=useRef<HTMLButtonElement>(null),panel=useRef<HTMLDivElement>(null);
  const [open,setOpen]=useState(false),[every,setEvery]=useState(false),[query,setQuery]=useState(''),[error,setError]=useState('');
  const {reply}=useMachines();
  const remote=machine&&machine!==SERVER?reply?.machines.find(item=>item.id===machine):undefined;
  const machineTitle=machine&&machine!==SERVER?(remote?machineName(remote):ui('선택한 Mac')):undefined;
  const catalog=useCatalog(machine?api:undefined,machine),{profile,save:saveProfile}=useProfile(api);
  const everything=offeredModels(catalog),allStarred=favoritesOf(everything,profile?.favorites),mine=(m:Offered)=>!one||m.agent===one;
  const offered=everything.filter(mine),favorites=allStarred.filter(mine);
  useAnchoredPanel(open,trigger,panel,300,true);
  useLayoutEffect(()=>{if(mark)panel.current?.showPopover();},[]);
  const words=query.trim().toLowerCase(),starred=(m:Offered)=>favorites.includes(m);
  const chosen=offered.find(m=>sameModel({agent:m.agent,model:m.id},value));
  const chosenName=value.agent==='manual' ? manual??agentNames.manual :
    chosen ? isFast(value.model)?ui('{0} 빠름',chosen.name):chosen.name : modelName(value.model,value.agent);
  // A program without a list of its own has one choice, and that is always at hand.
  const plain=offered.filter(m=>!m.id&&!starred(m)),near=[...plain,...favorites];
  const gone=absent(catalog,value.agent),far=!gone&&offProxy(catalog,value),said=gone?'설치 필요':far?'연결 필요':status;
  const list=near.length?chosen&&!near.includes(chosen)?[...near,chosen]:near:[];
  const all=offered.filter(m=>!words||(m.name+' '+m.id+' '+agentNames[m.agent]).toLowerCase().includes(words));
  async function apply(next:Choice,onlyHere=!!only){
    setError('');
    try{if(await save(next,onlyHere)===false)setError('저장하지 못했습니다. 다시 선택하세요.');}
    catch(e){setError((e as Error).message);}
  }
  function star(m:Offered){
    const next=(starred(m)?allStarred.filter(f=>f!==m):[...allStarred,m]).filter(f=>f.id);
    void saveProfile({favorites:next.map(f=>({agent:f.agent,model:profile?.favorites?.find(s=>sameModel(s,{agent:f.agent,model:f.id}))?.model??f.id}))}).catch((e:Error)=>setError(e.message));
  }
  const row=(m:Offered)=>{
    const on=m===chosen;
    return <li key={m.agent+m.id}>
      <button type="button" aria-pressed={on} data-choice title={m.id||ui('프로그램에 정해 둔 모델')} onClick={()=>void apply({agent:m.agent,model:m.id||null,effort:m.agent==='grok'&&value.effort==='max'?'xhigh':value.effort})}>
        <span className="model-check">{on&&<Icon name="check" size={13}/>}</span><b>{m.name}</b><small>{agentNames[m.agent]}</small></button>
      {!!m.id&&<button type="button" className="icon-button model-star" aria-pressed={starred(m)} aria-label={ui(starred(m)?'{0}을 자주 쓰는 모델에서 빼기':'{0}을 자주 쓰는 모델에 넣기', m.name)}
        title={starred(m)?ui('자주 쓰는 모델에서 빼기'):ui('자주 쓰는 모델에 넣기')} onClick={()=>star(m)}><Icon name="star" size={13} fill={starred(m)?'currentColor':'none'}/></button>}
    </li>;
  };
  // Grok goes no deeper than xhigh.
  const efforts=levels.filter(l=>catalog.efforts.includes(l)&&(value.agent!=='grok'||l!=='max'));
  // Only here do two programs offer a model of the same name: OpenCodex passes on those of others.
  const heading=(agent:Harness)=>agentNames[agent]+(agent==='codex'&&catalog.harnesses.codex?.source==='opencodex'?' · '+ui('OpenCodex 연결'):'');
  const effort=value.agent!=='manual'&&value.effort?effortLabels[value.effort]??value.effort:'';
  return <>
    <button ref={trigger} type="button" className={mark?'node-model nodrag nopan':'model-button'} aria-haspopup="dialog" aria-expanded={open} disabled={disabled} popoverTarget={id}
      aria-label={[label, chosenName, effort, said&&ui(said)].filter(Boolean).join(' · ')}>
      {mark??<><span><b>{chosenName}</b>{effort&&!gone&&!far&&<small>{effort}</small>}</span>
      {said?<em>{ui(said)}</em>:null}<Icon name="chevronDown" size={12}/></>}
    </button>
    <div ref={panel} id={id} popover="auto" className="model-menu" role={open?'dialog':undefined} aria-label={label}
      onBeforeToggle={e=>{if(e.newState==='open')anchorPanel(trigger.current,panel.current,300,true);}}
      onToggle={e=>{setOpen(e.newState==='open');if(e.newState==='closed'){setEvery(false);setQuery('');setError('');}}}>
      {open&&<>
        {every?<>
          <input type="search" autoFocus value={query} placeholder={ui("모델 찾기")} aria-label={ui("모델 찾기")} onChange={e=>setQuery(e.target.value)}/>
          {harnesses.filter(agent=>!one||agent===one).map(agent=>{
            const rows=all.filter(m=>m.agent===agent);
            return rows.length?<section key={agent}><h3>{heading(agent)}</h3><ul>{rows.map(row)}</ul></section>:
              !words&&<p key={agent} className="muted">{ui('{0} · 목록을 받지 못했습니다.', agentNames[agent])}</p>;
          })}
          {words&&!all.length&&<p className="muted">{ui("찾는 모델이 없습니다.")}</p>}
        </>:<section><h3>{ui("자주 쓰는 모델")}</h3><ul>{list.map(row)}</ul>
          {gone&&<p className="warning-text">{machineTitle?ui('{0}에 {1} 설치가 필요합니다.',machineTitle,agentNames[value.agent]):ui('이 Mac에 {0} 설치가 필요합니다.',agentNames[value.agent])} <LinksButton/></p>}
          {far&&<p className="warning-text">{catalog.gateway==='opencodex' ? ui('이 모델을 쓰려면 OpenCodex를 켜거나 다른 모델을 고르세요.') :
            ui('설정의 ‘{0}’에서 OpenCodex를 고르거나 다른 모델을 고르세요.',ui('Codex 연결'))}</p>}
          {!list.length&&!gone&&<p className="muted">{offered.length?ui('별표로 자주 쓰는 모델을 고르세요.'):machineTitle?ui('{0}의 Codex, Claude, Grok에서 모델 목록을 받지 못했습니다.',machineTitle):ui('이 Mac의 Codex, Claude, Grok에서 모델 목록을 받지 못했습니다.')}</p>}
          {manual&&<ul><li><button type="button" aria-pressed={value.agent==='manual'} data-choice onClick={()=>void apply({agent:'manual',model:null,effort:null})}>
            <span className="model-check">{value.agent==='manual'&&<Icon name="check" size={13}/>}</span><b>{manual}</b></button></li></ul>}
        </section>}
        <button type="button" className="link-button model-every" onClick={()=>{setEvery(!every);setQuery('');}}>{every?ui('자주 쓰는 모델만'):ui('모든 모델 {0}개', new Intl.NumberFormat(getAppLocale()).format(offered.length))}</button>
        {value.agent!=='manual'&&efforts.length>0&&<section><h3>{ui("깊이")}</h3><div className="segmented wide" role="group" aria-label={ui("추론 강도")}>
          {efforts.map(l=><button type="button" key={l} aria-pressed={value.effort===l} onClick={()=>void apply({...value,effort:l})}>{effortLabels[l]}</button>)}
        </div></section>}
        {hasFast(catalog,value)&&<label className="check-row"><input type="checkbox" checked={isFast(value.model)} onChange={e=>void apply({...value,model:plainModel(value.model!)+(e.target.checked?'--fast':'')})}/>{ui("빠르게 답하기")} <small className="muted">{ui("사용량이 더 듭니다")}</small></label>}
        {only!==undefined&&<label className="check-row"><input type="checkbox" checked={only} onChange={e=>void apply(value,e.target.checked)}/>{ui("이 보드에서만 이 모델 쓰기")}</label>}
        {error&&<p className="field-error" role="alert">{machineError(error)}</p>}
      </>}
    </div>
  </>;
}
