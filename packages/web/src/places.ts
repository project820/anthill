import {SERVER,type MachineForm,type MachineView,type MachinesReply} from '@aflow/core';
import {ui} from './i18n.ts';

/** A computer as the person at this screen knows it. */
export interface Place{machine:MachineView;form:MachineForm;/** 이 Mac when it is the one in front of them. */name:string;here:boolean;}

/** A Mac that has not told its shape yet mostly says it in its name. */
export const formOf=({form,name}:Pick<MachineView,'form'|'name'>):MachineForm=>form??(/book|노트북/i.test(name)?'laptop':'desktop');
export function placeOf(reply:MachinesReply|undefined,id:string):Place|undefined{
  const machine=reply?.machines.find(m=>m.id===id);
  if(!machine)return undefined;
  const form=formOf(machine),here=reply!.here===id&&form!=='cloud';
  return {machine,form,here,name:here?ui('이 Mac'):machine.name};
}
/** The computer that keeps every board. */
export const keeperOf=(reply?:MachinesReply)=>placeOf(reply,SERVER);
/** Where a board runs. With one computer there is nothing to tell apart. */
export const runsAt=(reply:MachinesReply|undefined,flow:string)=>reply&&reply.machines.length>1?placeOf(reply,reply.boards[flow]??SERVER):undefined;
export const placeState=({machine}:Pick<Place,'machine'>)=>!machine.online?ui('꺼짐'):machine.problem?ui('문제'):'';
export const placeText=(place:Place)=>[ui('{0}에서 실행',place.name),placeState(place)].filter(Boolean).join(' · ');

/** The Mac that came since: a new one, or one that was off. It is on the list before its line is there. */
export const arrived=(before:MachineView[],now:MachineView[])=>now.find(m=>m.id!==SERVER&&m.online&&!before.some(b=>b.id===m.id&&b.online));

export interface Spot{x:number;y:number;/** From the computer that keeps the boards to here. Both ends lie under a card. */path:string;}
export interface PlaceMap{width:number;height:number;keeper:{x:number;y:number;width:number;};card:number;spots:Spot[];}
const KEEPER=100,CARD=84,UNDER=12,BETWEEN=30;
/** The keeper on top in the middle, and the Macs fanned out below it. */
export function placeMap(count:number,width:number):PlaceMap{
  const wide=width>=460,cols=Math.min(count,wide?4:2)||1,n=(v:number)=>Math.round(v*10)/10;
  const card=n(Math.min(158,(width-14*(cols-1))/cols)),keeper=Math.min(176,width),first=KEEPER+(wide?64:48),pitch=CARD+BETWEEN;
  // A single Mac stands to the side, so that its line is a curve as well.
  const x=n(count===1?Math.max(keeper/2,width*.36):width/2),start=KEEPER-UNDER;
  const spots=Array.from({length:count},(_,i)=>{
    const row=Math.floor(i/cols),top=first+row*pitch,sx=n(count===1?Math.min(width-card/2,width*.68):cols*card+14*(cols-1)>width-1?card/2+i%cols*(card+14):width*(i%cols+.5)/cols),end=top+UNDER;
    const spot={x:sx,y:top+CARD/2};
    if(!row){const mid=n((start+end)/2);return {...spot,path:`M ${x} ${start} C ${x} ${mid} ${sx} ${mid} ${sx} ${end}`};}
    // Further rows are reached between the two middle columns, and then above the cards.
    const side=sx<x?-1:1,lane=top-BETWEEN/2;
    return {...spot,path:`M ${x} ${start} V ${lane-12} Q ${x} ${lane} ${x+side*12} ${lane} H ${n(sx-side*12)} Q ${sx} ${lane} ${sx} ${lane+12} V ${end}`};
  });
  return {width,height:count?first+Math.ceil(count/cols)*pitch-BETWEEN+2:KEEPER+2,keeper:{x,y:KEEPER/2+1,width:keeper},card,spots};
}
