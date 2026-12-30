/*
 * Cards that part like drops, after the idea of libraries.dev/gooey. While cards part or meet, their bodies are drawn as one
 * liquid sheet: blurred together and cut sharp again, so whatever comes close flows into one shape and lets go round.
 * The cards themselves show only what is written on them meanwhile. That is never blurred.
 */
export type XY={x:number;y:number};
export type Box=XY&{width:number;height:number};
export const GOO={duration:720,/** Quick at first and slow where cards let go of each other. Nothing swings back. */easing:'cubic-bezier(.32,.72,.22,1)',step:18,stagger:110,most:40,/** How far the bodies reach out for each other. */blur:19};

/** The curve of a CSS cubic-bezier. */
export function bezier(x1:number,y1:number,x2:number,y2:number){
  const at=(t:number,a:number,b:number)=>3*(1-t)*(1-t)*t*a+3*(1-t)*t*t*b+t*t*t;
  return (x:number)=>{
    if(x<=0)return 0;if(x>=1)return 1;
    let low=0,high=1;
    for(let i=0;i<24;i++){const t=(low+high)/2;if(at(t,x1,x2)<x)low=t;else high=t;}
    return at((low+high)/2,y1,y2);
  };
}
export const easeGoo=bezier(.32,.72,.22,1);

const clamp=(v:number,low:number,high:number)=>Math.max(low,Math.min(high,v)),soft=(v:number)=>{const t=clamp(v,0,1);return t*t*(3-2*t);};
/** The space between two boxes along each axis. Below zero they overlap there. */
export const between=(a:Box,b:Box)=>({x:Math.max(a.x,b.x)-Math.min(a.x+a.width,b.x+b.width),y:Math.max(a.y,b.y)-Math.min(a.y+a.height,b.y+b.height)});
/** How far apart two boxes are. */
export const apart=(a:Box,b:Box)=>{const gap=between(a,b);return Math.hypot(Math.max(0,gap.x),Math.max(0,gap.y));};

/** Whether one box runs into another on its straight way from the middle of a third. A slight touch does not count. */
export function crosses(from:Box,to:Box,other:Box){
  const x=from.x+from.width/2,y=from.y+from.height/2,dx=to.x+to.width/2-x,dy=to.y+to.height/2-y;
  const near=(at:number,by:number,low:number,high:number):[number,number]=>by?[Math.min((low-at)/by,(high-at)/by),Math.max((low-at)/by,(high-at)/by)]:at>low&&at<high?[0,1]:[1,0];
  const w=to.width*.3,h=to.height*.3,a=near(x,dx,other.x-w,other.x+other.width+w),b=near(y,dy,other.y-h,other.y+other.height+h);
  return Math.max(a[0],b[0],0)<Math.min(a[1],b[1],1);
}

/** How much smaller a card has to be to fit into another one. It starts or ends that small, or it would stick out behind it. */
export const within=(a:Pick<Box,'width'|'height'>,b:Pick<Box,'width'|'height'>):XY=>({x:Math.min(1,b.width/(a.width||1)),y:Math.min(1,b.height/(a.height||1))});
export const grow=(from:XY,k:number):XY=>({x:from.x+(1-from.x)*k,y:from.y+(1-from.y)*k});
/** How liquid the bodies are at a moment between 0 and 1. They start and end as plain cards, so nothing jumps. */
export const liquid=(t:number)=>soft(t/.14)*(1-soft((t-.42)/.46));
/** The same while cards flow into one: the last of it is that one card. */
export const merging=(t:number)=>soft(t/.3)*(1-soft((t-.72)/.26));

/** What is left of the card that others came out of. */
export const leaving=(t:number)=>1-soft(t/.24);
/** How much of its own color a card that parts has. */
export const tinting=(t:number)=>soft((t-.1)/.38);

export interface Body{box:Box;fill:string;line:string;width:number;radius:number;path?:{d:string;box:Box};/** How large a card in the middle of this shape can be without sticking out, as a share of its box. */room?:number;/** What draws the body on the card itself. */part:Element;pseudo?:string}
/** Whether nothing of a color would be seen. The last number of an opaque one is its blue. */
export const clear=(color:string)=>!color||color==='transparent'||color==='none'||/^(?:rgba|hsla)\([^)]*,\s*0(?:\.0+)?%?\s*\)$|\/\s*0(?:\.0+)?%?\s*\)$/.test(color);

/** What a card is made of, and where its body is inside the box of its node. */
export function bodyOf(el:HTMLElement,zoom:number):Body|undefined{
  const card=el.querySelector<HTMLElement>('.flow-node,.flow-group');
  if(!card)return;
  const own=getComputedStyle(card),at=el.getBoundingClientRect();
  const inside=(part:Element):Box=>{const r=part.getBoundingClientRect();return {x:(r.left-at.left)/zoom,y:(r.top-at.top)/zoom,width:r.width/zoom,height:r.height/zoom};};
  const radius=(style:CSSStyleDeclaration,box:Box)=>{const r=parseFloat(style.borderTopLeftRadius)||0;return Math.min(style.borderTopLeftRadius.endsWith('%')?box.width*r/100:r,box.height/2,box.width/2);};
  const path=card.querySelector<SVGPathElement>(':scope>.node-shape>path');
  if(path){
    const style=getComputedStyle(path),box=inside(path);
    // A shape that is not drawn has nothing to flow.
    if(!box.width||!box.height||clear(style.fill)||style.fill.startsWith('url'))return;
    const own=path.getBBox(),room=[1,.9,.8,.7,.6].find(k=>[-1,1].every(x=>[-1,1].every(y=>path.isPointInFill({x:own.x+own.width*(1+x*k*.97)/2,y:own.y+own.height*(1+y*k*.97)/2}))))??.5;
    return {box,room,fill:style.fill,line:clear(style.stroke)?'none':style.stroke,width:clear(style.stroke)?0:parseFloat(style.strokeWidth)||0,radius:0,path:{d:path.getAttribute('d')??'',box:own},part:path};
  }
  for(const part of card.querySelectorAll<HTMLElement>(':scope>.face,:scope>.group-frame')){
    const style=getComputedStyle(part),box=inside(part);
    if(clear(style.backgroundColor)||!box.width)continue;
    const edge=style.boxShadow.match(/((?:rgba?|color|oklab|oklch)\([^)]*\)) 0px 0px 0px ([\d.]+)px inset/),thick=parseFloat(style.borderTopWidth)||0;
    // Only a rule above it, or a head of another color: not one body.
    const head=getComputedStyle(part,'::before'),tinted=head.content!=='none'&&head.position==='absolute'&&!clear(head.backgroundColor);
    if(thick&&!parseFloat(style.borderLeftWidth)||tinted&&parseFloat(head.height)<box.height*.9)return;
    return {box,fill:tinted?head.backgroundColor:style.backgroundColor,line:thick?style.borderTopColor:edge?.[1]??'none',width:thick||Number(edge?.[2])||0,radius:radius(style,box),part,...(tinted&&{pseudo:'::before'})};
  }
  // A card with a file on it is painted behind its parts.
  const under=getComputedStyle(card,'::before');
  if(!clear(under.backgroundColor)&&under.content!=='none'&&under.position==='absolute')return {box:inside(card),fill:under.backgroundColor,line:own.getPropertyValue('--s-line').trim()||'none',width:1,radius:parseFloat(under.borderTopLeftRadius)||0,part:card,pseudo:'::before'};
}

let pot:CanvasRenderingContext2D|null|undefined;
type Color=readonly [number,number,number];
/** Colors laid over each other as one plain color, or nothing where the board would show through. */
function mixed(...colors:string[]):Color|undefined{
  pot??=Object.assign(document.createElement('canvas'),{width:1,height:1}).getContext('2d',{willReadFrequently:true});
  if(!pot)return;
  pot.clearRect(0,0,1,1);
  for(const color of colors){if(color==='none')continue;pot.fillStyle='#000';pot.fillStyle=color;pot.fillRect(0,0,1,1);}
  const [r,g,b,a]=pot.getImageData(0,0,1,1).data;
  return a>235?[r,g,b]:undefined;
}

const SVG='http://www.w3.org/2000/svg';
let count=0;
/**
 * The liquid sheet for some bodies. Returns what draws a moment of it, and which cards are on it.
 * As long as they are one body they have one color, that of the card they part from or go into.
 * A card that is gone afterwards is one of the bodies at first, and shrinks away between the others.
 */
export function pour(bodies:ReadonlyMap<string,Body>,reach:Box,common?:Pick<Body,'fill'|'line'>,cores:readonly {body:Body;at:XY}[]=[]){
  const make=<K extends keyof SVGElementTagNameMap>(tag:K,set:Record<string,string|number>={},...inside:Element[])=>{const el=document.createElementNS(SVG,tag);for(const [k,v] of Object.entries(set))el.setAttribute(k,String(v));el.append(...inside);return el;};
  const sheet=make('svg',{class:'glide-goo','aria-hidden':'true'}),defs=make('defs'),shapes=new Map<string,{g:SVGGElement;own:Color;first:Color}[]>(),n=++count;
  const colors=new Map([...bodies].flatMap(([id,b])=>{const fill=mixed(b.fill),line=mixed(b.fill,b.line);return fill?[[id,{fill,line:line??fill}] as const]:[];}));
  if(!colors.size)return;
  const base=common&&mixed(common.fill),shared=base&&{fill:base,line:mixed(common.fill,common.line)??base},tone=(a:Color,b:Color,k:number)=>'rgb('+a.map((v,i)=>Math.round(v+(b[i]-v)*k)).join()+')';
  const rim=Math.max(...[...colors.keys()].map(id=>bodies.get(id)!.width)),blurs:SVGFEGaussianBlurElement[]=[],cuts:SVGFEColorMatrixElement[]=[],layers:SVGGElement[]=[],hearts:(Box&{el:SVGRectElement;radius:number})[]=[];
  // Only the cut is drawn, never the cards under it: their corners would stick out of the liquid like ears.
  // The border is the same shape in its color below, and the body on it is a border smaller all around.
  for(const kind of rim?['line','fill'] as const:['fill'] as const){
    const blur=make('feGaussianBlur',{in:'SourceGraphic',stdDeviation:.01,result:'b'}),cut=make('feColorMatrix',{in:'b',values:'1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0 1 0'});
    const id='goo-'+n+'-'+kind,filter=make('filter',{id,filterUnits:'userSpaceOnUse',x:reach.x,y:reach.y,width:reach.width,height:reach.height,'color-interpolation-filters':'sRGB'},blur,cut);
    if(kind==='fill'&&rim)filter.append(make('feMorphology',{operator:'erode',radius:rim}));
    const layer=make('g',{filter:'url(#'+id+')'});
    for(const {body:{box,fill,line,radius},at} of cores){
      const color=kind==='fill'?mixed(fill):mixed(fill,line)??mixed(fill);
      if(!color)continue;
      const el=make('rect',{fill:tone(color,color,0)});
      layer.append(el);hearts.push({el,x:at.x+box.x,y:at.y+box.y,width:box.width,height:box.height,radius});
    }
    for(const [id,color] of colors){
      const b=bodies.get(id)!,wide=b.path?b.width:0,g=make('g',wide?{'stroke-width':wide}:{});
      if(b.path){
        const own=b.path.box,shape=make('path',{d:b.path.d,transform:'translate('+b.box.x+' '+b.box.y+') scale('+b.box.width/(own.width||1)+' '+b.box.height/(own.height||1)+') translate('+-own.x+' '+-own.y+')'});
        g.append(shape);
      }else g.append(make('rect',{x:b.box.x,y:b.box.y,width:b.box.width,height:b.box.height,rx:b.radius}));
      layer.append(g);shapes.set(id,[...shapes.get(id)??[],{g,own:color[kind],first:shared?.[kind]??color[kind]}]);
    }
    defs.append(filter);layers.push(layer);blurs.push(blur);cuts.push(cut);
  }
  sheet.append(defs,...layers);
  return {sheet,on:new Set(colors.keys()),/** Where each body is now, how liquid they are, how much of its own color each one has, and how much is left of the cards they came out of. */draw(at:(id:string)=>XY&{/** Its size, if that is not its own yet. */by?:XY},much:number,own:number,left=0){
    for(const {el,x,y,width,height,radius} of hearts){for(const [k,v] of Object.entries({x:x+width*(1-left)/2,y:y+height*(1-left)/2,width:width*left,height:height*left,rx:radius*left}))el.setAttribute(k,v.toFixed(2));el.setAttribute('visibility',left>.02?'visible':'hidden');}
    for(const [id,parts] of shapes){const p=at(id),{box}=bodies.get(id)!,mid={x:box.x+box.width/2,y:box.y+box.height/2},grown=p.by&&(p.by.x<1||p.by.y<1)?' translate('+mid.x+' '+mid.y+') scale('+p.by.x.toFixed(4)+' '+p.by.y.toFixed(4)+') translate('+-mid.x+' '+-mid.y+')':'';for(const {g,own:color,first} of parts){g.setAttribute('transform','translate('+p.x.toFixed(2)+' '+p.y.toFixed(2)+')'+grown);const paint=tone(first,color,own);g.setAttribute('fill',paint);if(g.hasAttribute('stroke-width'))g.setAttribute('stroke',paint);}}
    const blur=Math.max(.01,GOO.blur*much),steep=Math.max(1,blur*2.2),low=.5-.09*much;
    for(const b of blurs)b.setAttribute('stdDeviation',blur.toFixed(2));
    for(const c of cuts)c.setAttribute('values','1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0 '+steep.toFixed(2)+' '+(.5-low*steep).toFixed(3));
  }};
}
