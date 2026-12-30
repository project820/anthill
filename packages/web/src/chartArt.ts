import {headsOf,localeTag,tableNumber,tr,type TableWork} from '@aflow/core';
import {getAppLocale} from './i18n.ts';

const escape=(text:string)=>text.replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'})[c]!);
const wide=(text:string)=>[...text].reduce((n,c)=>n+(c.charCodeAt(0)>0x2e7f?12:6.8),0),cut=(text:string,most:number)=>{let out=text;while(out.length>1&&wide(out)>most)out=out.replace(/…$/,'').slice(0,-1)+'…';return out;};
const paints=['#5b8def','#e0954a','#4fae8b','#b07ad8','#d8657a','#8a94a6','#c5b04a','#4aa9c5'];
function ticks(low:number,high:number){const raw=(high-low||1)/4,unit=10**Math.floor(Math.log10(raw)),step=[1,2,2.5,5,10].map(k=>k*unit).find(s=>s>=raw)!,out:number[]=[];for(let v=Math.floor(low/step)*step;v<high+step*.999;v+=step)out.push(Number(v.toPrecision(12)));return out;}

/** Drawn from the cells of the table and nothing else. A row without a number is left out and said so. */
export function chartSvg(work:TableWork,runLocale=getAppLocale()):string{
  const language=work.locale??runLocale,locale=localeTag(language);
  const ui=(message:string,...values:(string|number)[])=>tr(language,message,...values);
  const numbersForChart=new Intl.NumberFormat(locale,{maximumFractionDigits:2});
  const compact=new Intl.NumberFormat(locale,{notation:'compact',maximumFractionDigits:1});
  const percent=new Intl.NumberFormat(locale,{style:'percent',minimumFractionDigits:1,maximumFractionDigits:1});
  const said=(value:number)=>{
    if(Math.abs(value)<1e5)return escape(numbersForChart.format(value));
    if(language!=='ko')return escape(compact.format(value));
    const scale=Math.abs(value)>=1e8?1e8:1e4;
    return escape((value/scale).toLocaleString(locale,{maximumFractionDigits:1})+(scale===1e8?'억':'만'));
  };
  const {kind,label,values}=work.chart!,heads=headsOf(work.columns),all=work.rows.map(r=>({name:r[label],of:values.map(c=>tableNumber(r[c],language))})),good=all.filter(r=>r.of.some(v=>v!==undefined)),most=kind==='pie'?8:kind==='line'?200:40,rows=good.slice(0,most);
  const omitted=all.length-good.length;
  const count=new Intl.NumberFormat(locale);
  const missing=[
    omitted?ui(omitted===1&&language!=='ko'?'숫자가 없는 한 줄은 뺐습니다':'숫자가 없는 {0}줄은 뺐습니다',count.format(omitted)):'',
    good.length>rows.length?ui('앞의 {0}줄만 그렸습니다',count.format(rows.length)):'',
  ].filter(Boolean).join(' · ');
  const legend=(y:number,names:string[])=>{let x=16;return names.map((name,i)=>{const at=x;x+=wide(name)+34;return '<rect x="'+at+'" y="'+(y-9)+'" width="11" height="11" rx="3" fill="'+paints[i%8]+'"/><text x="'+(at+17)+'" y="'+y+'">'+escape(name)+'</text>';}).join('');};
  const W=820,done=(h:number,inside:string)=>'<svg viewBox="0 0 '+W+' '+h+'" lang="'+language+'" role="img" aria-label="'+escape(work.title||ui('차트'))+'">'+inside+(missing?'<text class="faint" x="16" y="'+(h-8)+'">'+escape(missing)+'</text>':'')+'</svg>';
  if(!rows.length)return done(60,'<text x="16" y="30">'+escape(ui('그릴 숫자가 없습니다.'))+'</text>');
  if(kind==='pie'&&rows.every(r=>(r.of[0]??0)>=0)){
    const sum=rows.reduce((n,r)=>n+(r.of[0]??0),0)||1;let at=-Math.PI/2;
    const slices=rows.map((r,i)=>{const v=r.of[0]??0,to=at+v/sum*Math.PI*2-1e-4,p=(a:number)=>(200+140*Math.cos(a)).toFixed(1)+' '+(180+140*Math.sin(a)).toFixed(1),d='M200 180 L'+p(at)+' A140 140 0 '+(to-at>Math.PI?1:0)+' 1 '+p(to)+' Z';at=to+1e-4;return '<path d="'+d+'" fill="'+paints[i%8]+'"/><rect x="400" y="'+(60+i*30)+'" width="11" height="11" rx="3" fill="'+paints[i%8]+'"/><text x="420" y="'+(70+i*30)+'">'+escape(cut(r.name,230))+'</text><text class="end" x="804" y="'+(70+i*30)+'">'+said(v)+' · '+escape(percent.format(v/sum))+'</text>';}).join('');
    return done(370,slices);
  }
  const numbers=rows.flatMap(r=>r.of.filter((v):v is number=>v!==undefined)),names=values.map(c=>heads[c]);
  if(kind==='line'){
    const marks=ticks(Math.min(...numbers),Math.max(...numbers)),low=marks[0],high=marks.at(-1)!,left=64,right=W-20,top=44,bottom=360,X=(i:number)=>left+(rows.length>1?i/(rows.length-1):.5)*(right-left),Y=(v:number)=>bottom-(v-low)/(high-low||1)*(bottom-top),every=Math.ceil(rows.length/8);
    return done(420,legend(22,names)+marks.map(v=>'<path class="grid" d="M'+left+' '+Y(v)+' H'+right+'"/><text class="end" x="'+(left-8)+'" y="'+(Y(v)+4)+'">'+said(v)+'</text>').join('')+rows.map((r,i)=>i%every?'':'<text class="mid" x="'+X(i)+'" y="'+(bottom+22)+'">'+escape(cut(r.name,92))+'</text>').join('')+
      values.map((_,k)=>{let d='',pen=false;rows.forEach((r,i)=>{const v=r.of[k];if(v===undefined){pen=false;return;}d+=(pen?' L':' M')+X(i).toFixed(1)+' '+Y(v).toFixed(1);pen=true;});return '<path class="line" d="'+d+'" stroke="'+paints[k]+'"/>'+(rows.length<=40?rows.map((r,i)=>r.of[k]===undefined?'':'<circle cx="'+X(i).toFixed(1)+'" cy="'+Y(r.of[k]!).toFixed(1)+'" r="3.5" fill="'+paints[k]+'"><title>'+escape(r.name+' '+names[k]+' '+said(r.of[k]!))+'</title></circle>').join(''):'');}).join(''));
  }
  // Bars lie down, so long names stay readable.
  const thick=values.length>1?14:20,each=values.length*(thick+3)+12,high=Math.max(0,...numbers),low=Math.min(0,...numbers),left=16+Math.min(230,Math.max(...rows.map(r=>wide(r.name))))+12,right=W-86,X=(v:number)=>left+(v-low)/(high-low||1)*(right-left);
  return done(44+rows.length*each+(missing?24:8),legend(22,names)+rows.map((r,i)=>{const y=44+i*each;return '<text class="end" x="'+(left-10)+'" y="'+(y+(each-12)/2+4)+'">'+escape(cut(r.name,228))+'</text>'+values.map((_,k)=>{const v=r.of[k],at=y+k*(thick+3);return v===undefined?'<text class="faint" x="'+(X(0)+6)+'" y="'+(at+thick-4)+'">-</text>':'<rect x="'+Math.min(X(0),X(v)).toFixed(1)+'" y="'+at+'" width="'+Math.max(1.5,Math.abs(X(v)-X(0))).toFixed(1)+'" height="'+thick+'" rx="3" fill="'+paints[k]+'"/><text x="'+(Math.max(X(0),X(v))+7).toFixed(1)+'" y="'+(at+thick/2+4)+'">'+said(v)+'</text>';}).join('');}).join(''));
}
