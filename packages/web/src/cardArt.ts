import type {Card,CardDeck,CardRatio} from '@aflow/core';

const sizes:Record<CardRatio,[number,number]>={'2:3':[1080,1620],'4:5':[1080,1350],'1:1':[1080,1080],'9:16':[1080,1920],'16:9':[1600,900]};
export const cardSize=(ratio:CardRatio)=>sizes[ratio]??sizes['2:3'];
const escape=(text:string)=>text.replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'})[c]!);
/** The accent, sunk into the dark: what a card without a picture is painted in. */
const sunk=(hex:string,part:number)=>'#'+[1,3,5].map((at,i)=>Math.round(parseInt(hex.slice(at,at+2),16)*part+[18,21,30][i]*(1-part)).toString(16).padStart(2,'0')).join('');
const fit=(text:string,steps:[number,number][],least:number)=>steps.find(([most])=>text.length<=most)?.[1]??least;

export const cardCss='.acard,.acard *{box-sizing:border-box;margin:0;padding:0}.acard{position:relative;overflow:hidden;background:#12151e;color:#fff;font-family:Pretendard,"Apple SD Gothic Neo","Noto Sans KR",system-ui,sans-serif;word-break:keep-all;overflow-wrap:anywhere;-webkit-font-smoothing:antialiased;text-align:left}'+
  '.acard img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}.acard .shade{position:absolute;inset:0;background:linear-gradient(180deg,rgba(8,10,16,.55) 0%,rgba(8,10,16,.06) 20%,rgba(8,10,16,.04) 36%,rgba(8,10,16,.74) 62%,rgba(8,10,16,.95) 100%)}'+
  '.acard .top{position:absolute;top:64px;left:72px;right:72px;display:flex;justify-content:space-between;align-items:center;font-size:30px;font-weight:700}.acard .kicker{padding:12px 26px;border-radius:40px;color:#12151e}.acard .no{margin-left:auto;font-variant-numeric:tabular-nums;font-weight:600;letter-spacing:.02em;color:rgba(255,255,255,.86)}'+
  '.acard .words{position:absolute;left:72px;right:72px;bottom:76px;display:grid;gap:30px}.acard .rule{width:92px;height:9px;border-radius:5px}.acard h1{font-weight:800;line-height:1.17;letter-spacing:-.035em;text-wrap:balance}.acard p{font-size:40px;line-height:1.55;letter-spacing:-.01em;color:rgba(255,255,255,.92)}.acard .src{padding-top:4px;font-size:27px;line-height:1.4;color:rgba(255,255,255,.66)}'+
  '.acard .big{position:absolute;top:150px;left:56px;font-size:460px;font-weight:800;line-height:1;letter-spacing:-.06em;opacity:.16}';

/** One card. Well-formed, so it can also be painted into a picture. src: its picture, as an address the page may read. */
export function cardMarkup(card:Card,deck:CardDeck,index:number,src?:string):string{
  const [w,h]=cardSize(deck.ratio);
  // A picture on its own is shown as it was made.
  if(deck.kind!=='cards')return '<div class="acard" style="width:'+w+'px;height:'+h+'px">'+(src&&deck.kind==='images'?'<img src="'+escape(src)+'" alt="" />':'')+'</div>';
  const cover=index===0&&deck.items.length>1,wide=w>h,accent=deck.accent;
  const title=fit(card.title,[[14,cover?124:104],[22,cover?108:90],[34,cover?92:78],[50,68]],58)*(wide?.86:1);
  return '<div class="acard" style="width:'+w+'px;height:'+h+'px'+(src?'':';background:linear-gradient(165deg,'+sunk(accent,.42)+' 0%,'+sunk(accent,.12)+' 62%,#12151e 100%)')+'">'+
    (src?'<img src="'+escape(src)+'" alt="" /><div class="shade"></div>':'<div class="big" style="color:'+accent+'">'+(index+1)+'</div>')+
    '<div class="top">'+(card.kicker?'<span class="kicker" style="background:'+accent+'">'+escape(card.kicker)+'</span>':'')+(deck.items.length>1?'<span class="no">'+(index+1)+' / '+deck.items.length+'</span>':'')+'</div>'+
    '<div class="words"'+(wide?' style="right:520px"':'')+'><div class="rule" style="background:'+accent+'"></div><h1 style="font-size:'+Math.round(title)+'px">'+escape(card.title)+'</h1>'+
    (card.body?'<p'+(card.body.length>110?' style="font-size:34px"':'')+'>'+escape(card.body)+'</p>':'')+(card.source?'<div class="src">'+escape(card.source)+'</div>':'')+'</div></div>';
}

const table=Uint32Array.from({length:256},(_,n)=>{let c=n;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0;});
const crc=(bytes:Uint8Array)=>{let c=0xffffffff;for(const b of bytes)c=table[(c^b)&255]^(c>>>8);return (c^0xffffffff)>>>0;};
/** Pictures are packed already, so the files are only put one after the other. */
export function zipOf(files:{name:string;bytes:Uint8Array}[]):Blob{
  const parts:Uint8Array[]=[],index:Uint8Array[]=[];
  let at=0;
  const head=(values:[number,number][],name:Uint8Array)=>{
    const out=new Uint8Array(values.reduce((n,[size])=>n+size,0)+name.length),view=new DataView(out.buffer);
    let i=0;for(const [size,value] of values){if(size===4)view.setUint32(i,value,true);else view.setUint16(i,value,true);i+=size;}
    out.set(name,i);return out;
  };
  for(const {name,bytes} of files){
    const label=new TextEncoder().encode(name),sum=crc(bytes),same:[number,number][]=[[2,20],[2,0x800],[2,0],[2,0],[2,0x5921],[4,sum],[4,bytes.length],[4,bytes.length],[2,label.length],[2,0]];
    const local=head([[4,0x04034b50],...same],label);
    index.push(head([[4,0x02014b50],[2,0x0314],...same,[2,0],[2,0],[2,0],[4,0x81a40000],[4,at]],label));
    parts.push(local,bytes);at+=local.length+bytes.length;
  }
  const size=index.reduce((n,p)=>n+p.length,0);
  return new Blob([...parts,...index,head([[4,0x06054b50],[2,0],[2,0],[2,files.length],[2,files.length],[4,size],[4,at],[2,0]],new Uint8Array())] as BlobPart[],{type:'application/zip'});
}
