/** @jsxRuntime automatic */
import {useEffect,useRef,useState} from 'react';
import release from '../package.json' with {type:'json'};
import {abilities,abilityWords,shortcuts} from '@aflow/core';
import type {Api} from './api.ts';
import {AskHelp} from './AskHelp.tsx';
import {ConnectionCheck} from './ConnectionCheck.tsx';
import {guideSteps,type GuideStep} from './guideSteps.ts';
import {ui,useLanguage} from './i18n.ts';
import {Icon} from './icons.tsx';

export type HelpTab='ask'|'start'|'can'|'keys'|'links';
/** Any part of the window can ask for help. The one dialog listens. */
export const openHelp=(tab:HelpTab='start')=>window.dispatchEvent(new CustomEvent('anthill-help',{detail:tab}));

const tabs:[HelpTab,string][]=[['ask','물어보기'],['start','따라 해보기'],['can','할 수 있는 일'],['keys','단축키'],['links','연결 점검']];

export function Help({api,tab:first,close,start,resume}:{api:Api;tab:HelpTab;close:()=>void;
  /** Opens a practice board at a step. Left out where boards cannot be made. */
  start?:(step:GuideStep)=>Promise<void>;resume?:()=>void}){
  const locale=useLanguage();
  const dialog=useRef<HTMLDialogElement>(null),buttons=useRef<(HTMLButtonElement|null)[]>([]);
  const shown=tabs.filter(([id])=>start||id==='can'||id==='keys');
  const [tab,setTab]=useState<HelpTab>(shown.some(([id])=>id===first)?first:'can'),[busy,setBusy]=useState(false),[error,setError]=useState('');
  // Opening puts the focus on the first link, so the question field asks for it back.
  useEffect(()=>{const el=dialog.current!;el.showModal();el.querySelector('textarea')?.focus();return ()=>el.close();},[]);
  const canPractise=!!start;
  useEffect(()=>{
    const show=(e:Event)=>{
      const next=(e as CustomEvent<HelpTab>).detail;
      if(tabs.some(([id])=>id===next&&(canPractise||id==='can'||id==='keys')))setTab(next);
    };
    window.addEventListener('anthill-help',show);
    return ()=>window.removeEventListener('anthill-help',show);
  },[canPractise]);
  async function begin(step:GuideStep){
    if(busy||!start)return;
    setBusy(true);setError('');
    try{await start(step);close();}catch(e){setError((e as Error).message);setBusy(false);}
  }
  return <dialog ref={dialog} className="help-dialog" aria-labelledby="help-heading" onCancel={e=>{e.preventDefault();close();}} onClick={e=>{if(e.target===e.currentTarget)close();}}>
    <div className="help-top"><h2 id="help-heading">{ui('도움말')}</h2><a href="/intro.html" target="_blank" rel="noreferrer">{ui('{0} 소개',release.version)}</a><button type="button" className="icon-button" aria-label={ui('도움말 닫기')} onClick={close}><Icon name="close"/></button></div>
    <div className="help-tabs" role="tablist" aria-label={ui('도움말 화면')}>{shown.map(([id,label],i)=><button key={id} ref={el=>{buttons.current[i]=el;}} type="button" role="tab" id={'help-'+id} aria-selected={tab===id} aria-controls="help-panel" tabIndex={tab===id?0:-1}
      onClick={()=>setTab(id)} onKeyDown={e=>{
        const by={ArrowRight:1,ArrowLeft:-1}[e.key];
        if(!by)return;
        e.preventDefault();
        const next=(i+by+shown.length)%shown.length;
        setTab(shown[next][0]);buttons.current[next]?.focus();
      }}>{ui(label)}</button>)}</div>
    <div className="help-body" tabIndex={0} role="tabpanel" id="help-panel" aria-labelledby={'help-'+tab} key={tab}>
      {error&&<p className="field-error" role="alert">{ui(error)}</p>}
      {tab==='ask'&&start&&<AskHelp api={api} begin={step=>void begin(step)} busy={busy}/>}
      {tab==='start'&&start&&<div className="help-start">
        <p>{ui('연습 보드를 하나 만들어 실제 버튼으로 해 봅니다. AI를 부르지 않으므로 연결이나 사용량이 필요 없습니다.')}</p>
        <ol>{guideSteps.slice(0,-1).map(s=><li key={s.id}><span>{ui(s.title)}</span><button type="button" className="link-button" disabled={busy} aria-label={ui('여기부터')+' · '+ui(s.title)} onClick={()=>void begin(s.id)}>{ui('여기부터')}</button></li>)}</ol>
        <div className="button-row"><button type="button" className="primary" disabled={busy} onClick={()=>void begin('add')}>{ui(busy?'연습 보드를 만드는 중':'처음부터 따라 하기')}</button>
          {resume&&<button type="button" disabled={busy} onClick={()=>{resume();close();}}>{ui('하던 곳에서 이어 하기')}</button>}</div>
      </div>}
      {tab==='can'&&<ul className="help-can">{abilities.filter(a=>start||a.editor).map(a=>{
        const {title,says,where}=abilityWords(a,locale);
        return <li key={a.title}><h3>{title}</h3><p>{says}</p><small>{where}</small>
          {a.step==='run'&&<p className="approval-help">
            {ui('명령·자동화 허용, 공유·초대, 기기 변경은 매번, 결과 승인은 12시간마다 확인합니다.')}<br/>
            {ui('같은 계정의 앱은 자료·코드를 바꾸거나 Mac을 흉내 낼 수 있습니다. 누가 띄웠는지 알 수 없으니 내용을 읽으세요.')}<br/>
            {ui('등록을 열면 15분간 다른 앱도 기기를 더할 수 있습니다. 목록을 확인하세요.')}
          </p>}
          {a.step&&start&&<button type="button" disabled={busy} aria-label={ui('해보기')+' · '+title} onClick={()=>void begin(a.step!)}>{ui('해보기')}</button>}</li>;
      })}</ul>}
      {tab==='keys'&&<div className="help-keys">{shortcuts.map(([title,rows])=><section key={title}><h3>{ui(title)}</h3><dl>{rows.map(([what,keys])=><div key={what}><dt>{ui(what)}</dt><dd><kbd>{ui(keys)}</kbd></dd></div>)}</dl></section>)}</div>}
      {tab==='links'&&start&&<ConnectionCheck api={api}/>}
    </div>
  </dialog>;
}

