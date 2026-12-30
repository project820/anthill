import {graphlib,layout} from '@dagrejs/dagre';
import {isNumeric,markdownFences,pageRoot,plainBreaks,tr,type AppLocale} from '@aflow/core';

/*
 * An answer is written once, as text with a few marks. This reads the marks and draws the same answer
 * as a page or a poster. The page and the picture hold nothing but what the answer says.
 */
export type FlowPart={nodes:{id:string;text:string;decision:boolean}[];links:{from:string;to:string;when:string}[]};
export type Block={kind:'head'|'text'|'item'|'code';text:string;mark?:string;level?:number}|{kind:'table';rows:string[][];right?:boolean[]}|({kind:'flow'}&FlowPart);

const label=(text:string)=>text.trim().replace(/^"|"$/g,'').replace(/#quot;/g,'"').replace(/<br\s*\/?>/g,' ').trim();
/** The part of Mermaid the answers are written in: boxes, questions and arrows. */
export function flowOf(source:string):FlowPart|undefined{
  const nodes=new Map<string,FlowPart['nodes'][number]>(),links:FlowPart['links']=[];
  const read=(part:string)=>{
    const m=/^([A-Za-z]\w*)\s*(?:\[(.*)\]|\{(.*)\}|\((.*)\))?$/.exec(part.trim());
    if(!m)return;
    const text=m[2]??m[3]??m[4];
    if(text!==undefined||!nodes.has(m[1]))nodes.set(m[1],{id:m[1],text:label(text??m[1]),decision:m[3]!==undefined});
    return m[1];
  };
  for(const raw of source.split('\n')){
    const row=raw.trim();
    if(!row||/^(flowchart|graph)\b/.test(row))continue;
    const link=/^(.+?)\s*-->\s*(?:\|(.*?)\|)?\s*(.+)$/.exec(row);
    if(!link){if(!read(row))return;continue;}
    const from=read(link[1]),to=read(link[3]);
    if(!from||!to)return;
    links.push({from,to,when:label(link[2]??'')});
  }
  return links.length?{nodes:[...nodes.values()],links}:undefined;
}

/** The few marks models use when they answer: headings, lists, tables, diagrams. Anything else is shown as it was written. */
export function blocksOf(text:string):Block[]{
  const out:Block[]=[],lines=plainBreaks(text.replace(/\r\n?/g,'\n')).split('\n'),fences=markdownFences(lines);
  for(let i=0;i<lines.length;i++){
    const line=lines[i].trim(),fence=fences[i];
    if(fence?.kind==='open'){
      if(fence.listItem)out.push({kind:'item',text:'',mark:/\d/.test(fence.listItem)?fence.listItem.replace(')','.'): '•'});
      const inside:string[]=[];
      while(fences[i+1]?.kind==='code')inside.push(lines[++i]);
      if(fences[i+1]?.kind==='close')i++;
      const flow=fence.info.trim()==='mermaid'?flowOf(inside.join('\n')):undefined;
      if(flow)out.push({kind:'flow',...flow});else if(inside.some(l=>l.trim()))out.push({kind:'code',text:inside.join('\n')});
      continue;
    }
    if(!line||/^(-{3,}|\*{3,}|_{3,})$/.test(line))continue;
    const last=out.at(-1);
    if(/^\|.*\|$/.test(line)){
      const cells=line.slice(1,-1).split(/(?<!\\)\|/).map(c=>c.trim().replace(/\\\|/g,'|'));
      if(cells.every(c=>/^:?-{2,}:?$/.test(c))){if(last?.kind==='table'&&cells.some(c=>/^-+:$/.test(c)))last.right=cells.map(c=>/^-+:$/.test(c));continue;}
      if(last?.kind==='table')last.rows.push(cells);else out.push({kind:'table',rows:[cells]});
      continue;
    }
    const own=/^\*\*([^*]{1,60})\*\*:?$/.exec(line),head=own?['','###',own[1]]:/^(#{1,6})\s+(.+)$/.exec(line);
    const item=/^([-*•]|\d{1,2}[.)])\s+(.+)$/.exec(line)??(fences[i+1]?.kind==='open'?/^([-*•]|\d{1,9}[.)])$/.exec(line):null);
    out.push(head?{kind:'head',text:head[2],level:head[1].length}:item?{kind:'item',mark:/\d/.test(item[1])?item[1].replace(')','.'):'•',text:item[2]??''}:{kind:'text',text:line});
  }
  return out;
}

export type Piece={kind:'text'|'bold'|'code';text:string}|{kind:'link';text:string;href:string};
const shortAddress=(url:string)=>url.replace(/^https?:\/\/(www\.)?/,'').replace(/^(.{42}).+$/,'$1…');
/** Bold words, code and web addresses inside one line. */
export const piecesOf=(text:string):Piece[]=>[...text.matchAll(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>"'()[\]|]+)|\*\*([^*]+)\*\*|(?<!`)(?<ticks>`+)(?!`)(?<code>.*?)(?<!`)\k<ticks>(?!`)|[^[h*`]+|[^]/g)].reduce<Piece[]>((out,m)=>{
  if(m[1])out.push({kind:'link',text:m[1],href:m[2]});
  else if(m[3])out.push({kind:'link',text:shortAddress(m[3]),href:m[3]});
  else if(m[4])out.push({kind:'bold',text:m[4]});
  else if(m.groups?.code!==undefined)out.push({kind:'code',text:m.groups.code});
  else{const last=out.at(-1);if(last?.kind==='text')last.text+=m[0];else out.push({kind:'text',text:m[0]});}
  return out;
},[]);

const escape=(text:string)=>text.replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'})[c]!);
const wide=(text:string)=>[...text].reduce((sum,c)=>sum+(c.charCodeAt(0)>0x2e7f?13:7.4),0);
function wrap(text:string,most:number){
  const lines:string[]=[''];
  for(const word of text.split(/(?<=\s)/)){
    for(const part of wide(word)>most?word.match(/.{1,10}/g)!:[word]){
      if(lines.at(-1)&&wide(lines.at(-1)!+part.trimEnd())>most)lines.push('');
      lines[lines.length-1]+=part;
    }
  }
  return lines.map(l=>l.trim()).filter(Boolean);
}
/** Draws the diagram. Colors come from the page around it. */
export function flowSvg({nodes,links}:FlowPart):string{
  const g=new graphlib.Graph({multigraph:true}).setGraph({rankdir:'TB',nodesep:28,ranksep:46,marginx:4,marginy:4}).setDefaultEdgeLabel(()=>({}));
  const shape=new Map(nodes.map(n=>{
    const lines=wrap(n.text,n.decision?130:160),w=Math.max(84,...lines.map(wide))+(n.decision?56:28),h=lines.length*18+(n.decision?34:20);
    g.setNode(n.id,{width:w,height:h});
    return [n.id,lines];
  }));
  links.forEach((l,i)=>g.setEdge(l.from,l.to,{width:l.when?wide(l.when)+16:0,height:l.when?20:0,labelpos:'c'},String(i)));
  layout(g);
  const {width=0,height=0}=g.graph() as {width?:number;height?:number},r=(n:number)=>Math.round(n*10)/10;
  const lines=links.map((l,i)=>{
    const {points,x,y}=g.edge(l.from,l.to,String(i)) as {points:{x:number;y:number}[];x:number;y:number},end=points.at(-1)!,before=points.at(-2)!;
    let d='M'+r(points[0].x)+' '+r(points[0].y);
    for(let k=1;k<points.length-1;k++)d+=' Q'+r(points[k].x)+' '+r(points[k].y)+' '+(k===points.length-2?r(end.x)+' '+r(end.y):r((points[k].x+points[k+1].x)/2)+' '+r((points[k].y+points[k+1].y)/2));
    if(points.length===2)d+=' L'+r(end.x)+' '+r(end.y);
    const a=Math.atan2(end.y-before.y,end.x-before.x),tip=(t:number)=>r(end.x-8*Math.cos(a+t))+' '+r(end.y-8*Math.sin(a+t));
    return '<path class="fl" d="'+d+'"/><path class="fa" d="M'+r(end.x)+' '+r(end.y)+' L'+tip(.45)+' L'+tip(-.45)+' Z"/>'+
      (l.when?'<rect class="fw" x="'+r(x-wide(l.when)/2-8)+'" y="'+r(y-10)+'" width="'+r(wide(l.when)+16)+'" height="20" rx="10"/><text class="ft" x="'+r(x)+'" y="'+r(y+4)+'">'+escape(l.when)+'</text>':'');
  }).join('');
  const boxes=nodes.map(n=>{
    const {x,y,width:w,height:h}=g.node(n.id),text=shape.get(n.id)!;
    return (n.decision?'<path class="fd" d="M'+r(x-w/2)+' '+r(y)+' L'+r(x-w/2+20)+' '+r(y-h/2)+' H'+r(x+w/2-20)+' L'+r(x+w/2)+' '+r(y)+' L'+r(x+w/2-20)+' '+r(y+h/2)+' H'+r(x-w/2+20)+' Z"/>':
      '<rect class="fb" x="'+r(x-w/2)+'" y="'+r(y-h/2)+'" width="'+r(w)+'" height="'+r(h)+'" rx="8"/>')+
      text.map((t,i)=>'<text class="ft'+(n.decision?' on':'')+'" x="'+r(x)+'" y="'+r(y+(i-(text.length-1)/2)*18+4.5)+'">'+escape(t)+'</text>').join('');
  }).join('');
  return '<svg class="flow-picture" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 '+Math.ceil(width)+' '+Math.ceil(height)+'" width="'+Math.ceil(width)+'" height="'+Math.ceil(height)+'" role="img">'+lines+boxes+'</svg>';
}

// ---- The answer as a page or a poster ----
export type Look='text'|'page'|'poster';
const inline=(text:string)=>piecesOf(text).map(p=>p.kind==='link'?'<a href="'+escape(p.href)+'" target="_blank" rel="noopener noreferrer">'+escape(p.text)+'</a>':
  p.kind==='bold'?'<b>'+escape(p.text)+'</b>':p.kind==='code'?'<code>'+escape(p.text)+'</code>':escape(p.text)).join('');
type Section={title:string;sub:boolean;blocks:Block[]};
export function partsOf(text:string,locale:AppLocale='ko'){
  const blocks=blocksOf(text),lead:string[]=[],facts:[string,string][]=[];
  let i=0;
  while(blocks[i]?.kind==='text')lead.push((blocks[i++] as {text:string}).text);
  // Short facts right after the conclusion are the numbers a decision hangs on.
  const run:[string,string][]=[];
  for(let k=i;blocks[k]?.kind==='item';k++){const m=/^\*\*([^*]{1,24}?):\*\*\s*(.{1,44})$/.exec((blocks[k] as {text:string}).text);if(!m){run.length=0;break;}run.push([m[1],m[2]]);}
  if(run.length&&run.length<=4){facts.push(...run);i+=run.length;}
  const sections:Section[]=[];
  for(const b of blocks.slice(i)){
    if(b.kind==='head')sections.push({title:b.text,sub:(b.level??2)>2,blocks:[]});
    else{if(!sections.length)sections.push({title:'',sub:false,blocks:[]});sections.at(-1)!.blocks.push(b);}
  }
  // Only lists of citations move into the footer. A source section can also contain user prose.
  const sourceTitle=tr(locale,'출처');
  const isSources=(s:Section)=>(s.title==='출처'||s.title===sourceTitle)&&s.blocks.length>0&&
    s.blocks.every(b=>b.kind==='item'&&piecesOf(b.text).some(p=>p.kind==='link'));
  return {lead,facts,sections:sections.filter(s=>!isSources(s)),sources:sections.filter(isSources).flatMap(s=>s.blocks.flatMap(b=>b.kind==='item'?[b.text]:[]))};
}

const time=/^(약\s*)?(\d{1,2}:\d{2}(?:\s*[~–-]\s*\d{1,2}:\d{2})?)\s*[:·]?\s*(.*)$/;
function blockHtml(blocks:Block[],poster:boolean):string{
  let out='';
  for(let i=0;i<blocks.length;i++){
    const b=blocks[i];
    if(b.kind==='item'){
      const items=[b];
      while(blocks[i+1]?.kind==='item'&&((blocks[i+1] as typeof b).mark==='•')===(b.mark==='•'))items.push(blocks[++i] as typeof b);
      if(b.mark==='•')out+='<ul>'+items.map(it=>{const box=/^\[( |x)\]\s*/i.exec(it.text);return '<li'+(box?' class="todo"':'')+'>'+inline(it.text.slice(box?.[0].length??0))+'</li>';}).join('')+'</ul>';
      else out+='<ol>'+items.map(it=>{const at=time.exec(it.text);return '<li><i'+(at?' class="at"':'')+'>'+(at?escape((at[1]??'')+at[2]):escape(it.mark?.replace(/\.$/,'')??''))+'</i><span>'+inline(at?at[3]:it.text)+'</span></li>';}).join('')+'</ol>';
    }else if(b.kind==='table'){
      const [head,...rows]=b.rows,right=(k:number)=>b.right?.[k]??(k>0&&rows.every(row=>isNumeric(row[k]??'')));
      // Two or three subjects side by side read better as cards on a poster.
      if(poster&&rows.length>1&&rows.length<4&&head.length>2)out+='<div class="cards n'+rows.length+'">'+rows.map(row=>'<div><h3>'+inline(row[0])+'</h3><dl>'+head.slice(1).map((h,k)=>'<dt>'+inline(h)+'</dt><dd>'+inline(row[k+1]??'')+'</dd>').join('')+'</dl></div>').join('')+'</div>';
      else out+='<table><thead><tr>'+head.map((h,k)=>'<th'+(right(k)?' class="r"':'')+'>'+inline(h)+'</th>').join('')+'</tr></thead><tbody>'+rows.map(row=>'<tr>'+row.map((c,k)=>'<td'+(right(k)?' class="r"':'')+'>'+inline(c)+'</td>').join('')+'</tr>').join('')+'</tbody></table>';
    }else if(b.kind==='flow')out+='<div class="flow">'+flowSvg(b)+'</div>';
    else if(b.kind==='code')out+='<pre>'+escape(b.text)+'</pre>';
    else if(b.kind==='text')out+='<p>'+inline(b.text)+'</p>';
  }
  return out;
}

/** Typography shared by the exported page, slide, and card. The inline root lang survives PNG painting. */
export function exportTypography(selector:string){
  const cjk=[
    ['ja','"Hiragino Sans","Yu Gothic","Noto Sans JP"'],
    ['zh-Hans','"PingFang SC","Microsoft YaHei","Noto Sans SC"'],
    ['zh-Hant','"PingFang TC","Microsoft JhengHei","Noto Sans TC"'],
  ];
  return selector+'{font-family:Pretendard,system-ui,sans-serif;word-break:normal;overflow-wrap:anywhere}'+
    selector+':lang(ko){font-family:Pretendard,"Apple SD Gothic Neo","Malgun Gothic","Noto Sans KR",system-ui,sans-serif;word-break:keep-all}'+
    cjk.map(([language,faces])=>selector+':lang('+language+'){font-family:'+faces+',system-ui,sans-serif;line-break:strict}').join('');
}

/** Supplies a default for generated HTML while keeping the language declared by its author. */
export function withPageLanguage(html:string,locale:AppLocale):string{
  const {prefix,rest,root,language}=pageRoot(html);
  if(!root)return prefix+'<html lang="'+locale+'">'+rest+'</html>';
  return language!==undefined?html:prefix+root.replace(/>$/,' lang="'+locale+'">')+rest.slice(root.length);
}

const base=exportTypography('.sheet')+'.sheet,.sheet *{box-sizing:border-box}.sheet{-webkit-font-smoothing:antialiased;font-variant-numeric:tabular-nums}'+
  '.sheet h1,.sheet h2,.sheet h3,.sheet p,.sheet ul,.sheet ol,.sheet dl,.sheet dd{margin:0;padding:0}.sheet ul,.sheet ol{list-style:none}.sheet a{color:inherit;text-underline-offset:3px}.sheet table{width:100%;border-collapse:collapse}.sheet .r{text-align:right;white-space:nowrap}.sheet pre{white-space:pre-wrap;font-size:.85em}'+
  '.sheet .flow{overflow-x:auto;text-align:center}.sheet .flow svg{max-width:100%;height:auto}.fl{fill:none;stroke:#8b968f;stroke-width:1.6}.fa{fill:#8b968f}.fb{fill:#fff;stroke:#0f5c45;stroke-width:1.4}.fd{fill:#0f5c45}.fw{fill:#e3efe9}.ft{font-size:13px;text-anchor:middle;fill:#17231d}.ft.on{fill:#fff;font-weight:600}';
const page='.page{max-width:820px;margin:0 auto;padding:64px 56px 48px;background:#fff;color:#1b1d1c;font-size:16px;line-height:1.75}.page .over{font-size:13px;color:#6b746f}.page h1{margin:6px 0 22px;font-size:32px;line-height:1.3;letter-spacing:-.02em}.page .lead{padding:18px 22px;border-radius:12px;background:#eef5f1;font-size:18px;line-height:1.65}.page .lead p+p{margin-top:8px}'+
  '.page .facts{display:flex;flex-wrap:wrap;gap:14px 36px;margin-top:24px}.page .facts small{display:block;font-size:13px;color:#6b746f}.page .facts strong{font-size:22px;letter-spacing:-.01em}.page h2{margin:40px 0 12px;font-size:21px;letter-spacing:-.01em}.page h3{margin:22px 0 6px;font-size:16px}.page p+p{margin-top:10px}.page ul li{position:relative;padding-left:18px}.page li+li{margin-top:6px}.page ul li:before{content:"";position:absolute;left:3px;top:.75em;width:5px;height:5px;border-radius:50%;background:#0f5c45}.page ul li.todo:before{left:0;top:.42em;width:11px;height:11px;border-radius:3px;background:none;border:1.5px solid #0f5c45}'+
  '.page ol li{display:grid;grid-template-columns:auto 1fr;gap:12px;align-items:baseline}.page ol i{min-width:24px;font-style:normal;font-weight:700;color:#0f5c45}.page th{padding:10px 12px;text-align:left;font-size:13px;color:#4d5651;border-bottom:2px solid #1b1d1c}.page td{padding:11px 12px;border-bottom:1px solid #e2e6e3;vertical-align:top}.page td:first-child{font-weight:600}.page .flow{margin:16px 0}.page footer{margin-top:48px;padding-top:16px;border-top:1px solid #e2e6e3;font-size:13px;color:#6b746f}@media(max-width:640px){.page{padding:32px 20px}}@media print{.page{padding:0}}';
const poster='.poster{width:1080px;margin:0 auto;background:#efece4;color:#17231d;font-size:23px;line-height:1.55}.poster .hero{padding:76px 72px 116px;background:#0b3d2e;color:#fff}.poster .over{font-size:22px;font-weight:600;color:#9fd8bd}.poster h1{margin:14px 0 26px;font-size:62px;line-height:1.16;letter-spacing:-.035em}.poster .lead{max-width:900px;font-size:28px;line-height:1.55;color:#dceee5}.poster .lead p+p{margin-top:10px}'+
  '.poster .facts{display:grid;grid-auto-flow:column;grid-auto-columns:1fr;gap:18px;margin:-68px 56px 0;position:relative}.poster .facts div{padding:26px 28px;border-radius:22px;background:#fff;box-shadow:0 14px 34px rgba(11,61,46,.16)}.poster .facts small{display:block;font-size:19px;color:#5d6a63}.poster .facts strong{display:block;margin-top:4px;font-size:34px;line-height:1.2;letter-spacing:-.025em;color:#0b3d2e}.poster .facts div:first-child{background:#ffc94d}.poster .facts div:first-child small{color:#5b4508}'+
  '.poster main{display:grid;gap:22px;padding:34px 56px 20px}.poster .plain main{padding-top:0;margin-top:-68px;position:relative}.poster section{padding:36px 40px;border-radius:26px;background:#fff}.poster h2{margin-bottom:20px;font-size:32px;letter-spacing:-.025em}.poster h3{font-size:25px;letter-spacing:-.02em}.poster section>h3{margin:18px 0 10px}.poster p+p,.poster p+ul,.poster p+ol,.poster p+table,.poster p+.cards{margin-top:16px}'+
  '.poster ul{display:grid;grid-template-columns:1fr 1fr;gap:12px}.poster ul li{padding:16px 20px;border-radius:16px;background:#f3f6f4;font-size:21px}.poster ul li.todo{padding-left:52px;position:relative}.poster ul li.todo:before{content:"";position:absolute;left:18px;top:21px;width:19px;height:19px;border:2.5px solid #0f7a58;border-radius:6px}.poster ul li:only-child,.poster ul li:last-child:nth-child(odd){grid-column:1/-1}'+
  '.poster ol li{position:relative;display:grid;grid-template-columns:auto 1fr;gap:22px;align-items:start;padding-bottom:20px}.poster ol li:last-child{padding-bottom:0}.poster ol i{display:grid;place-items:center;min-width:46px;height:46px;padding:0 14px;border-radius:23px;background:#0f7a58;color:#fff;font-style:normal;font-weight:700;font-size:21px;white-space:nowrap}.poster ol i.at{min-width:158px;background:#e3efe9;color:#0b3d2e}.poster ol span{padding-top:5px}'+
  '.poster .cards{display:grid;gap:16px}.poster .cards.n2{grid-template-columns:1fr 1fr}.poster .cards.n3{grid-template-columns:1fr 1fr 1fr}.poster .cards>div{padding:26px;border-radius:20px;background:#f3f6f4}.poster .cards>div:first-child{background:#e3efe9;box-shadow:inset 0 0 0 3px #0f7a58}.poster .cards dt{margin-top:14px;font-size:17px;color:#5d6a63}.poster .cards dd{font-size:21px;font-weight:600;line-height:1.4}'+
  '.poster th{padding:0 14px 14px;text-align:left;font-size:19px;color:#5d6a63}.poster td{padding:16px 14px;border-top:2px solid #e8ece9;font-size:21px;vertical-align:top}.poster td:first-child{font-weight:700}.poster .flow svg{min-width:62%}.poster footer{padding:14px 64px 48px;font-size:17px;line-height:1.6;color:#5d6a63}';

/** One file that needs nothing else. Well-formed, so it can also be painted into a picture. */
export function sheetOf(board:string,title:string,text:string,look:Exclude<Look,'text'>,made='',locale:AppLocale='ko'){
  const lang=locale,{lead,facts,sections,sources}=partsOf(text,locale),big=look==='poster',over=board&&board!==title?'<div class="over">'+escape(board)+'</div>':'';
  const top=over+'<h1>'+escape(title)+'</h1>'+(lead.length?'<div class="lead">'+lead.map(l=>'<p>'+inline(l)+'</p>').join('')+'</div>':'');
  const tiles=facts.length?'<div class="facts">'+facts.map(([k,v])=>'<div><small>'+escape(k)+'</small><strong>'+inline(v)+'</strong></div>').join('')+'</div>':'';
  // A smaller heading belongs to the section above it.
  const whole:{title:string;html:string;own?:boolean}[]=[];
  for(const s of sections){const html=blockHtml(s.blocks,big);if(s.sub&&whole.some(w=>w.title&&!w.own)&&whole.length)whole.at(-1)!.html+='<h3>'+inline(s.title)+'</h3>'+html;else whole.push({title:s.title,html,own:s.sub});}
  const body=whole.map(s=>'<section>'+(s.title?'<h2>'+inline(s.title)+'</h2>':'')+s.html+'</section>').join('');
  const foot='<footer>'+(sources.length?'<div>'+escape(tr(locale,'출처'))+' · '+sources.map(inline).join(' · ')+'</div>':'')+'<div>'+escape(tr(locale,'Anthill에서 만듦')+(made?' · '+made:''))+'</div></footer>';
  const markup=big?'<div class="sheet poster" lang="'+lang+'"><div class="'+(tiles?'':'plain')+'"><header class="hero">'+top+'</header>'+tiles+'<main>'+body+'</main></div>'+foot+'</div>':'<div class="sheet page" lang="'+lang+'">'+top+tiles+body+foot+'</div>';
  const css=base+(big?poster:page);
  return {markup,css,html:'<!doctype html><html lang="'+lang+'"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+escape(title)+'</title><style>body{margin:0;background:'+(big?'#efece4':'#fff')+'}'+css+'</style></head><body>'+markup+'</body></html>'};
}
