/** @jsxRuntime automatic */
import {useEffect,useId,useLayoutEffect,useMemo,useRef,useState,type CSSProperties} from 'react';
import {SERVER,type MachineView} from '@aflow/core';
import type {Api} from './api.ts';
import {Command} from './ConnectionCheck.tsx';
import {PlaceIcon} from './BoardPlace.tsx';
import {Icon} from './icons.tsx';
import {canChooseMachine,machineError,machineState} from './machineText.ts';
import {useMachines} from './machines.tsx';
import {arrived,keeperOf,placeMap,placeOf,placeState,type Place} from './places.ts';
import {anchorPanel,useAnchoredPanel} from './popover.ts';
import {touched} from './shelf.ts';
import {Orb} from './thinkingOrbs.tsx';
import {ui,useLanguage} from './i18n.ts';
import {projectNumber} from './sessions.ts';

type Change=(kind:'rename'|'remove',machine:MachineView)=>void;
const at=(spot:{x:number;y:number;},width:number):CSSProperties=>({left:spot.x,top:spot.y,width});

function MacMenu({machine,change,disabled}:{machine:MachineView;change:Change;disabled:boolean;}){
  const id=useId(),trigger=useRef<HTMLButtonElement>(null),panel=useRef<HTMLDivElement>(null),[open,setOpen]=useState(false);
  useAnchoredPanel(open,trigger,panel,160);
  const act=(kind:'rename'|'remove')=>{panel.current?.hidePopover();change(kind,machine);};
  return <><button type="button" ref={trigger} className="icon-button" aria-label={ui('{0} 정리',machine.name)} aria-haspopup="menu" aria-expanded={open} popoverTarget={id} disabled={disabled}><Icon name="dots"/></button>
    <div ref={panel} id={id} popover="auto" className="row-menu" role={open?'menu':undefined} onBeforeToggle={e=>{if(e.newState==='open')anchorPanel(trigger.current,panel.current,160);}} onToggle={e=>setOpen(e.newState==='open')}>
      {open&&<><button type="button" role="menuitem" onClick={()=>act('rename')}><Icon name="pencil"/>{ui('이름 바꾸기')}</button>
        <button type="button" role="menuitem" className="row-delete" onClick={()=>act('remove')}><Icon name="close"/>{ui('빼기')}</button></>}
    </div></>;
}

/** The computer that keeps the boards, a line to every Mac, and a board that goes there to run and comes back. */
export function MachineMap({places,keeper,add,waiting,change,busy=false}:{keeper:Place;places:Place[];/** Leaves room for one more Mac. */add?:()=>void;waiting?:boolean;change?:Change;busy?:boolean;}){
  const box=useRef<HTMLDivElement>(null),[width,setWidth]=useState(520),[turn,setTurn]=useState(0);
  useLayoutEffect(()=>{
    const el=box.current!,measure=()=>setWidth(el.clientWidth||520),observer=new ResizeObserver(measure);
    measure();observer.observe(el);return ()=>observer.disconnect();
  },[]);
  const map=useMemo(()=>placeMap(places.length+(add?1:0),width),[places.length,!add,width]);
  // One board travels at a time, to each Mac that is on in turn.
  const on=places.flatMap((p,i)=>p.machine.online?[i]:[]),active=on.length?on[turn%on.length]:undefined;
  const {machine:server}=keeper,total=places.reduce((n,p)=>n+p.machine.boards,server.boards),free=map.spots[places.length];
  const stored=ui('보드 {0}개를 모두 보관',projectNumber(total)),local=ui('{0}개는 여기서 실행',projectNumber(server.boards));
  return <div className="place-map"><div ref={box} style={{height:map.height}}>
    <svg width={map.width} height={map.height} aria-hidden="true">{map.spots.map((spot,i)=>
      <path key={i+'/'+map.spots.length} d={spot.path} data-line={i===places.length?waiting?'waiting':'free':places[i].machine.online?'on':'off'}/>)}</svg>
    {active!==undefined&&<span key={turn} className="map-courier" aria-hidden="true" style={{offsetPath:`path("${map.spots[active].path}")`}}
      onAnimationEnd={e=>{if(e.target===e.currentTarget)setTurn(n=>n+1);}}><Icon name="flow" size={14}/><Icon name="check" size={14}/></span>}
    <ul>
      <li className="map-card is-keeper" style={at(map.keeper,map.keeper.width)}>
        <span className="map-top"><PlaceIcon place={keeper} size={20}/>{keeper.here&&<small>{ui('이 Mac')}</small>}</span>
        <b title={server.name}>{server.name}</b><small title={stored}>{stored}</small>{!!places.length&&<small title={local}>{local}</small>}</li>
      {places.map((place,i)=>{const {machine}=place;
        const state=[machineState(machine),machine.problem&&ui('문제')].filter(Boolean).join(' · ');
        const count=(place.here?ui('이 Mac')+' · ':'')+(machine.boards?ui('{0}개 실행',projectNumber(machine.boards)):ui('실행할 보드 없음'));
        return <li key={machine.id} className="map-card" data-off={!machine.online||undefined} style={at(map.spots[i],map.card)}>
        {i===active&&<span key={turn} className="map-run" aria-hidden="true"/>}
        <span className="map-top"><PlaceIcon place={place} size={18}/><small className="map-state" title={state}>{state}</small>
          {change&&<MacMenu machine={machine} change={change} disabled={busy}/>}</span>
        <b title={machine.name}>{machine.name}</b><small title={count}>{count}</small></li>;})}
      {add&&free&&<li className="map-slot" style={at(free,map.card)}>{waiting?<span className="map-wait"><Orb state="searching" size={30}/><small>{ui('기다리는 중')}</small></span>
        :<button type="button" disabled={busy} onClick={add}><Icon name="plus"/>{ui('Mac 추가')}</button>}</li>}
    </ul>
  </div></div>;
}

/** Only what needs saying: a Mac that is off, or one that cannot work. */
export function MachineNotes({places}:{places:Place[];}){
  const rows=places.filter(p=>placeState(p));
  if(!rows.length)return null;
  return <ul className="map-notes">{rows.map(({machine:{id,name,online,seen_at,problem,problemSource}})=>{
    const message=problemSource?ui(problemSource):problem;
    return <li key={id}><b>{name}</b> {!online&&<>{ui('꺼져 있습니다.')} {seen_at?ui('마지막 연결은 {0}입니다.',touched(seen_at)):ui('아직 연결한 기록이 없습니다.')}</>}{message&&<span className="field-error"> {message}</span>}</li>;
  })}</ul>;
}

const LOOK=3000;
export function MachineSettings({api,owner,lock}:{api:Api;/** Others only look. */owner?:boolean;lock:(busy:boolean)=>void;}){
  useLanguage();
  const {reply,refresh,error:loadError}=useMachines();
  const [edit,setEdit]=useState<{kind:'rename'|'remove';machine:MachineView;}>();
  /** The Macs that were there when one more was asked for. */
  const [before,setBefore]=useState<MachineView[]>(),[came,setCame]=useState<string>();
  const [name,setName]=useState(''),[error,setError]=useState('');
  const [busy,setBusy]=useState(false),sending=useRef(false);
  const machines=reply?.machines,waiting=!!before&&!!reply?.address;
  useEffect(()=>{
    if(!waiting)return;
    let timer=0,live=true;
    // The next look waits for this one, so a slow answer is not thrown away.
    const look=()=>{timer=window.setTimeout(()=>void refresh().then(()=>{if(live)look();}),LOOK);};
    look();
    return ()=>{live=false;clearTimeout(timer);};
  },[waiting,refresh]);
  useEffect(()=>{
    const mac=before&&machines&&arrived(before,machines);
    if(mac){setBefore(undefined);setCame(mac.id);}
  },[before,machines]);
  const keeper=keeperOf(reply);
  if(!keeper)return loadError?<section className="machine-settings"><h4>{ui('실행할 Mac')}</h4><Failed text={loadError} again={refresh}/></section>:null;
  const places=machines!.filter(m=>m.id!==SERVER).map(m=>placeOf(reply,m.id)!);
  const stored=keeper.here?ui('{0}이 Mac',''):keeper.name;
  const joined=places.find(p=>p.machine.id===came)?.machine.name;
  // Its card is there before its line is.
  const starting=waiting?places.find(p=>!before.some(b=>b.id===p.machine.id))?.machine.name:undefined;
  const change:Change=(kind,machine)=>{setBefore(undefined);setCame(undefined);setName(machine.name);setError('');setEdit({kind,machine});};
  async function save(){
    if(!edit||!owner||sending.current||edit.kind==='rename'&&!name.trim())return;
    sending.current=true;setBusy(true);lock(true);setError('');
    try{
      if(edit.kind==='rename')await api.renameMachine(edit.machine.id,name.trim());
      else await api.removeMachine(edit.machine.id);
      setEdit(undefined);
      void refresh();
    }catch(err){setError((err as Error).message);}
    finally{sending.current=false;setBusy(false);lock(false);}
  }
  return <section className="machine-settings"><h4>{ui('실행할 Mac')}</h4>
    <p>{places.length?ui('보드는 모두 {0}에 보관하고, 실행은 보드마다 고른 Mac에서 합니다.',stored)
      :ui('보드를 모두 {0}에 보관하고, 거기에서 실행합니다.',stored)}</p>
    {loadError&&<Failed text={loadError} again={refresh}/>}
    <MachineMap keeper={keeper} places={places} waiting={waiting} busy={busy} change={owner?change:undefined}
      add={owner&&!joined&&!starting?()=>{setEdit(undefined);setCame(undefined);setBefore(machines);}:undefined}/>
    <MachineNotes places={places.filter(p=>p.machine.name!==starting)}/>
    {before&&<div className="machine-edit">
      {waiting?<><p>{ui('새 Mac에 Anthill을 내려받고, 그 폴더를 연 터미널에 명령을 붙여넣으세요.')}</p>
        <Command text={'npm install && bin/aflow-machine join '+reply!.address} label={ui('연결 명령')}/>
        <p role="status">{starting?ui('{0} 연결하는 중입니다.',starting):ui('새 Mac을 기다리고 있습니다. 연결되면 위 그림에 나타납니다.')}</p></>
        :<p role="status">{ui('먼저 {0}에 Tailscale 주소가 필요합니다. 방법은 안내서의 ‘서버를 다른 Mac에서 열리게 하기’에 있습니다.',keeper.name)}</p>}
      <div className="button-row"><button type="button" onClick={()=>setBefore(undefined)}>{ui('닫기')}</button></div>
    </div>}
    {joined&&<div className="machine-edit"><p role="status" className="map-joined"><Icon name="check"/><span>{ui('{0} 연결했습니다.',joined)}</span></p>
      <div className="button-row"><button type="button" onClick={()=>setCame(undefined)}>{ui('닫기')}</button></div></div>}
    {edit&&<form className="machine-edit" onSubmit={e=>{e.preventDefault();void save();}}>
      {edit.kind==='remove'?<><h4>{ui('‘{0}’ 빼기',edit.machine.name)}</h4>
        <p>{ui('보드는 남고, 실행은 {0}에서 합니다. 폴더 연결이 풀리고, 돌던 실행은 실패로 끝납니다.',keeper.name)}{!edit.machine.online&&' '+ui('이 Mac은 지금 꺼져 있어, 다시 연결될 때까지 하던 단계를 계속할 수 있습니다.')}</p></>
        :<label>{ui('Mac 이름')}<input autoFocus required maxLength={40} disabled={busy} value={name} onChange={e=>setName(e.target.value)}/></label>}
      {error&&<p className="field-error" role="alert">{machineError(error)}</p>}
      <div className="button-row"><button type="button" autoFocus={edit.kind==='remove'} disabled={busy} onClick={()=>setEdit(undefined)}>{ui('취소')}</button>
        <button type="submit" className={edit.kind==='remove'?'danger':'primary'} disabled={busy||edit.kind==='rename'&&!name.trim()}>{edit.kind==='remove'?ui('빼기'):ui('저장')}</button></div>
    </form>}
    <details className="map-more"><summary>{ui('자세히')}</summary><ul>
      <li>{ui('Mac에서 실행하면 그 Mac에 있는 폴더와 AI 로그인을 씁니다.')}</li>
      {canChooseMachine(owner,reply)&&<li>{ui('어느 Mac에서 할지는 보드를 열고 ‘{0}’ 탭의 ‘{1}’에서 고릅니다.',ui('실행'),ui('실행할 곳'))}</li>}
      <li>{ui('연결한 Mac에는 매일 모든 보드와 파일의 백업이 저장됩니다. 내 Mac만 연결해 주세요.')}</li></ul></details>
  </section>;
}
const Failed=({text,again}:{text:string;again:()=>Promise<void>;})=><p className="field-error" role="alert">{machineError(text)} <button type="button" className="link-button" onClick={()=>void again()}>{ui('다시 불러오기')}</button></p>;
