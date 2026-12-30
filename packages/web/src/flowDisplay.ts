/** Speeds are in screen pixels per second, with a floor when zooming out. */
export function pulseMetrics(length:number,zoom:number,running=false,both=false) {
  const z=Math.max(minimumZoom,zoom);
  // Keep the existing display and motion thresholds for short links.
  const minRun=Math.max(8,Math.min(15,10*z));
  const size=Math.max(4.225,Math.min(7.8,5.2*z));
  const span=length*z;
  const directions=both?2:1;
  const speed=(running?16/.55:14/1.1)*2.5875*Math.max(1,z);
  return {
    scale:size/(zoom>0?zoom:z),
    duration:span/speed,
    // Preserve the original threshold for fixing short bidirectional links.
    fixed:both&&span<minRun*3,
    count:span<minRun?0:Math.min(8192,directions*Math.max(1,Math.round(span/(84*directions)))),
  };
}

type Point={x:number;y:number};

export function pulseTriangle(point:(at:number)=>Point,length:number,at:number,side:number,back:boolean){
  // Sample locally so the tangent does not change with the triangle's display size.
  const reach=Math.min(1,length*.01);
  const a=point(Math.max(0,at-reach)),b=point(Math.min(length,at+reach));
  const tangentLength=Math.hypot(b.x-a.x,b.y-a.y);
  if(tangentLength<.001)return '';
  const direction=(back?-1:1)/tangentLength;
  const dx=(b.x-a.x)*direction,dy=(b.y-a.y)*direction;
  const center=point(at);
  const height=side*Math.sqrt(3)/2,halfSide=side/2;
  const baseX=center.x-dx*height/3,baseY=center.y-dy*height/3;
  const tipX=baseX+dx*height,tipY=baseY+dy*height;
  return 'M'+tipX+' '+tipY+
    'L'+(baseX-dy*halfSide)+' '+(baseY+dx*halfSide)+
    'L'+(baseX+dy*halfSide)+' '+(baseY-dx*halfSide)+'Z';
}

export const minimumZoom=.0001;
export function zoomText(z:number){
  return Number((z*100).toFixed(z<.01?2:z<.1?1:0))+'%';
}
export const largeGraph=(nodes:number,edges:number)=>nodes>=300||edges>=550;
export const compactAt=(nodes:number,edges:number,zoom:number)=>largeGraph(nodes,edges)&&zoom<.18;

// An arc never leaves a disc of half its length around its midpoint.
// Reject whole off-screen runs before sampling individual arrow slots.
export function visibleSegments(count:number,stride:number,point:(at:number)=>{x:number;y:number},
  m:Pick<DOMMatrix,'a'|'b'|'c'|'d'|'e'|'f'>,width:number,height:number){
  const result:number[]=[];
  const scale=Math.hypot(m.a,m.b);
  function visit(lo:number,hi:number){
    if(hi<=lo)return;
    const p=point((lo+hi)*.5*stride),r=(hi-lo)*.5*stride*scale+16;
    const x=p.x*m.a+p.y*m.c+m.e,y=p.x*m.b+p.y*m.d+m.f;
    if(x < -r||x>width+r||y < -r||y>height+r)return;
    if(hi-lo<=3){for(let i=lo;i<hi;i++)result.push(i);return;}
    const mid=(lo+hi)>>1;visit(lo,mid);visit(mid,hi);
  }
  visit(0,count);
  return result;
}

// A board opened behind another page can start at 0 × 0.
export function whenMeasured(frame:HTMLElement|null,fit:()=>void){
  if(!frame)return;
  if(frame.clientWidth&&frame.clientHeight)return fit();
  if(typeof ResizeObserver==='undefined')return;
  const observer=new ResizeObserver(()=>{
    if(!frame.clientWidth||!frame.clientHeight)return;
    observer.disconnect();
    fit();
  });
  observer.observe(frame);
  return ()=>observer.disconnect();
}
