import { useSyncExternalStore } from 'react';
import { getAppLocale, ui } from './i18n.ts';
import { submarineSummary } from './submarineSide.ts';
import type { SubmarineSession, SubmarineView } from './submarineSession.ts';

// What the bar and the tab beside the board both show. The styles come with the bar.

/** A short name. Which build it is stands in the tooltip. */
export function scribeName({ model, instead }: NonNullable<SubmarineView['scribe']>) {
  if (!model) return instead ? ui('Apple 음성 인식(대체)') : ui('Apple 음성 인식');
  const size = /medium/i.test(model.name) ? ' Medium' : /nano/i.test(model.name) ? ' Nano' : '';
  const version = (/northpole/i.test(model.name) ? 'Northpole' + size : model.name) + ' v' + model.version;
  return instead ? ui('{0} · 이번 말은 Apple이 대신함', version) : version;
}

function listed(titles: string[]) {
  if (!titles.length) return ui('없음');
  const shown = titles.slice(0, 3).join(ui(', '));
  if (titles.length <= 3) return shown;
  return titles.length === 4 ? ui('{0} 외 1개', shown) : ui('{0} 외 {1}개', shown, (titles.length - 3).toLocaleString(getAppLocale()));
}
/** What it knows of the board, so that the user sees whether the right node is meant before saying "여기". */
export function Known({ map, sound }: { map: SubmarineView['map']; sound: SubmarineSession['sound'] }) {
  const { place } = useSyncExternalStore(sound.subscribe, sound.view, sound.view);
  if (!map) return null;
  return <p className="submarine-map">
    <span>{ui('이 보드 · 노드 {0} · 연결 {1}', map.nodes.toLocaleString(getAppLocale()), map.lines.toLocaleString(getAppLocale()))}</span>
    {place && <span className="submarine-place">
      <b>{ui(place.pointed ? '가리키는 노드 ‘{0}’' : '지금 대상 ‘{0}’', place.title)}</b>
      {' '}{ui('앞 {0} · 뒤 {1}', listed(place.before), listed(place.after))}
      {place.earlier && ui(' · 직전 대상 ‘{0}’', place.earlier)}
    </span>}
  </p>;
}

/** All of a card but its buttons: every step, the lines as they will be, the texts as they change, and what to look out for. */
export function ProposalDetails({ proposal, queued }: { proposal: NonNullable<SubmarineView['proposal']>; queued: number }) {
  return <>
    {proposal.steps && <><span>{ui(proposal.steps.length === 1 ? '{0} · 확정하면 1단계가 저장됩니다.' : '{0} · 확정하면 {1}단계가 함께 저장됩니다.', proposal.changes ?? '', proposal.steps.length.toLocaleString(getAppLocale()))}</span><ol className="submarine-steps">{proposal.steps.map((step, i) => <li key={i}>{submarineSummary(step, [step])}</li>)}</ol></>}
    {proposal.ways.length > 0 && <span className="submarine-ways">{ui('저장 뒤 연결')}{proposal.ways.map((way, i) => <b key={i}>{way}</b>)}{proposal.keeps && ui('다른 연결은 그대로입니다.')}</span>}
    <Warnings proposal={proposal} />{queued > 0 && <span>{queued === 1 ? ui('이어서 할 일 한 개') : ui('이어서 할 일 {0}개', queued.toLocaleString(getAppLocale()))}</span>}
  </>;
}
export function Warnings({ proposal }: { proposal: NonNullable<SubmarineView['proposal']> }) {
  return <>
    {proposal.texts?.map(({ name, lead, was, now, tail }, i) => <div className="submarine-text" key={i}><b>{name}</b><p>{lead}{was && <del>{was}</del>}{now && <ins>{now}</ins>}{tail}</p></div>)}
    {proposal.lines.map((line) => <span key={line}>{line}</span>)}
  </>;
}
