/*
 * Reads two signs from the movement of the pointer: a shake says "not there", a circle says "here".
 * Everything is in screen pixels and milliseconds, so the zoom of the board does not change what counts as a sign.
 */
export type Point={x:number;y:number};
export type Sample=Point&{t:number};
export type Gesture=
  |{kind:'shake';at:Point;start:number;end:number}
  /** rx and ry are half its width and half its height. radius is their mean. */
  |{kind:'circle';at:Point;rx:number;ry:number;radius:number;start:number;end:number};

const memory=3500,pause=350,rest=700;
const shakeTime=950,strokes=4;
const corners=24;
const gap=(a:Point,b:Point)=>Math.hypot(a.x-b.x,a.y-b.y);

/** Four strokes back and forth along one line, about as long as each other. */
export function readShake(trail:readonly Sample[]):Gesture|null{
  const last=trail.at(-1);
  if(!last)return null;
  const recent=trail.filter(p=>last.t-p.t<=shakeTime);
  if(recent.length<6)return null;
  // The line it runs along: the main axis of the points.
  const cx=recent.reduce((n,p)=>n+p.x,0)/recent.length,cy=recent.reduce((n,p)=>n+p.y,0)/recent.length;
  let xx=0,yy=0,xy=0;
  for(const p of recent){xx+=(p.x-cx)**2;yy+=(p.y-cy)**2;xy+=(p.x-cx)*(p.y-cy);}
  const angle=Math.atan2(2*xy,xx-yy)/2,ux=Math.cos(angle),uy=Math.sin(angle);
  const along=recent.map(p=>(p.x-cx)*ux+(p.y-cy)*uy),across=recent.map(p=>(p.y-cy)*ux-(p.x-cx)*uy);
  // Turning points, ignoring anything smaller than a hand's tremor.
  const turns=[0];
  let peak=0,way=0;
  for(let i=1;i<along.length;i++){
    const step=along[i]-along[peak];
    if(!way){if(Math.abs(step)>=12){way=Math.sign(step);peak=i;}}
    else if(step*way>=0)peak=i;
    else if(Math.abs(step)>=12){turns.push(peak);way=-way;peak=i;}
  }
  turns.push(peak);
  const used=turns.slice(-strokes-1);
  if(used.length<strokes+1)return null;
  const lengths=used.slice(1).map((n,i)=>Math.abs(along[n]-along[used[i]]));
  const longest=Math.max(...lengths);
  // The last stroke is still being made and the first may have begun before the window.
  if(longest>320||Math.min(...lengths)<24||Math.min(...lengths.slice(1,-1))<longest*.4)return null;
  // Looking from one thing to the next also goes back and forth, only slower.
  if(used.slice(2,-1).some((n,i)=>recent[n].t-recent[used[i+1]].t>230))return null;
  const inside=(list:number[])=>list.slice(used[0],used.at(-1)!+1);
  const width=Math.max(...inside(across))-Math.min(...inside(across));
  if(width>longest*.45)return null;
  const middle=(Math.max(...inside(along))+Math.min(...inside(along)))/2;
  return {kind:'shake',at:{x:cx+middle*ux,y:cy+middle*uy},start:recent[used[0]].t,end:last.t};
}

/** The same path as a fixed number of evenly spaced points. */
function even(path:readonly Sample[],length:number):Point[]{
  const points:Point[]=[path[0]];
  let walked=0,next=length/corners;
  for(let i=1;i<path.length&&points.length<corners;i++){
    const a=path[i-1],b=path[i],step=gap(a,b);
    while(step&&walked+step>=next&&points.length<corners){
      const u=(next-walked)/step;
      points.push({x:a.x+(b.x-a.x)*u,y:a.y+(b.y-a.y)*u});
      next+=length/corners;
    }
    walked+=step;
  }
  points.push(path.at(-1)!);
  return points;
}

/** Drawn in one go. Reaching from one thing to the next nearly stops at each of them, and a drawn ring never does. */
function flowing(path:readonly Sample[],length:number){
  const time=path.at(-1)!.t-path[0].t,window=Math.max(48,time/14),mean=length/time;
  let from=0,walked=0;
  for(let to=1;to<path.length;to++){
    walked+=gap(path[to-1],path[to]);
    while(from+1<to&&path[to].t-path[from+1].t>=window){walked-=gap(path[from],path[from+1]);from++;}
    const took=path[to].t-path[from].t;
    if(took>=window&&walked/took<mean*.3)return false;
  }
  return true;
}

/** One closed, evenly bent turn. Three corners walked one after another also close, but bend in only three places. */
export function readCircle(trail:readonly Sample[]):Gesture|null{
  const last=trail.at(-1);
  if(!last)return null;
  // Several beginnings can close the same ring. The one nearest to a whole turn leaves nothing of it out.
  let best:{ring:Gesture;off:number}|null=null;
  let length=0,left=last.x,right=last.x,top=last.y,bottom=last.y;
  for(let i=trail.length-2;i>=0;i--){
    const p=trail[i];
    length+=gap(p,trail[i+1]);
    left=Math.min(left,p.x);right=Math.max(right,p.x);top=Math.min(top,p.y);bottom=Math.max(bottom,p.y);
    const w=right-left,h=bottom-top,major=Math.max(w,h),minor=Math.min(w,h);
    if(major>640)break;
    if(length<100||major<36||minor<28||minor<major*.28||gap(p,last)>Math.max(14,major*.2)||last.t-p.t<180)continue;
    if(!flowing(trail.slice(i),length))continue;
    const found=closed(trail.slice(i),length,{x:(left+right)/2,y:(top+bottom)/2},w,h);
    if(found&&(!best||found.off<best.off))best=found;
  }
  return best?.ring??null;
}
function closed(path:readonly Sample[],length:number,box:Point,w:number,h:number):{ring:Gesture;off:number}|null{
  const points=even(path,length);
  // Stretching the box to a square makes a flat ring around a wide card as good as a round one.
  const flat=points.map(p=>({x:(p.x-box.x)/w,y:(p.y-box.y)/h}));
  const radii=flat.map(p=>Math.hypot(p.x,p.y)),mean=radii.reduce((a,b)=>a+b,0)/radii.length;
  if(Math.sqrt(radii.reduce((n,r)=>n+(r-mean)**2,0)/radii.length)>mean*.24)return null;
  let turned=0,wandered=0;
  const bends:number[]=[];
  for(let i=1;i<flat.length-1;i++){
    const a=flat[i-1],b=flat[i],c=flat[i+1];
    let bend=Math.atan2(c.y-b.y,c.x-b.x)-Math.atan2(b.y-a.y,b.x-a.x);
    bend=Math.atan2(Math.sin(bend),Math.cos(bend));
    turned+=bend;wandered+=Math.abs(bend);bends.push(bend);
  }
  const total=Math.abs(turned),way=Math.sign(turned),bent=bends.filter(b=>b*way>.07).length;
  if(total<4.7||total>8.2||total<wandered*.72||bent<bends.length*.62)return null;
  // The center of the area. Averaging the points would lean toward wherever the hand slowed down.
  let area=0,x=0,y=0;
  points.forEach((p,i)=>{
    const q=points[(i+1)%points.length],cross=(p.x-box.x)*(q.y-box.y)-(q.x-box.x)*(p.y-box.y);
    area+=cross;x+=(p.x+q.x-2*box.x)*cross;y+=(p.y+q.y-2*box.y)*cross;
  });
  if(Math.abs(area)<1)return null;
  // The bends lie between the points, so a whole turn shows one of them less.
  return {off:Math.abs(total-2*Math.PI*(corners-1)/corners),
    ring:{kind:'circle',at:{x:box.x+x/(3*area),y:box.y+y/(3*area)},rx:w/2,ry:h/2,radius:(w+h)/4,start:path[0].t,end:path.at(-1)!.t}};
}

/** Takes the pointer's samples one by one and answers when a sign is complete. */
export function createGestureReader(){
  let trail:Sample[]=[],quiet=-Infinity;
  const reset=()=>{trail=[];};
  return {
    reset,
    push(sample:Sample):Gesture|null{
      if(![sample.x,sample.y,sample.t].every(Number.isFinite))return null;
      const before=trail.at(-1);
      if(before&&(sample.t<before.t||sample.t-before.t>pause))reset();
      if(sample.t<quiet&&sample.t>quiet-rest)return null;
      const near=trail.at(-1);
      if(near&&gap(near,sample)<2)return null;
      trail.push({x:sample.x,y:sample.y,t:sample.t});
      while(trail.length>400||sample.t-trail[0].t>memory)trail.shift();
      const found=readCircle(trail)??readShake(trail);
      if(found){reset();quiet=sample.t+rest;}
      return found;
    },
  };
}
