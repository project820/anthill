import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { speechLanguage, tr } from '@aflow/core';
import { getAppLocale, getSpeechLocale, ui } from './i18n.ts';
import { Icon } from './icons.tsx';
import { cardButton, cardPress, type Card } from './submarineCard.ts';
import type { SubmarineSession, SubmarineView } from './submarineSession.ts';
import { Known, ProposalDetails, Warnings, scribeName } from './SubmarineParts.tsx';
import { DIALOGUE_SCOPE, dialogueTitle, lunaLabel, lunaScope, talkScope } from './submarineLuna.ts';
import { submarineSummary } from './submarineSide.ts';
import { placeOptionLabel } from './submarinePlace.ts';
import './submarineBar.css';

export interface SubmarineActions {
  send: (text: string) => void; listen: () => void; mute: (quiet: boolean) => void; choose: (id: string) => void; resume: () => void; /** The user agrees to what is sent, or takes it back. */ luna: (agreed: boolean, model?: string) => void;
  withdrawSaid: (id: string) => void; forgetNote: (id: string) => void; askAgain: () => void;
  confirm: (card: Card) => void; cancel: (card: Card) => void; /** Pressed for a card that has just changed. */ again: () => void; stop: () => void; undo: () => void; leave: () => void; takeOver: () => void;
}

const examples = ['이거 이름을 예약금 확인으로 바꿔 줘', '이거 뒤에 제작 일정 잡기 추가해 줘', '이 다음엔 뭐가 있어?'];
/** With Luna: words that only make sense after one another. */
const talks = ['지금 흐름에서 어떤 단계가 빠졌어?', '그럼 두 번째를 넣자', '왜 그렇게 했지?'];
const mics = { on: '듣는 중', muted: '음소거 상태', starting: '마이크 여는 중', off: '마이크 꺼짐' } as const;

/** The entry in the header. It says why when this board cannot be worked on. */
export function SubmarineEntry({ on, busy, reason, open }: { on: boolean; busy: boolean; reason?: string; open: () => void }) {
  return <button type="button" className="submarine-entry" aria-pressed={on} disabled={busy || !!reason && !on} onClick={open}
    title={reason ?? (on ? ui('서브마린 끄기') : ui('켜면 계속 듣습니다. 말하는 동안 바로 짚고 그려 보이며, 저장하기 전에 먼저 보여 줍니다.'))}>
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 2l5 12 1.800-5.200L14 7z" fill="currentColor" /></svg>
    {ui('서브마린')}
  </button>;
}

/** The state of the microphone and the words as they are recognised. They change many times a second, so only this is drawn anew. brief: on one line, beside the tab with the whole talk. */
function Hearing({ view, sound, brief }: { view: SubmarineView; sound: SubmarineSession['sound']; brief?: boolean }) {
  const { level, text, guess, speaking, settling } = useSyncExternalStore(sound.subscribe, sound.view, sound.view);
  const { mic, proposal, talk } = view;
  const saved = '저장했습니다. ';
  const say = speaking && (guess || !text) ? guess || ui('듣고 있습니다.') : talk?.answer ? talk.answer :
    proposal && view.say === proposal.summary ? talk ?
      ui('‘{0}’라고 말하면 저장합니다. 고칠 것도 바로 말하면 됩니다.', tr(speechLanguage(getSpeechLocale()), '저장해')) :
      ui('이대로 저장할까요? 고칠 것은 바로 말하면 됩니다.') :
      view.tone === 'done' && view.say.startsWith(saved) ? ui('저장했습니다.') + ' ' + submarineSummary(view.say.slice(saved.length)) : view.say;
  return <>
    <span className="submarine-mic" data-mic={mic} data-speaking={speaking || undefined}>
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.500" strokeLinecap="round" aria-hidden="true">
        <path d="M8 2.200a2 2 0 0 1 2 2v3.300a2 2 0 0 1-4 0V4.200a2 2 0 0 1 2-2zM3.800 7.500a4.200 4.200 0 0 0 8.400 0M8 11.700v2.100" />{(mic === 'muted' || mic === 'off') && <path d="M2.500 2.500l11 11" />}
      </svg>
      {speaking ? settling ? ui('정리하는 중') : ui('말하는 중') : ui(mics[mic])}
      {mic === 'on' && <span className="submarine-level" aria-hidden="true"><i style={{ transform: 'scaleX(' + level + ')' }} /></span>}
    </span>
    <div className="submarine-words">
      {text && (!brief || speaking) && <p className="submarine-caption" data-open={speaking || undefined}>{ui('“{0}”', text + (speaking && !settling ? '…' : ''))}</p>}
      {!(brief && speaking && text) && <p title={brief ? say : undefined} role={view.tone === 'error' ? 'alert' : 'status'} data-tone={speaking ? undefined : view.tone}>{say}</p>}
    </div>
  </>;
}

const noteKinds: Readonly<Record<string, string>> = { goal: '목표', constraint: '제약', decision: '내린 결정', question: '열린 질문' };
type Dialogue = NonNullable<SubmarineView['dialogue']>;
type TalkActions = Pick<SubmarineActions, 'luna' | 'withdrawSaid' | 'forgetNote' | 'askAgain'>;

function DialogueDetails({ dialogue, act }: { dialogue: Dialogue; act: TalkActions }) {
  const { pending, notes, canRetry, count, facts, assumptions } = dialogue;
  const pendingLabel = canRetry ? (count ? ui('대화의 말') : ui('취소한 말')) : ui('답을 기다리는 말');
  return <>
    {pending.length > 0 && <ul className="submarine-dialogue-items" aria-label={pendingLabel}>
      {pending.map(({ id, text }) => <li key={id}><p>{text}</p>
        <button type="button" aria-label={ui('이 말은 빼기: {0}', text)} onClick={() => act.withdrawSaid(id)}>{ui('이 말은 빼기')}</button></li>)}
    </ul>}
    {assumptions.length > 0 && <div className="submarine-dialogue-answer">
      <strong>{ui('가정')}</strong><ul>{assumptions.map((text, i) => <li key={i}>{text}</li>)}</ul>
    </div>}
    {facts.length > 0 && <div className="submarine-dialogue-answer">
      <strong>{ui('보드 확인')}</strong><ul>{facts.map((text, i) => <li key={i}>{text}</li>)}</ul>
    </div>}
    {notes.length > 0 && <details className="submarine-memory">
      <summary>{ui('기억한 내용')}</summary>
      <ul className="submarine-dialogue-items">
        {notes.map(({ id, kind, text }) => <li key={id}><p><b>{ui(Object.hasOwn(noteKinds, kind) ? noteKinds[kind] : '메모')}</b>{text}</p>
          <button type="button" aria-label={ui('지우기: {0}', text)} onClick={() => act.forgetNote(id)}>{ui('지우기')}</button></li>)}
      </ul>
    </details>}
  </>;
}

/** The talk with Luna. Consent belongs to the model shown by this rendering. */
function Luna({ luna, dialogue, act }: { luna: NonNullable<SubmarineView['luna']>; dialogue?: Dialogue; act: TalkActions }) {
  const [reading, setReading] = useState(false), [open, setOpen] = useState(false);
  const { on, thinking, failed, lines } = luna, list = useRef<HTMLOListElement>(null);
  const title = useRef<HTMLElement>(null), opener = useRef<HTMLButtonElement>(null), read = useRef(false);
  const heading = useId();
  const model = dialogue?.model;
  useEffect(() => { list.current?.scrollTo({ top: list.current.scrollHeight }); }, [open, lines.length, thinking]);
  useEffect(() => {
    if (reading) title.current?.focus();
    else if (read.current) opener.current?.focus();
    read.current = reading;
  }, [reading]);
  const agree = () => {
    setReading(false);
    setOpen(false);
    if (model === undefined) act.luna(true);
    else act.luna(true, model);
  };
  if (!on) return reading ? <section className="submarine-consent" aria-labelledby={heading}>
    <strong id={heading} tabIndex={-1} ref={title}>{model === undefined ? ui('Luna 대화를 켤까요?') : dialogueTitle(model)}</strong>
    {model === undefined ? <dl>{lunaScope().map(([name, what], i) => <div key={i}><dt>{name}</dt><dd>{what}</dd></div>)}</dl> :
      <div className="submarine-consent-copy" tabIndex={0}>
        <p>{ui(DIALOGUE_SCOPE.intro)}</p>
        <ul>{DIALOGUE_SCOPE.items.map((item) => <li key={item}>{ui(item)}</li>)}</ul>
        <p>{DIALOGUE_SCOPE.boundary.map((line, i) => <span key={line}>{i > 0 && <br />}{ui(line)}</span>)}</p>
        <p>{DIALOGUE_SCOPE.leave.map((line, i) => <span key={line}>{i > 0 && <br />}{ui(line)}</span>)}</p>
      </div>}
    <div className="submarine-consent-actions">
      <button type="button" onClick={() => { act.luna(false); setReading(false); }}>{model === undefined ? ui('켜지 않기') : ui(DIALOGUE_SCOPE.close)}</button>
      <button type="button" className="primary" onClick={agree}>{model === undefined ? ui('동의하고 켜기') : ui(DIALOGUE_SCOPE.open)}</button>
    </div>
  </section> : <div className="submarine-luna">
    <button ref={opener} type="button" className="submarine-luna-open" onClick={() => setReading(true)}>{ui('Luna 대화 켜기')}</button>
    <span>{dialogue ? ui('이어지는 상의는 Luna 대화를 켜야 합니다.') : ui('앞에서 한 말까지 이어서 이해합니다. 켜기 전에 보내는 내용을 보여 드립니다.')}</span>
  </div>;
  let progress = lunaLabel(luna.by, model);
  if (thinking) {
    progress = dialogue && dialogue.count > 0 ?
      ui(dialogue.count === 1 ? '말 {0}개에 답하고 있습니다.' : '말 {0}개에 함께 답하고 있습니다.', dialogue.count.toLocaleString(getAppLocale())) :
      ui('생각하는 중입니다. 이어서 말하거나 Space로 멈출 수 있습니다.');
  } else if (failed) {
    progress = dialogue ? ui('하신 말은 남아 있습니다. 이어서 말하면 함께 답합니다.') : ui('마지막 말에는 쓸 수 있는 답을 얻지 못했습니다.');
  } else if (dialogue?.canRetry) {
    progress = ui('답을 멈췄습니다. 취소한 말은 보내지 않습니다.');
  } else if (dialogue && dialogue.count > 0) {
    progress = dialogue.count === 1 ? ui('답을 기다리는 말 한 개') : ui('답을 기다리는 말 {0}개', dialogue.count.toLocaleString(getAppLocale()));
  }
  return <>
    {open && <ol className="submarine-talk" ref={list} tabIndex={0} aria-label={ui('Luna와 나눈 대화')}>{lines.length ? lines.map(({ role, text }, i) => <li key={i} data-role={role}><b>{role === 'user' ? ui('나') : ui('서브마린')}</b><p>{text}</p></li>) : <li>{ui('아직 나눈 대화가 없습니다.')}</li>}</ol>}
    <div className="submarine-luna" data-on data-thinking={thinking || undefined}>
      <strong>{ui('Luna 대화')}</strong>
      <span role={failed ? 'alert' : dialogue ? 'status' : undefined} data-tone={failed ? 'error' : undefined}>{progress}</span>
      {dialogue?.canRetry && !thinking && <button type="button" onClick={act.askAgain}>{ui('다시 묻기')}</button>}
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? ui('대화 접기') : lines.length ? ui('대화 보기 {0}', lines.length.toLocaleString(getAppLocale())) : ui('대화 보기')}</button>
      <button type="button" onClick={() => act.luna(false)}>{ui('Luna 끄기')}</button>
    </div>
    {dialogue && <DialogueDetails dialogue={dialogue} act={act} />}
  </>;
}

/** Asked once in a browser, before anything is opened: neither the microphone nor the board to the model. */
function Consent({ talk, act }: { talk: NonNullable<SubmarineView['asking']>; act: Pick<SubmarineActions, 'luna' | 'leave'> }) {
  const heading = useId(), title = useRef<HTMLElement>(null);
  useEffect(() => { title.current?.focus(); }, []);
  return <section className="submarine-consent" aria-labelledby={heading}>
    <strong id={heading} tabIndex={-1} ref={title}>{ui('서브마린과 말로 함께 고칠까요?')}</strong>
    <dl tabIndex={0}>{talkScope(talk).map(([name, what], i) => <div key={i}><dt>{name}</dt><dd>{what}</dd></div>)}</dl>
    <div className="submarine-consent-actions">
      <button type="button" onClick={act.leave}>{ui('켜지 않기')}</button>
      <button type="button" className="primary" onClick={() => act.luna(true, talk.model)}>{ui('동의하고 시작')}</button>
    </div>
  </section>;
}

/** aside: the tab with the whole talk and the whole card is in sight. */
export function SubmarineBar({ view, sound, act, aside = false, openAside }: { view: SubmarineView; sound: SubmarineSession['sound']; act: SubmarineActions; aside?: boolean; openAside?: () => void }) {
  const [text, setText] = useState('');
  const field = useRef<HTMLInputElement>(null), composing = useRef(false), hint = useId();
  const { phase, mic, proposal, speaking } = view;
  const summary = proposal && submarineSummary(proposal.summary, proposal.steps);
  /** A talk that goes on. It is read and typed in the tab beside the board, so the bar only keeps what is needed at a glance. */
  const brief = !!view.talk;
  const held = phase === 'working' || phase === 'saving' || phase === 'confirm';
  const [press] = useState(() => cardPress(() => performance.now()));
  const card: Card | undefined = phase === 'confirm' ? proposal && { turn: proposal.turn, id: proposal.id } : phase === 'pause' || phase === 'ask' ? { turn: view.turn } : undefined;
  useLayoutEffect(() => { press.show(card); }, [press, card?.turn, card?.id]);
  const forCard = (meant: (card: Card) => void) => card && cardButton(press, card, meant, act.again);
  // Text left from an answer to an earlier question must not be sent as the answer to this one.
  useEffect(() => { if (phase !== 'idle') setText(''); }, [phase]);
  const submit = () => {
    const said = text.trim();
    if (!said || held || composing.current) return;
    setText('');
    // From here Space stops the work, so it must not be going into the field.
    field.current?.blur();
    act.send(said);
  };
  if (view.asking) return <section className="submarine-bar" data-submarine-control aria-label={ui('서브마린')}><Consent talk={view.asking} act={act} /></section>;
  if (!view.on) return <section className="submarine-bar" data-submarine-control aria-label={ui('서브마린')}><div className="submarine-status">
    <p role="alert" data-tone={view.tone}>{view.say}</p>
    {view.elsewhere && <button type="button" onClick={act.takeOver}>{ui('이 창에서 쓰기')}</button>}
    <button type="button" className="icon-button" aria-label={ui('알림 닫기')} onClick={act.leave}><Icon name="close" /></button>
  </div></section>;
  return <section className="submarine-bar" data-submarine-control data-phase={phase} data-talk={brief ? aside ? 'aside' : 'alone' : undefined} aria-label={ui('서브마린')}>
    <div className="submarine-status">
      <Hearing view={view} sound={sound} brief={brief && aside} />
      {brief && !aside && <button type="button" onClick={openAside}>{ui('대화 열기')}</button>}
      {mic === 'off' && <button type="button" className="submarine-listen" onClick={act.listen}>{ui('다시 듣기')}</button>}
      {(mic === 'on' || mic === 'muted') && <button type="button" aria-pressed={mic === 'muted'} onClick={() => act.mute(mic === 'on')}>{mic === 'muted' ? ui('음소거 풀기') : ui('음소거')}</button>}
      {(mic !== 'off' || phase !== 'idle' || view.luna?.thinking) && <button type="button" className="submarine-stop" title={ui('마이크와 하던 일을 함께 멈춥니다')} onClick={act.stop}><i aria-hidden="true" />{ui('중지')}<kbd>{ui('Space')}</kbd></button>}
      <button type="button" className="icon-button" aria-label={ui('서브마린 끄기')} title={ui('서브마린 끄기')} onClick={act.leave}><Icon name="close" /></button>
    </div>
    {!brief && <Known map={view.map} sound={sound} />}
    {view.micNotice && <p className="submarine-notice" role="alert">{view.micNotice}</p>}
    {(phase === 'pause' || phase === 'ask') && <div className="submarine-choices" role="group" aria-label={ui('대상 고르기')}>
      {view.choices.map((option) => <button type="button" className="submarine-choice" key={option.id} onClick={() => act.choose(option.id)}>{placeOptionLabel(option)}</button>)}
      <span />
      {view.resumable && <button type="button" onClick={act.resume}>{ui('원래대로 계속')}</button>}
      <button type="button" {...forCard(act.cancel)}>{ui('취소')}</button>
    </div>}
    {phase === 'confirm' && proposal && <div className="submarine-proposal" data-faded={view.halted || !!view.shown?.draft || undefined}>
      <div>
        <strong title={brief ? summary : undefined}>{summary}</strong>
        {!brief ? <ProposalDetails proposal={proposal} queued={view.queued} /> : !aside && <Warnings proposal={proposal} />}</div>
      <button type="button" {...forCard(act.cancel)}>{ui('취소')}</button>
      <button type="button" className="primary" disabled={speaking || !!view.luna?.thinking} title={speaking ? ui('말을 마치면 누를 수 있습니다.') : view.luna?.thinking ? ui('답이 오면 누를 수 있습니다.') : undefined} {...forCard(act.confirm)}><Icon name="check" />{ui('확정하기')}</button>
    </div>}
    {view.shown?.draft && <p className="submarine-draft">{ui('임시 미리보기 · 아직 저장되지 않았습니다')}</p>}
    {view.scribe && !brief && <p className="submarine-scribe" title={view.scribe.model?.name}>{ui('문장 확정 · {0} · 이 Mac 안에서 처리', scribeName(view.scribe))}</p>}
    {view.talk && <p className="submarine-scribe submarine-to">{ui('{0} · {1}에 보냄', view.talk.name, view.talk.vendor)}</p>}
    {!view.talk && view.luna && <Luna key={view.dialogue ? 'dialogue:' + view.dialogue.model : 'context'} luna={view.luna} dialogue={view.dialogue} act={act} />}
    {!view.talk && <form className="submarine-say" onSubmit={(event) => { event.preventDefault(); submit(); }}>
      <div className="submarine-field">
        <input ref={field} value={text} maxLength={300} autoComplete="off" aria-label={ui('글로 시키기')} aria-describedby={hint} disabled={held}
          onCompositionStart={() => { composing.current = true; }}
          onCompositionEnd={() => { composing.current = false; }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && (composing.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)) event.preventDefault();
          }}
          onChange={(event) => setText(event.target.value)} />
        <span id={hint} data-filled={!!text || undefined}>{phase === 'confirm' ? ui('말로 고치거나 다른 노드에 동그라미를 그리세요.') : held ? ui('마우스로 가리키거나 말해서 고칠 수 있습니다.') : phase === 'idle' ? ui('글로 써도 됩니다') : ui('노드 이름을 쓰거나 가리키세요.')}</span>
      </div>
      <button type="submit" disabled={!text.trim() || held}>{ui('보내기')}</button>
      {view.canUndo && phase === 'idle' && <button type="button" disabled={speaking} onClick={act.undo}>{ui('방금 것 되돌리기')}</button>}
    </form>}
    {phase === 'idle' && !view.talk && (view.luna?.on ? !view.luna.lines.length && !view.luna.thinking : view.fresh) && <p className="submarine-examples">{(view.luna?.on ? talks : examples).map((source) => {
      const example = ui(source);
      return <button type="button" className="link-button" key={source} onClick={() => { setText(example); field.current?.focus(); }}>{example}</button>;
    })}</p>}
  </section>;
}
