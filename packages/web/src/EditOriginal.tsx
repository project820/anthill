import { ui } from './i18n.ts';
import {canvasNumber} from './diagram.ts';
import {useEffect,useRef} from 'react';
import {Icon} from './icons.tsx';
import {itemTitle} from './labels.ts';

/** Asks before leaving for the original of a linked board: a change there shows on every board that links it. */
export function EditOriginal({title,others,open,close}:{title:string;/** Boards that link it besides this one. Not known yet: undefined. */others:number|undefined;open:()=>void;close:()=>void}){
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{const el=dialog.current!;el.showModal();return ()=>el.close();},[]);
  return <dialog ref={dialog} className="delete-board edit-original" aria-labelledby="original-heading" aria-describedby="original-note" onCancel={e=>{e.preventDefault();close();}}>
    <h2 id="original-heading">{ui('원본 보드를 편집할까요?')}</h2>
    <div className="original-name"><Icon name="link"/><b>{itemTitle(title)}</b></div>
    <p id="original-note">{ui('원본에서 고친 내용은 영구적으로 바뀝니다.')} {others===0 ? ui('이 보드에도 바로 반영됩니다.')
      : others===undefined ? ui('이 보드와, 같은 원본을 링크한 다른 보드에도 바로 반영됩니다.')
      : ui(others===1?'이 보드와, 같은 원본을 링크한 다른 보드 1개에도 바로 반영됩니다.':'이 보드와, 같은 원본을 링크한 다른 보드 {0}개에도 바로 반영됩니다.',canvasNumber(others))}</p>
    <div className="button-row"><button type="button" autoFocus onClick={close}>{ui('취소')}</button>
      <button type="button" className="primary" onClick={open}>{ui('원본 열기')}</button></div>
  </dialog>;
}
