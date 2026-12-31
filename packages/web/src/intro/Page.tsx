/** @jsxRuntime automatic */
import {useLayoutEffect,type ReactNode} from 'react';
import release from '../../package.json' with {type:'json'};
import {appLocales,isAppLocale,languageNames,localeTag,type AppLocale} from '@aflow/core';
import {setAppLocale,ui,useLanguage} from '../i18n.ts';
// Each language has its own pictures of the app.
const submarine=(locale:AppLocale)=>new URL(`./${locale}/submarine.webp`,import.meta.url).href;
const run=(locale:AppLocale)=>new URL(`./${locale}/run.webp`,import.meta.url).href;

const pageTitle='Anthill {0} 소개';
const description='말하면서 그리고, 그린 대로 실행하는 화이트보드. 내 Mac에서 돌고 Codex, Claude Code, Grok이 함께 일합니다.';
export const demoRequest='재고 확인 다음에 예약금 확인을 넣어 줘';
export const demoPreview='서브마린이 재고 확인과 제작 일정 잡기 사이에 예약금 확인을 끼워 넣은 미리보기. 은색 커서가 새 노드를 가리키고, 아래 막대에 취소와 확정 단추가 있다.';
const runPreview='서점의 특징과 소개 글 쓰기가 끝나고, {0} 노드가 내 답을 기다리는 실행 화면';

const ways=[
  ['말하기','{0}라고 하면 자리를 찾아 끼워 넣고 뒤의 노드를 밀어 정렬합니다. 답하는 중에 말을 이어도 됩니다.',demoRequest],
  ['가리키기','마우스가 매직 원드로 바뀝니다. 노드에 동그라미를 치거나 흔들면서 {0}라고 하면 그 노드로 옮겨 갑니다.','거기 말고 여기'],
  ['저장하기','고친 모습을 먼저 보여 줍니다. {0}라고 말하거나 확정 단추를 누르면 저장합니다.','저장해'],
  ['되돌리기','{0}라고 하면 방금 저장한 것을 되돌립니다.','되돌려 줘'],
  ['멈추기','{0}를 누르면 하던 일과 마이크를 함께 멈춥니다. {1}라고 말하면 하던 일만 멈추고 계속 듣습니다.','Space','멈춰'],
] as const;

const uses=[
  ['그리기','{0}과 {1}로 노드를 잇습니다. 긴 글을 붙여넣으면 묶음과 노드로 나눕니다.','Tab','Enter'],
  ['구성하기','원하는 결과를 한 줄로 적으면 AI가 단계와 담당을 제안합니다. 읽어 보고 보드에 넣습니다.'],
  ['승인하기','컴퓨터 명령은 주인이 명령줄을 보고 본인 확인을 거쳐 승인해야 실행됩니다.'],
  ['결과 받기','글, 표, 발표 자료, 웹 화면, 이미지, 카드, 영상을 만듭니다. 종류에 따라 워드, 엑셀, PPT, PDF 등으로 저장합니다.'],
  ['대화에서 고치기','Codex, Claude Code, Grok 대화에서도 같은 보드를 읽고 고칩니다.'],
] as const;

const privacy=[
  ['목소리','이 Mac 안에서 글로 바꿉니다. 소리는 밖으로 보내지 않습니다.'],
  ['보드에 적힌 글, 연결, 배치와 가리킨 곳, 서브마린과 오른쪽 AI에 한 최근 대화','처음 켤 때 동의하면 Anthropic의 Claude Sonnet 5.6으로 보냅니다. 이 Mac의 Claude Code에 로그인한 계정을 씁니다.'],
  ['서브마린과 나눈 말과 답','오른쪽 AI 탭에 남습니다. 그 뒤 오른쪽 AI에 물으면 최근 대화로 그 AI의 모델에도 갑니다.'],
  ['접어 둔 그룹의 내용','서브마린은 보내지 않습니다. 오른쪽 AI에 직접 물을 때는 접은 내용도 함께 갑니다.'],
] as const;

const submarineFeatures=[
  ['서브마린이 정식으로 들어왔습니다.','말과 매직 원드로 노드를 넣고, 잇고, 고치고, 지우고, 정리합니다.'],
  ['보드를 읽고 답합니다.','노드 60개, 선 100개까지 제목과 본문과 연결을 읽고, 앞에서 한 말을 이어서 이해합니다. 더 큰 보드는 가리킨 노드와 이야기하던 노드부터 읽습니다.'],
  ['한 번 누르면 듣기 시작합니다.','동의는 브라우저마다 처음 한 번 묻고, 보내는 내용이나 모델이 바뀌면 다시 묻습니다.'],
  ['소음은 걸러 냅니다.','글자로 옮길 말이 없는 소리는 대화에 적지 않고 모델에도 보내지 않습니다.'],
  ['끼워 넣으면 흐름에 맞춰 정렬합니다.','정리 단추, 채팅 에이전트, 서브마린이 같은 배치 방식을 씁니다.'],
  ['접은 그룹은 가려집니다.','접기 전에 나눈 말도 서브마린에 다시 보내지 않습니다.'],
] as const;

const news=[
  ['대화가 그린 그림을 함께 보기','Codex, Claude Code, Grok과 이야기하다가 그림이 나으면 대화가 보드에 그려서 보여 줍니다. 보드를 고치면 대화가 그 뜻을 말하고 다음 일을 묻습니다.'],
  ['명령은 본인이 확인하고 실행하기','컴퓨터 명령을 승인할 때마다 Mac에서는 Touch ID로, 휴대폰에서는 패스키로 본인인지 확인합니다.'],
  ['단추 하나로 프로그램 연결하기','Codex, Claude Code, Grok Build에 보드 도구와 스킬을 함께 등록합니다. {0} → {1}에서 누릅니다.','설정','연결'],
] as const;

const notes=[
  '서브마린은 혼자 쓰는 보드에서만 켜집니다. 공유 중인 보드에서는 켤 수 없습니다.',
  '서브마린을 켠 동안 Codex나 Claude Code 대화는 그 보드를 읽기만 합니다. 끄면 다시 고칠 수 있습니다.',
  '말로 하려면 macOS 26 이상, Xcode 명령줄 도구, 선택한 언어의 macOS 음성 인식 모델이 필요합니다. 음성 입력을 쓸 수 없을 때는 글로 써서 시킬 수 있습니다.',
  '제안이 떠 있을 때 옆 사람이 {0}라고 하면 저장될 수 있습니다. {1}로 되돌립니다.',
] as const;

const minor=release.version.split('.').slice(0,2).join('.');
const releasedOn='2026-12-31';
const date=new Date(releasedOn+'T00:00:00Z');
/** Keep the original inline controls and quotes, in the order of the translated sentence. */
function Copy({source,parts}:{source:string;parts:readonly ReactNode[]}){
  const markers=parts.map((_,index)=>'\uE000'+index+'\uE001');
  return <>{ui(source,...markers).split(/\uE000(\d+)\uE001/).map((part,i)=>i%2?parts[Number(part)]:part)}</>;
}

function Figure({locale,practice=false}:{locale:AppLocale;practice?:boolean}){
  return <figure className={practice?'strip':undefined}>
    <img src={practice?run(locale):submarine(locale)} width={practice?1420:2560} height={practice?250:1440} loading="lazy" decoding="async" alt={practice?ui(runPreview,ui('내용 확인')):ui(demoPreview)}/>
    <figcaption>{ui(practice?'앱의 ‘따라 해보기’에 든 연습 보드입니다.':'실제 앱 화면입니다. 보드와 답은 촬영용으로 만들었습니다.')}</figcaption>
  </figure>;
}

export function IntroPage({stage}:{stage:ReactNode}){
  const locale=useLanguage();
  useLayoutEffect(()=>{
    document.documentElement.lang=locale;
    document.title=ui(pageTitle,release.version);
    document.querySelector('meta[name=description]')?.setAttribute('content',ui(description));
  },[locale]);
  return <>
    <a className="skip" href="#main">{ui('본문으로 건너뛰기')}</a>
    <header className="top">
      <a className="brand" href="#main" aria-label={ui('Anthill, 맨 위로')}>
        <svg width="24" height="24" viewBox="0 0 22 22" aria-hidden="true"><rect x="1.5" y="3" width="8" height="6" rx="1.5" fill="currentColor"/><rect x="12.5" y="13" width="8" height="6" rx="1.5" fill="currentColor"/><path d="M9.5 6 C 15 6, 7 16, 12.5 16" fill="none" stroke="currentColor" strokeWidth="1.6"/></svg>Anthill
      </a>
      <nav aria-label={ui('소개 차례')}>
        <a href="#submarine">{ui('서브마린')}</a><a href="#board">{ui('보드와 실행')}</a>
        <a href="#news">{ui('{0} 소식',minor)}</a><a href="#start">{ui('시작하기')}</a>
      </nav>
      <select className="intro-language" aria-label={ui('언어')} value={locale} onChange={e=>{if(isAppLocale(e.target.value))setAppLocale(e.target.value);}}>
        {appLocales.map(code=><option key={code} value={code} lang={code}>{languageNames[code]}</option>)}
      </select>
      <a className="button" href="/">{ui('보드 열기')}</a>
    </header>
    <main id="main" tabIndex={-1}>
      <section className="hero">
        <h1>{ui('말하면서 그리고, 그린 대로 실행합니다')}</h1>
        <p className="lead">{ui('Anthill은 내 Mac에서 도는 화이트보드입니다. 말하고 가리켜 보드를 고칩니다. 생각을 노드로 이으면 Codex, Claude Code, Grok이 그 순서대로 일합니다.')}</p>
        <div id="stage" className="stage">{stage}</div>
      </section>
      <section id="submarine" className="part">
        <h2>{ui('서브마린')}</h2>
        <p className="lead"><Copy source="보드 위의 {0}을 누르면 바로 듣습니다. 화이트보드 앞에서 동료와 이야기하듯 말하고 가리키면 됩니다." parts={[<b key="submarine">{ui('서브마린')}</b>]}/></p>
        <dl className="ways">{ways.map(([heading,body,...tokens])=><div key={heading}><dt>{ui(heading)}</dt><dd><Copy source={body} parts={tokens.map(token=>token==='Space'?<kbd key={token}>{ui('스페이스 키')}</kbd>:<q key={token}>{ui(token)}</q>)}/></dd></div>)}</dl>
        <Figure locale={locale}/>
        <p>{ui('음성 입력 언어에 따라 예시와 다른 말로 명령할 수 있습니다.')}</p>
        <h3>{ui('보내는 것과 남는 것')}</h3>
        <table>
          <thead><tr><th scope="col">{ui('내용')}</th><th scope="col">{ui('가는 곳')}</th></tr></thead>
          <tbody>{privacy.map(([value,target])=><tr key={value}><th scope="row">{ui(value)}</th><td>{ui(target)}</td></tr>)}</tbody>
        </table>
        <h3>{ui('서브마린의 동작')}</h3>
        <ul className="news">{submarineFeatures.map(([heading,body])=><li key={heading}><b>{ui(heading)}</b> {ui(body)}</li>)}</ul>
        <h3>{ui('알아 두실 점')}</h3>
        <ul className="news">{notes.map((note,i)=><li key={note}>{i===3?<Copy source={note} parts={[<q key="save">{ui('저장해')}</q>,<q key="undo">{ui('되돌려 줘')}</q>]}/>:ui(note)}</li>)}</ul>
      </section>
      <section id="board" className="part">
        <h2>{ui('보드와 실행')}</h2>
        <p className="lead">{ui('그린 보드가 그대로 작업 순서입니다. 단계마다 누가 할지 정하고 실행하면, 사람이 볼 곳에서 멈추고 기다립니다.')}</p>
        <Figure locale={locale} practice/>
        <dl className="ways">{uses.map(([heading,body,...keys])=><div key={heading}><dt>{ui(heading)}</dt><dd><Copy source={body} parts={keys.map(key=><kbd key={key}>{key}</kbd>)}/></dd></div>)}</dl>
      </section>
      <section id="news" className="part">
        <h2>{ui('{0}에서 새로워진 것',minor)}</h2>
        <p className="date"><time dateTime={releasedOn}>{new Intl.DateTimeFormat(localeTag(locale),{dateStyle:'long',timeZone:'UTC'}).format(date)}</time></p>
        <ul className="news">{news.map(([heading,body,...labels])=><li key={heading}><b>{ui(heading)}</b> {ui(body,...labels.map(label=>ui(label)))}</li>)}</ul>
      </section>
      <section id="start" className="part">
        <h2>{ui('시작하기')}</h2>
        <p className="lead">{ui('macOS와 Node 22.13 이상이 필요합니다. 저장소 폴더에서 실행합니다.')}</p>
        <pre tabIndex={0} role="region" aria-label={ui('설치 명령')}><code>{'npm install\nnpm run build\nbin/aflow-deploy'}</code></pre>
        <p><Copy source="로그인할 때마다 켜지고 {0}에서 열립니다. AI는 Codex, Claude Code, Grok 가운데 하나만 있어도 쓸 수 있습니다. 서브마린에는 Claude Code 로그인이 필요합니다." parts={[<code key="url">http://127.0.0.1:4848</code>]}/></p>
        <p>{ui('처음 로그인하면 브라우저 언어로 새 보드가 열립니다. {0} → {1}에서 앱 언어와 음성 입력 언어를 고릅니다.',ui('설정'),ui('화면과 언어'))}</p>
        <p><a className="button" href="/">{ui('보드 열기')}</a></p>
      </section>
    </main>
    <footer className="foot">Anthill {release.version}</footer>
  </>;
}
