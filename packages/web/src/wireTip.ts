/*
 * The head of a line. A thick line used to run on to the very point of its arrow and cover it with a square end.
 * It stops at the foot of the head now, and the head is always wider than the line.
 */
export function tipOf(width:number){const half=width*.7+2.4;return {half,length:half*1.55};}
/** How much of either end of a line its heads take. */
export const headsOf=({width,arrow}:{width:number;arrow:string})=>[arrow==='start',arrow==='end'].map(on=>on||arrow==='both'?tipOf(width).length:0) as [number,number];

type P=readonly [number,number];
const far=(a:P,b:P)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const mix=(a:P,b:P,t:number):P=>[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t];
type Curve=[P,P,P,P];
const STEPS=24;
const point=([a,b,c,d]:Curve,t:number):P=>{const ab=mix(a,b,t),bc=mix(b,c,t),cd=mix(c,d,t);return mix(mix(ab,bc,t),mix(bc,cd,t),t);};
const lengthOf=(c:Curve)=>{let sum=0,last=c[0];for(let i=1;i<=STEPS;i++){const p=point(c,i/STEPS);sum+=far(last,p);last=p;}return sum;};
/** What is left of a curve once its last stretch is taken away. */
function shorter(c:Curve,cut:number):Curve{
  let left=cut,last=c[3],t=0;
  for(let i=STEPS-1;i>=0;i--){
    const p=point(c,i/STEPS),step=far(p,last);
    if(step>=left){t=(i+(step?1-left/step:1))/STEPS;break;}
    left-=step;last=p;
  }
  const [a,b,d,e]=c,ab=mix(a,b,t),bd=mix(b,d,t),de=mix(d,e,t),abd=mix(ab,bd,t);
  return [a,ab,abd,mix(abd,mix(bd,de,t),t)];
}
const turned=(curves:Curve[])=>curves.map(([a,b,c,d]):Curve=>[d,c,b,a]).reverse();
const n=(v:number)=>String(Math.round(v*100)/100);

/** The runs of a path that is made of curves alone. */
function runsOf(d:string):Curve[][]|undefined{
  const runs:Curve[][]=[];
  for(const run of d.match(/M[^M]*/g)??[]){
    const v=run.match(/-?\d*\.?\d+(?:e-?\d+)?/gi)?.map(Number)??[];
    if(!/^M[^A-Z]*(?:C[^A-Z]*)+$/i.test(run)||/[a-df-z]/.test(run)||(v.length-2)%6||v.length<8)return;
    const curves:Curve[]=[];
    for(let i=2,at:P=[v[0],v[1]];i<v.length;i+=6){const c:Curve=[at,[v[i],v[i+1]],[v[i+2],v[i+3]],[v[i+4],v[i+5]]];curves.push(c);at=c[3];}
    runs.push(curves);
  }
  return runs.length?runs:undefined;
}
const total=(curves:Curve[])=>curves.reduce((sum,c)=>sum+lengthOf(c),0);

/**
 * Lets a line run straight into its socket for as long as its head is. A steep line would otherwise still be turning there,
 * and its head would point past the socket. The last bend moves back by that much and keeps its shape.
 */
export function aim(d:string,start:number,end:number):{d:string;mid?:{x:number;y:number}}{
  const runs=start||end?runsOf(d):undefined;
  if(runs?.length!==1)return {d};
  const lead=(curves:Curve[],want:number):Curve[]=>{
    const [a,b,c,goal]=curves.at(-1)!,from=[c,b,a].find(p=>far(p,goal)>.01),reach=Math.min(want,total(curves)*.4);
    if(!from||!reach)return curves;
    const way=far(from,goal),u:P=[(goal[0]-from[0])/way,(goal[1]-from[1])/way];
    const beside=(p:P)=>Math.abs((goal[0]-p[0])*u[1]-(goal[1]-p[1])*u[0]);
    if([a,b,c].every(p=>beside(p)<.3)&&(goal[0]-a[0])*u[0]+(goal[1]-a[1])*u[1]>=reach*.9)return curves;
    const out=[...curves];
    for(let left=reach;out.length>1&&lengthOf(out.at(-1)!)<=left;)left-=lengthOf(out.pop()!);
    const [p,q,r,s]=out.pop()!,hold=Math.max(1,far(r,s)),back=(by:number):P=>[goal[0]-u[0]*by,goal[1]-u[1]*by],foot=back(reach);
    out.push([p,q,back(reach+hold),foot],[foot,back(reach*2/3),back(reach/3),goal]);
    return out;
  };
  const was=runs[0];
  let next=end?lead(was,end):was;
  if(start){const back=turned(next),led=lead(back,start);if(led!==back)next=turned(led);}
  if(next===was)return {d};
  const tidy=(v:number)=>Math.round(v*10)/10,text=(p:P)=>tidy(p[0])+' '+tidy(p[1]);
  // A label belongs in the middle.
  let left=total(next)/2,k=0;
  while(k<next.length-1&&lengthOf(next[k])<left)left-=lengthOf(next[k++]);
  const mid=shorter(next[k],lengthOf(next[k])-left)[3];
  return {d:'M '+text(next[0][0])+next.map(c=>' C '+c.slice(1).map(text).join(' ')).join(''),mid:{x:tidy(mid[0]),y:tidy(mid[1])}};
}

/** A path of curves without its first and last stretch. Anything else is left as it is. */
export function shorten(d:string,start:number,end:number):string{
  if(!start&&!end)return d;
  const runs=runsOf(d);
  if(!runs)return d;
  const cut=(curves:Curve[],want:number)=>{
    // A very short line keeps more than half of itself.
    let left=Math.min(want,total(curves)*.4);
    const out=[...curves];
    // A crumb of a curve has no direction, and the head would fall over.
    while(out.length>1&&lengthOf(out.at(-1)!)<=left+.5)left=Math.max(0,left-lengthOf(out.pop()!));
    // It leaves toward the point where it used to end, so that the head points there on a tight bend too.
    const [a,b,c,e]=shorter(out.pop()!,left),goal=curves.at(-1)![3],way=far(e,goal),hold=far(c,e);
    out.push([a,b,way&&hold?[e[0]-(goal[0]-e[0])*hold/way,e[1]-(goal[1]-e[1])*hold/way]:c,e]);
    return out;
  };
  if(end)runs.push(cut(runs.pop()!,end));
  if(start)runs.unshift(turned(cut(turned(runs.shift()!),start)));
  return runs.map(run=>'M '+run[0][0].map(n).join(' ')+run.map(c=>' C '+c.slice(1).map(p=>p.map(n).join(' ')).join(' ')).join('')).join(' ');
}

/** The same for a line that is on its way and made of points. */
export function shortenDots(dots:Float64Array,start:number,end:number):Float64Array{
  const cut=(list:P[],want:number)=>{
    let left=Math.min(want,list.reduce((sum,p,i)=>i?sum+far(p,list[i-1]):0,0)*.4);
    const out=[...list];
    while(out.length>2&&far(out.at(-1)!,out.at(-2)!)<=left)left-=far(out.pop()!,out.at(-1)!);
    const last=out.pop()!,step=far(last,out.at(-1)!);
    const foot=step?mix(last,out.at(-1)!,left/step):last,goal=list.at(-1)!,way=far(foot,goal);
    // A last short step shows the head where the line used to end.
    out.push(foot,...way?[mix(foot,goal,Math.min(1,.5/way))]:[]);
    return out;
  };
  if(!start&&!end)return dots;
  let list:P[]=[];
  for(let i=0;i<dots.length;i+=2)list.push([dots[i],dots[i+1]]);
  if(end)list=cut(list,end);
  if(start)list=cut(list.reverse(),start).reverse();
  return new Float64Array(list.flat());
}
