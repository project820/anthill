/** @jsxRuntime automatic */
import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import type {AppLocale,CardDeck} from '@aflow/core';
import type {Api} from './api.ts';
import {cardCss,cardMarkup,cardSize,zipOf} from './cardArt.ts';
import {paint,saveBlob} from './saveSheet.ts';
import {getAppLocale,ui} from './i18n.ts';
import {exportTypography} from './rich.ts';

type Source=Pick<Api,'picture'>;
const kept=new Map<string,Promise<Blob>>(),addresses=new Map<string,string>();
const pictureBlob=(api:Source,run:string,name:string)=>{
  const key=run+'/'+name,had=kept.get(key);
  if(had)return had;
  const next=api.picture(run,name);
  kept.set(key,next);next.catch(()=>kept.delete(key));
  return next;
};
/** Addresses for the pictures of a deck, as they arrive. */
function usePictures(api:Source,run:string,deck:CardDeck){
  const [,tell]=useState(0),[lost,lose]=useState<string[]>([]),names=deck.items.map(c=>c.image??'').join();
  useEffect(()=>{
    let gone=false;
    for(const name of names.split(',').filter(Boolean)){
      const key=run+'/'+name;
      if(!addresses.has(key))void pictureBlob(api,run,name).then(blob=>{if(!addresses.has(key))addresses.set(key,URL.createObjectURL(blob));if(!gone)tell(n=>n+1);},()=>{if(!gone)lose(all=>all.includes(name)?all:[...all,name]);});
    }
    return ()=>{gone=true;};
  },[api,run,names]);
  return {src:(i:number)=>{const name=deck.items[i]?.image;return name?addresses.get(run+'/'+name):undefined;},lost:lost.filter(name=>!addresses.has(run+'/'+name)).length};
}

export function CardArt({deck,index,src,width,locale=getAppLocale()}:{deck:CardDeck;index:number;src?:string;width:number;locale?:AppLocale}){
  const [w,h]=cardSize(deck.ratio),scale=width/w;
  return <span className="card-art" lang={deck.items[index].locale??deck.locale??locale} style={{width,height:h*scale}}><span style={{width:w,height:h,transform:'scale('+scale+')'}} dangerouslySetInnerHTML={{__html:cardMarkup(deck.items[index],deck,index,src)}}/></span>;
}
const Lost=({n}:{n:number})=><p className="field-error" role="alert">{ui('그림 {0}개를 불러오지 못했습니다. 연결을 확인하고 새로고침하세요.',n)}</p>;
const styledCards=cardCss+exportTypography('.acard');
const Style=()=><style>{styledCards}</style>;

const things={cards:'카드',images:'이미지',video:'영상'};
const nameOf=(deck:CardDeck,i:number)=>ui('{0}번 {1} · {2}',i+1,ui(things[deck.kind]),deck.items[i].title);
/** A card, a picture or a clip, at a width. */
function Item({deck,index,src,width,play,locale}:{deck:CardDeck;index:number;src?:string;width:number;play?:boolean;locale:AppLocale}){
  const [w,h]=cardSize(deck.ratio);
  return deck.kind==='video'?<video src={src} aria-label={deck.items[index].title} lang={deck.items[index].locale??deck.locale??locale} style={{display:'block',width,height:width*h/w,objectFit:'cover',background:'#12151e'}} muted={!play} controls={play} autoPlay={play} loop playsInline preload="metadata"/>:<CardArt deck={deck} index={index} src={src} width={width} locale={locale}/>;
}

/** The cards in a row, small. */
export function DeckStrip({api,run,deck,open,width=84,locale=getAppLocale()}:{api:Source;run:string;deck:CardDeck;open?:(index:number)=>void;width?:number;locale?:AppLocale}){
  const {src,lost}=usePictures(api,run,deck);
  return <><div className="deck-strip"><Style/>{deck.items.map((c,i)=><button key={i} type="button" title={c.title} aria-label={nameOf(deck,i)} onClick={()=>open?.(i)}><Item deck={deck} index={i} src={src(i)} width={width} locale={locale}/></button>)}</div>{lost>0&&<Lost n={lost}/>}</>;
}

/** One card as large as there is room for, and the others below it. */
export function DeckView({api,run,deck,at,go,locale=getAppLocale()}:{api:Source;run:string;deck:CardDeck;at:number;go:(index:number)=>void;locale?:AppLocale}){
  const {src,lost}=usePictures(api,run,deck),stage=useRef<HTMLDivElement>(null),strip=useRef<HTMLDivElement>(null),[width,setWidth]=useState(0),[w,h]=cardSize(deck.ratio);
  useLayoutEffect(()=>{
    const el=stage.current!,measure=()=>setWidth(Math.max(120,Math.min(el.clientWidth-32,(el.clientHeight-(deck.kind==='cards'?32:62))*w/h)));
    measure();const watch=new ResizeObserver(measure);watch.observe(el);return ()=>watch.disconnect();
  },[w,h,deck.kind]);
  useEffect(()=>{strip.current?.children[at+1]?.scrollIntoView?.({block:'nearest',inline:'center',behavior:'smooth'});},[at]);
  return <div className="deck-view">
    <div ref={stage} className="deck-stage">{width>0&&<div key={at} className="deck-now"><Item deck={deck} index={at} src={src(at)} width={width} locale={locale} play/></div>}{deck.kind!=='cards'&&<p className="deck-title" lang={deck.items[at].locale??deck.locale??locale}>{deck.items[at].title}</p>}{lost>0&&<Lost n={lost}/>}</div>
    <div ref={strip} className="deck-strip"><Style/>{deck.items.map((c,i)=><button key={i} type="button" aria-pressed={i===at} aria-label={nameOf(deck,i)} onClick={()=>go(i)}><Item deck={deck} index={i} src={src(i)} width={w>h?92:58} locale={locale}/></button>)}</div>
  </div>;
}

const dataUrl=(blob:Blob)=>new Promise<string>((done,fail)=>{const reader=new FileReader();reader.onload=()=>done(String(reader.result));reader.onerror=()=>fail(reader.error);reader.readAsDataURL(blob);});
/** Engines only know some shapes. What is off is cut to the one that was asked for, as it was shown. */
async function shaped(file:Blob,[w,h]:[number,number]):Promise<Blob|undefined>{
  const image=await createImageBitmap(file),at=Math.min(image.width/w,image.height/h),width=Math.round(w*at),height=Math.round(h*at);
  if(Math.abs(image.width/image.height*h/w-1)<.02)return;
  const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
  canvas.getContext('2d')!.drawImage(image,(width-image.width)/2,(height-image.height)/2);
  return new Promise((done,fail)=>canvas.toBlob(cut=>cut?done(cut):fail(new Error('empty picture')),'image/png'));
}
/** A card is painted with its words. A picture or a clip is given out as it was made. */
async function fileOf(api:Source,run:string,deck:CardDeck,index:number,locale:AppLocale):Promise<{name:string;file:Blob}>{
  const card=deck.items[index],[w,h]=cardSize(deck.ratio),name=String(index+1).padStart(2,'0')+' '+card.title.replace(/[\\/:*?"<>|]+/g,' ').trim().slice(0,60);
  if(deck.kind!=='cards'&&card.image){
    const made=await pictureBlob(api,run,card.image),cut=deck.kind==='images'?await shaped(made,[w,h]):undefined;
    return {name:name+(cut?'.png':card.image.slice(card.image.lastIndexOf('.'))),file:cut??made};
  }
  // Painting may only use what is inside the page itself.
  const src=card.image?await dataUrl(await pictureBlob(api,run,card.image)):undefined;
  const markup='<div lang="'+(card.locale??deck.locale??locale)+'">'+cardMarkup(card,deck,index,src)+'</div>';
  return {name:name+'.png',file:await paint({markup,css:styledCards},w,h,1)};
}
export async function saveCard(api:Source,run:string,deck:CardDeck,index:number,locale=getAppLocale()){const {name,file}=await fileOf(api,run,deck,index,locale);saveBlob(name,file);}
export async function saveDeck(api:Source,run:string,deck:CardDeck,name:string,tell:(done:number)=>void,locale=getAppLocale()){
  if(deck.items.length===1)return saveCard(api,run,deck,0,locale);
  const files:{name:string;bytes:Uint8Array}[]=[];
  for(let i=0;i<deck.items.length;i++){const {name,file}=await fileOf(api,run,deck,i,locale);files.push({name,bytes:new Uint8Array(await file.arrayBuffer())});tell(i+1);}
  saveBlob(name+'.zip',zipOf(files));
}
