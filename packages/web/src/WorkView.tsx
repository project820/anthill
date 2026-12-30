/** @jsxRuntime automatic */
import {useEffect,useLayoutEffect,useMemo,useRef,useState,type ReactNode} from 'react';
import {headsOf,localeTag,tableNumber,type AppLocale,type ChoicesWork,type FilesWork,type PageWork,type SlidesWork,type TableWork,type Work,type WorkFile,type WorkSource} from '@aflow/core';
import {zipOf} from './cardArt.ts';
import {chartSvg} from './chartArt.ts';
import {Icon} from './icons.tsx';
import {getAppLocale,ui} from './i18n.ts';
import {csvOf,csvRows,pptxOf,realFile,sheetsIn,written,xlsxOf} from './office.ts';
import {closing,guarded} from './pageGuard.ts';
import {withPageLanguage} from './rich.ts';
import {Said} from './Said.tsx';
import {saveBlob,saveText} from './saveSheet.ts';
import {SLIDE_H,SLIDE_W,deckArt,slideCss,slideDocument,slideMarkup} from './slideArt.ts';

export const workNames:Record<Work['kind'],string>={table:'표',choices:'후보',slides:'발표 자료',page:'화면',files:'파일'};
export function workSize(work:Work){
  switch(work.kind){
    case 'table':return ui('{0}줄 {1}열',work.rows.length,work.columns.length);
    case 'choices':return ui('{0}개 후보',work.options.length);
    case 'slides':return ui('{0}장',work.slides.length);
    case 'files':return ui('파일 {0}개',work.files.length);
    default:return '';
  }
}

function Sources({list}:{list:WorkSource[]}){
  return list.length?<p className="work-sources"><span lang={getAppLocale()}>{ui('출처')}</span> {list.map((s,i)=><a key={i} href={s.url} target="_blank" rel="noopener noreferrer">{s.title||s.url}</a>)}</p>:null;
}

// ---------------- table ----------------
function TableView({work,locale}:{work:TableWork;locale:AppLocale}){
  const [by,setBy]=useState<{column:number;down:boolean}>(),[needle,search]=useState(''),[chart,setChart]=useState(false);
  const heads=headsOf(work.columns),numeric=useMemo(()=>heads.map((_,c)=>work.rows.filter(r=>tableNumber(r[c],locale)!==undefined).length>work.rows.length/2),[work,locale]);
  const rows=useMemo(()=>{
    const term=needle.trim().toLowerCase(),list=term?work.rows.filter(r=>r.some(c=>c.toLowerCase().includes(term))):[...work.rows];
    if(!by)return list;
    const {column:c,down}=by;
    // What is not a number has no place among numbers, whichever way they run.
    return list.sort((a,b)=>{const x=tableNumber(a[c],locale),y=tableNumber(b[c],locale);if(numeric[c]&&(x===undefined)!==(y===undefined))return x===undefined?1:-1;const way=x!==undefined&&y!==undefined?x-y:a[c].localeCompare(b[c],localeTag(locale),{numeric:true});return down?-way:way;});
  },[work,by,needle,numeric,locale]);
  return <div className="work-table">
    <div className="work-bar">{work.rows.length>8&&<input type="search" aria-label={ui('표에서 찾기')} placeholder={ui('표에서 찾기')} value={needle} onChange={e=>search(e.target.value)}/>}
      <span role="status">{needle.trim()?ui('{0} / {1}줄',rows.length,work.rows.length):ui('{0}줄',work.rows.length)}</span>
      {work.chart&&<div className="segmented" role="group" aria-label={ui('보는 방법')}><button type="button" aria-pressed={!chart} onClick={()=>setChart(false)}>{ui('표')}</button><button type="button" aria-pressed={chart} onClick={()=>setChart(true)}>{ui('차트')}</button></div>}</div>
    {chart?<div className="work-chart" dangerouslySetInnerHTML={{__html:chartSvg({...work,rows},locale)}}/>:
      <div className="work-grid" lang={locale} tabIndex={0}><table><thead><tr>{heads.map((head,c)=><th key={c} data-right={numeric[c]||undefined} aria-sort={by?.column===c?by.down?'descending':'ascending':undefined}>
        <button type="button" title={ui('눌러서 정렬')} onClick={()=>setBy(by?.column===c?by.down?undefined:{column:c,down:true}:{column:c,down:false})}>{head}{by?.column===c&&<i aria-hidden="true">{by.down?'▼':'▲'}</i>}</button></th>)}</tr></thead>
        <tbody>{rows.map((row,r)=><tr key={r}>{row.map((text,c)=><td key={c} data-right={numeric[c]||undefined}>{/^https?:\/\/\S+$/.test(text)?<a href={text} target="_blank" rel="noopener noreferrer">{text}</a>:text}</td>)}</tr>)}</tbody></table>
        <Sources list={work.sources}/></div>}
  </div>;
}

// ---------------- choices ----------------
export function ChoiceList({work,pick,picked}:{work:ChoicesWork;/** Lets one be chosen. */pick?:(index:number)=>void;picked?:number}){
  return <div role="list" className="work-choices" lang={work.locale} data-pick={!!pick||undefined}>{work.options.map((o,i)=>{
    const inside=<><b>{o.name}{i===work.best&&<em lang={getAppLocale()}>{ui('추천')}</em>}</b>{o.summary&&<p>{o.summary}</p>}
      {o.facts.length>0&&<dl>{o.facts.map((f,k)=><div key={k}><dt>{f.label}</dt><dd>{f.value}</dd></div>)}</dl>}
      {(o.good.length>0||o.bad.length>0)&&<div className="pros">{o.good.map((t,k)=><span key={'g'+k} data-good>{t}</span>)}{o.bad.map((t,k)=><span key={'b'+k} data-bad>{t}</span>)}</div>}</>;
    return <div role="listitem" key={i} data-best={i===work.best||undefined} data-picked={picked===i||undefined}>{pick?<button type="button" aria-pressed={picked===i} onClick={()=>pick(i)}>{inside}</button>:<div>{inside}</div>}</div>;
  })}</div>;
}

// ---------------- slides ----------------
function SlidePicture({html,width}:{html:string;width:number}){
  return <span className="card-art" style={{width,height:width*SLIDE_H/SLIDE_W}}><span style={{width:SLIDE_W,height:SLIDE_H,transform:'scale('+width/SLIDE_W+')'}} dangerouslySetInnerHTML={{__html:html}}/></span>;
}
export function SlidesView({work,at,go,locale=getAppLocale()}:{work:SlidesWork;at:number;go:(at:number)=>void;locale?:AppLocale}){
  const slides=useMemo(()=>deckArt(work,locale).map(art=>({...art,html:slideMarkup(art,locale)})),[work,locale]),stage=useRef<HTMLDivElement>(null),strip=useRef<HTMLDivElement>(null),[width,setWidth]=useState(0),here=slides[Math.min(at,slides.length-1)];
  useLayoutEffect(()=>{const el=stage.current!,fit=()=>setWidth(Math.max(160,Math.min(el.clientWidth-32,(el.clientHeight-32)*SLIDE_W/SLIDE_H)));fit();const watch=new ResizeObserver(fit);watch.observe(el);return ()=>watch.disconnect();},[]);
  useEffect(()=>{strip.current?.children[at]?.scrollIntoView?.({block:'nearest',inline:'center',behavior:'smooth'});},[at]);
  return <div className="deck-view slides-view"><style>{slideCss}</style>
    <div ref={stage} className="deck-stage">{width>0&&<div key={at} className="deck-now"><SlidePicture html={here.html} width={width}/></div>}</div>
    {here.note&&<p className="slide-note" lang={locale}>{here.note}</p>}
    <div ref={strip} className="deck-strip">{slides.map((s,i)=><button key={i} type="button" aria-pressed={i===at} aria-label={ui('{0}번 슬라이드 · {1}',i+1,s.title)} onClick={()=>go(i)}><SlidePicture html={s.html} width={104}/></button>)}</div>
  </div>;
}

// ---------------- a page that runs ----------------
/** Model-written code runs in a room of its own: no address, no storage, no way out to the web or into this app. */
export function PageFrame({html,title,leave,still,locale=getAppLocale()}:{html:string;title:string;leave?:()=>void;locale?:AppLocale;/** A picture of it, not to be used. Nothing runs until it is opened. */still?:boolean}){
  const frame=useRef<HTMLIFrameElement>(null),[wrong,setWrong]=useState(''),closePage=useRef(leave);
  closePage.current=leave;
  const page=withPageLanguage(html,locale);
  useEffect(()=>{
    setWrong('');
    const hear=(e:MessageEvent)=>{
      if(!frame.current||e.source!==frame.current.contentWindow||!e.data||typeof e.data!=='object')return;
      if(e.data.anthill==='close')closePage.current?.();
      if(e.data.anthill==='wrong'&&typeof e.data.text==='string')setWrong(e.data.text.slice(0,200));
    };
    window.addEventListener('message',hear);return ()=>window.removeEventListener('message',hear);
  },[page]);
  return <div className="work-page"><iframe ref={frame} title={title} sandbox={still?'':'allow-scripts'} referrerPolicy="no-referrer" srcDoc={still?closing(page):guarded(page)} tabIndex={still?-1:undefined} aria-hidden={still||undefined} loading={still?'lazy':undefined}/>
    {wrong&&!still&&<p role="alert">{ui('화면 안에서 오류가 났습니다: {0}',wrong)}</p>}</div>;
}

// ---------------- files ----------------
const ending=(path:string)=>/\.([^./]+)$/.exec(path)?.[1].toLowerCase()??'';
/** Files that are something to look at are shown that way. Their text is always one press away. */
const looksLike=(path:string)=>['svg','html','htm','md','markdown','csv','docx','xlsx','pptx','pdf'].includes(ending(path));
function FileLook({file,leave,locale}:{file:WorkFile;leave:()=>void;locale:AppLocale}):ReactNode{
  switch(ending(file.path)){
    // As a picture an SVG can neither run nor load anything.
    case 'svg':return <div className="file-picture" lang={locale}><img alt={file.path} src={'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(file.text)}/></div>;
    case 'html':case 'htm':return <PageFrame html={file.text} title={file.path} leave={leave} locale={locale}/>;
    case 'csv':{const [head,...rows]=csvRows(file.text.replace(/^\ufeff/,''));return head?<div className="work-grid" lang={locale} tabIndex={0}><table><thead><tr>{head.map((c,i)=><th key={i}>{c}</th>)}</tr></thead><tbody>{rows.slice(0,500).map((r,i)=><tr key={i}>{r.map((c,k)=><td key={k}>{c}</td>)}</tr>)}</tbody></table></div>:null;}
    case 'xlsx':return <div className="work-grid" lang={locale} tabIndex={0}>{sheetsIn(file.text,file.path.split('/').at(-1)?.replace(written,''),locale).map(s=><table key={s.name}><caption>{s.name}</caption><thead><tr>{s.rows[0].map((c,i)=><th key={i}>{c}</th>)}</tr></thead><tbody>{s.rows.slice(1,300).map((r,i)=><tr key={i}>{r.map((c,k)=><td key={k}>{c}</td>)}</tr>)}</tbody></table>)}</div>;
    default:return <div className="result-text run-words" lang={locale} tabIndex={0}><Said text={file.text}/></div>;
  }
}
function FilesView({work,at,go,leave,locale}:{work:FilesWork;at:number;go:(at:number)=>void;leave:()=>void;locale:AppLocale}){
  const file=work.files[at],[raw,setRaw]=useState(false);
  return <div className="work-files" data-one={work.files.length===1||undefined}>
    {work.files.length>1&&<nav aria-label={ui('파일')}>{work.files.map((f,i)=><button key={f.path} type="button" aria-current={i===at||undefined} title={f.path} onClick={()=>go(i)}>{f.path.includes('/')&&<small>{f.path.slice(0,f.path.lastIndexOf('/')+1)}</small>}{f.path.split('/').at(-1)}</button>)}</nav>}
    <div className="file-body"><div className="work-bar"><b>{file.path}</b><span>{ui('원문 {0}줄',file.text.split('\n').length)}</span>
      {looksLike(file.path)&&<div className="segmented" role="group" aria-label={ui('보는 방법')}><button type="button" aria-pressed={!raw} onClick={()=>setRaw(false)}>{ui('보기')}</button><button type="button" aria-pressed={raw} onClick={()=>setRaw(true)}>{ui('원문')}</button></div>}</div>
      {looksLike(file.path)&&!raw?<FileLook file={file} leave={leave} locale={locale}/>:<pre className="file-text" lang={work.locale} tabIndex={0}>{file.text}</pre>}</div>
  </div>;
}

/** A result in full. at: the slide or the file in view. */
export function WorkView({work,at,go,leave,locale:runLocale=getAppLocale()}:{work:Work;at:number;go:(at:number)=>void;leave:()=>void;locale?:AppLocale}){
  const locale=work.locale??runLocale;
  switch(work.kind){
    case 'table':return <TableView work={work} locale={locale}/>;
    case 'choices':return <div className="result-text work-pick" lang={locale} tabIndex={0}>{work.about&&<p>{work.about}</p>}<ChoiceList work={work}/>{work.best!==undefined&&work.why&&<p className="work-why">{work.why}</p>}<Sources list={work.sources}/></div>;
    case 'slides':return <SlidesView work={work} at={at} go={go} locale={locale}/>;
    case 'page':return <PageFrame html={work.html} title={work.title||ui('화면')} leave={leave} locale={locale}/>;
    case 'files':return <FilesView work={work} at={Math.min(at,work.files.length-1)} go={go} leave={leave} locale={locale}/>;
  }
}
/** How many places there are to step through with the arrow keys. */
export const placesOf=(work:Work)=>work.kind==='slides'?work.slides.length+(work.sources.length?1:0):work.kind==='files'?work.files.length:1;

export interface Saving {label:string;run:()=>void|Promise<void>;said?:string}
const bytes=(text:string)=>new TextEncoder().encode(text);
/** What can be taken away from a result, the most useful one last. */
export function savingsOf(work:Work,name:string,at:number,pdf:(html:string,size?:{width?:number;height?:number;margin?:number})=>Promise<Blob>,runLocale=getAppLocale()):Saving[]{
  const locale=work.locale??runLocale;
  switch(work.kind){
    case 'table':return [{label:ui('CSV 저장'),run:()=>saveText(name+'.csv',csvOf(work),'text/csv')},{label:ui('엑셀 저장'),run:()=>saveBlob(name+'.xlsx',xlsxOf(work,locale))}];
    case 'slides':return [{label:ui('PDF 저장'),run:async()=>saveBlob(name+'.pdf',await pdf(slideDocument(work,locale),{width:SLIDE_W,height:SLIDE_H,margin:0}))},{label:ui('PPT 저장'),run:()=>saveBlob(name+'.pptx',pptxOf(work,locale))}];
    case 'page':return [{label:ui('HTML 저장'),run:()=>saveText(name+'.html',closing(withPageLanguage(work.html,locale)),'text/html')}];
    case 'files':{
      const file=work.files[Math.min(at,work.files.length-1)],one=async()=>{const last=file.path.split('/').at(-1)!;if(written.test(last))saveBlob(last,await realFile(last,file.text,pdf,locale));else saveText(last,file.text,'text/plain');};
      return [{label:ui('복사'),said:'복사했습니다',run:()=>navigator.clipboard.writeText(file.text)},...(work.files.length>1?[{label:ui('이 파일만 저장'),run:one},{label:ui('모두 저장'),run:async()=>saveBlob(name+'.zip',zipOf(await Promise.all(work.files.map(async f=>({name:f.path,bytes:written.test(f.path)?new Uint8Array(await (await realFile(f.path,f.text,pdf,locale)).arrayBuffer()):bytes(f.text)})))))}]:[{label:ui('저장'),run:one}])];
    }
    default:return [];
  }
}

/** The same result, small, in the list of steps. */
export function WorkPeek({work,open,locale:runLocale=getAppLocale()}:{work:Work;open?:()=>void;locale?:AppLocale}){
  const locale=work.locale??runLocale;
  const slides=useMemo(()=>work.kind==='slides'?deckArt(work,locale).slice(0,8).map(art=>slideMarkup(art,locale)):[],[work,locale]);
  const inside=work.kind==='table'?<table lang={locale}><thead><tr>{headsOf(work.columns.slice(0,4)).map((heading,i)=><th key={i}>{heading}</th>)}</tr></thead><tbody>{work.rows.slice(0,4).map((r,i)=><tr key={i}>{r.slice(0,4).map((c,k)=><td key={k}>{c}</td>)}</tr>)}</tbody></table>:
    work.kind==='slides'?<span className="peek-slides"><style>{slideCss}</style>{slides.map((html,i)=><SlidePicture key={i} html={html} width={132}/>)}</span>:
    work.kind==='page'?<><span className="peek-page"><PageFrame html={work.html} title={work.title||ui('화면')} still locale={locale}/></span>{work.about&&<span className="peek-about">{work.about}</span>}</>:
    work.kind==='files'?<span className="peek-list">{work.files.slice(0,5).map(f=><code key={f.path}>{f.path}</code>)}</span>:
    <span className="peek-list">{work.options.slice(0,5).map((o,i)=><span key={i}>{i+1}. {o.name}{i===work.best&&<em lang={getAppLocale()}>{ui('추천')}</em>}</span>)}</span>;
  return <button type="button" className="work-peek" data-kind={work.kind} disabled={!open} onClick={open} aria-label={ui('{0} 크게 보기',work.title||ui(workNames[work.kind]))}>
    <span className="peek-body" lang={work.locale} aria-hidden="true">{inside}</span><span className="peek-foot"><Icon name="expand" size={12}/>{ui(workNames[work.kind])} {workSize(work)}</span></button>;
}
