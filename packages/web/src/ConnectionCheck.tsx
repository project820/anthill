/** @jsxRuntime automatic */
import {useCallback,useEffect,useState,type ReactNode} from 'react';
import type {AgentConnection,Connections} from '@aflow/core';
import {AgentMark} from './AgentMark.tsx';
import {useMachines} from './machines.tsx';
import {keeperOf} from './places.ts';
import {catalogChanged,type Api} from './api.ts';
import {getAppLocale,ui,useLanguage} from './i18n.ts';

type Host='codex'|'claude'|'grok';
type Tone='good'|'todo'|'off'|'unsure';
type Row={id:string;name:string;tone:Tone;state:string;can:string;next?:{say:string;command?:string}};

const setup={codex:{name:'Codex',install:'npm install -g @openai/codex@latest',login:'codex login'},
  // Its installer uses a folder that a new Mac's terminal does not look in.
  claude:{name:'Claude Code',install:'curl -fsSL https://claude.ai/install.sh | bash',login:'PATH="$HOME/.local/bin:$PATH" claude auth login'}};
const can={codex:'단계를 하고, AI 제안과 구성하기, 채팅과 주석의 @Codex 답변, 그림을 맡습니다.',claude:'단계를 하고, AI 제안과 구성하기, 채팅과 주석의 @Claude 답변을 맡습니다.',
  grok:'단계를 하고, AI 제안과 구성하기, 채팅과 주석의 @Grok 답변, 이미지와 영상을 맡습니다.',proxy:'없어도 됩니다. 다른 회사의 모델까지 Codex로 쓰고 싶을 때 켜고, 설정의 ‘{0}’에서 OpenCodex를 고르세요.'};
const count=(n?:number)=>n?' · '+ui('모델 {0}개',new Intl.NumberFormat(getAppLocale()).format(n)):'';

function agentRow(id:'codex'|'claude',c:AgentConnection,models?:number):Row{
  const {name,install,login}=setup[id],row={id,name,can:ui(can[id])};
  if(!c.installed)return {...row,tone:'off',state:ui('설치 필요'),next:{say:ui('터미널에 붙여넣어 설치하세요.'),command:install}};
  if(c.signedIn===false)return {...row,tone:'todo',state:ui('로그인 필요'),next:{say:ui('터미널에 붙여넣으면 브라우저에서 로그인합니다.'),command:login}};
  if(c.signedIn===null)return {...row,tone:'unsure',state:ui('로그인 확인 못 함'),next:{say:ui('터미널에서 로그인 상태를 확인하세요.'),command:login}};
  return {...row,tone:'good',state:ui('사용 가능')+count(models)};
}
export function connectionRows(c:Connections):Row[]{
  return [agentRow('codex',c.codex,c.models?.codex),agentRow('claude',c.claude,c.models?.claude),
    {id:'grok',name:'Grok',can:ui(can.grok),...(c.grok.ready?{tone:'good' as const,state:ui('사용 가능')+count(c.models?.grok)}:c.grok.installed?{tone:'todo' as const,state:ui('로그인 필요'),next:{say:ui('터미널에 붙여넣으면 브라우저에서 로그인합니다.'),command:'grok login'}}:
      {tone:'off' as const,state:ui('설치 필요'),next:{say:ui('Grok에게 글이나 그림, 영상을 맡기려면 설치하세요.'),command:'curl -fsSL https://x.ai/cli/install.sh | bash'}})},
    {id:'proxy',name:'OpenCodex',can:ui(can.proxy,ui('Codex 연결')),...(c.proxy.ready?{tone:'good' as const,state:ui(c.proxy.chosen===false?'켜져 있음 · 쓰지 않음':'사용 중')+count(c.proxy.models)}:
      {tone:'off' as const,state:ui('꺼져 있거나 없음'),next:{say:c.proxy.address&&!/^http:\/\/(?:127\.0\.0\.1|localhost):10100$/.test(c.proxy.address)?ui('이 Anthill은 {0} 에서 OpenCodex를 찾습니다. 그 주소에서 켜고 모델을 연결하세요.',c.proxy.address):ui('설치한 뒤 켜고, {0} 에서 모델을 연결하세요.','http://localhost:10100'),command:'npm install -g @bitkyc08/opencodex && ocx start'}})}];
}
/** Whether a conversation in the program can open this board. */
export function reachText(c:AgentConnection|Connections['grok'],locked=false,program='Codex'):{tone:Tone;text:string;add?:boolean;/** Needs a key, which is typed in a terminal. */byHand?:boolean;/** Taken off first, then added anew. */remove?:boolean}{
  if(c.skill){
    const tools=c.tools==='ready'?ui('MCP 연결됨'):c.tools==='none'?ui('MCP 없음'):undefined;
    const skill=ui(({ready:'스킬 연결됨',none:'스킬 없음',old:'스킬 업데이트 필요',other:'직접 만든 스킬을 사용합니다.'})[c.skill]);
    const status=reachText({...c,skill:undefined},locked,program);
    const text=(c.installed&&tools||status.text)+' · '+skill;
    if(c.skill==='other')return {...status,tone:status.tone==='good'?'unsure':status.tone,text};
    if(c.installed&&c.tools==='ready'&&c.skill!=='ready')return {tone:'todo',text,add:!locked};
    return {...status,text};
  }
  if(!c.installed)return {tone:'off',text:ui('설치한 뒤 등록할 수 있습니다.')};
  switch(c.tools){
    case 'ready':return {tone:'good',text:ui('등록됨. 새 대화에서 바로 쓸 수 있습니다.')};
    case 'none':return locked?{tone:'todo',text:ui('아직 등록하지 않았습니다. 공유를 켠 뒤에는 초대 키가 필요합니다.'),byHand:true}:{tone:'todo',text:ui('아직 등록하지 않았습니다.'),add:true};
    case 'key':return {tone:'todo',text:ui('등록했지만 초대 키가 없어 보드를 열지 못합니다.'),byHand:true};
    case 'stale':return {tone:'todo',text:ui('공유할 때 쓰던 초대 키로 등록되어 있어 보드를 열지 못합니다.'),remove:true};
    case 'off':return {tone:'todo',text:ui('등록했지만 꺼져 있습니다. {0} 설정에서 agentic-flow를 켜 주세요.',program)};
    case 'elsewhere':return {tone:'todo',text:ui('다른 주소의 Anthill에 등록되어 있습니다. 대화에서 고친 내용은 그쪽 보드에 들어갑니다.')};
    case 'other':return {tone:'unsure',text:ui('직접 넣은 MCP 설정을 사용합니다.')};
    default:return {tone:'unsure',text:ui('등록 상태를 확인하지 못했습니다.')};
  }
}

export function Command({text,label}:{text:string;label?:string}){
  useLanguage();
  const [note,setNote]=useState('복사');
  return <span className="setup-command"><code>{text}</code><button type="button" aria-label={ui('{0} 복사',label??text)} onClick={()=>void navigator.clipboard.writeText(text).then(()=>setNote('복사됨'),()=>setNote('직접 선택하세요'))}>{ui(note)}</button></span>;
}
const Status=({tone,children}:{tone:Tone;children:ReactNode})=><span className="setup-state" data-tone={tone}>{children}</span>;

/** Asks the programs on this computer what they are ready for. */
export function ConnectionCheck({api}:{api:Pick<Api,'connections'|'connectTools'>}){
  useLanguage();
  const {reply}=useMachines(),server=keeperOf(reply);
  const local=reply?.machines.find(machine=>machine.id===reply.here);
  const [found,setFound]=useState<Connections>(),[busy,setBusy]=useState<string>(),[error,setError]=useState('');
  const look=useCallback(async(again:boolean)=>{
    setBusy('look');setError('');
    try{setFound(await api.connections(again));if(again)catalogChanged();}catch(e){setError((e as Error).message);}
    finally{setBusy(undefined);}
  },[api]);
  useEffect(()=>{void look(false);},[look]);
  async function add(agent:Host){
    setBusy(agent);setError('');
    try{setFound(await api.connectTools(agent));catalogChanged();}catch(e){setError((e as Error).message);}
    finally{setBusy(undefined);}
  }
  return <div className="setup" aria-busy={!!busy}>
    <div className="setup-top"><p>{ui('프로그램을 확인하고 등록하는 곳은 {0}입니다.',server?.machine.name??ui('보드를 보관하는 컴퓨터'))}</p>
      <button type="button" disabled={!!busy} onClick={()=>void look(true)}>{ui(busy==='look'?'확인하는 중':'다시 확인')}</button></div>
    {error&&<p className="field-error" role="alert">{ui(error)}</p>}
    {!found&&!error&&<p className="muted" role="status">{ui('프로그램의 상태를 확인하고 있습니다.')}</p>}
    {found&&<>
      <ul className="setup-list">{connectionRows(found).map(row=><li key={row.id}>
        <header><h4>{row.name}</h4><Status tone={row.tone}>{row.state}</Status></header>
        <p>{row.can}</p>
        {row.next&&<div className="setup-next"><p>{row.next.say}</p>{row.next.command&&<Command text={row.next.command}/>}</div>}
      </li>)}</ul>
      <ConversationTools found={found} busy={busy} add={add} server={server?.machine.name}
        other={server&&!server.here?(local?.name??ui('다른 Mac')):undefined}/>
    </>}
  </div>;
}

export function ConversationTools({found,busy,add,server,other}:{found:Connections;busy?:string;add:(agent:Host)=>void;server?:string;other?:string}){
  return <section className="setup-tools"><h3>{ui('대화에서 이 보드 쓰기')}</h3>
    <p>{ui('등록하면 {0}에 보드 도구와 스킬이 함께 연결됩니다.',server??ui('보드를 보관하는 컴퓨터'))}</p>
    <ul>{(['codex','claude','grok'] as const).map(id=>{
      const name=id==='grok'?'Grok Build':setup[id].name;
      const host=found[id],r=reachText(host,!!found.byHand,name),line=found.byHand?.[id];
      const manual=found.byHand&&host.installed&&host.tools==='ready'&&(host.skill==='old'||host.skill==='none');
      return <li key={id}>
        <div><h4 aria-label={name}><AgentMark agent={id}/>{id==='grok'?' Build':id==='claude'?' Code':''}</h4><Status tone={r.tone}>{r.text}</Status>
          {r.remove&&<div className="setup-next"><p>{ui('터미널에서 등록을 지우고 ‘{0}’을 누르면 ‘{1}’가 나옵니다.',ui('다시 확인'),ui('등록하기'))}</p><Command text={id+' mcp remove '+(id==='codex'?'':'--scope user ')+'agentic-flow'}/></div>}
          {manual&&<Command text={'anthill setup --host '+id}/>}
          {r.byHand&&line&&<div className="setup-next"><p>{ui('채팅 탭의 ‘{0}’에서 키를 발급하고, 아래 명령의 ‘{1}’를 그 키로 바꿔 터미널에서 실행하세요.',ui('편집 권한 관리'),'YOUR_KEY')}</p><Command text={line}/></div>}
        </div>
        {r.add&&<button type="button" className="primary" aria-label={name+' · '+ui('등록하기')} disabled={!!busy} onClick={()=>add(id)}>{ui(busy===id?'등록하는 중':'등록하기')}</button>}
      </li>;
    })}</ul>
    {other&&<><p>{ui('{0}에도 연결하려면 그 Mac의 터미널에 붙여넣으세요.',other)}</p><Command text="anthill setup"/></>}
  </section>;
}
