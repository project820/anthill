/*
 * The two solid pointers, drawn with plain WebGL: a titanium arrow for the assistant and a star wand for the person.
 * Both are real meshes, lit in the shader. Their sharp point is the origin of the mesh, so leaning, floating and
 * pressing turn the body around the exact spot it points at.
 */
export type Pose={tiltX:number;tiltY:number;
  /** 0 at rest, 1 pushed down on the board. */
  press:number;
  /** Turn around the axis that looks at the viewer. */
  spin:number;
  /** Turn of the body around its own length, from the sharp point to the middle of the tail. Neither end moves. */
  roll?:number};
export type Look={
  /** Seconds, for the lens and the colors of the star. */
  time:number;
  /** Color of the lit band, 0 to 1 each. */
  band:readonly [number,number,number];
  /** How high it floats above the board, 0 to 1. */
  lift:number;
  /** How much the light catches on it as it turns, 0 to 1. */
  sparkle?:number};
type Vec=readonly [number,number,number];

/** Position, normal, material, and where the point lies on its part. */
export const stride=9;
export const MATERIAL={titanium:0,side:1,band:2,lens:3,ring:4,star:5,rod:6,gold:7,shadow:8,back:9,glint:10} as const;
/** Where the sharp point sits in the square it is drawn in, from the top left. */
export const hotspot={x:.27,y:.25} as const;
const base={tiltX:-.60,tiltY:.24},depth=.16;

const sub=(a:Vec,b:Vec):Vec=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
const cross=(a:Vec,b:Vec):Vec=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const unit=(a:Vec):Vec=>{const n=Math.hypot(...a);return n?[a[0]/n,a[1]/n,a[2]/n]:[0,0,1];};

class Mesh {
  readonly data:number[]=[];
  triangle(points:readonly [Vec,Vec,Vec],normals:readonly [Vec,Vec,Vec],material:number,uv?:readonly [number,number][]){
    points.forEach((p,i)=>this.data.push(p[0],p[1],p[2],...normals[i],material,uv?.[i][0]??p[0],uv?.[i][1]??p[1]));
  }
  /** Flat, facing the given way. */
  facet(a:Vec,b:Vec,c:Vec,toward:Vec,material:number){
    let n=unit(cross(sub(b,a),sub(c,a)));
    if(n[0]*toward[0]+n[1]*toward[1]+n[2]*toward[2]<0)n=[-n[0],-n[1],-n[2]];
    this.triangle([a,b,c],[n,n,n],material);
  }
  /** A surface given by a function over a grid, with smooth normals on the side it should face. */
  sheet(at:(u:number,v:number)=>Vec,nu:number,nv:number,toward:(p:Vec)=>Vec,material:number,uv?:(u:number,v:number)=>[number,number]){
    const e=1e-3;
    const normal=(u:number,v:number):Vec=>{
      const du=sub(at(Math.min(1,u+e),v),at(Math.max(0,u-e),v)),dv=sub(at(u,Math.min(1,v+e)),at(u,Math.max(0,v-e)));
      const n=unit(cross(du,dv)),t=toward(at(u,v));
      return n[0]*t[0]+n[1]*t[1]+n[2]*t[2]<0?[-n[0],-n[1],-n[2]]:n;
    };
    for(let i=0;i<nu;i++)for(let j=0;j<nv;j++){
      const spots:[number,number][]=[[i/nu,j/nv],[(i+1)/nu,j/nv],[(i+1)/nu,(j+1)/nv],[i/nu,(j+1)/nv]];
      for(const pick of [[0,1,2],[0,2,3]]){
        const three=pick.map(k=>spots[k]),points=three.map(([u,v])=>at(u,v)) as [Vec,Vec,Vec];
        if(Math.hypot(...cross(sub(points[1],points[0]),sub(points[2],points[0])))<1e-9)continue;
        // Where a sheet closes to a point the normal is read a hair inside.
        const normals=three.map(([u,v])=>normal(Math.min(1-2*e,Math.max(2*e,u)),Math.min(1-2*e,Math.max(2*e,v)))) as [Vec,Vec,Vec];
        this.triangle(points,normals,material,uv&&three.map(([u,v])=>uv(u,v)));
      }
    }
  }
}

/** Half of the arrow seen from above, tip first. The other half is its mirror image. */
const half=[[0,0],[.36,-.76],[.115,-.665],[.128,-1],[0,-1]] as const;
const outline=[...half,...half.slice(1,-1).reverse().map(([x,y])=>[-x,y] as const)];
/** The outline moved inward by the same distance along every edge. */
function inset(d:number){
  const n=outline.length;
  return outline.map((p,i)=>{
    const a=outline[(i+n-1)%n],b=outline[(i+1)%n];
    const e1=unit([p[0]-a[0],p[1]-a[1],0]),e2=unit([b[0]-p[0],b[1]-p[1],0]);
    // Walking the outline clockwise keeps the inside on the right.
    const n1=[e1[1],-e1[0]],n2=[e2[1],-e2[0]],k=1+n1[0]*n2[0]+n1[1]*n2[1];
    return [p[0]+d*(n1[0]+n2[0])/k,p[1]+d*(n1[1]+n2[1])/k] as const;
  });
}

/** Where the lens sits on the shoulder, and how wide it is. */
const lens={x:.112,y:-.575,z:.137,r:.07} as const;
/** Half the thickness of the body. It grows from nothing at the tip, so that the tip is one point from every side. */
const thick=.085,fullness=(y:number)=>1-(1-Math.min(1,Math.max(0,-y/.42)))**2;
let pointer:Float32Array|undefined,wand:Float32Array|undefined;
/** The outline of the top as it lands on the screen, for the flat drawing used without a graphics card. */
export function flatOutline(kind:'pointer'|'wand',pose:Pose,size:number,box:number,z=0){
  const points=kind==='pointer'?outline:Array.from({length:10},(_,i)=>{const a=Math.PI/2-i*Math.PI/5,k=i%2?.11:.25;return [k*Math.cos(a),k*Math.sin(a)-.25] as const;});
  return points.map(([x,y])=>{const p=project([x,y,z*(kind==='pointer'?fullness(y):1)],pose,size,box);return p.x.toFixed(1)+','+p.y.toFixed(1);}).join(' ');
}
/** The lens for that same drawing. */
export function flatLens(pose:Pose,size:number,box:number){
  const {x,y}=project([lens.x,lens.y,lens.z],pose,size,box);
  return {x:+x.toFixed(1),y:+y.toFixed(1),r:+(lens.r*size).toFixed(1)};
}
export function pointerMesh(){
  if(pointer)return pointer;
  const mesh=new Mesh(),rim=.011,lip=(y:number)=>.016*fullness(y),half=(y:number)=>thick*fullness(y),lit=(y:number)=>half(y)-.036*fullness(y);
  // Walls run around the outline between two heights. They are cut fine enough to follow the body as it narrows to the tip.
  const wall=(d1:number,z1:(y:number)=>number,d2:number,z2:(y:number)=>number,material:number,up=0)=>{
    const a=inset(d1),b=inset(d2),cuts=8;
    a.forEach((p,i)=>{
      const j=(i+1)%a.length,out:Vec=[-(a[j][1]-p[1]),a[j][0]-p[0],up];
      const on=(line:typeof a,k:number,z:(y:number)=>number):Vec=>{const x=line[i][0]+(line[j][0]-line[i][0])*k,y=line[i][1]+(line[j][1]-line[i][1])*k;return [x,y,z(y)];};
      for(let k=0;k<cuts;k++){
        const p1=on(a,k/cuts,z1),p2=on(a,(k+1)/cuts,z1),q1=on(b,k/cuts,z2),q2=on(b,(k+1)/cuts,z2);
        for(const [u,v,w] of [[p1,p2,q2],[p1,q2,q1]])if(Math.hypot(...cross(sub(v,u),sub(w,u)))>1e-10)mesh.facet(u,v,w,out,material);
      }
    });
  };
  wall(0,half,rim,y=>half(y)+lip(y),MATERIAL.titanium,.1);
  wall(.003,half,.003,lit,MATERIAL.band);
  wall(0,lit,0,y=>-half(y),MATERIAL.side);
  wall(0,y=>-half(y),rim,y=>-half(y)-lip(y),MATERIAL.back,-.1);
  // Both faces: a ridge from the tip to the tail, with each side falling to the rim in a hollow curve. The back is flatter.
  const edge=inset(rim),ridge=(y:number)=>{const s=-y;return .085*Math.min(1,s/.42)**.9*(1-.5*Math.max(0,s-.42)/.58);};
  const spine=[edge[0][1],-.60,-.70,-.95,-.95];
  for(const face of [1,-1])for(const side of [1,-1])for(let i=0;i<4;i++){
    const a=edge[i],b=edge[i+1];
    mesh.sheet((u,v)=>{
      const x=(a[0]+(b[0]-a[0])*u)*side,y0=a[1]+(b[1]-a[1])*u,s=spine[i]+(spine[i+1]-spine[i])*u,y=y0+(s-y0)*v;
      return [x*(1-v),y,face*(half(y)+lip(y)+ridge(s)*(face>0?1:.7)*v**1.4)];
    },i?8:22,9,()=>[0,0,face],face>0?MATERIAL.titanium:MATERIAL.back);
  }
  // The lens goes right through the shoulder, so there is one to see from either side.
  for(const face of [1,-1]){
    const {x:cx,y:cy,r:R}=lens,z=face*(face>0?lens.z:lens.z-.014),r=.013;
    mesh.sheet((u,v)=>{const a=2*Math.PI*u,b=2*Math.PI*v;return [cx+(R+r*Math.cos(b))*Math.cos(a),cy+(R+r*Math.cos(b))*Math.sin(a),z+r*Math.sin(b)*1.5];},
      28,8,p=>{const a=Math.atan2(p[1]-cy,p[0]-cx);return [p[0]-cx-R*Math.cos(a),p[1]-cy-R*Math.sin(a),p[2]-z];},MATERIAL.ring);
    mesh.sheet((u,v)=>{const a=2*Math.PI*u,b=v*Math.PI/2;return [cx+R*Math.sin(b)*Math.cos(a),cy+R*Math.sin(b)*Math.sin(a),z+face*.026*Math.cos(b)];},
      28,7,p=>[p[0]-cx,p[1]-cy,.05*face],MATERIAL.lens,(u,v)=>{const a=2*Math.PI*u,b=Math.sin(v*Math.PI/2);return [face*b*Math.cos(a),b*Math.sin(a)];});
  }
  return pointer=new Float32Array(mesh.data);
}

export function wandMesh(){
  if(wand)return wand;
  const mesh=new Mesh(),R=.25,r=.11,cy=-R;
  const points=Array.from({length:10},(_,i):Vec=>{const a=Math.PI/2-i*Math.PI/5,k=i%2?r:R;return i?[k*Math.cos(a),cy+k*Math.sin(a),0]:[0,0,0];});
  for(const front of [1,-1])points.forEach((p,i)=>mesh.facet(p,points[(i+1)%10],[0,cy,.095*front],[0,0,front],MATERIAL.star));
  const tube=(y1:number,r1:number,y2:number,r2:number,material:number)=>
    mesh.sheet((u,v)=>{const a=2*Math.PI*u,k=r1+(r2-r1)*v;return [k*Math.cos(a),y1+(y2-y1)*v,k*Math.sin(a)];},16,material===MATERIAL.rod?6:2,p=>[p[0],0,p[2]],material);
  tube(cy-r*.86,.030,cy-r-.075,.040,MATERIAL.gold);
  tube(cy-r-.085,.029,-.98,.021,MATERIAL.rod);
  tube(-.93,.03,-.98,.034,MATERIAL.gold);
  mesh.sheet((u,v)=>{const a=2*Math.PI*u,b=Math.PI*v;return [.042*Math.sin(b)*Math.cos(a),-1.0+.042*Math.cos(b),.042*Math.sin(b)*Math.sin(a)];},
    16,8,p=>[p[0],p[1]+1,p[2]],MATERIAL.gold);
  return wand=new Float32Array(mesh.data);
}

/** How the flat drawing follows a roll: narrower or wider across its length, seen from behind when negative, never quite gone. */
export function flatRoll(pose:Pose,size:number,box:number){
  const still={...pose,roll:0},tip=project([0,0,0],still,size,box),end=project([0,-1,0],still,size,box),c=Math.cos(pose.roll??0);
  return {angle:Math.atan2(end.y-tip.y,end.x-tip.x),across:Math.abs(c)<.28?(c<0?-.28:.28):c};
}

/** Column-major turn: first the roll of the body, then around the viewer's axis, then its lean. */
function turn({tiltX,tiltY,press,spin,roll=0}:Pose){
  const a=base.tiltX+tiltX*.62-press*.16,b=base.tiltY+tiltY*.62,c1=Math.cos(spin),s1=Math.sin(spin);
  const ca=Math.cos(a),sa=Math.sin(a),cb=Math.cos(b),sb=Math.sin(b);
  const cr=Math.cos(roll),sr=Math.sin(roll);
  const apply=(x0:number,y:number,z0:number):Vec=>{
    const x=x0*cr+z0*sr,z=-x0*sr+z0*cr;
    const x1=x*c1-y*s1,y1=x*s1+y*c1;
    const x2=x1*cb+z*sb,z2=-x1*sb+z*cb;
    return [x2,y1*ca-z2*sa,y1*sa+z2*ca];
  };
  return [...apply(1,0,0),...apply(0,1,0),...apply(0,0,1)];
}
/** Where a point of the mesh lands inside a square of that many pixels. The shader does the same sum. */
export function project([x,y,z]:Vec,pose:Pose,size:number,box:number){
  const m=turn(pose),w=1-depth*(m[2]*x+m[5]*y+m[8]*z);
  return {x:box*hotspot.x+size*(m[0]*x+m[3]*y+m[6]*z)/w,y:box*hotspot.y-size*(m[1]*x+m[4]*y+m[7]*z)/w};
}

/** Spots on the body that catch the light, and the way each of them faces. */
const catches:readonly {at:Vec;facing:Vec}[]=[
  {at:[.03,-.36,.17],facing:unit([.42,.12,.9])},{at:[-.33,-.74,.02],facing:unit([-.9,.1,.42])},
  {at:[.33,-.74,.02],facing:unit([.9,.1,-.42])},{at:[-.03,-.44,-.15],facing:unit([-.42,.12,-.9])},
];
const lamp=unit([-.12,.34,.93]);
export type Glint={at:Vec;strength:number;size:number};
/** Where it sparkles in this pose. Each spot flashes once in a turn, when it swings through the light. */
export function glints(pose:Pose,sparkle:number):Glint[]{
  if(!(sparkle>0))return [];
  const m=turn(pose);
  return catches.flatMap(({at,facing})=>{
    const n=[0,1,2].map(i=>m[i]*facing[0]+m[i+3]*facing[1]+m[i+6]*facing[2]);
    const strength=Math.min(1,1.25*Math.max(0,n[0]*lamp[0]+n[1]*lamp[1]+n[2]*lamp[2])**26)*Math.min(1,sparkle);
    return strength<.02?[]:[{at,strength,size:.07+.10*strength}];
  });
}

const vertexSource=[
  'attribute vec3 aAt;attribute vec3 aNormal;attribute float aMaterial;attribute vec2 aUv;',
  'uniform mat3 uTurn;uniform vec2 uScale,uHot;uniform float uDepth;',
  'varying vec3 vNormal,vAt;varying float vMaterial;varying vec2 vUv;',
  'void main(){vec3 p=uTurn*aAt;float w=1.-uDepth*p.z;vNormal=uTurn*aNormal;vMaterial=aMaterial;vUv=aUv;vAt=aAt;',
  ' gl_Position=vec4(p.xy*uScale+uHot*w,-p.z*.4*w,w);}',
].join('\n');
const fragmentSource=[
  'precision highp float;',
  'varying vec3 vNormal,vAt;varying float vMaterial;varying vec2 vUv;',
  'uniform vec3 uBand;uniform float uTime,uLift,uWand,uFlat;',
  // smoothstep() promises nothing when the first edge is the higher one, and most of these fall instead of rise.
  'float ramp(float a,float b,float x){float t=clamp((x-a)/(b-a),0.,1.);return t*t*(3.-2.*t);}',
  // A photographer's room: dim floor, bright ceiling, one long window and a softer lamp at the side.
  'float room(vec3 r){float s=.30+.34*ramp(-.7,.9,r.y);',
  ' s+=.95*ramp(.20,.02,abs(r.y-.42-.25*r.x))*ramp(-.2,.5,r.z);',
  ' s+=.40*ramp(.34,.0,abs(r.x+.55));s+=.30*max(0.,dot(r,vec3(.62,.35,.70)));return s;}',
  'vec3 rainbow(float h){return .56+.44*cos(6.2832*(h+vec3(0.,.67,.33)));}',
  // Distance to the outline of what throws the shadow.
  'float segment(vec2 p,vec2 a,vec2 b){vec2 e=b-a,q=p-a;return length(q-e*clamp(dot(q,e)/dot(e,e),0.,1.));}',
  'float shape(vec2 p){if(uWand>.5)return min(segment(p,vec2(0.,-.4),vec2(0.,-1.))-.03,length(p-vec2(0.,-.25))-.15);',
  // What a rolling blade throws is only as wide as it looks from the lamp.
  ' p.x/=uFlat;',
  ' p.x=abs(p.x);vec2 a=vec2(0.),b=vec2(.36,-.76),c=vec2(.115,-.665),d=vec2(.128,-1.);',
  ' float s=min(min(segment(p,a,b),segment(p,b,c)),min(segment(p,c,d),segment(p,d,vec2(0.,-1.))));',
  ' bool blade=p.y<0.&&p.x<-p.y*.4737&&(p.x-.115)*(-.095)-(p.y+.665)*.245<0.;',
  ' bool stem=p.x<.122&&p.y<-.4&&p.y>-1.;return blade||stem?-s:s;}',
  'void main(){',
  ' float m=floor(vMaterial+.5);vec3 n=normalize(vNormal);',
  ' if(m>9.5){vec2 q=abs(vUv);float d=length(q),ray=max(0.,1.-q.x*9.)*pow(max(0.,1.-q.y),2.)+max(0.,1.-q.y*9.)*pow(max(0.,1.-q.x),2.);',
  '  float a=clamp(ray+ramp(.34,.0,d),0.,1.)*vNormal.x*ramp(1.,.8,max(q.x,q.y));gl_FragColor=vec4(mix(uBand,vec3(1.),ramp(.7,.1,d))*a,a*.85);return;}',
  ' if(m>7.5&&m<8.5){float s=shape(vUv),blur=.05+.09*uLift;',
  '  float dark=(.46-.14*uLift)*ramp(blur,-blur,s);float glow=.20*exp(-max(s,0.)*13.)*(1.-uWand);',
  '  float edge=ramp(.27,.16,s);gl_FragColor=vec4(uBand*glow*.7,dark+glow*.35)*edge;return;}',
  ' vec3 v=vec3(0.,0.,1.),r=reflect(-v,n);float face=clamp(n.z,0.,1.),rim=pow(1.-face,3.);vec3 c;',
  ' if(m<.5){float grain=fract(sin(floor(dot(vAt.xy,vec2(.9,.43))*620.)*12.9898)*43758.5453)-.5;',
  '  r=normalize(r+vec3(.010,.014,0.)*grain);c=vec3(.88,.865,.855)*room(r)+.012*grain;c+=vec3(.9,.95,1.)*rim*.22;}',
  ' else if(m<1.5){c=vec3(.115,.13,.145)*(.45+1.5*room(r));c+=uBand*.34*ramp(-.02,.049,vAt.z);}',
  ' else if(m<2.5){c=uBand*(1.02+.12*sin(uTime*2.4))+.10;}',
  ' else if(m<3.5){float d=length(vUv);vec2 look=vUv-vec2(.05,.03);',
  '  c=mix(uBand*.42,vec3(.0,.055,.075),ramp(.15,.95,d));',
  '  c+=uBand*.38*ramp(.06,.0,abs(d-.56-.03*sin(uTime*1.7)))+uBand*.22*ramp(.05,.0,abs(d-.80));',
  '  c+=(uBand+.35)*1.3*ramp(.20,.05,length(look));',
  '  c+=vec3(.95)*ramp(.30,.10,length((vUv-vec2(-.30,.46))*vec2(1.,1.7)))*.85+uBand*rim*.4;}',
  ' else if(m<4.5){c=vec3(.66,.68,.69)*(.25+1.1*room(r));}',
  ' else if(m<5.5){vec2 q=vAt.xy+vec2(0.,.25);float h=atan(q.y,q.x)/6.2832+.7*length(q)+.10*n.y+uTime*.10;',
  '  c=rainbow(h)*(.62+.62*room(r))+vec3(1.)*pow(max(dot(r,normalize(vec3(-.35,.6,.72))),0.),18.)*.8+.16*rim;}',
  ' else if(m<6.5){c=mix(vec3(.40,.30,.78),vec3(.93,.90,1.),.35+.65*face)*(.42+.75*room(r));}',
  ' else if(m<7.5){c=vec3(1.,.76,.36)*(.38+.95*room(r));}',
  // The back is darker, with one lit line along the ridge, so the two sides are told apart.
  ' else {c=vec3(.50,.55,.59)*(.12+.92*room(r))+vec3(.8,.9,1.)*rim*.22;c=mix(c,uBand*1.05,ramp(.030,.012,abs(vAt.x))*ramp(-.14,-.24,vAt.y)*ramp(-.92,-.84,vAt.y));}',
  ' c=min(c,vec3(1.));gl_FragColor=vec4(c,1.);}',
].join('\n');

export type SolidPointer={draw(pose:Pose,look:Look,size:number,box:number,ratio:number):boolean;dispose():void};
/** Null where the graphics card is not available. The caller then shows its flat drawing instead. */
export function solidPointer(canvas:HTMLCanvasElement,kind:'pointer'|'wand'):SolidPointer|null{
  let gl:WebGLRenderingContext|null=null;
  try{gl=canvas.getContext('webgl',{alpha:true,antialias:true,depth:true,premultipliedAlpha:true,powerPreference:'low-power'});}catch{gl=null;}
  if(!gl||gl.isContextLost())return null;
  const g=gl,program=g.createProgram(),shaders:WebGLShader[]=[];
  const drop=()=>{for(const s of shaders)g.deleteShader(s);g.deleteProgram(program);};
  for(const [type,source] of [[g.VERTEX_SHADER,vertexSource],[g.FRAGMENT_SHADER,fragmentSource]] as const){
    const shader=g.createShader(type);
    if(!shader){drop();return null;}
    shaders.push(shader);g.shaderSource(shader,source);g.compileShader(shader);g.attachShader(program,shader);
  }
  g.linkProgram(program);
  if(!g.getProgramParameter(program,g.LINK_STATUS)){
    console.warn('서브마린 포인터를 입체로 그리지 못했습니다.',...shaders.map(s=>g.getShaderInfoLog(s)),g.getProgramInfoLog(program));
    drop();return null;
  }
  const solid=kind==='wand'?wandMesh():pointerMesh();
  // The shadow lies on the board, under the body and a little away from the light.
  const floor=(lift:number)=>{
    const z=-.2-.16*lift,dx=.03+.05*lift,dy=-.05-.07*lift,w=kind==='wand'?.45:.66,corners=[[-w,.3],[w,.3],[w,-1.3],[-w,-1.3]];
    return new Float32Array([0,1,2,0,2,3].flatMap(i=>{const [x,y]=corners[i];return [x+dx,y+dy,z,0,0,1,MATERIAL.shadow,x,y];}));
  };
  const body=g.createBuffer(),ground=g.createBuffer();
  g.bindBuffer(g.ARRAY_BUFFER,body);g.bufferData(g.ARRAY_BUFFER,solid,g.STATIC_DRAW);
  const slots=([['aAt',3,0],['aNormal',3,3],['aMaterial',1,6],['aUv',2,7]] as const).map(([name,size,at])=>({at:g.getAttribLocation(program,name),size,offset:at*4}));
  const u=Object.fromEntries(['uTurn','uScale','uHot','uDepth','uBand','uTime','uLift','uWand','uFlat'].map(name=>[name,g.getUniformLocation(program,name)]));
  const paint=(buffer:WebGLBuffer|null,count:number)=>{
    g.bindBuffer(g.ARRAY_BUFFER,buffer);
    for(const s of slots)if(s.at>=0){g.enableVertexAttribArray(s.at);g.vertexAttribPointer(s.at,s.size,g.FLOAT,false,stride*4,s.offset);}
    g.drawArrays(g.TRIANGLES,0,count);
  };
  g.useProgram(program);g.enable(g.BLEND);g.blendFunc(g.ONE,g.ONE_MINUS_SRC_ALPHA);g.clearColor(0,0,0,0);
  return {
    draw(pose,look,size,box,ratio){
      if(g.isContextLost())return false;
      const pixels=Math.round(box*ratio);
      if(canvas.width!==pixels||canvas.height!==pixels){canvas.width=canvas.height=pixels;}
      g.viewport(0,0,pixels,pixels);
      g.depthMask(true);g.clear(g.COLOR_BUFFER_BIT|g.DEPTH_BUFFER_BIT);
      // The shadow lies still on the board while the body rolls above it.
      g.uniformMatrix3fv(u.uTurn,false,turn({...pose,roll:0}));g.uniform1f(u.uFlat,Math.max(.34,Math.abs(Math.cos(pose.roll??0))));
      g.uniform2f(u.uScale,2*size/box,2*size/box);g.uniform2f(u.uHot,2*hotspot.x-1,1-2*hotspot.y);
      g.uniform1f(u.uDepth,depth);g.uniform3f(u.uBand,...look.band);g.uniform1f(u.uTime,look.time);
      g.uniform1f(u.uLift,look.lift);g.uniform1f(u.uWand,kind==='wand'?1:0);
      g.disable(g.DEPTH_TEST);g.depthMask(false);
      const shade=floor(look.lift);
      g.bindBuffer(g.ARRAY_BUFFER,ground);g.bufferData(g.ARRAY_BUFFER,shade,g.DYNAMIC_DRAW);
      paint(ground,6);
      g.enable(g.DEPTH_TEST);g.depthMask(true);
      g.uniformMatrix3fv(u.uTurn,false,turn(pose));
      paint(body,solid.length/stride);
      const lights=kind==='pointer'?glints(pose,look.sparkle??0):[];
      if(lights.length){
        // Little stars that face the viewer, laid over the spots that flash.
        const m=turn(pose),stars=new Float32Array(lights.flatMap(({at:[x,y,z],strength,size:r})=>{
          const c=[0,1,2].map(i=>m[i]*x+m[i+3]*y+m[i+6]*z);
          return [[-1,1],[1,1],[1,-1],[-1,1],[1,-1],[-1,-1]].flatMap(([a,b])=>[c[0]+a*r,c[1]+b*r,c[2],strength,0,1,MATERIAL.glint,a,b]);
        }));
        g.uniformMatrix3fv(u.uTurn,false,[1,0,0,0,1,0,0,0,1]);
        g.disable(g.DEPTH_TEST);g.depthMask(false);
        g.bindBuffer(g.ARRAY_BUFFER,ground);g.bufferData(g.ARRAY_BUFFER,stars,g.DYNAMIC_DRAW);
        paint(ground,stars.length/stride);
      }
      return true;
    },
    // The context itself belongs to the canvas and goes with it. Losing it here would break a second mount on the same canvas.
    dispose(){g.deleteBuffer(body);g.deleteBuffer(ground);drop();},
  };
}
