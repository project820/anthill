/** @jsxRuntime automatic */
import {useEffect,useMemo,useRef,useState,useSyncExternalStore,type CSSProperties,type RefObject} from 'react';
import {contrastText,resolveNodeStyle,skinOf,type Flow,type FlowNode} from '@aflow/core';
import {AgentMark,makerOf} from '../AgentMark.tsx';
import {branchInks} from '../branchInk.ts';
import {resolveCanvasTheme} from '../canvasTheme.ts';
import {ui,useLanguage} from '../i18n.ts';
import {Icon,SocketGlyph} from '../icons.tsx';
import {SkinFace,hullPath,partOf,skinLook,skinRound} from '../Skin.tsx';
import {NODE,grain,layout,mood,reach,rounds,score,type Line,type NodeId,type Plan,type Wire} from './scene.ts';
import '../skins.css';

/* The board behind the door. Its cards and colors are those of a new board, and nothing on it can be used. */
const card=(kind:FlowNode['kind'],title:string,more:Partial<FlowNode>={})=>({id:title,kind,title,body:'',parent:null,order:0,x:0,y:0,pinned:false,...more}) as FlowNode;
const cast:Record<NodeId,FlowNode>={
  ask:card('note','이번 주 메모',{answer:'회의 기록 3개'}),
  read:card('agent','요약하기',{agent:'claude'}),
  draw:card('agent','표지 그리기',{agent:'codex',makes:{kind:'images'} as FlowNode['makes']}),
  check:card('approval','확인하기'),
};
const board:Pick<Flow,'theme'|'canvas'>={canvas:{skin:'colony'}};

const watching=(query:string)=>{
  const media=()=>typeof matchMedia==='undefined'?undefined:matchMedia(query);
  return ()=>useSyncExternalStore(tell=>{const m=media();m?.addEventListener('change',tell);return ()=>m?.removeEventListener('change',tell);},()=>!!media()?.matches,()=>false);
};
export const useDark=watching('(prefers-color-scheme: dark)'),useCalm=watching('(prefers-reduced-motion: reduce)');

function Card({id,down,dark}:{id:NodeId;down:boolean;dark:boolean}){
  useLanguage();
  const source=cast[id],item={...source,title:ui(source.title),answer:source.answer&&ui(source.answer)};
  const {theme}=resolveCanvasTheme(board,dark),look=skinLook(resolveNodeStyle(item,theme),item,skinOf(board.canvas)!,theme.dark),maker=makerOf(item);
  const plug=<SocketGlyph fill={look.socket} ink={contrastText(look.socket)}/>;
  return <div className={'flow-node kind-'+item.kind+' shadow-float skinned p-'+partOf(item).part+' f-'+item.kind+(down?' is-down':'')}
    style={{'--node-fill':look.fill,'--node-text':look.text,'--node-size':'13px','--node-weight':600,'--socket':look.socket,'--socket-ink':contrastText(look.socket)} as CSSProperties}>
    <svg className="node-shape skin-hull" width={NODE.w} height={NODE.h} viewBox={'0 0 '+NODE.w+' '+NODE.h}><path d={hullPath(NODE.w,NODE.h)}/></svg>
    <span className="node-ring" style={{borderRadius:skinRound('colony')+4}}/>
    {maker&&<span className={'kind-chip is-agent is-'+maker}><AgentMark agent={item.agent}/></span>}
    <SkinFace item={item} free={false} name={item.title} title={<span className="node-title">{item.title}</span>} box={{left:0,right:0,top:0,bottom:0}}/>
    <i className="landing-plug is-in">{plug}</i><i className="landing-plug is-out">{plug}</i>
    <span className="done-mark"><Icon name="check" size={11}/></span>
  </div>;
}

/* Fine threads beside every line. They leave a socket together with it, part on the way and meet again at the next one. */
const threads=[{reach:11,turns:1.15,turn:.4,late:.14,ink:.4},{reach:-16,turns:.8,turn:2.1,late:.3,ink:.3},{reach:7,turns:1.7,turn:4,late:.46,ink:.22}];
const strands=(wire:Wire,seed:number)=>threads.map(({reach,turns,turn})=>{
  const n=wire.x.length-1,far=reach*Math.min(1,wire.length/360);
  return Float32Array.from({length:n+1},(_,i)=>far*Math.sin(Math.PI*i/n)*Math.sin(2*Math.PI*turns*i/n+turn+seed*1.7));
});
const soft=(v:number)=>v<=0?0:v>=1?1:v*v*(3-2*v);
let left=new Float32Array(2048),right=new Float32Array(2048);

/**
 * A stretch of a line as one filled shape, so its width can change along it: it thins out to nothing where it ends,
 * and no square end ever shows. The head is round, or thins out as well.
 */
function ribbon(pen:CanvasRenderingContext2D,wire:Line,from:number,to:number,half:number,fade:number,round:boolean,aside?:Float32Array){
  const {x,y,nx,ny,step}=wire,n=x.length-1,first=Math.floor(from/step)+1,last=Math.ceil(to/step)-1,need=(Math.max(0,last-first+1)+2)*2;
  if(left.length<need){left=new Float32Array(need*2);right=new Float32Array(need*2);}
  let m=0,ax=0,ay=0;
  const put=(s:number)=>{
    const f=Math.min(n,s/step),i=Math.min(n-1,Math.floor(f)),r=f-i,by=aside?aside[i]+(aside[i+1]-aside[i])*r:0;
    const px=nx[i]+(nx[i+1]-nx[i])*r,py=ny[i]+(ny[i+1]-ny[i])*r,cx=x[i]+(x[i+1]-x[i])*r+px*by,cy=y[i]+(y[i+1]-y[i])*r+py*by;
    const h=half*(fade>0?soft((s-from)/fade):1)*(round?1:soft((to-s)/28));
    left[m]=cx+px*h;left[m+1]=cy+py*h;right[m]=cx-px*h;right[m+1]=cy-py*h;m+=2;ax=px;ay=py;
  };
  put(from);for(let i=first;i<=last;i++)put(i*step);put(to);
  pen.beginPath();pen.moveTo(left[0],left[1]);
  for(let i=2;i<m;i+=2)pen.lineTo(left[i],left[i+1]);
  if(round){const turn=Math.atan2(ay,ax);pen.arc((left[m-2]+right[m-2])/2,(left[m-1]+right[m-1])/2,half,turn,turn-Math.PI,true);}
  for(let i=m-2;i>=0;i-=2)pen.lineTo(right[i],right[i+1]);
  pen.closePath();pen.fill();
}

export function Flowing({stage,door}:{/** What the board fills. */stage:RefObject<HTMLElement|null>;/** What the lines keep clear of and run through. */door:RefObject<HTMLElement|null>}){
  const dark=useDark(),calm=useCalm(),floor=useRef<HTMLCanvasElement>(null),sheet=useRef<HTMLCanvasElement>(null),clock=useRef(1.4),[view,setView]=useState<{plan:Plan;w:number;h:number}>();
  const inks=useMemo(()=>branchInks(resolveCanvasTheme(board,dark).theme),[dark]);
  // The screen and the door belong to whoever shows this, and are in place only after it.
  useEffect(()=>{
    const all=stage.current,gate=door.current;
    if(!all||!gate)return;
    const measure=()=>{
      const a=all.getBoundingClientRect(),b=gate.getBoundingClientRect(),w=Math.round(a.width),h=Math.round(a.height);
      const box={x:Math.round(b.left-a.left),y:Math.round(b.top-a.top),w:Math.round(b.width),h:Math.round(b.height)};
      setView(old=>old&&old.w===w&&old.h===h&&JSON.stringify(old.plan.door)===JSON.stringify(box)?old:{plan:layout(w,h,box),w,h});
    };
    measure();
    const watch=new ResizeObserver(measure);
    watch.observe(all);watch.observe(gate);
    return ()=>watch.disconnect();
  },[stage,door]);
  useEffect(()=>{
    const canvas=sheet.current,all=stage.current,pen=canvas?.getContext('2d');
    if(!view||!canvas||!all||!pen)return;
    const {plan,w,h}=view,dense=Math.min(2,devicePixelRatio||1),notes=score(plan),beside=plan.wires.map(strands),line=1.3*Math.max(.86,plan.scale);
    canvas.width=w*dense;canvas.height=h*dense;pen.setTransform(dense,0,0,dense,0,0);
    // The floor does not move, so it is drawn once.
    const sand=floor.current?.getContext('2d');
    if(sand){
      floor.current!.width=w*dense;floor.current!.height=h*dense;sand.setTransform(dense,0,0,dense,0,0);
      sand.strokeStyle=dark?'#ffffff':'#000000';sand.globalAlpha=dark?.075:.07;sand.lineWidth=1;
      for(const {x,y} of grain(w,h,plan.door,plan.down)){sand.beginPath();sand.moveTo(x[0],y[0]);for(let i=1;i<x.length;i++)sand.lineTo(x[i],y[i]);sand.stroke();}
    }
    all.dataset.flow=plan.down?'down':'across';
    const cards=plan.nodes.map(n=>[n.id,canvas.parentElement!.querySelector<HTMLElement>('[data-node='+n.id+']')] as const),told=new Map<string,string>();
    const tell=(id:string,el:HTMLElement|null,state:string)=>{if(el&&told.get(id)!==state){told.set(id,state);el.dataset.state=state;}};
    function paint(times:number[]){
      pen!.clearRect(0,0,w,h);
      plan.wires.forEach((wire,i)=>{
        pen!.fillStyle=inks[wire.ink];
        for(const t of times){
          threads.forEach(({late,ink},k)=>{
            const [a,b]=reach(notes,i,t-late);
            if((b-a)*wire.length<1)return;
            pen!.globalAlpha=ink;ribbon(pen!,wire,a*wire.length,b*wire.length,.55,Math.min(120,a*wire.length*1.4),false,beside[i][k]);
          });
          const [a,b]=reach(notes,i,t),from=a*wire.length,to=b*wire.length,fade=Math.min(170,from*1.4);
          if(to-from<.5)continue;
          pen!.globalAlpha=dark?.09:.06;ribbon(pen!,wire,from,to,line*3.6,fade,true);
          pen!.globalAlpha=1;ribbon(pen!,wire,from,to,line,fade,true);
          // A small light where the line grows. It goes out as the line arrives.
          if(b>0&&b<1){
            const f=Math.min(wire.x.length-1.001,to/wire.step),j=Math.floor(f),r=f-j,x=wire.x[j]+(wire.x[j+1]-wire.x[j])*r,y=wire.y[j]+(wire.y[j+1]-wire.y[j])*r,glow=pen!.createRadialGradient(x,y,0,x,y,line*9);
            glow.addColorStop(0,inks[wire.ink]);glow.addColorStop(1,inks[wire.ink]+'00');
            pen!.globalAlpha=(dark?.5:.32)*Math.sin(Math.PI*b)**.5;pen!.fillStyle=glow;pen!.fillRect(x-line*9,y-line*9,line*18,line*18);pen!.fillStyle=inks[wire.ink];
          }
        }
      });
      for(const [id,el] of cards)tell(id,el,mood(notes,id,times));
      tell('door',all!,mood(notes,'door',times)==='on'?'on':'');
    }
    let frame=0,before=0;
    const tick=(now:number)=>{clock.current+=Math.min(.05,(now-before)/1000);before=now;paint(rounds(notes,clock.current));frame=requestAnimationFrame(tick);};
    // It stands still while nobody can see it, and for whoever asked for less movement it is one finished picture.
    const go=()=>{
      cancelAnimationFrame(frame);
      if(calm){paint([notes.still]);return;}
      if(document.hidden)return;
      before=performance.now();frame=requestAnimationFrame(tick);
    };
    document.addEventListener('visibilitychange',go);go();
    return ()=>{cancelAnimationFrame(frame);document.removeEventListener('visibilitychange',go);};
  },[view,inks,dark,calm,stage]);
  return <div className="canvas landing-board" data-skin="colony" data-tone={dark?'dark':'light'} aria-hidden="true">
    <canvas ref={floor} className="landing-floor"/><canvas ref={sheet}/>
    {view?.plan.nodes.map(n=><div key={n.id} className="landing-node" data-node={n.id} style={{translate:n.x+'px '+n.y+'px',scale:String(view.plan.scale)}}><Card id={n.id} down={view.plan.down} dark={dark}/></div>)}
  </div>;
}
