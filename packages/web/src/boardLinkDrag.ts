import {itemTitle} from './labels.ts';

/** A board being dragged out of the list: onto a project, or onto the canvas to link it there. */
export const BOARD_DRAG='application/x-anthill-board';
export type DraggedBoard={id:string;title:string};
type DragStart={dataTransfer:Pick<DataTransfer,'effectAllowed'|'setData'|'setDragImage'>};

let held:DraggedBoard|undefined;
/** What is being dragged can only be read from the event once it is dropped. Until then it is known here. */
export const draggedBoard=()=>held;
export const endBoardDrag=()=>{held=undefined;};
export function startBoardDrag(e:DragStart,board:DraggedBoard){
  held={id:board.id,title:board.title};
  e.dataTransfer.effectAllowed='copyMove';
  e.dataTransfer.setData(BOARD_DRAG,board.id);
  if(typeof document==='undefined')return;
  // The browser takes its picture right after this event, so the card only has to be there until then.
  const card=document.createElement('div');
  card.className='board-ghost';
  card.textContent=itemTitle(board.title);
  document.body.append(card);
  e.dataTransfer.setDragImage(card,14,18);
  setTimeout(()=>card.remove());
}
