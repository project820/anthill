export function moduleAction(e:Pick<KeyboardEvent,'key'|'code'|'metaKey'|'ctrlKey'|'altKey'|'shiftKey'|'isComposing'|'keyCode'>){
  if(e.isComposing||e.keyCode===229||!(e.metaKey||e.ctrlKey))return;
  if(e.code!=='KeyG'&&e.key.toLowerCase()!=='g')return;
  if(e.altKey)return e.shiftKey?undefined:'create';
  return e.shiftKey?'dissolve':'group';
}
