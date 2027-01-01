import { useCallback, useEffect, useState } from 'react';
import { STAR_REPOSITORY, type StarAnswer, type StarReply } from '@aflow/core';
import type { Api } from './api.ts';
import { Icon } from './icons.tsx';
import { SettingRow } from './SettingRow.tsx';
import { ui, useLanguage } from './i18n.ts';

const PAGE = 'https://github.com/' + STAR_REPOSITORY;

/** The one button that gives a star. Without a GitHub login on the Mac it turns into a way to the page. */
export function StarButtons({ intro, answer, finish, later }: { /** Said until there is an answer. */ intro: string; answer: (answer: StarAnswer) => Promise<StarReply>; finish?: () => void; later?: boolean }) {
  useLanguage();
  const [reply, setReply] = useState<StarReply>(), [undone, setUndone] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const send = async (what: StarAnswer) => {
    setBusy(true); setError('');
    try { return await answer(what); }
    catch (problem) { setError((problem as Error).message); }
    finally { setBusy(false); }
  };
  const leave = (what: 'later' | 'never') => void send(what).then((done) => { if (done) finish?.(); });
  const close = finish && <button type="button" onClick={finish}>{ui('닫기')}</button>;
  return <>
    {undone ? <p role="status">{ui('스타를 취소했습니다.')}</p>
      : reply?.starred ? <p role="status">{ui(reply.already ? '{0} 계정으로 이미 스타를 주셨습니다. 고맙습니다.' : '{0} 계정으로 스타를 줬습니다. 고맙습니다.', reply.account ?? '')}</p>
      : reply ? <p role="status">{ui('이 Mac의 GitHub 로그인을 쓸 수 없습니다. GitHub 페이지에서 눌러 주세요.')}</p>
      : <p>{intro}</p>}
    {error && <p className="field-error" role="alert">{ui(error)}</p>}
    <div className="star-buttons">
      {undone ? close
        : reply?.starred ? <>{!reply.already && <button type="button" disabled={busy} onClick={() => void send('undo').then((done) => { if (done) setUndone(true); })}>{ui('취소')}</button>}{close}</>
        : <>
          {later && <><button type="button" className="link-button" disabled={busy} onClick={() => leave('never')}>{ui('다시 묻지 않기')}</button>
            <button type="button" disabled={busy} onClick={() => leave('later')}>{ui('나중에')}</button></>}
          {reply ? <a className="button primary" href={PAGE} target="_blank" rel="noreferrer" onClick={() => { void send('opened'); finish?.(); }}>{ui('GitHub 열기')}</a>
            : <button type="button" className="primary" disabled={busy} onClick={() => void send('star').then(setReply)}>{ui('스타 주기')}</button>}
        </>}
    </div>
  </>;
}

/** A small card in the corner. completed: how many runs of this board have ended well, to look again when one more does. */
export function StarAsk({ api, completed, quiet }: { api: Api; completed: number; /** Something else has the person's attention. */ quiet: boolean }) {
  useLanguage();
  const [ask, setAsk] = useState(false), finish = useCallback(() => setAsk(false), []);
  useEffect(() => {
    let over = false;
    // The answer may have come from another window or from the settings, so the card is never shown again without asking the server.
    setAsk(false);
    // An older server does not know the question.
    if (!quiet) void api.star().then((state) => { if (!over) setAsk(state.ask); }, () => {});
    return () => { over = true; };
  }, [api, completed, quiet]);
  if (!ask || quiet) return null;
  return <aside className="star-ask" aria-label={ui('GitHub 스타')}>
    <StarButtons intro={ui('도움이 됐다면 GitHub 스타로 알려 주세요.')} answer={api.answerStar} finish={finish} later />
  </aside>;
}

/** Where the source is and under which license, for everybody who has the app open. */
export function AboutSource({ api, owner }: { api: Api; owner: boolean }) {
  useLanguage();
  const [starring, setStarring] = useState(false);
  return <section className="about-source"><h4>{ui('오픈소스')}</h4>
    <SettingRow name={ui('소스 코드')} hint={ui('Anthill은 AGPL-3.0 라이선스로 공개한 오픈소스입니다.')}>
      {owner && !starring && <button type="button" onClick={() => setStarring(true)}>{ui('스타 주기')}</button>}
      <a className="button" href={PAGE} target="_blank" rel="noreferrer">{ui('GitHub 열기')}<Icon name="link" /></a>
    </SettingRow>
    {starring && <StarNow api={api} />}
  </section>;
}
function StarNow({ api }: { api: Api }) {
  return <div className="star-now"><StarButtons intro={ui('이 Mac의 GitHub 로그인으로 스타를 줍니다.')} answer={api.answerStar} /></div>;
}
