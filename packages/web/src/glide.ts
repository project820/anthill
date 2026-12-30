import {shortenDots} from './wireTip.ts';
import {GOO,apart,bezier,bodyOf,crosses,easeGoo,grow,within,liquid,leaving,merging,pour,tinting,type Body,type Box} from './goo.ts';
/*
 * How a board changes over: groups open and close, and everything around them makes room.
 * The new board is drawn at once and only looks as if it were still on its way. Every part of it is set by hand once per
 * frame, so that cards, sockets, frames and lines are never a frame apart.
 */
export const GLIDE={duration:440,easing:'cubic-bezier(.45,.05,.15,1)'};
/** The same pace as that easing, for a view that moves along with the cards. */
export const easeGlide=bezier(.45,.05,.15,1);
export type XY={x:number;y:number};
type Placed={id:string;parentId?:string;position:XY;hidden?:boolean;width?:number;height?:number;data:{item:{kind:string;collapsed?:boolean}}};

/** Where every node stands on the board. A node inside a group is stored relative to it. */
export function spotsOf(nodes:readonly Placed[]){
  const byId=new Map(nodes.map(n=>[n.id,n])),spots=new Map<string,XY>();
  const visit=(n:Placed,depth=0):XY=>{
    const known=spots.get(n.id);
    if(known)return known;
    const up=n.parentId&&depth<64?byId.get(n.parentId):undefined,at=up?visit(up,depth+1):{x:0,y:0},spot={x:at.x+n.position.x,y:at.y+n.position.y};
    spots.set(n.id,spot);
    return spot;
  };
  for(const n of nodes)visit(n);
  return spots;
}

export const COURSE=96;
/** Evenly spaced points along a line made of curves, so that two lines of any shape can turn into each other. */
export function course(d:string|null|undefined,count=COURSE):Float64Array|undefined{
  const n=d?.match(/-?\d*\.?\d+(?:e-?\d+)?/gi)?.map(Number);
  if(!n||!/^M[^A-Z]*(C[^A-Z]*)+$/.test(d!)||n.length<8||(n.length-2)%6||n.some(v=>!Number.isFinite(v)))return;
  const dots:number[]=[n[0],n[1]];
  for(let i=2;i<n.length;i+=6){
    const [x0,y0]=dots.slice(-2),[x1,y1,x2,y2,x3,y3]=n.slice(i,i+6),steps=16;
    for(let k=1;k<=steps;k++){const t=k/steps,u=1-t,a=u*u*u,b=3*u*u*t,c=3*u*t*t,e=t*t*t;dots.push(a*x0+b*x1+c*x2+e*x3,a*y0+b*y1+c*y2+e*y3);}
  }
  const far=[0];
  for(let i=2;i<dots.length;i+=2)far.push(far.at(-1)!+Math.hypot(dots[i]-dots[i-2],dots[i+1]-dots[i-1]));
  const all=far.at(-1)!,out=new Float64Array(count*2),step=all/(count-1);
  // A line runs straight into its socket under its head. That short piece keeps its own two points, or the head would lean.
  const end=n.length-6,lead=(i:number)=>{const [x0,y0,,,,,x1,y1]=n.slice(i-2,i+6),long=Math.hypot(x1-x0,y1-y0),k=i>2?far.length-1:16;return long>1&&long<24&&far[k]-far[k-16]<long+.05&&all>long*2.5?long:step;};
  const first=lead(2),last=all-lead(end);
  for(let k=0,at=0;k<count;k++){
    const want=!k?0:k===count-1?all:first+(last-first)*(k-1)/(count-3);
    while(at<far.length-2&&far[at+1]<want)at++;
    const span=far[at+1]-far[at],t=span?Math.min(1,(want-far[at])/span):0;
    out[k*2]=dots[at*2]+(dots[at*2+2]-dots[at*2])*t;out[k*2+1]=dots[at*2+1]+(dots[at*2+3]-dots[at*2+1])*t;
  }
  return out;
}
export const amid=(from:Float64Array,to:Float64Array,k:number)=>from.map((v,i)=>v+(to[i]-v)*k);
/** Stops short of the arrow, as the line does that it stands for. It is rounded through its points, or its corners would look cut off. */
const drawn=(line:Float64Array,like:Element)=>{const [start=0,end=0]=(like.getAttribute('data-tip')??'').split(' ').map(Number),p=shortenDots(line,start,end);const at=(x:number,y:number)=>x.toFixed(1)+' '+y.toFixed(1);let d='M'+at(p[0],p[1]);for(let i=2;i<p.length-2;i+=2)d+='Q'+at(p[i],p[i+1])+' '+at((p[i]+p[i+2])/2,(p[i+1]+p[i+3])/2);return d+'L'+at(p[p.length-2],p[p.length-1]);};

/** Moves a line along with its ends, each as far as its own card is off its place. */
export function follow(line:Float64Array,start:XY,end:XY){
  const last=line.length/2-1;
  return line.map((v,i)=>{const t=Math.max(0,Math.min(1,((i>>1)-1)/(last-2)));return v+(i%2?start.y*(1-t)+end.y*t:start.x*(1-t)+end.x*t);});
}

type Line={from:Float64Array;to:Float64Array;/** When an end sets off that keeps the pace of a drop. The others go along with the board. */ends?:readonly [number|undefined,number|undefined];/** As it was drawn, for as long as the page has no new one yet. */look?:Element;defs?:Element[];/** Drawn above all floors at this strength: an end goes into a closing group. */over?:string;ghost?:Element;host?:Element};
/** When a card that parts from another one sets off. All others leave at once. */
type Drops=ReadonlyMap<string,number>;
/** What the cards on their way look like at a moment. A change that comes in between goes on from there. */
interface Flow{much:number;own:number;common?:Pick<Body,'fill'|'line'>;bodies:Map<string,Body>;cards:Map<string,{by:XY;dim:number}>;/** Where the cards are that go into a closing group. */gone:Map<string,XY>;/** The cards themselves and the lines between them, for a change that lets them go on. */ghosts:Ghost[];wires:Map<string,Wire>;
  /** Groups whose size is changing, and those of them that open or close. */sized:ReadonlySet<string>;opening:string[];closing:Map<string,{head:string;note:string}>;/** How much of the bodies under these cards is to be seen. */fades:Map<string,number>}
interface Wire extends Joint{at:Float64Array;look:Element;defs:Element[];dim:string}
interface Run{flow:(time:number)=>Flow;shifts:Map<string,XY>;drops:Drops;lines:Map<string,Line>;clock:Animation;frame:number;end:()=>void}
interface Shot{flow?:Flow;shown:unknown;spots:Map<string,XY>;seen:Set<string>;shut:Set<string>;sizes:Map<string,{width:number;height:number;parts:Map<string,XY>;/** How a closed group looked. */look?:Element;body?:Body;/** The color of its floor and its layer, before it closes. */floor?:string;level?:string;/** How far its head and its count had come. */head?:string;note?:string}>;lines:Map<string,{at:Float64Array;look?:Element;/** Its heads and colors, which go with it when the page drops it. */defs?:Element[];dim?:string}>;/** The lines of that board. The new one has none inside a closed group. */edges:readonly Joint[];ghosts:Ghost[]}
type Joint={id:string;source:string;target:string};
/** What a closing group swallows. */
interface Ghost{id:string;el:HTMLElement;box:Box;room:boolean;body?:Body;/** How far it still was from its place. */off:XY;/** How much of it was to be seen. */dim:number}

const nodeOf=(root:Element,id:string)=>root.querySelector<HTMLElement>('.react-flow__node[data-id="'+CSS.escape(id)+'"]');
const lineOf=(root:Element,id:string)=>root.querySelector<SVGGElement>('.react-flow__edge[data-id="'+CSS.escape(id)+'"]');
const elapsed=(run:Run)=>run.clock.playState==='finished'?Infinity:Number(run.clock.currentTime??0);
/** How much of its way a card still has to go. */
const rest=(wait:number|undefined,time:number)=>1-(wait===undefined?easeGlide(time/GLIDE.duration):easeGoo((time-wait)/GOO.duration));
const offset=(run:Pick<Run,'shifts'|'drops'>,id:string,time:number):XY=>{const shift=run.shifts.get(id);if(!shift)return {x:0,y:0};const k=rest(run.drops.get(id),time);return {x:shift.x*k,y:shift.y*k};};
/** The course of a line right now. Its ends stay on their cards, whatever pace those keep. */
export function courseAt({from,to,ends}:Pick<Line,'from'|'to'|'ends'>,time:number){
  const slow=rest(undefined,time),mid=amid(from,to,1-slow);
  if(!ends)return mid;
  const own=(end:0|1):XY=>{const i=end?from.length-2:0,more=ends[end]===undefined?0:rest(ends[end],time)-slow;return {x:(from[i]-to[i])*more,y:(from[i+1]-to[i+1])*more};};
  return follow(mid,own(0),own(1));
}
// React Flow measures the sockets themselves, so only the drawing inside one may be on its way.
const EDGEWISE='.react-flow__handle>.socket-glyph,.pin-button,.node-flags,.group-name strong';
/** What sits along the edge of a group and moves when the group grows. */
function partsOf(card:HTMLElement,zoom:number){
  const at=card.getBoundingClientRect(),parts=new Map<string,XY>();
  for(const el of card.querySelectorAll<HTMLElement>(EDGEWISE)){
    const r=el.getBoundingClientRect();
    parts.set(partKey(el),{x:(r.left-at.left)/zoom,y:(r.top-at.top)/zoom});
  }
  return parts;
}
const partKey=(el:HTMLElement)=>{const socket=el.closest<HTMLElement>('.react-flow__handle');return socket?(socket.classList.contains('source')?'source:':'target:')+socket.dataset.handleid:el.classList[0]??el.tagName;};

export function createGlide(){
  let run:Run|undefined,shot:Shot|undefined;
  const stop=()=>{const was=run;run=undefined;was?.end();};
  return {
    get running(){return !!run;},
    stop,
    drop(){shot=undefined;},
    /** Remembers the board as it looks right now. Has to be called before the new one is drawn. */
    take(root:HTMLElement|null,now:readonly Placed[],next:readonly Placed[],shown:unknown,edges:readonly Joint[]){
      // A change that comes before the last one was drawn starts from the same picture.
      if(!root||shot)return;
      const zoom=new DOMMatrixReadOnly(getComputedStyle(root.querySelector('.react-flow__viewport')??root).transform).a||1;
      const spots=spotsOf(now),after=new Map(next.map(n=>[n.id,n])),time=run?elapsed(run):0;
      if(run)for(const id of run.shifts.keys()){const at=spots.get(id),off=offset(run,id,time);if(at)spots.set(id,{x:at.x+off.x,y:at.y+off.y});}
      const flow=run?.flow(time);
      if(flow)for(const [id,at] of flow.gone)spots.set(id,at);
      const seen=new Set(now.filter(n=>!n.hidden).map(n=>n.id)),shut=new Set(now.filter(n=>n.data.item.collapsed).map(n=>n.id)),sizes:Shot['sizes']=new Map(),lines:Shot['lines']=new Map(),ghosts:Ghost[]=[];
      for(const n of now){
        const to=after.get(n.id);
        if(n.data.item.kind==='group'&&!n.hidden&&to&&!to.hidden&&(to.width!==n.width||to.height!==n.height||flow?.sized.has(n.id))){
          const card=nodeOf(root,n.id)?.querySelector<HTMLElement>('.flow-group'),frame=card?.querySelector<HTMLElement>('.group-frame');
          if(card)sizes.set(n.id,{width:frame?.offsetWidth??n.width??0,height:frame?.offsetHeight??n.height??0,parts:partsOf(card,zoom),...(shut.has(n.id)&&!to.data.item.collapsed&&{look:nodeOf(root,n.id)!.cloneNode(true) as Element,body:flow?.bodies.get(n.id)??bodyOf(nodeOf(root,n.id)!,zoom)}),...((!shut.has(n.id)||flow?.closing.has(n.id))&&to.data.item.collapsed&&{...flow?.closing.get(n.id),floor:frame?getComputedStyle(frame).backgroundColor:undefined,level:getComputedStyle(nodeOf(root,n.id)!).zIndex})});
        }
        if(!n.hidden&&to?.hidden){
          const el=nodeOf(root,n.id),room=n.data.item.kind==='group'&&!n.data.item.collapsed;
          if(el)ghosts.push({id:n.id,el:el.cloneNode(true) as HTMLElement,box:{...spots.get(n.id)!,width:n.width??0,height:n.height??0},room,body:room?undefined:flow?.bodies.get(n.id)??bodyOf(el,zoom),off:run?offset(run,n.id,time):{x:0,y:0},dim:run?Number(getComputedStyle(el).opacity):1});
        }
      }
      // What was still going into another group goes on.
      for(const g of flow?.ghosts??[])if(after.get(g.id)?.hidden)ghosts.push(g);
      for(const el of root.querySelectorAll<SVGGElement>('.react-flow__edge')){
        const id=el.dataset.id!,going=run?.lines.get(id),at=going?courseAt(going,time):course(el.querySelector('.react-flow__edge-interaction')?.getAttribute('d')??el.querySelector('.react-flow__edge-path')?.getAttribute('d'));
        if(at)lines.set(id,{at,look:el.querySelector('.react-flow__edge-path')?.cloneNode(false) as Element|undefined,defs:[...el.querySelectorAll(':scope defs')].map(d=>d.cloneNode(true) as Element),dim:getComputedStyle(el).opacity});
      }
      const more=[...flow?.wires.values()??[]].filter(w=>!lines.has(w.id)&&after.get(w.source)?.hidden&&after.get(w.target)?.hidden);
      for(const w of more)lines.set(w.id,w);
      shot={flow,shown,spots,seen,shut,sizes,lines,edges:more.length?[...edges,...more]:edges,ghosts};
    },
    /** The new board is on the page. Sends everything on its way from where it was. */
    play(root:HTMLElement|null,now:readonly Placed[],shown:unknown,edges:readonly Joint[],courses:(id:string)=>string|undefined,skip:ReadonlySet<string>,moved:()=>void){
      const was=shot;
      if(!root||!was||was.shown===shown)return;
      shot=undefined;stop();
      const at=spotsOf(now),byId=new Map(now.map(n=>[n.id,n])),shifts=new Map<string,XY>(),extra:Element[]=[],hand:(readonly [Animation,number])[]=[];
      let passed=0;
      const go=(el:Element|null|undefined,frames:Keyframe[],timing:KeyframeAnimationOptions={})=>{if(!el)return;const a=el.animate(frames,{...GLIDE,fill:'backwards',...timing});a.pause();a.currentTime=0;hand.push([a,passed]);};
      const still='0px 0px',nowhere:XY={x:0,y:0},px=(p:XY)=>p.x+'px '+p.y+'px';
      const zoom=new DOMMatrixReadOnly(getComputedStyle(root.querySelector('.react-flow__viewport')??root).transform).a||1;
      let order=0;
      // Cards that part from another one take their own time, and each of them starts out of the one it belongs to.
      const drops=new Map<string,number>(),flows=new Set<string>(),sources=new Set<string>(),opened=new Map<string,string[]>(),small=new Map<string,XY>(),flow=was.flow,cards=flow?.cards;
      /** Goes on from how liquid the cards were when this change came in between. */
      const soaked=(much:number,t:number)=>Math.max(much,(flow?.much??0)*(1-Math.min(1,t/.3)**2));
      const live:{much:number;own:number;common?:Pick<Body,'fill'|'line'>;bodies:Map<string,Body>;on:ReadonlySet<string>;by:(id:string)=>XY|undefined;sheet:Element}[]=[];
      /** The bodies had begun to fade over the closed card. */
      const faded=(on:ReadonlySet<string>)=>Math.max(...[...on].map(id=>flow?.fades.get(id)??1));
      const boxOf=(n:Placed,spot:XY):Box=>({...spot,width:n.width??0,height:n.height??0});
      const rooms=new Set<string>();
      const part=(id:string,shift:XY,wait:number,room=false)=>{
        shifts.set(id,shift);drops.set(id,wait);
        go(nodeOf(root,id),[{translate:px(shift)},{translate:still}],{duration:GOO.duration,delay:wait,easing:GOO.easing});
        // The floor of a group inside has its full size at once, so it shows when the frame around it is wide enough.
        if(room)go(nodeOf(root,id),[{opacity:cards?.get(id)?.dim??0},{opacity:cards?.get(id)?.dim??0,offset:.34},{opacity:1,offset:.75},{opacity:1}],{duration:GOO.duration,delay:wait,easing:'linear'});
        else flows.add(id);
        if(room)rooms.add(id);
      };
      const inward=new Map<string,string[]>();
      for(const e of edges){const list=inward.get(e.target);if(list)list.push(e.source);else inward.set(e.target,[e.source]);}
      /** The card a new one grows out of. */
      const stem=(n:Placed)=>[(n.data.item as {parent?:string|null}).parent,...inward.get(n.id)??[]].find(id=>{const from=id?byId.get(id):undefined;return !!from&&from!==n&&!from.hidden&&from.parentId===n.parentId;});
      // A card that comes out of a group holds on to its line, so both take the same way.
      const held=new Map<string,XY>();
      for(const e of edges){
        const from=was.lines.get(e.id)?.at,to=from&&course(courses(e.id));
        if(!from||!to)continue;
        for(const [id,i] of [[e.source,0],[e.target,from.length-2]] as const)if(!was.seen.has(id)&&!held.has(id))held.set(id,{x:from[i]-to[i],y:from[i+1]-to[i+1]});
      }
      // What an opening group pushes aside keeps its pace, or the frame would run over it.
      const onward=(flow?.opening??[]).filter(id=>{const n=byId.get(id);return !!n&&!n.hidden&&!n.data.item.collapsed;});
      const opening=!!onward.length||now.some(n=>!n.hidden&&!n.data.item.collapsed&&was.shut.has(n.id)&&was.seen.has(n.id));
      for(const n of now){
        if(n.hidden||skip.has(n.id))continue;
        const to=at.get(n.id)!,from=was.spots.get(n.id);
        if(was.seen.has(n.id)&&from){
          const shift={x:from.x-to.x,y:from.y-to.y},card=cards?.get(n.id);
          // It was still parting from another card.
          const room=n.data.item.kind==='group'&&!n.data.item.collapsed;
          if(card&&(room?card.dim<.98:flow!.bodies.has(n.id))){small.set(n.id,card.by);part(n.id,shift,0,room);continue;}
          if(Math.abs(shift.x)+Math.abs(shift.y)<.5)continue;
          shifts.set(n.id,shift);
          if(opening)drops.set(n.id,0);
          go(nodeOf(root,n.id),[{translate:px(shift)},{translate:still}],opening?{duration:GOO.duration,easing:GOO.easing}:{});
        }else if(from){
          // Comes out of the group that opened, one after the other.
          const tied=held.get(n.id),room=n.data.item.kind==='group'&&!n.data.item.collapsed;
          let up=n.parentId;
          while(up&&!was.seen.has(up))up=byId.get(up)?.parentId;
          const spot=up?was.spots.get(up):undefined,size=up?was.sizes.get(up):undefined,box=boxOf(n,to);
          // Everything starts as the one card the group was, and parts from there. The room of a group inside keeps to the corner, or it would stick out on all sides.
          const card=cards?.get(n.id),shift=card?{x:from.x-to.x,y:from.y-to.y}:tied??(spot&&size?room?{x:spot.x-to.x,y:spot.y-to.y}:{x:spot.x+size.width/2-box.x-box.width/2,y:spot.y+size.height/2-box.y-box.height/2}:{x:0,y:-14});
          if(card)small.set(n.id,card.by);else if(size)small.set(n.id,within(box,size));
          part(n.id,shift,tied||card?0:Math.min(GOO.stagger,order++*GOO.step),room);
          if(up&&!room)opened.set(up,[...opened.get(up)??[],n.id]);
        }else{
          // A new node parts from the card beside it: one of its row that was there before, one it would pass on its way, or the one it belongs to.
          const from=stem(n);
          if(!from)continue;
          let first=from,steps=0;
          while(!was.seen.has(first)&&steps++<64){const next=stem(byId.get(first)!);if(!next||next===n.id)break;first=next;}
          const box=boxOf(n,to);
          if(first===from){
            const base=boxOf(byId.get(from)!,at.get(from)!);let near=apart(box,base);
            for(const m of now){
              if(m.hidden||m===n||m.id===from||m.parentId!==n.parentId||!was.seen.has(m.id)||m.data.item.kind==='group'&&!m.data.item.collapsed||stem(m)!==from&&!crosses(base,box,boxOf(m,at.get(m.id)!)))continue;
              const far=apart(box,boxOf(m,at.get(m.id)!));
              if(far<near){near=far;first=m.id;}
            }
          }
          const origin=boxOf(byId.get(first)!,was.seen.has(first)&&was.spots.get(first)||at.get(first)!);
          const room=bodyOf(nodeOf(root,first)!,zoom)?.room??1;
          small.set(n.id,within(box,{width:origin.width*room,height:origin.height*room}));
          part(n.id,{x:origin.x+origin.width/2-box.x-box.width/2,y:origin.y+origin.height/2-box.y-box.height/2},0);
          const old=byId.get(first)!;
          if(old.data.item.kind!=='group'||old.data.item.collapsed){flows.add(first);sources.add(first);}
        }
      }
      // A group that opens is as quick as what comes out of it, and so is everything around it that has to grow.
      const wide=new Set<string>();
      for(const id of [...opened.keys(),...onward])for(let up:string|undefined=id;up&&!wide.has(up);up=byId.get(up)?.parentId)wide.add(up);
      for(const [id,before] of was.sizes){
        const card=nodeOf(root,id)?.querySelector<HTMLElement>('.flow-group'),n=byId.get(id);
        if(!card||!n)continue;
        if(before.floor){
          // Its new color has to be read without the slow change the style sheet has for it.
          const own=card.querySelector<HTMLElement>('.group-frame');
          if(own){own.style.transition='none';before.body=bodyOf(nodeOf(root,id)!,zoom);own.style.transition='';}
        }
        const right=(n.width??0)-before.width,bottom=(n.height??0)-before.height,frame=card.querySelector('.group-frame');
        const tempo=wide.has(id)?{duration:GOO.duration,easing:GOO.easing}:{};
        // A colored head reaches as far as its frame does.
        if(right>0)go(card.querySelector(':scope>.group-head'),[{clipPath:'inset(0 '+right+'px 0 0)'},{clipPath:'inset(0 0px 0 0)'}],tempo);
        go(frame,[{right:right+'px',bottom:bottom+'px'},{right:'0px',bottom:'0px'}],tempo);
        if(before.floor&&frame){
          // It keeps to the layer of its floor until everything is in, so that lines and cards can be seen going there.
          go(frame,[{backgroundColor:before.floor,boxShadow:'none'},{offset:.55,boxShadow:'none'},{}],{easing:'ease-in'});
          go(nodeOf(root,id),[{zIndex:before.level},{zIndex:before.level}]);
        }
        // Lines around the frame keep their distance from it.
        for(const [el,pseudoElement] of [...[...card.querySelectorAll<HTMLElement>(':scope>:is(.node-ring,.link-frame)')].map(el=>[el] as const),[card,'::after'] as const]){
          const gap=parseFloat(getComputedStyle(el,pseudoElement).right)||0;
          go(el,[{right:right+gap+'px',bottom:bottom+gap+'px'},{right:gap+'px',bottom:gap+'px'}],{...tempo,pseudoElement});
        }
        const parts=partsOf(card,zoom);
        for(const el of card.querySelectorAll<HTMLElement>(EDGEWISE)){
          const key=partKey(el),b=parts.get(key);
          // An open group has a second socket under each one, for the lines inside. It goes along with the one that was there.
          const a=before.parts.get(key)??(b&&before.parts.get([...parts].find(([k,p])=>before.parts.has(k)&&Math.abs(p.x-b.x)+Math.abs(p.y-b.y)<1)?.[0]??''));
          // The card itself is measured without the way it still has to go, so only the place inside it counts.
          if(a&&b&&Math.abs(a.x-b.x)+Math.abs(a.y-b.y)>=.5)go(el,[{translate:px({x:a.x-b.x,y:a.y-b.y})},{translate:still}],tempo);
        }
        if(before.look||before.floor)go(card.querySelector('.group-name small'),[{opacity:before.note??0},{opacity:.8}],{delay:before.note?0:60});
      }
      const view=root.querySelector('.react-flow__viewport');
      /** What is no longer there fades away in its place. */
      const layerOf=(name:string,looks:Element[])=>{
        const layer=document.createElement('div');layer.className='glide-ghosts '+name;layer.setAttribute('aria-hidden','true');layer.inert=true;
        for(const el of looks){el.removeAttribute('data-id');el.classList.add('is-ghost');layer.append(el);}
        view!.append(layer);extra.push(layer);
        return layer;
      };
      /** Where all bodies of a sheet are on their way, with room for what flows between them. */
      const reachOf=(boxes:Box[]):Box=>{const m=GOO.blur*3,x=Math.min(...boxes.map(b=>b.x))-m,y=Math.min(...boxes.map(b=>b.y))-m;return {x,y,width:Math.max(...boxes.map(b=>b.x+b.width))+m-x,height:Math.max(...boxes.map(b=>b.y+b.height))+m-y};};
      const carried=(b:Box,by:XY):Box=>({...b,x:b.x+by.x,y:b.y+by.y});
      const seenAs=(b:Box)=>b.width*zoom*b.height*zoom<innerWidth*innerHeight*2;
      /** The card itself lets the sheet show its body. Its shadow comes back once it stands alone. */
      const bare=(b:Body,timing:KeyframeAnimationOptions,was:boolean)=>{
        const gone=b.path?{fillOpacity:0,strokeOpacity:0}:{backgroundColor:'transparent',borderColor:'transparent'};
        for(const pseudoElement of b.pseudo?[undefined,b.pseudo]:[undefined]){
          if(pseudoElement===undefined&&b.pseudo&&b.part.matches('.flow-node'))continue;
          go(b.part,[gone,gone],{...timing,pseudoElement});
          if(!b.path)go(b.part,[...(was?[{},{boxShadow:'none',offset:.12}]:[{boxShadow:'none'}]),{boxShadow:'none',offset:.62},{}],{...timing,easing:'linear',pseudoElement});
        }
      };
      const sheets:((time:number)=>void)[]=[];
      let wayOf=(_id:string,_time:number):XY=>nowhere;const inner=new Map<string,Joint&{line:Element;defs:Element[];at:(time:number)=>Float64Array}>(),shells=new Map<string,HTMLElement>();
      const whole=GOO.duration+Math.max(0,...drops.values());
      let on:ReadonlySet<string>=new Set();
      /** Its cards never got to be one, so there is none they come out of. */
      const torn=(id:string)=>!!cards&&opened.get(id)!.some(inner=>cards.has(inner));const hollow=new Set<string>();
      if(view&&flows.size+opened.size>1&&flows.size<=GOO.most){
        const bodies=new Map([...flows].flatMap(id=>{const el=nodeOf(root,id),b=el?bodyOf(el,zoom):undefined;return b?[[id,b] as const]:[];})),boxes=[...bodies].flatMap(([id,b])=>{const end=carried(b.box,at.get(id)!);return [end,carried(end,shifts.get(id)??nowhere)];});
        const cores=[...opened.keys()].filter(id=>!torn(id)).flatMap(id=>{const body=was.sizes.get(id)?.body,at=was.spots.get(id);return body&&!body.path&&at?[{id,body,at}]:[];});
        for(const {body,at} of cores)boxes.push(carried(body.box,at));
        const reach=boxes.length?reachOf(boxes):undefined,common=flow?.common??(opened.size===1&&!sources.size?was.sizes.get([...opened.keys()][0])?.body:sources.size===1?bodies.get([...sources][0]):undefined),poured=reach&&bodies.size+cores.length>1&&seenAs(reach)?pour(bodies,reach,common,cores):undefined;
        if(poured){
          view.append(poured.sheet);extra.push(poured.sheet);on=poured.on;for(const {id} of cores)hollow.add(id);
          for(const id of on)bare(bodies.get(id)!,{duration:whole},was.seen.has(id));
          const less=faded(on);if(less<.98)go(poured.sheet,[{opacity:less},{opacity:1,offset:.2},{opacity:1}],{duration:whole,easing:'linear'});
          const now={much:0,own:1,common,bodies,on,by:(_:string):XY|undefined=>undefined,sheet:poured.sheet as Element};live.push(now);
          sheets.push(time=>{
            const t=time/whole,first=flow?.own??0;
            now.much=soaked(liquid(t),t);now.own=first+(1-first)*tinting(t);
            now.by=id=>{const by=small.get(id);return by&&grow(by,1-rest(drops.get(id),time));};
            poured.draw(id=>{const p=at.get(id)!,off=offset({shifts,drops},id,time);return {x:p.x+off.x,y:p.y+off.y,by:now.by(id)};},now.much,now.own,leaving(t));
          });
        }
      }
      // What the closed card said fades out above all that.
      if(view)for(const id of opened.keys()){const look=was.sizes.get(id)?.look;if(!look||torn(id))continue;if(hollow.has(id))look.classList.add('is-bare');go(layerOf('is-over',[look]),[{opacity:1},{opacity:0}],{duration:GOO.duration*.2,easing:'ease-out',fill:'both'});
        // Its name moves up to the head, which the body still covers at first.
        if(hollow.has(id))for(const el of nodeOf(root,id)?.querySelectorAll(':scope>.flow-group>:is(.group-head,.pin-button)')??[])go(el,[{opacity:0},{opacity:0,offset:.12},{opacity:1,offset:.32},{opacity:1}],{duration:GOO.duration,easing:'linear'});
      }
      // What is written on a new card shows once its body is out. Without a sheet the card shows at once.
      for(const id of flows)if(!was.seen.has(id)||cards?.has(id))go(nodeOf(root,id),cards?.has(id)?[{opacity:cards.get(id)!.dim},{opacity:1,offset:.45},{opacity:1}]:on.has(id)?[{opacity:0},{opacity:0,offset:.2},{opacity:1,offset:.55},{opacity:1}]:[{opacity:0},{opacity:1,offset:.1},{opacity:1}],{duration:GOO.duration,delay:drops.get(id),easing:'linear'});
      // Neither does the ring of a chosen one, or it would cut through the body the two still share.
      for(const id of on)if(!was.seen.has(id))go(nodeOf(root,id)?.querySelector('.node-ring'),[{opacity:0},{opacity:0,offset:.45},{opacity:1,offset:.7},{opacity:1}],{duration:GOO.duration,delay:drops.get(id),easing:'linear'});
      if(view&&was.ghosts.length){
        // Cards that go into a closing one flow together on their way, and end as that card.
        const homes=new Map<string,XY>(),fit=new Map<string,XY>(),into=new Set<string>(),bodies=new Map<string,Body>(),layer=layerOf('is-in',was.ghosts.filter(g=>!g.room).map(g=>g.el));
        // The floor of an open group inside stays below the cards and lines on it.
        layerOf('is-in is-floor',was.ghosts.filter(g=>g.room).map(g=>g.el));
        const ends=new Map<string,XY>();
        for(const e of edges){const from=was.lines.get(e.id)?.at,to=from&&course(courses(e.id));if(from&&to)for(const [id,i] of [[e.source,0],[e.target,from.length-2]] as const)if(!ends.has(id))ends.set(id,{x:to[i]-from[i],y:to[i+1]-from[i+1]});}
        for(const g of was.ghosts){
          let up=byId.get(g.id)?.parentId;
          while(up&&byId.get(up)?.hidden)up=byId.get(up)?.parentId;
          const card=up?byId.get(up):undefined;
          if(card)into.add(up!);
          if(card){const c=boxOf(card,at.get(up!)!);fit.set(g.id,within(g.box,c));homes.set(g.id,ends.get(g.id)??(g.room?{x:c.x-g.box.x,y:c.y-g.box.y}:{x:c.x+c.width/2-g.box.x-g.box.width/2,y:c.y+c.height/2-g.box.y-g.box.height/2}));}
          else homes.set(g.id,nowhere);
          if(g.body&&card)bodies.set(g.id,g.body);
        }
        // What is written on the closing group stays readable above them.
        for(const id of into){
          const el=nodeOf(root,id),head=el?.querySelector('.group-head');
          if(!el||!head)continue;
          const shell=el.cloneNode(true) as HTMLElement;
          shell.removeAttribute('data-id');shell.classList.add('is-ghost','is-head');layer.append(shell);
          // A colored head is as wide as the closed card. It fills in once the frame is about that small.
          const before=was.sizes.get(id),from=before?.head??0;
          go(head,[{opacity:from},{opacity:from,offset:.5},{opacity:1}],{easing:'linear'});shells.set(id,shell);
          for(const part of head.children)go(part,[{visibility:'hidden'},{visibility:'hidden'}]);
          go(shell,[{translate:px(shifts.get(id)??nowhere)},{translate:still}],{fill:'both'});
          go(shell.querySelector('.group-name small'),[{opacity:before?.note??0},{opacity:.8}],{delay:before?.note?0:60});
        }
        // Two groups that close at once share a color only if they have the same one.
        const goals=[...into].map(id=>was.sizes.get(id)?.body),goal=goals.every(b=>b&&b.fill===goals[0]?.fill&&b.line===goals[0].line)?goals[0]:undefined;
        const spot=new Map(was.ghosts.map(g=>[g.id,g.box])),way=(id:string,time:number):XY=>{const k=easeGlide(time/GLIDE.duration),h=homes.get(id)!;return {x:h.x*k,y:h.y*k};};
        wayOf=way;
        const boxes=[...bodies].flatMap(([id,b])=>{const from=carried(b.box,spot.get(id)!);return [from,carried(from,homes.get(id)!)];}),reach=boxes.length?reachOf(boxes):undefined;
        const poured=reach&&bodies.size<=GOO.most&&seenAs(reach)?pour(bodies,reach,goal):undefined;
        if(poured){
          layer.before(poured.sheet);extra.push(poured.sheet);poured.sheet.classList.add('is-in');
          const now={much:0,own:1,common:goal,bodies,on:poured.on,by:(_:string):XY|undefined=>undefined,sheet:poured.sheet as Element};live.push(now);
          sheets.push(time=>{
            const t=time/GLIDE.duration,k=easeGlide(t);
            now.much=soaked(merging(t),t);now.own=(flow?.own??1)*(1-tinting(t));
            now.by=id=>{const by=fit.get(id),from=cards?.get(id)?.by??{x:1,y:1};return by&&{x:from.x+(by.x-from.x)*k,y:from.y+(by.y-from.y)*k};};
            poured.draw(id=>{const p=spot.get(id)!,w=way(id,time);return {x:p.x+w.x,y:p.y+w.y,by:now.by(id)};},now.much,now.own);
          });
          const less=faded(poured.on);
          go(poured.sheet,[{opacity:less},{opacity:less,offset:.62},{opacity:0,offset:.96},{opacity:0}],{easing:'linear',fill:'both'});
        }
        /** The card a line ends at. That of a node in a closed group is the group. */
        const inside=(id:string)=>{let at:string|undefined=id;while(at&&!homes.has(at))at=byId.get(at)?.parentId;return at;};
        // The lines between them go along and are gone before the cards meet.
        const wires=document.createElementNS('http://www.w3.org/2000/svg','svg');
        wires.setAttribute('class','glide-sheet is-in');wires.setAttribute('aria-hidden','true');view.append(wires);extra.push(wires);
        for(const {id,source,target} of was.edges){
          const old=was.lines.get(id),a=inside(source),b=inside(target);
          if(!old?.look||!a||!b)continue;
          const line=old.look;
          line.removeAttribute('id');line.classList.add('glide-line');wires.append(...old.defs??[],line);
          go(line,[{opacity:old.dim??1},{opacity:0,offset:.36},{opacity:0}],{easing:'linear',fill:'both'});
          const at=(time:number)=>follow(old.at,way(a,time),way(b,time));
          inner.set(id,{id,source,target,line,defs:old.defs??[],at});
          sheets.push(time=>line.setAttribute('d',drawn(at(time),line)));
        }
        for(const g of was.ghosts){
          const h=homes.get(g.id)!;
          go(g.el,[{translate:px(g.off)},{translate:px({x:g.off.x+h.x,y:g.off.y+h.y})}],{fill:'both'});
          const flows=poured?.on.has(g.id);
          go(g.el,[{opacity:g.dim},{opacity:0,offset:g.room?.24:flows?.42:.8},{opacity:0}],{easing:'linear',fill:'both'});
          if(flows)g.el.classList.add('is-bare');
        }
      }
      const swallowed=new Set(was.ghosts.map(g=>g.id)),pace=(id:string)=>drops.get(id)??(wide.has(id)?0:undefined),lines=new Map<string,Line>(),fresh=new Set<string>();
      // The page may still be looking for the ends of a line, so the list counts, not what is drawn.
      for(const {id,source,target} of edges){
        const old=was.lines.get(id),to=course(courses(id));
        const own=[pace(source),pace(target)] as const,ends=own.some(v=>v!==undefined)?own:undefined;
        if(!old){
          if(lineOf(root,id))fresh.add(id);
          // A new line stays on the cards it joins while they move.
          if(to&&ends)lines.set(id,{from:follow(to,shifts.get(source)??nowhere,shifts.get(target)??nowhere),to,ends});
          continue;
        }
        // It was still showing up.
        if(Number(old.dim??1)<.98&&!swallowed.has(source)&&!swallowed.has(target))go(lineOf(root,id),[{opacity:old.dim},{}],{duration:220,easing:'ease-out'});
        if(to&&(ends||old.at.some((v,i)=>Math.abs(v-to[i])>=.5)||!lineOf(root,id)))lines.set(id,{from:old.at,to,look:old.look,defs:old.defs,ends,...((swallowed.has(source)||swallowed.has(target))&&{over:old.dim??'1'})});
      }
      const sheet=document.createElementNS('http://www.w3.org/2000/svg','svg');
      sheet.setAttribute('class','glide-sheet');sheet.setAttribute('aria-hidden','true');
      if(lines.size&&view){view.append(sheet);extra.push(sheet);}
      const known=new Set([...was.lines.keys(),...fresh]);
      const bloom=(id:string,delay:number)=>{const el=lineOf(root,id),left=Number(flow?.wires.get(id)?.dim??0);if(el)go(el,[{opacity:left},{}],{delay:left>.02?0:delay,duration:220,easing:'ease-out'});};
      // A line to a card that parts shows once the two have let go of each other.
      const late=new Map(edges.flatMap(e=>drops.has(e.source)||drops.has(e.target)?[[e.id,on.has(e.target)&&!was.seen.has(e.target)?.42:drops.has(e.source)&&drops.has(e.target)?.28:0] as const]:[]));
      const due=(id:string)=>GOO.duration*(late.get(id)??0);
      for(const id of fresh)bloom(id,due(id)||120);
      if(!hand.length&&!lines.size){extra.forEach(el=>el.remove());moved();return;}
      root.toggleAttribute('data-folding',true);
      const clock=new Animation(new KeyframeEffect(null,null,{duration:drops.size?GOO.duration+Math.max(...drops.values()):GLIDE.duration,fill:'both'}),document.timeline);
      clock.pause();
      const mine:Run={flow(time){
        const els=new Map(was.ghosts.map(g=>[g.id,g.el])),seen=(el:Element|null|undefined)=>el?getComputedStyle(el).opacity:'1';
        const ghosts=was.ghosts.map((g):Ghost=>{
          const w=wayOf(g.id,time),el=g.el.cloneNode(true) as HTMLElement;
          el.classList.remove('is-bare');
          return {...g,el,box:{...g.box,x:g.box.x+w.x,y:g.box.y+w.y},off:{x:g.off.x+w.x,y:g.off.y+w.y},dim:Number(seen(g.el))};
        });
        const ids=new Set([...els.keys(),...rooms,...live.flatMap(l=>[...l.on])]);
        return {much:Math.max(0,...live.map(l=>l.much)),own:live.at(-1)?.own??1,common:live.at(-1)?.common,bodies:new Map(live.flatMap(l=>[...l.bodies].filter(([id])=>l.on.has(id)))),
          cards:new Map([...ids].map(id=>[id,{by:live.find(l=>l.on.has(id))?.by(id)??{x:1,y:1},dim:Number(seen(els.get(id)??nodeOf(root,id)))}])),
          gone:new Map(ghosts.map(g=>[g.id,{x:g.box.x,y:g.box.y}])),ghosts,sized:new Set(was.sizes.keys()),opening:[...opened.keys(),...onward],
          wires:new Map([...inner].map(([id,w])=>[id,{id,source:w.source,target:w.target,at:w.at(time),look:w.line.cloneNode(false) as Element,defs:w.defs.map(d=>d.cloneNode(true) as Element),dim:seen(w.line)}])),
          closing:new Map([...shells].map(([id,el])=>[id,{head:seen(nodeOf(root,id)?.querySelector('.group-head')),note:seen(el.querySelector('.group-name small'))}])),
          fades:new Map(live.flatMap(l=>{const dim=Number(seen(l.sheet));return [...l.on].map((id):[string,number]=>[id,dim]);}))};
      },shifts,drops,lines,clock,frame:0,end(){
        cancelAnimationFrame(mine.frame);clock.cancel();
        for(const [a] of hand)a.cancel();
        for(const line of lines.values()){line.ghost?.remove();line.host?.removeAttribute('data-glide');}
        for(const el of root.querySelectorAll('.wire-bridge[data-glide]'))el.removeAttribute('data-glide');
        found.disconnect();extra.forEach(el=>el.remove());root.removeAttribute('data-folding');moved();
      }};
      run=mine;
      // Drawing the new board takes a moment. The way starts with the first frame after it, for everything at once.
      const begin=()=>{clock.startTime=document.timeline.currentTime;draw();};
      const paint=()=>{
        const time=passed=Math.min(elapsed(mine),1e6);
        for(const [a,since] of hand)a.currentTime=time-since;
        for(const draw of sheets)draw(time);
        for(const [id,line] of lines){
          if(!line.host?.isConnected){
            const host=lineOf(root,id),own=host?.querySelector('.react-flow__edge-path');
            if(!host||!own){
              if(!line.ghost?.isConnected){if(!line.look)continue;line.ghost=line.look;line.ghost.removeAttribute('id');line.ghost.classList.add('glide-line');line.host=undefined;sheet.append(...line.defs??[],line.ghost);}
              line.ghost.setAttribute('d',drawn(courseAt(line,time),line.ghost));
              continue;
            }
            line.ghost?.remove();line.ghost=own.cloneNode(false) as Element;line.ghost.removeAttribute('id');line.ghost.classList.add('glide-line');
            if(line.over){(line.ghost as SVGElement).style.opacity=line.over;sheet.append(line.ghost);}else host.append(line.ghost);host.setAttribute('data-glide','');line.host=host;
            for(const step of root.querySelectorAll('.wire-bridge[data-bridge="'+CSS.escape(id)+'"]'))step.setAttribute('data-glide','');
          }
          line.ghost!.setAttribute('d',drawn(courseAt(line,time),line.ghost!));
        }
        // Lines whose ends had to be found first turn up a moment later.
        for(const el of root.querySelectorAll<SVGGElement>('.react-flow__edge'))if(!known.has(el.dataset.id!)){known.add(el.dataset.id!);bloom(el.dataset.id!,Math.max(0,due(el.dataset.id!)-time));}
      };
      // Such a line is put on the page after the frame was drawn by hand. Without this it would flash in its final place.
      const found=new MutationObserver(()=>{if(run===mine)paint();}),wires=root.querySelector('.react-flow__edges');
      if(wires)found.observe(wires,{childList:true});
      const draw=()=>{
        paint();
        if(clock.playState==='finished'){if(run===mine)stop();}
        else mine.frame=requestAnimationFrame(clock.startTime===null?begin:draw);
      };
      draw();
    },
  };
}
