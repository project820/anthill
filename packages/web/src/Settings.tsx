import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { Account, Gateway } from '@aflow/core';
import type { Api } from './api.ts';
import { Icon, type IconName } from './icons.tsx';
import { GlowSetting } from './glow.tsx';
import { ModelMenu } from './ModelMenu.tsx';
import { useProfile } from './modelChoice.ts';
import { useCatalog, type Harness } from './harness.tsx';
import { roomAgents } from './mentions.ts';
import { EngineSelect } from './WorkFields.tsx';
import { openHelp } from './Help.tsx';
import { UpdateSetting } from './Update.tsx';
import { AboutSource } from './Star.tsx';
import { ApprovalDevices } from './Approval.tsx';
import { AccountDetails } from './Account.tsx';
import { LanguageSettings } from './LanguageSettings.tsx';
import { ui, useLanguage } from './i18n.ts';
import { OfferSetting } from './Sketchbook.tsx';
import { SettingRow } from './SettingRow.tsx';
import { MachineSettings } from './MachineSettings.tsx';
import './settings.css';
import './push.css';

/** Lines to paste into a Codex or Claude Code session; the agentic-flow skill and MCP tools do the rest. */
const prompts = [
  { title: '웹 채팅에 답하기', text: 'Anthill에서 함께 보고 있는 보드의 요청을 확인하고 웹 채팅에 답해 줘.' },
  { title: '선택한 노드 논의', text: 'agentic-flow에서 내가 브라우저에서 고른 노드를 보고 같이 논의하자. 고칠 점은 제안으로 올려 줘.' },
  { title: '보드 실행', text: 'agentic-flow의 이 보드를 실행해 줘. 단계마다 받은 지시와 스킬대로 하고 결과를 제출해.' },
];

type Part = 'model' | 'link' | 'look' | 'update' | 'account';
const parts: { id: Part; label: string; icon: IconName }[] = [
  { id: 'look', label: '화면과 언어', icon: 'eye' }, { id: 'model', label: '모델', icon: 'spark' }, { id: 'link', label: '연결', icon: 'link' },
  { id: 'update', label: '업데이트', icon: 'download' }, { id: 'account', label: '계정', icon: 'person' },
];

/** Codex works with its own login. Whoever has OpenCodex can send it through there and choose from more models. */
function CodexGateway({ value, save, disabled }: { value: Gateway; save: (next: Gateway) => void; disabled: boolean }) {
  const { source } = useCatalog().harnesses.codex ?? {};
  return <SettingRow name={ui("Codex 연결")} hint={<>{value === 'cli' ? ui('Codex에 로그인한 계정으로 바로 연결합니다.') : ui('OpenCodex를 거쳐, 거기에 연결한 다른 회사의 모델도 씁니다.')} {ui('Claude와 Grok은 늘 각자의 CLI로 연결합니다.')}
    {value === 'opencodex' && source && source !== 'opencodex' && <span className="warning-text" role="status"> {ui("OpenCodex에서 모델 목록을 받지 못했습니다. 켜져 있지 않으면 Codex CLI로 답합니다.")}</span>}</>}>
    <div className="segmented" role="group" aria-label={ui("Codex 연결")}>
      {([['cli', 'Codex CLI'], ['opencodex', 'OpenCodex']] as const).map(([id, name]) =>
        <button type="button" key={id} aria-pressed={value === id} disabled={disabled} onClick={() => { if (id !== value) save(id); }}>{name}</button>)}
    </div>
  </SettingRow>;
}

function Prompt({ title, text }: { title: string; text: string }) {
  const [said, say] = useState('복사');
  return <SettingRow name={title} hint={<q>{text}</q>}>
    <button type="button" aria-label={ui('{0} 문장 복사', title)} onClick={() => void navigator.clipboard.writeText(text).then(() => say('복사됨'), () => say('직접 선택하세요'))}><span role="status">{ui(said)}</span></button>
  </SettingRow>;
}

type Props = { api: Api; human: boolean; owner?: boolean; lab?: boolean; localOnly?: boolean; account?: Account; signOut?: () => void };

export function SettingsDialog({ api, human, owner = false, account, signOut, lab, localOnly, close, first = 'look' }: Props & { close: () => void; first?: Part }) {
  useLanguage();
  const dialog = useRef<HTMLDialogElement>(null), tabs = useRef<(HTMLButtonElement | null)[]>([]), id = useId();
  const [part, setPart] = useState<Part>(first), [note, setNote] = useState(''), [machineBusy, lockMachine] = useState(false);
  const restricted = lab || localOnly;
  const { profile, save, failed, retry } = useProfile(api, !restricted);
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal(); tabs.current[parts.findIndex((item) => item.id === first)]?.focus({ preventScroll: true });
    return () => el.close();
  }, []);
  const put = (next: Parameters<typeof save>[0]) => { setNote(''); void save(next).catch((error: Error) => setNote(error.message)); };
  const go = (event: KeyboardEvent, index: number) => {
    if (machineBusy) return;
    const by = ({ ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 } as Record<string, number>)[event.key];
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? parts.length - 1 : by ? (index + by + parts.length) % parts.length : -1;
    if (next < 0) return;
    event.preventDefault(); setPart(parts[next].id); setNote(''); tabs.current[next]?.focus();
  };
  const look = <>
    <LanguageSettings api={api} human={!restricted && human && owner} />
    <section><h4>{ui('작업 중인 노드의 빛')}</h4><p>{ui('AI가 일하는 노드가 얼마나 빛날지 정합니다. 이 브라우저에만 저장합니다.')}</p><GlowSetting /></section>
    <AboutSource api={api} owner={!restricted && human && owner} />
  </>;
  const reading = failed ? <p className="setting-note field-error" role="alert">{ui(failed)} <button type="button" className="link-button" onClick={retry}>{ui("다시 불러오기")}</button></p>
    : !profile && <p className="setting-note muted" role="status">{ui("불러오는 중입니다.")}</p>;
  return <dialog ref={dialog} className="settings-dialog" aria-labelledby={restricted ? id : id + 'title ' + id} data-local={restricted || undefined} onCancel={(event) => { event.preventDefault(); if (!machineBusy) close(); }}
    onPointerDown={(event) => { if (!machineBusy && event.target === dialog.current) close(); }}>
    {!restricted && <div className="settings-nav"><h2 id={id + 'title'}>{ui("설정")}</h2>
      <div role="tablist" aria-label={ui("설정 항목")} aria-orientation="vertical">{parts.map((item, index) =>
        <button key={item.id} ref={(el) => { tabs.current[index] = el; }} type="button" role="tab" id={id + item.id} aria-controls={id + 'body'} aria-selected={part === item.id} tabIndex={part === item.id ? 0 : -1}
          disabled={machineBusy} onClick={() => { setPart(item.id); setNote(''); }} onKeyDown={(event) => go(event, index)}><Icon name={item.icon} />{ui(item.label)}</button>)}</div></div>}
    <div className="settings-main">
      <header><h3 id={id}>{lab ? ui('로컬 실험실') : localOnly ? ui('설정') : ui(parts.find((item) => item.id === part)!.label)}</h3>
        <button type="button" className="icon-button" aria-label={ui("설정 닫기")} disabled={machineBusy} onClick={close}><Icon name="close" /></button></header>
      {restricted ? <div className="settings-body">
        {look}
        {lab && <><p>{ui("가상 프로젝트만 사용합니다. 외부 호출과 실제 실행은 꺼져 있습니다.")}</p>
          <p>{ui("노드나 선을 선택한 뒤 AI 탭에서 전달 범위를 확인하세요.")}</p></>}
      </div>
      : <div className="settings-body" id={id + 'body'} role="tabpanel" aria-labelledby={id + part} key={part}>
        {!human && part !== 'look' && <p className="setting-note">{ui("이 창에서는 설정을 볼 수만 있습니다.")}</p>}
        {note && <p className="setting-note field-error" role="alert">{ui(note)}</p>}
        {part === 'model' && <>{reading}{profile && <>
          <SettingRow name={ui("내 모델")} hint={ui("모든 보드에서 답합니다. 한 보드만 다르게 쓰려면 AI 탭에서 바꿉니다.")}>
            <ModelMenu api={api} label={ui("내 모델")} value={profile.assistant} disabled={!human} manual={ui("열어 둔 대화에서 답변")} save={(assistant) => save({ assistant })} /></SettingRow>
          {profile.composer && <SettingRow name={ui("구성 모델")} hint={ui("실행 탭의 ‘AI 다듬기’와 ‘구성하기’를 맡습니다.")}>
            <ModelMenu api={api} label={ui("구성 모델")} value={profile.composer} disabled={!human} save={(composer) => save({ composer })} /></SettingRow>}
          {profile.imageEngine && <SettingRow name={ui("이미지 엔진")} hint={ui("단계에서 따로 고르지 않으면 이것으로 그립니다.")}>
            <fieldset disabled={!human}><EngineSelect api={api} label={ui("이미지 엔진")} value={profile.imageEngine} save={(imageEngine) => put({ imageEngine })} /></fieldset></SettingRow>}
          {profile.mentions && <section><h4>{ui("멘션 답변 모델")}</h4>
            <p>{ui("채팅과 주석에서 @로 불렀을 때 답합니다. 법률이나 의료처럼 중요한 답은 원문이나 전문가에게 다시 확인하세요.")}</p>
            {roomAgents.map((name) => { const agent = name.toLowerCase() as Harness; return <SettingRow key={name} name={'@' + name}>
              <ModelMenu api={api} label={ui('@{0} 답변 모델',name)} agent={agent} value={{ agent, ...profile.mentions![name] }} disabled={!human}
                save={({ model, effort }) => save({ mentions: { ...profile.mentions!, [name]: { model, effort } } })} /></SettingRow>; })}</section>}
        </>}</>}
        {part === 'link' && <>{reading}
          {profile?.gateway && <CodexGateway value={profile.gateway} disabled={!human} save={(gateway) => put({ gateway })} />}
          {human && <SettingRow name={ui("연결 점검")} hint={ui("Codex, Claude Code, Grok Build에 보드 도구와 스킬을 연결합니다.")}>
            <button type="button" disabled={machineBusy} onClick={() => { close(); openHelp('links'); }}>{ui("점검하기")}</button></SettingRow>}
          <OfferSetting api={api} owner={human && owner}/>
          <MachineSettings api={api} owner={owner} lock={lockMachine}/>
          <section><h4>{ui("대화에서 이 보드 쓰기")}</h4>
            <p>{ui("연결 점검에서 등록한 뒤, 새 대화에 문장을 그대로 붙여넣으세요.")}</p>
            {prompts.map((item) => <Prompt key={item.title} title={ui(item.title)} text={ui(item.text)} />)}</section>
        </>}
        {part === 'look' && look}
        {part === 'update' && (human ? <UpdateSetting api={api} /> : <p>{ui('업데이트는 이 Anthill의 주인이 관리합니다.')}</p>)}
        {part === 'account' && account && <AccountDetails account={account} signOut={signOut && (() => { close(); signOut(); })} />}
        {part === 'account' && owner && <ApprovalDevices flow={api.confirmations} />}
      </div>}
    </div>
  </dialog>;
}

export function SettingsMenu(props: Props) {
  useLanguage();
  const [open,setOpen]=useState(false),trigger=useRef<HTMLButtonElement>(null);
  return <>
    <button ref={trigger} type="button" className="icon-button" aria-label={ui('설정')} title={ui('설정')} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}><Icon name="sliders" /></button>
    {open && <SettingsDialog {...props} close={() => {
      setOpen(false);
      // Safari does not focus a button that was pressed, so there would be nothing to go back to. Another dialog that opens now takes over.
      requestAnimationFrame(() => { if (!document.querySelector('dialog[open]')) trigger.current?.focus({ preventScroll: true }); });
    }} />}
  </>;
}
