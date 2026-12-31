/** @jsxRuntime automatic */
import {useEffect,useId,useLayoutEffect,useRef,useState,useSyncExternalStore} from 'react';
import type {ConfirmAbout,ConfirmCode,ConfirmDevice,ConfirmState} from '@aflow/core';
import {ConfirmationCancelled,applePhone,deviceChoice,phone,type AccountDevice,type Confirmations,type Prompt} from './confirmation.ts';
import {Command} from './ConnectionCheck.tsx';
import {Orb} from './thinkingOrbs.tsx';
import {SettingRow} from './SettingRow.tsx';
import {MACHINES_CHANGED} from './machines.tsx';
import {DeviceIcon} from './BoardPlace.tsx';
import {Icon} from './icons.tsx';
import {anchorPanel,useAnchoredPanel} from './popover.ts';
import {getAppLocale,ui,useLanguage} from './i18n.ts';

type Props={flow:Confirmations};
// The short Korean label is also used for posting a comment.
const register=()=>getAppLocale()==='ko'?ui('등록'):ui('등록하기');
const errors:Record<ConfirmCode,string>={
  busy:'이미 확인 창이 열려 있습니다.',paused:'1분 뒤에 다시 확인해 주세요.',cancelled:'확인을 취소했습니다.',
  timeout:'확인 시간이 지났습니다.',tools:'이 Mac에 명령줄 도구를 설치해 주세요.',enclave:'이 Mac에는 승인에 필요한 보안 칩이 없습니다.',
  old:'이 Mac의 Anthill을 업데이트해 주세요.',missing:'확인할 요청이나 기기를 찾지 못했습니다.',failed:'본인 확인에 실패했습니다.',
};
const addText:Record<AccountDevice,string>={
  mac:'이 Mac 더하기',passkey:'이 휴대폰 더하기',old:errors.old,
  closed:'서버 Mac의 터미널에서 등록을 열어 주세요.',
  unsupported:'이 브라우저에서는 등록할 수 없습니다. 다른 브라우저에서 열어 주세요.',
  elsewhere:'Anthill이 연결된 Mac에서 등록해 주세요.',
};

export function approvalTitle(about:ConfirmAbout){
  switch(about.kind){
    case 'command':return ui(about.always?'이 명령을 항상 허용할까요?':'이 명령을 실행할까요?');
    case 'allow':return ui('이 자동화를 미리 허용할까요?');
    case 'share':return ui('이 보드를 공유할까요?');
    case 'invite':return ui('‘{0}’ 님을 초대할까요?',about.name);
    case 'device.add':return ui('승인 기기를 더할까요?');
    case 'device.remove':return ui('승인 기기를 뺄까요?');
    case 'pass':return ui('본인인지 확인합니다');
  }
}

export function ApprovalObject({about}:{about:ConfirmAbout}){
  switch(about.kind){
    case 'command':
    case 'allow':return <>
      {about.line&&<pre tabIndex={0} aria-label={ui('실행할 명령')}>{about.line}</pre>}
      <p>{[about.kind==='allow'&&about.board,about.kind==='allow'&&about.step,'folder' in about&&about.folder,about.mac].filter(Boolean).join(' · ')}</p>
    </>;
    case 'share':
    case 'invite':return <p>{about.board}</p>;
    case 'device.add':
    case 'device.remove':return <p>{about.name}</p>;
    case 'pass':return <p>{ui('12시간 동안 이 화면의 결과 승인은 다시 묻지 않습니다. 명령은 매번 확인합니다.')}</p>;
  }
}

function Fingerprint({phase}:{phase:Prompt['phase']}){
  return <svg viewBox="0 0 32 32" width="32" height="32" aria-hidden="true" className="approval-print"
    fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" data-phase={phase}>
    <g><path d="M7 7a13 13 0 0 1 18 0M4 15a12 12 0 0 1 1-4m22 0a12 12 0 0 1 1 4"/>
      <path d="M5 22c2-2 2-4 2-6a9 9 0 0 1 18 0c0 2 0 4-1 7"/>
      <path d="M8 25c2-3 3-5 3-9a5 5 0 0 1 10 0c0 4-1 8-3 11M16 16c0 4-1 8-4 11"/></g>
    <path className="approval-check" d="M6 16l7 7L26 9"/>
  </svg>;
}

function waiting({way,phase,code,offline,adding}:Prompt){
  if(offline)return ui('승인 기기를 연결한 뒤 다시 시도해 주세요.');
  if(code)return [way?.kind==='mac'&&!way.here&&way.name,ui(errors[code]??errors.failed)].filter(Boolean).join(' · ');
  if(phase==='done')return ui('확인했습니다.');
  if(phase==='loading')return ui('불러오는 중입니다.');
  if(phase==='preparing')return ui('처음 한 번 준비하고 있습니다. 1분쯤 걸릴 수 있습니다.');
  if(way?.kind==='passkey'||adding==='passkey')return ui('이 기기에서 본인인지 확인해 주세요.');
  return way?.here||adding==='mac'?ui('Touch ID에 손가락을 대 주세요'):ui('{0}에서 지문이나 암호를 기다립니다',way?.name??'');
}

export function ApprovalSheet({prompt,flow}:{prompt:Prompt}&Props){
  useLanguage();
  const dialog=useRef<HTMLDialogElement>(null),id=useId();
  const {phase,about,code,state,adding,another}=prompt,done=phase==='done';
  const choice=state&&deviceChoice(state),enroll=phase==='enroll',canAdd=choice==='mac'||choice==='passkey';
  const title=about?approvalTitle(about):adding==='mac'||enroll&&choice==='mac'?ui('처음 한 번, 이 Mac을 승인 기기로 등록합니다'):
    adding||canAdd?ui('승인 기기를 더할까요?'):ui('승인 기기');
  const action=enroll&&canAdd?register():phase==='tap'?ui(applePhone()?'Face ID로 확인':'이 기기로 확인'):
    phase==='failed'||enroll?ui('다시'):undefined;
  useLayoutEffect(()=>{
    const el=dialog.current!;
    el.showModal();
    return ()=>el.close();
  },[]);
  useLayoutEffect(()=>{
    const el=dialog.current!;
    if(!el.contains(document.activeElement))el.querySelector('button')?.focus();
  },[phase]);
  const cancel=()=>{if(!done)flow.cancel();};
  return <dialog ref={dialog} className="delete-board approval-sheet" aria-labelledby={id} aria-describedby={id+'-subject'}
    onClose={e=>{if(!e.currentTarget.open)cancel();}} onCancel={e=>{e.preventDefault();cancel();}} onClick={e=>{if(e.target===dialog.current)cancel();}}>
    <div>
      <h2 id={id} aria-live="polite">{title}</h2>
      <div id={id+'-subject'}>{about&&<ApprovalObject about={about}/>}</div>
      <div role="status" className="approval-status">{phase==='loading'?<Orb state="working" size={32}/>:<Fingerprint phase={phase}/>}
        <span>{enroll&&choice?ui(choice==='mac'?'앞으로 명령을 실행하기 전에 지문이나 Mac 암호로 본인인지 확인합니다.':addText[choice]):waiting(prompt)}</span></div>
      {code==='tools'&&<Command text="xcode-select --install"/>}
      {enroll&&choice==='closed'&&<Command text="anthill confirm open"/>}
      <div className="button-row">
        <button type="button" autoFocus disabled={done} onClick={cancel}>{ui('취소')}</button>
        {another&&<button type="button" onClick={()=>flow.act(true)}>{ui('다른 기기로 확인')}</button>}
        {action&&<button type="button" className="primary" onClick={()=>flow.act()}>{action}</button>}
      </div>
    </div>
  </dialog>;
}

export function ApprovalDialog({flow}:Props){
  const prompt=useSyncExternalStore(flow.subscribe,flow.snapshot,flow.snapshot);
  useEffect(()=>{
    window.addEventListener('pagehide',flow.clear);
    return ()=>{window.removeEventListener('pagehide',flow.clear);flow.clear();};
  },[flow]);
  return prompt?<ApprovalSheet flow={flow} prompt={prompt}/>:null;
}

function useDevices(flow:Confirmations,enabled=true){
  const [value,setValue]=useState<{flow:Confirmations;state?:ConfirmState;error?:string}>();
  useEffect(()=>{
    if(!enabled)return;
    let generation=0;
    const refresh=()=>{
      const id=++generation;
      void flow.state().then(state=>{if(id===generation)setValue({flow,state});},e=>{if(id===generation)setValue({flow,error:e.message});});
    };
    refresh();
    window.addEventListener(MACHINES_CHANGED,refresh);
    window.addEventListener('focus',refresh);
    return ()=>{generation++;window.removeEventListener(MACHINES_CHANGED,refresh);window.removeEventListener('focus',refresh);};
  },[flow,enabled]);
  return value?.flow===flow?value:undefined;
}
const refreshDevices=()=>window.dispatchEvent(new Event(MACHINES_CHANGED));

export function ApprovalRow({device,remove,busy}:{device:ConfirmDevice;remove:()=>void;busy:boolean}){
  const locale=useLanguage(),id=useId(),trigger=useRef<HTMLButtonElement>(null),panel=useRef<HTMLDivElement>(null),[open,setOpen]=useState(false);
  useAnchoredPanel(open,trigger,panel,156);
  const label=ui('‘{0}’ 정리',device.name);
  return <li>
    {device.kind==='mac'?<DeviceIcon form="laptop" size={18}/>:<Icon name="phone" size={18}/>}
    <span>{device.name}{device.here&&<small> · {ui('이 기기')}</small>}</span>
    <time dateTime={device.added_at}>{new Date(device.added_at).toLocaleDateString(locale,{dateStyle:'medium'})}</time>
    <button ref={trigger} type="button" className="icon-button" aria-label={label} aria-haspopup="menu" aria-expanded={open}
      disabled={busy} popoverTarget={id} onKeyDown={e=>{if(e.key==='ArrowDown'&&!open){e.preventDefault();panel.current?.showPopover();}}}><Icon name="dots"/></button>
    <div id={id} ref={panel} popover="auto" role="menu" aria-label={label} className="row-menu"
      onKeyDown={e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();panel.current?.hidePopover();trigger.current?.focus();}}}
      onBeforeToggle={e=>{if(e.newState==='open')anchorPanel(trigger.current,panel.current,156);}}
      onToggle={e=>{setOpen(e.newState==='open');if(e.newState==='open')panel.current?.querySelector('button')?.focus();}}>
      <button role="menuitem" type="button" className="danger-text" onClick={()=>{panel.current?.hidePopover();trigger.current?.focus();remove();}}>
        <Icon name="minus"/>{ui('빼기')}</button>
    </div>
  </li>;
}

export function ApprovalDevices({flow}:Props){
  useLanguage();
  const value=useDevices(flow),state=value?.state,choice=state&&deviceChoice(state);
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const section=useRef<HTMLElement>(null);
  async function change(id?:string){
    if(busy)return;
    setBusy(true);setError('');
    try{
      if(id)await flow.remove(id);else await flow.enroll(state);
      refreshDevices();
      section.current?.focus({preventScroll:true});
    }catch(e){if(!(e instanceof ConfirmationCancelled))setError((e as Error).message);}
    finally{setBusy(false);}
  }
  return <section ref={section} className="approval-devices" tabIndex={-1} aria-label={ui('승인 기기')}>
    <SettingRow name={ui('승인 기기')} hint={ui('명령을 실행하기 전에 이 기기에서 본인인지 확인합니다.')}>
      {((choice==='passkey'||choice==='mac')&&(!state?.devices.some(d=>d.here)||state.add==='first'))&&
        <button type="button" disabled={busy} onClick={()=>void change()}>{ui(addText[choice])}</button>}
    </SettingRow>
    {state&&<ul>{state.devices.map(device=><ApprovalRow key={device.id} device={device} busy={busy} remove={()=>void change(device.id)}/>)}</ul>}
    {choice&&choice!=='mac'&&choice!=='passkey'&&<p>{ui(addText[choice])}</p>}
    {choice==='closed'&&<Command text="anthill confirm open"/>}
    {(error||value?.error)&&<p role="alert">{error||value?.error} <button type="button" onClick={()=>{setError('');refreshDevices();}}>{ui('다시')}</button></p>}
  </section>;
}

const hintKey='anthill.approvalHint';
function seen(){try{return !!localStorage.getItem(hintKey);}catch{return false;}}
function remember(){try{localStorage.setItem(hintKey,'1');}catch{/* Private browsing. */}}

export function ApprovalHint({flow}:Props){
  useLanguage();
  const [hidden,hide]=useState(()=>phone()||seen()),value=useDevices(flow,!hidden),card=useRef<HTMLDivElement>(null);
  const show=!hidden&&value?.state?.devices.length===0;
  useEffect(()=>{
    if(!show||!card.current)return;
    const observer=new IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting)){remember();observer.disconnect();}});
    observer.observe(card.current);
    return ()=>observer.disconnect();
  },[show]);
  if(!show)return null;
  const later=()=>{
    remember();hide(true);
    const sidebar=card.current?.closest('aside');
    (sidebar?.querySelector<HTMLElement>('[aria-current="page"]')??sidebar?.querySelector<HTMLElement>('.start-action:enabled'))?.focus({preventScroll:true});
  };
  const enroll=()=>{
    const state=value?.state;
    if(!state)return;
    void flow.enroll(deviceChoice(state)==='mac'?state:undefined).then(()=>{later();refreshDevices();},e=>{
      if(!(e instanceof ConfirmationCancelled))refreshDevices();
    });
  };
  return <div ref={card} className="approval-hint">
    <p>{ui('명령 승인을 지문으로 지킵니다')}</p>
    <div className="button-row">
      <button type="button" className="link-button" onClick={later}>{ui('나중에')}</button>
      <button type="button" onClick={enroll}>{register()}</button>
    </div>
  </div>;
}
