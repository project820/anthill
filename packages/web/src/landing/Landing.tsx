/** @jsxRuntime automatic */
import {useRef,useState} from 'react';
import type {Account,Door} from '@aflow/core';
import {AppLanguage} from '../LanguageSettings.tsx';
import {ui,useLanguage} from '../i18n.ts';
import {SocketGlyph} from '../icons.tsx';
import {Flowing} from './Flowing.tsx';
import './landing.css';

/** The mark of the app: two nodes and the line between them. */
const Mark=()=><svg className="landing-mark" width="44" height="44" viewBox="0 0 22 22" aria-hidden="true">
  <rect x="1.5" y="3" width="8" height="6" rx="1.5" fill="currentColor"/><rect x="12.5" y="13" width="8" height="6" rx="1.5" fill="currentColor"/>
  <path d="M9.5 6 C 15 6, 7 16, 12.5 16" fill="none" stroke="currentColor" strokeWidth="1.6"/>
</svg>;
/** Google's own mark, in its own colors. */
const GoogleG=()=><svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
  <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/>
  <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/>
  <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/>
  <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/>
</svg>;
const Wait=()=><i className="landing-wait" aria-hidden="true"/>;

/** One press for whoever this device already knows. */
function Known({who,main,busy,off,enter}:{who:Account;main:boolean;busy:boolean;off:boolean;enter:()=>void}){
  return <button type="button" className={'landing-known'+(main?' primary':'')} disabled={off} aria-busy={busy||undefined} onClick={enter}>
    {busy?<Wait/>:<i className="landing-face" aria-hidden="true">{[...who.name.trim()][0]?.toUpperCase()??'·'}</i>}
    <span><b>{ui('{0} 계정으로 계속하기',who.name)}</b>{who.email&&who.email!==who.name&&<small>{who.email}</small>}</span>
  </button>;
}

/** The first screen: who comes in, and how. */
export function Landing({door,busy,error,enter,join}:{/** Missing while it is still being read. */door?:Door;busy?:'known'|'google';error?:string;enter:(way:'known'|'google')=>void;join?:(key:string)=>void}){
  useLanguage();
  const stage=useRef<HTMLDivElement>(null),gate=useRef<HTMLElement>(null),[asked,ask]=useState(false),[key,setKey]=useState('');
  const plug=<SocketGlyph fill="var(--landing-plug)" ink="var(--surface)"/>;
  return <div className="landing" ref={stage}>
    <Flowing stage={stage} door={gate}/>
    <main className="landing-door" ref={gate}>
      <i className="landing-plug is-in" aria-hidden="true">{plug}</i><i className="landing-plug is-out" aria-hidden="true">{plug}</i>
      <Mark/>
      <h1>{ui('Anthill에 로그인')}</h1>
      {!door?<p className="landing-loading" role="status"><span>{ui('불러오는 중입니다.')}</span></p>:<div className="landing-ways">
        {door.google&&<button type="button" className="landing-google" disabled={!!busy} aria-busy={busy==='google'||undefined} onClick={()=>enter('google')}>{busy==='google'?<Wait/>:<GoogleG/>}<span>{ui('Google로 계속하기')}</span></button>}
        {door.known&&<Known who={door.known} main={!door.google} busy={busy==='known'} off={!!busy} enter={()=>enter('known')}/>}
        {!door.google&&!door.known&&<p className="landing-none">{door.server.name ? ui('{0}에서 열면 바로 들어갑니다.',door.server.name) : ui('Anthill을 켠 컴퓨터에서 열면 바로 들어갑니다.')}</p>}
        {door.invited&&join&&(asked?<form className="landing-invite" onSubmit={e=>{e.preventDefault();if(key.trim())join(key.trim());}}>
          <input type="password" autoComplete="off" autoFocus aria-label={ui('초대 키')} placeholder={ui('받은 초대 키')} value={key} disabled={!!busy} onChange={e=>setKey(e.target.value)}/>
          <button type="submit" className="primary" disabled={!!busy||!key.trim()}>{ui('들어가기')}</button>
        </form>:<button type="button" className="link-button landing-invited" disabled={!!busy} onClick={()=>ask(true)}>{ui('초대를 받았어요')}</button>)}
      </div>}
      {error&&<p className="field-error" role="alert">{ui(error)}</p>}
      <AppLanguage disabled={!!busy}/>
    </main>
  </div>;
}
