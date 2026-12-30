import type {Point} from './submarineGestures.ts';

export type Star=Point&{vx:number;vy:number;size:number;hue:number;spin:number;born:number;life:number};
const within=(n:number,low:number,high:number)=>Math.min(high,Math.max(low,n));

/** Short hops are quick and no trip takes longer than a glance. */
export function travelTime(distance:number){return distance<.5?0:within(150+Math.sqrt(distance)*15,160,640);}

/** Where the pointer is on its way: it leaves fast, bows a little to the side and settles exactly on the target. */
export function travel(from:Point,to:Point,u:number):Point{
  if(u<=0)return {...from};
  if(u>=1)return {...to};
  const k=1-(1-u)**3,dx=to.x-from.x,dy=to.y-from.y,bow=Math.sin(Math.PI*k)*.06;
  return {x:from.x+dx*k+dy*bow,y:from.y+dy*k-dx*bow};
}

/** How far the body leans for a speed in pixels per millisecond. */
export function lean(vx:number,vy:number){
  const soft=(v:number)=>v?.35*Math.tanh(v*.45):0;
  return {tiltX:soft(vy),tiltY:soft(vx)};
}

/** A target that scrolled away keeps the pointer at the nearest edge, marked as outside. */
export function clampToBoard(at:Point,board:{width:number;height:number},inset:number):Point&{outside:boolean}{
  const known=Number.isFinite(at.x)&&Number.isFinite(at.y);
  if(known&&at.x>=0&&at.y>=0&&at.x<=board.width&&at.y<=board.height)return {x:at.x,y:at.y,outside:false};
  const ix=Math.min(inset,board.width/2),iy=Math.min(inset,board.height/2);
  if(!known)return {x:ix,y:iy,outside:true};
  const x=at.x<0||at.x>board.width?within(at.x,ix,board.width-ix):at.x;
  const y=at.y<0||at.y>board.height?within(at.y,iy,board.height-iy):at.y;
  return {x,y,outside:true};
}

/** One small star for every few pixels the wand moved, never more than there is room for. */
export function spawnStars(from:Point,to:Point,alive:number,room:number,chance:()=>number,now=0):Star[]{
  const distance=Math.hypot(to.x-from.x,to.y-from.y);
  const count=Math.min(5,Math.floor(distance/12),Math.max(0,room-alive));
  return Array.from({length:Math.max(0,count)},(_,i)=>{
    const u=(i+chance())/count,angle=chance()*2*Math.PI,speed=.006+chance()*.018;
    return {x:from.x+(to.x-from.x)*u,y:from.y+(to.y-from.y)*u,vx:Math.cos(angle)*speed,vy:Math.sin(angle)*speed+.008,
      size:.9+chance()*1.5,hue:chance()*360,spin:chance()*Math.PI,born:now,life:150+chance()*300};
  });
}

/** The roll of the pointer around its own length: radians, radians per millisecond, and where it is coming to rest. */
export type Roll={angle:number;speed:number;rest:{at:number;rate:number}|null};
/** Its face to the viewer, and still. */
export const facing:Roll={angle:0,speed:0,rest:null};
const whole=2*Math.PI;
/** Turns on at the wanted pace. With no pace it goes on to where it faces the viewer again and settles there, never back and never at once. */
export function rollStep(roll:Roll,dt:number,pace:number):Roll{
  if(pace>0){
    const k=Math.exp(-dt/220),angle=roll.angle+pace*dt+(roll.speed-pace)*220*(1-k);
    return {angle:angle%whole,speed:pace+(roll.speed-pace)*k,rest:null};
  }
  if(roll===facing)return facing;
  let {rest}=roll;
  if(!rest){
    // Slower the farther it still has to go, and one turn more when it is too fast to stop at this one.
    for(let at=whole;;at+=whole){
      const left=at-roll.angle,rate=Math.min(.0075,.026/Math.max(left,.001));
      if(roll.speed<=rate*left){rest={at,rate};break;}
    }
  }
  const x=roll.angle-rest.at,push=roll.speed+rest.rate*x,k=Math.exp(-rest.rate*dt),left=(x+push*dt)*k,speed=(push-rest.rate*(x+push*dt))*k;
  return left>-.012?facing:{angle:rest.at+left,speed,rest};
}
