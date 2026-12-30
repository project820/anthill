/** @jsxRuntime automatic */
import type {MachineForm} from '@aflow/core';
import {ui} from './i18n.ts';
import {placeText,type Place} from './places.ts';

const screens:Record<MachineForm,string>={
  laptop:'M3.5 4.5a1 1 0 0 1 1-1h7a1 1 0 0 1 1 1V10h-9z',
  desktop:'M2.5 4a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v6.500h-11z',
  cloud:'M4.700 12.500a2.700 2.700 0 0 1-.3-5.400 3.700 3.700 0 0 1 7.100-.5 3 3 0 0 1-.3 5.900z',
};
const feet:Record<MachineForm,string>={laptop:'M1.700 12.500h12.600',desktop:'M8 10.500V13M5.500 13h5',cloud:''};
export const forms:Record<MachineForm,string>={laptop:'노트북',desktop:'데스크톱',cloud:'클라우드 서버'};

/** The computer in front of the person has its screen filled in. One that is off is struck through. */
export function DeviceIcon({form,here,off,size=16,label}:{form:MachineForm;here?:boolean;off?:boolean;size?:number;label?:string;}){
  return <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" focusable="false"
    {...(label?{role:'img','aria-label':label}:{'aria-hidden':true})}>
    <path d={screens[form]} fill={here?'currentColor':undefined}/>{feet[form]&&<path d={feet[form]}/>}{off&&<path d="M2.500 14L13.500 2"/>}
  </svg>;
}
export const PlaceIcon=({place,label,size}:{place:Place;label?:string;size?:number;})=><DeviceIcon form={place.form} here={place.here} off={!place.machine.online} label={label} size={size}/>;

/** Where a board runs, in words. */
export const RunsAt=({place}:{place:Place;})=><small className="board-place">{placeText(place)}</small>;
export const placeTitle=(place:Place)=>place.here?placeText(place):ui('{0} ({1})',placeText(place),ui(forms[place.form]));
