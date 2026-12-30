const reduce=()=>matchMedia('(prefers-reduced-motion: reduce)').matches;

/** A short ring of light around the card the user just acted on. */
export function cue(element:HTMLElement|undefined|null){
  if(!element?.isConnected||!element.animate||reduce())return;
  // A long module may be taller than the entire viewport by two orders
  // of magnitude. Limit the glow to its heading in that case.
  if(element.offsetHeight>window.innerHeight*3)
    element=element.querySelector<HTMLElement>('.group-head')??element;
  for(const a of element.getAnimations({subtree:true}))if(a.id==='board-cue'&&(a.effect as KeyframeEffect)?.target===element)a.cancel();
  const light='var(--pick-light, var(--focus))';
  const shine='0 0 16px 4px var(--pick-aura, var(--accent-soft))';
  element.animate([
    {outlineColor:'transparent',outlineOffset:'1px',boxShadow:'none'},
    {outlineColor:light,outlineOffset:'3px',boxShadow:shine,offset:.3},
    {outlineColor:'transparent',outlineOffset:'8px',boxShadow:'none'}
  ],{id:'board-cue',duration:780,easing:'ease-out',pseudoElement:'::after'});
}
