import {boardAcceptsInput} from './canvasKeys.ts';
import {isLong} from './UnfoldStart.tsx';

export function boardPaste(frame:Pick<Element,'closest'>|null,e:Pick<ClipboardEvent,'clipboardData'|'target'>){
  if(!boardAcceptsInput(frame))return;
  const said=e.clipboardData?.getData('text/plain')??'',at=e.target&&e.target instanceof Element?e.target:undefined;
  const files=[...e.clipboardData?.files??[]];
  if(at?.closest('textarea,input:not([data-title-ready]),select,[contenteditable=true],dialog'))return;
  if(files.length&&!said&&!at?.closest('.file-field'))return {files};
  if(isLong(said))return {text:said};
}
