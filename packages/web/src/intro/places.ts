/** The little board on the page that introduces Anthill: where its nodes are, before and after one is put in between. */
export type Spot={x:number;y:number};
export type Board={width:number;height:number;at:Record<string,Spot>;lines:[string,string][]};
export const size={width:172,height:62};

/** narrow: one column for a phone. inserted: 예약금 확인 stands behind 재고 확인, and what follows has moved on by one place. */
export function places(narrow:boolean,inserted:boolean):Board{
  const line=inserted?['ask','stock','new','plan','pick']:['ask','stock','plan','pick'],at:Record<string,Spot>={};
  const step=narrow?{x:0,y:86}:{x:222,y:0},start=narrow?{x:24,y:20}:{x:20,y:30};
  line.forEach((id,i)=>{at[id]={x:start.x+step.x*i,y:start.y+step.y*i};});
  // Until it is there it waits, unseen, in the gap where it will be.
  if(!inserted)at.new={x:start.x+step.x*1.5,y:start.y+step.y*1.5};
  if(!narrow)at.allergy={x:start.x+step.x,y:start.y+124};
  return {width:narrow?220:1100,height:narrow?446:246,at,
    lines:[...line.slice(1).map((id,i):[string,string]=>[line[i],id]),...narrow?[]:[['ask','allergy'],['allergy','plan']] as [string,string][]]};
}

export function path(from:Spot,to:Spot,narrow:boolean){
  if(narrow){const x=from.x+size.width/2;return `M${x} ${from.y+size.height}L${x} ${to.y}`;}
  const x=from.x+size.width,y=from.y+size.height/2,ex=to.x,ey=to.y+size.height/2,bend=Math.min(60,Math.max(18,(ex-x)/2));
  return `M${x} ${y}C${x+bend} ${y} ${ex-bend} ${ey} ${ex} ${ey}`;
}
