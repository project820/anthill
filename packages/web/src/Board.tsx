/// <reference types="vite/client" />
import { ui, useLanguage } from './i18n.ts';
import { useEffect, useRef, useState } from 'react';
import type { Follower } from '@aflow/core';
import type { Participant } from './realtime.ts';
import { company, programName } from './Sketchbook.tsx';
import './board.css';
import { canvasNumber } from './diagram.ts';

export function Board({flowId, people, followers, focus, locked, shared}: {
  locked?:boolean; shared?:boolean; flowId: string; people: Participant[]; followers: Follower[]; focus:(id:string)=>void;
}) {
  useLanguage();
  const [open,setOpen] = useState(false);
  const [note,setNote] = useState('');
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const {rows,rest} = company(people,followers);
  const peers = rest.filter(p=>p.observer||(!locked&&/^(Codex|Claude|Agent)#[a-f0-9]{8}$/.test(p.actor)));
  const count = rows.length+(locked?peers.length:0);
  const pointed = (line?:Participant) => !!line?.selection.length && <button onClick={()=>{focus(line.selection[0]);setOpen(false);}}>{ui('가리킨 곳 보기')}</button>;
  const prompt = locked ? ui('Anthill 보드 {0}를 board_sync로 읽어 줘. 편집할 때는 최신 base_rev와 flow_id를 지정해 줘.', flowId) : ui('Anthill 보드 {0}를 함께 보자. follow: true를 넣은 board_sync로 시작하고, 이후 단순 추가는 node_add, 수정은 quick_edit 한 번으로 처리해 줘. 연동 단계만 만들 때는 외부 조회 없이 편집만 해 줘.', flowId);
  useEffect(()=>{
    if(!open) return;
    const outside = (e:PointerEvent) => {if (!root.current?.contains(e.target as Node)) setOpen(false);};
    window.addEventListener('pointerdown',outside);
    return ()=>window.removeEventListener('pointerdown',outside);
  },[open]);
  return <div ref={root} className="board-control" onKeyDown={e=>{
    if(e.key==='Escape'){setOpen(false);button.current?.focus();}
  }}>
    <button ref={button} type="button" aria-expanded={open} onClick={()=>{setOpen(!open);setNote('');}}>
      {count ? ui('함께 보기 · {0}',canvasNumber(count)) : ui('함께 보기')}
    </button>
    {open && <section className="board-pop" aria-label={ui('에이전트와 함께 보기')}>
      {import.meta.env?.MODE==='lab'?<p>{ui('가상 프로젝트에서는 외부 모델을 호출하지 않습니다.')}</p>:<>
      <h3>{ui('에이전트와 함께 보기')}</h3>
      {locked && shared && <p>{ui('MCP에 이 보드의 초대 키를 AFLOW_EDITOR_TOKEN으로 지정하세요. 키를 대화에 붙여 넣지 마세요.')}</p>}
      {rows.map(({talk,program,line})=><div key={talk} className="board-peer">
        <strong>{programName[program]}</strong><span>{ui('함께 보기')}</span>{pointed(line)}
      </div>)}
      {peers.map(p=><div key={p.actor} className="board-peer">
        <strong>{p.label}</strong><span>{ui('연결됨')}</span>{pointed(p)}
      </div>)}
      {!count && <p>{ui('열어 둔 Codex, Claude Code, Grok 대화에 아래 문장을 한 번 보내세요.')}</p>}
      <p className="board-request">{prompt}</p>
      <button type="button" onClick={async()=>{
        try {await navigator.clipboard.writeText(prompt);setNote('연결 문장을 복사했습니다.');}
        catch {setNote('위 문장을 선택해 직접 복사하세요.');}
      }}>{ui('연결 문장 복사')}</button>
      <span role="status">{ui(note)}</span>
      <p>{ui(locked?'연결 중에는 선택과 편집이 전달됩니다. 대화가 쉬는 동안에는 다음 요청 때 변경분을 읽습니다.':'연결이나 단계를 바꾸면 대화가 먼저 말을 꺼냅니다.')}</p></>}
    </section>}
  </div>;
}
