import {getTheme,skinOf,type FlowDoc,type FlowEdge} from '@aflow/core';
import type {Branch} from './branchCurve.ts';
import {lineLook} from './wirePaths.ts';
import {GROUP_HEAD,boxes,isInside,nodeIndex,type Box} from './diagram.ts';

/*
 * Where two lines cross, one bows out and passes over the other, as in a circuit diagram: they pass, they do not meet.
 * The steeper line makes the step, so the same crossing always looks the same. Two lines side by side are passed in one stride.
 * The step lies on top, and the line below is in its shade there.
 */
type Point={x:number;y:number};
type Cubic=[Point,Point,Point,Point];
/** A place on a line: which piece, how far along it, and how far from the start. */
type Spot=Point&{piece:number;t:number;at:number};
/** A step over other lines, and the stretches of those lines that lie in its shade. */
export type Bridge={d:string;/** Where it starts and ends, measured along the line as it is drawn. */from:number;to:number;over:string[];shades:{d:string;from:Point;to:Point}[]};
export type Beside={id:string;from:number;to:number};
export type Drawn=Branch&{
  bridges?:Bridge[];
  /** The line without its steps. They are drawn on a layer of their own. */
  rest?:string;
  /** Stretches where another line runs in the same track. Whichever lies below is hardly seen there. */
  beside?:Beside[];
  /** Where the line passes straight through the frame of a group to a node inside. */
  doors?:Point[];
  /** Title rows it runs across. There it takes the color of the title. */
  heads?:{id:string;box:Box}[]};

/** How far a step bows out, and how much of the line it takes on either side of the crossing. */
export const HOP=8,REACH=14;
/** Beyond this many lines a crossing says little, and looking for them costs time. */
const MOST=250;
/** Lines spread out or come together near their ends. That is no crossing. */
const NEAR_END=16;

function pieces(d:string):Cubic[]{
  const v=d.match(/-?[\d.]+(?:e[+-]?\d+)?/g)?.map(Number)??[],out:Cubic[]=[];
  const at=(i:number)=>({x:v[i],y:v[i+1]});
  for(let i=0;i+7<v.length;i+=6)out.push([at(i),at(i+2),at(i+4),at(i+6)]);
  return out;
}
const point=([a,b,c,d]:Cubic,t:number):Point=>{
  const s=1-t,by=(k:'x'|'y')=>s*s*s*a[k]+3*s*s*t*b[k]+3*s*t*t*c[k]+t*t*t*d[k];
  return {x:by('x'),y:by('y')};
};
const between=(a:Point,b:Point,t:number)=>({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t});
/** The part of a piece from t0 to t1. */
function part([a,b,c,d]:Cubic,t0:number,t1:number):Cubic{
  const split=(q:Cubic,t:number):[Cubic,Cubic]=>{
    const p=between(q[0],q[1],t),m=between(q[1],q[2],t),r=between(q[2],q[3],t),u=between(p,m,t),w=between(m,r,t),e=between(u,w,t);
    return [[q[0],p,u,e],[e,w,r,q[3]]];
  };
  const tail=t0>0?split([a,b,c,d],t0)[1]:[a,b,c,d] as Cubic;
  return t1<1?split(tail,(t1-t0)/(1-t0))[0]:tail;
}
type Line={id:string;pieces:Cubic[];spots:Spot[];length:number;box:{x0:number;y0:number;x1:number;y1:number}};
function lineOf(id:string,d:string):Line|undefined{
  const list=pieces(d);
  if(!list.length)return;
  const spots:Spot[]=[{...list[0][0],piece:0,t:0,at:0}],box={x0:Infinity,y0:Infinity,x1:-Infinity,y1:-Infinity};
  let at=0;
  list.forEach((piece,i)=>{
    for(let k=1;k<=16;k++){
      const p=point(piece,k/16),last=spots.at(-1)!;
      at+=Math.hypot(p.x-last.x,p.y-last.y);
      spots.push({...p,piece:i,t:k/16,at});
    }
  });
  for(const p of spots){box.x0=Math.min(box.x0,p.x);box.x1=Math.max(box.x1,p.x);box.y0=Math.min(box.y0,p.y);box.y1=Math.max(box.y1,p.y);}
  return {id,pieces:list,spots,length:at,box};
}
/** The place a given way along the line. */
function spotAt(line:Line,at:number):Spot{
  const i=Math.max(1,line.spots.findIndex(s=>s.at>=at)),a=line.spots[i-1],b=line.spots[i],step=b.at-a.at,k=step?(at-a.at)/step:0;
  const t=(a.piece===b.piece?a.t:0)+(b.t-(a.piece===b.piece?a.t:0))*k;
  return {...point(line.pieces[b.piece],t),piece:b.piece,t,at};
}
type Crossing={steep:Line;at:number;flat:Line;along:number};
function crossings(a:Line,b:Line,found:(crossing:Crossing)=>void){
  if(a.box.x0>b.box.x1||b.box.x0>a.box.x1||a.box.y0>b.box.y1||b.box.y0>a.box.y1)return;
  for(let i=1;i<a.spots.length;i++){
    const p=a.spots[i-1],q=a.spots[i],dx=q.x-p.x,dy=q.y-p.y;
    if(Math.max(p.x,q.x)<b.box.x0||Math.min(p.x,q.x)>b.box.x1||Math.max(p.y,q.y)<b.box.y0||Math.min(p.y,q.y)>b.box.y1)continue;
    for(let j=1;j<b.spots.length;j++){
      const r=b.spots[j-1],s=b.spots[j],ex=s.x-r.x,ey=s.y-r.y,cross=dx*ey-dy*ex,long=Math.hypot(dx,dy),wide=Math.hypot(ex,ey);
      // Lines that touch at a flat angle run together. A half circle would not help there.
      if(!long||!wide||Math.abs(cross)<long*wide*.3)continue;
      const u=((r.x-p.x)*ey-(r.y-p.y)*ex)/cross,w=((r.x-p.x)*dy-(r.y-p.y)*dx)/cross;
      if(u<0||u>=1||w<0||w>=1)continue;
      const here=p.at+(q.at-p.at)*u,there=r.at+(s.at-r.at)*w;
      if(Math.min(here,a.length-here,there,b.length-there)<NEAR_END)continue;
      if(Math.abs(dy)/long>=Math.abs(ey)/wide)found({steep:a,at:here,flat:b,along:there});else found({steep:b,at:there,flat:a,along:here});
    }
  }
}
/** Where lines run so close beside each other that one would cover the middle of the other. Lines that really cross are left to their step. */
function alongside(lines:Line[],widthOf:(id:string)=>number):Map<Line,Beside[]>{
  type Piece={line:Line;near:number;s:Spot;e:Spot};
  const CELL=48,cells=new Map<number,Piece[]>(),cell=(x:number,y:number)=>x*100003+y,at=(v:number)=>Math.floor(v/CELL),result=new Map<Line,Beside[]>();
  // Only what lies around a point is looked at, or a board full of lines would take long.
  for(const line of lines){
    const near=widthOf(line.id)/2+2,reach=near*3;
    for(let j=1;j<line.spots.length;j++){
      const s=line.spots[j-1],e=line.spots[j];
      if(s.at===e.at)continue;
      for(let x=at(Math.min(s.x,e.x)-reach);x<=at(Math.max(s.x,e.x)+reach);x++)for(let y=at(Math.min(s.y,e.y)-reach);y<=at(Math.max(s.y,e.y)+reach);y++){
        const key=cell(x,y),list=cells.get(key);
        if(list)list.push({line,near,s,e});else cells.set(key,[{line,near,s,e}]);
      }
    }
  }
  for(const a of lines){
    const open=new Map<Line,number>(),found:Beside[]=[];
    let last=new Map<Line,{gap:number;near:number}>();
    a.spots.forEach((p,k)=>{
      const now=new Map<Line,{gap:number;near:number;lean:number}>(),l=a.spots[Math.max(0,k-1)],r=a.spots[Math.min(a.spots.length-1,k+1)],dx=r.x-l.x,dy=r.y-l.y,long=Math.hypot(dx,dy)||1;
      for(const {line,near,s,e} of cells.get(cell(at(p.x),at(p.y)))??[]){
        if(line===a)continue;
        const ex=e.x-s.x,ey=e.y-s.y,all=ex*ex+ey*ey,t=all?Math.max(0,Math.min(1,((p.x-s.x)*ex+(p.y-s.y)*ey)/all)):0,gap=Math.hypot(p.x-s.x-ex*t,p.y-s.y-ey*t),known=now.get(line);
        if(gap<near*3&&(!known||gap<known.gap))now.set(line,{gap,near,lean:Math.abs(dx*ey-dy*ex)/(long*Math.sqrt(all)||1)});
      }
      for(const [line,{lean}] of now)if(lean>=.3)now.delete(line);
      const before=a.spots[k-1];
      for(const line of new Set([...now.keys(),...open.keys()])){
        const n=now.get(line),w=last.get(line),close=!!n&&n.gap<n.near,begun=open.get(line);
        if(close===(begun!==undefined))continue;
        const edge=!before?p.at:n&&w&&n.gap!==w.gap?before.at+(p.at-before.at)*Math.max(0,Math.min(1,(n.near-w.gap)/(n.gap-w.gap))):close?p.at:before.at;
        if(close)open.set(line,edge);else{open.delete(line);found.push({id:line.id,from:begun!,to:edge});}
      }
      last=now;
    });
    for(const [line,from] of open)found.push({id:line.id,from,to:a.length});
    if(found.length)result.set(a,found);
  }
  return result;
}
const round=(n:number)=>Math.round(n*10)/10;
const text=(p:Point)=>round(p.x)+' '+round(p.y);
/** A place where a line steps over another. */
type Step={at:number;under:Line;along:number};
/** How far the shade of a step reaches along the line below. */
const SHADE=8;
/** The way the line goes at a place, one long. */
function headingAt(line:Line,{piece,t}:Spot):Point|undefined{
  const p=point(line.pieces[piece],Math.max(0,t-.01)),q=point(line.pieces[piece],Math.min(1,t+.01)),long=Math.hypot(q.x-p.x,q.y-p.y);
  return long>1e-6?{x:(q.x-p.x)/long,y:(q.y-p.y)/long}:undefined;
}
/** Out in a soft curve, level past the lines below, and back the same way. It leaves and joins the line the way the line goes there, or a bent one would get a corner. */
function bow(a:Point,b:Point,by:number,out?:Point,back?:Point){
  const long=Math.hypot(b.x-a.x,b.y-a.y)||1,u={x:(b.x-a.x)/long,y:(b.y-a.y)/long},rise=Math.min(REACH,long/2);
  const at=(along:number,out:number)=>text({x:a.x+u.x*along+u.y*out,y:a.y+u.y*along-u.x*out});
  const ahead=(p:Point,way:Point|undefined,far:number,plain:string)=>way?text({x:p.x+way.x*far,y:p.y+way.y*far}):plain;
  return ' C '+[ahead(a,out,rise*.5,at(rise*.5,0)),at(rise*.5,by),at(rise,by)].join(' ')+(long-rise*2>1?' C '+[at(rise,by),at(long-rise,by),at(long-rise,by)].join(' '):'')+
    ' C '+[at(long-rise*.5,by),ahead(b,back,-rise*.5,at(long-rise*.5,0)),text(b)].join(' ');
}
/** The way along a line from one place to another. */
function stretch(line:Line,here:Spot,to:Spot){
  let d='';
  for(let i=here.piece;i<=to.piece;i++){
    const from=i===here.piece?here.t:0,end=i===to.piece?to.t:1;
    if(end-from>1e-4)d+=' C '+part(line.pieces[i],from,end).slice(1).map(text).join(' ');
  }
  return d;
}
/** The same line with a step at each of these places. Places close together share one wide step. */
function hop(line:Line,places:Step[]){
  const cuts:{from:number;to:number;steps:Step[]}[]=[];
  for(const step of [...places].sort((a,b)=>a.at-b.at)){
    const {at}=step;
    const from=Math.max(2,at-REACH),to=Math.min(line.length-2,at+REACH),last=cuts.at(-1);
    if(last&&from-last.to<4){last.to=Math.max(last.to,to);last.steps.push(step);}else cuts.push({from,to,steps:[step]});
  }
  let d='M '+text(line.spots[0]),rest=d,here:Spot=line.spots[0];
  const bridges:Bridge[]=[];
  // A step is longer than the line it stands in for.
  let more=0;
  const grown:[at:number,by:number][]=[];
  const run=(to:Spot)=>{const next=stretch(line,here,to);d+=next;rest+=next;};
  for(const {from,to,steps} of cuts){
    const a=spotAt(line,from),b=spotAt(line,to),dx=b.x-a.x,dy=b.y-a.y;
    run(a);
    // Steps lean to the right on a line that runs up or down, and rise on one that runs across.
    const tall=Math.abs(dy)>Math.abs(dx),arch=bow(a,b,(tall?dy:dx)>0?HOP:-HOP,headingAt(line,a),headingAt(line,b));
    d+=arch;rest+=' M '+text(b);
    // A little of the line on either side goes with the step, so the joints are round.
    const start=spotAt(line,Math.max(0,from-3)),end=spotAt(line,Math.min(line.length,to+3));
    const begin=start.at+more;
    more+=lineOf('','M '+text(a)+arch)!.length-(to-from);
    grown.push([to,more]);
    bridges.push({d:'M '+text(start)+stretch(line,start,a)+arch+stretch(line,b,end),from:begin,to:end.at+more,over:steps.map(s=>s.under.id),shades:steps.map(({under,along})=>{
      // The arch meets the line below a little beside the place where the two would have crossed.
      const p=spotAt(under,Math.max(0,along-1)),q=spotAt(under,Math.min(under.length,along+1)),way=Math.sign(tall?q.x-p.x:p.y-q.y)||1;
      const middle=along+way*HOP,one=spotAt(under,Math.max(0,middle-SHADE)),two=spotAt(under,Math.min(under.length,middle+SHADE));
      return {d:'M '+text(one)+stretch(under,one,two),from:{x:round(one.x),y:round(one.y)},to:{x:round(two.x),y:round(two.y)}};
    })});
    here=b;
  }
  run({...line.spots.at(-1)!,piece:line.pieces.length-1,t:1});
  return {d,rest,bridges,grown};
}

/** Marks what the lines on a board do to each other and to the frames they pass. */
export function drawWires(doc:FlowDoc,paths:Map<string,Branch>):Map<string,Drawn>{
  if(paths.size>MOST)return paths;
  const lines=[...paths].flatMap(([id,path])=>lineOf(id,path.d)??[]),places=new Map<Line,Step[]>();
  const all:Crossing[]=[],put=(line:Line,step:Step)=>(places.get(line)??places.set(line,[]).get(line)!).push(step);
  for(let i=0;i<lines.length;i++)for(let j=i+1;j<lines.length;j++)crossings(lines[i],lines[j],c=>all.push(c));
  all.sort((x,y)=>x.along-y.along);
  // Sorted along the board, so only the nearest ones on either side need a look.
  const beside=(i:number,step:number)=>{
    const c=all[i];
    for(let k=i+step;k>=0&&k<all.length&&Math.abs(all[k].along-c.along)<REACH*2+4;k+=step)if(all[k].flat===c.flat&&all[k].steep!==c.steep)return true;
    return false;
  };
  for(let i=0;i<all.length;i++){
    const c=all[i];
    if(beside(i,-1)||beside(i,1))put(c.flat,{at:c.along,under:c.steep,along:c.at});else put(c.steep,{at:c.at,under:c.flat,along:c.along});
  }
  const {doors,heads}=doorsOf(doc,lines);
  const theme=getTheme(doc.flow.theme),skin=skinOf(doc.flow.canvas),width=new Map(doc.edges.map(e=>[e.id,lineLook(e,doc.flow,theme,skin).width]));
  const close=alongside(lines,id=>width.get(id)??2);
  if(!places.size&&!doors.size&&!close.size)return paths;
  const byId=new Map(lines.map(l=>[l.id,l]));
  return new Map([...paths].map(([id,path])=>{
    const line=byId.get(id),at=line&&places.get(line),through=doors.get(id),over=heads.get(id);
    const along=line&&close.get(line);
    if(!at&&!through&&!over&&!along)return [id,path];
    const {grown,...steps}=at?hop(line,at):{grown:[]},moved=(at:number)=>round(at+(grown.findLast(([to])=>to<=at)?.[1]??0));
    return [id,{...path,...steps,...(along&&{beside:along.map(b=>({id:b.id,from:moved(b.from),to:moved(b.to)}))}),...(through&&{doors:through}),...(over&&{heads:over})}];
  }));
}

/** The floor of an open group covers what lies below it. A line with an end in a group runs above that floor, whether it stays inside or comes from outside. */
export const aboveFloors=(doc:FlowDoc,edge:Pick<FlowEdge,'source'|'target'>)=>[edge.source,edge.target].some(id=>!!nodeIndex(doc).get(id)?.group);

/** A line may go straight to a node inside a group. The place where it passes the frame gets a mark. */
function doorsOf(doc:FlowDoc,lines:Line[]){
  const doors=new Map<string,Point[]>(),heads=new Map<string,{id:string;box:Box}[]>(),nodes=nodeIndex(doc),taken:Point[]=[];
  if(!doc.nodes.some(n=>n.kind==='group'&&!n.collapsed))return {doors,heads};
  const rects=boxes(doc),edges=new Map(doc.edges.map(e=>[e.id,e]));
  const around=(id:string)=>{const list:string[]=[];for(let at=nodes.get(id)?.group;at&&list.length<64;at=nodes.get(at)?.group)list.push(at);return list;};
  const inside=(p:Point,b:Box)=>p.x>b.x&&p.x<b.x+b.width&&p.y>b.y&&p.y<b.y+b.height;
  for(const line of lines){
    const edge=edges.get(line.id);
    if(!edge)continue;
    const frames=[...around(edge.source).filter(g=>g!==edge.target&&!isInside(doc,edge.target,g)),
      ...around(edge.target).filter(g=>g!==edge.source&&!isInside(doc,edge.source,g))];
    const at=frames.flatMap(g=>{
      const box=rects.get(g)!,i=line.spots.findIndex((p,k)=>k>0&&inside(p,box)!==inside(line.spots[k-1],box));
      if(i<1)return [];
      let [a,b]:Point[]=[line.spots[i-1],line.spots[i]];
      const first=inside(a,box);
      for(let k=0;k<12;k++){const m=between(a,b,.5);if(inside(m,box)===first)a=m;else b=m;}
      return [{x:round(b.x),y:round(b.y)}];
    });
    // Lines that pass a frame side by side share one mark. The entry stays, for it also says that the line goes in.
    if(at.length)doors.set(line.id,at.filter(p=>!taken.some(q=>Math.hypot(p.x-q.x,p.y-q.y)<9)&&!!taken.push(p)));
    const over=frames.flatMap(id=>{
      const {x,y,width}=rects.get(id)!,box={x,y,width,height:GROUP_HEAD};
      return line.spots.some(p=>inside(p,box))?[{id,box}]:[];
    });
    if(over.length)heads.set(line.id,over);
  }
  return {doors,heads};
}
