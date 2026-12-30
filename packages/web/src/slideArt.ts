import {tr,type AppLocale,type Slide,type SlidesWork} from '@aflow/core';
import {exportTypography} from './rich.ts';

/*
 * One place decides where everything on a slide goes. The page and the PowerPoint file both draw what it says,
 * so what is seen is what is saved. Lengths are in pixels of a 1280 by 720 slide.
 */
export const SLIDE_W=1280,SLIDE_H=720;
export type SlidePart=
  |{kind:'box';x:number;y:number;w:number;h:number;fill:string}
  |{kind:'text';x:number;y:number;w:number;h:number;size:number;color:string;lines:string[];bold?:boolean;dots?:string;right?:boolean}
  |{kind:'table';x:number;y:number;w:number;h:number;size:number;head:string[];rows:string[][];accent:string};
export interface SlideArt {back:string;parts:SlidePart[];note:string;title:string}

const ink='#14171f',soft='#4a5160',pale='#8a91a0';
const breadth=(text:string)=>[...text].reduce((n,c)=>n+(c.charCodeAt(0)>0x2e7f?1:c===' '?.3:.56),0);
const rowsFor=(line:string,size:number,w:number)=>Math.max(1,Math.ceil(breadth(line)*size/w));
/** The largest size, going down from the wished one, at which all lines fit. */
function fit(lines:string[],w:number,h:number,sizes:number[],leading=1.45){
  return sizes.find(size=>lines.reduce((n,line)=>n+rowsFor(line,size,w)*size*leading,0)<=h)??sizes.at(-1)!;
}
/** Dark text on a light accent, light text on a dark one. */
function onto(color:string){const [r,g,b]=[1,3,5].map(i=>parseInt(color.slice(i,i+2),16)/255).map(c=>c<=.03928?c/12.92:((c+.055)/1.055)**2.4);return .2126*r+.7152*g+.0722*b>.42?ink:'#ffffff';}

export function slideArt(slide:Slide,index:number,count:number,accent:string):SlideArt{
  const parts:SlidePart[]=[];
  if(index===0&&!slide.rows.length&&!slide.big){
    const on=onto(accent),size=fit([slide.title],1080,230,[64,56,48,40,34],1.2),tall=rowsFor(slide.title,size,1080)*size*1.25,top=Math.max(150,300-tall/2);
    parts.push({kind:'box',x:96,y:top-46,w:72,h:8,fill:on},{kind:'text',x:96,y:top,w:1088,h:tall+10,size,color:on,lines:[slide.title],bold:true});
    if(slide.points.length)parts.push({kind:'text',x:96,y:top+tall+34,w:1088,h:140,size:fit(slide.points,1088,140,[28,24,20]),color:on,lines:slide.points});
    return {back:accent,parts,note:slide.note,title:slide.title};
  }
  const size=fit([slide.title],1088,100,[40,36,32,28,24],1.25);
  parts.push({kind:'box',x:96,y:62,w:56,h:7,fill:accent},{kind:'text',x:96,y:86,w:1088,h:104,size,color:ink,lines:[slide.title],bold:true});
  let left=96,top=214,width=1088,room=430;
  if(slide.big){
    const alone=!slide.points.length&&!slide.rows.length,w=alone?1088:392;
    parts.push({kind:'text',x:left,y:top+(alone?70:30),w,h:220,size:fit([slide.big],w,alone?260:200,[150,120,96,72,56,44,36,28],1.15),color:accent,lines:[slide.big],bold:true});
    if(!alone){left=540;width=644;}
  }
  if(slide.points.length){
    const h=slide.rows.length?Math.min(170,slide.points.length*44):room;
    const size=fit(slide.points,width-34,h,slide.points.length<2?[30,26,22,19,16]:[27,24,21,18,16],1.62);
    parts.push({kind:'text',x:left,y:top,w:width,h,size,color:soft,lines:slide.points,...(slide.points.length>1&&{dots:accent})});
    if(slide.rows.length){top+=h+18;room-=h+18;}
  }
  if(slide.rows.length){
    const h=Math.min(room,(slide.rows.length+1)*52),size=[20,18,16,14,12].find(s=>[slide.columns,...slide.rows].reduce((n,row)=>n+Math.max(...row.map(c=>rowsFor(c,s,width/slide.columns.length-24)))*s*1.35+16,0)<=room)??12;
    parts.push({kind:'table',x:left,y:top,w:width,h,size,head:slide.columns,rows:slide.rows,accent});
  }
  parts.push({kind:'text',x:1084,y:668,w:100,h:24,size:14,color:pale,lines:[index+1+' / '+count],right:true});
  return {back:'#ffffff',parts,note:slide.note,title:slide.title};
}
/** The slides as they are shown, with the places the facts came from at the end. */
export function deckArt(work:SlidesWork,locale:AppLocale='ko'):SlideArt[]{
  const slides=[...work.slides],some=work.sources.slice(0,12);
  if(some.length)slides.push({title:tr(locale,'출처'),points:some.map(({title,url})=>(title?title+' · ':'')+url),big:'',columns:[],rows:[],note:''});
  return slides.map((slide,i)=>slideArt(slide,i,slides.length,work.accent));
}

const escape=(text:string)=>text.replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'})[c]!);
export const slideCss=exportTypography('.aslide')+'.aslide,.aslide *{box-sizing:border-box;margin:0;padding:0}.aslide{position:relative;overflow:hidden;width:1280px;height:720px;letter-spacing:-.01em;text-align:left}.aslide>*{position:absolute;overflow:hidden}'+
  '.aslide p{line-height:1.45;white-space:pre-wrap}.aslide .b{font-weight:750;letter-spacing:-.03em}.aslide .b p{line-height:1.2}.aslide .d p{position:relative;padding-left:1.1em;line-height:1.5}.aslide .d p+p{margin-top:.28em}.aslide .d i{position:absolute;left:0;top:.56em;width:.36em;height:.36em;border-radius:50%}'+
  '.aslide table{width:100%;border-collapse:collapse}.aslide th,.aslide td{padding:8px 12px;text-align:left;vertical-align:middle;line-height:1.35;white-space:pre-wrap;color:#14171f}.aslide th{font-weight:700}.aslide td{border-top:1px solid #dfe3ea}.aslide td:first-child{font-weight:650}';
export function slideMarkup({back,parts}:SlideArt,locale:AppLocale='ko'):string{
  return '<div class="aslide" lang="'+locale+'" style="background:'+back+'">'+parts.map(p=>{
    const at='left:'+p.x+'px;top:'+Math.round(p.y)+'px;width:'+p.w+'px;height:'+Math.round(p.h)+'px;';
    if(p.kind==='box')return '<div style="'+at+'background:'+p.fill+'"></div>';
    if(p.kind==='table')return '<div style="'+at.replace(/height:[^;]+;/,'max-height:'+(660-p.y)+'px;')+'font-size:'+p.size+'px"><table><thead><tr>'+p.head.map(c=>'<th style="border-bottom:3px solid '+p.accent+'">'+escape(c)+'</th>').join('')+'</tr></thead><tbody>'+p.rows.map(r=>'<tr>'+r.map(c=>'<td>'+escape(c)+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';
    return '<div class="'+(p.bold?'b':p.dots?'d':'')+'" style="'+at+'font-size:'+p.size+'px;color:'+p.color+(p.right?';text-align:right':'')+'">'+p.lines.map(l=>'<p>'+(p.dots?'<i style="background:'+p.dots+'"></i>':'')+escape(l)+'</p>').join('')+'</div>';
  }).join('')+'</div>';
}

/** A self-contained print document with the same slides as the viewer. */
export function slideDocument(work:SlidesWork,locale:AppLocale='ko'):string{
  const css=slideCss+'body{margin:0;-webkit-print-color-adjust:exact}.aslide:not(:last-child){break-after:page}';
  const slides=deckArt(work,locale).map(art=>slideMarkup(art,locale)).join('');
  return '<!doctype html><html lang="'+locale+'"><head><meta charset="utf-8"><title>'+escape(work.title)+'</title><style>'+css+'</style></head><body>'+slides+'</body></html>';
}
