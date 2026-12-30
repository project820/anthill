/*
 * A page written by a model may do anything inside its own frame and nothing outside it. The frame has no origin;
 * these rules, read before anything the page says, also keep it from loading or sending anything.
 */
const rules='<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; img-src data: blob:; media-src data: blob:; font-src data:; form-action \'none\'; base-uri \'none\'">';
const helper='<script>(function(){var tell=function(m){parent.postMessage(m,"*")};'+
  // Without an origin, asking for storage throws. A page that only wants to remember its own state gets a shelf for as long as it is open.
  'var shelf=function(){var kept=new Map;return{getItem:function(k){return kept.has(String(k))?kept.get(String(k)):null},setItem:function(k,v){kept.set(String(k),String(v))},removeItem:function(k){kept.delete(String(k))},clear:function(){kept.clear()},key:function(i){return Array.from(kept.keys())[i]||null},get length(){return kept.size}}};'+
  '["localStorage","sessionStorage"].forEach(function(n){try{window[n].length}catch(e){try{Object.defineProperty(window,n,{value:shelf()})}catch(e){}}});'+
  'addEventListener("error",function(e){if(e.message)tell({anthill:"wrong",text:String(e.message)})});addEventListener("unhandledrejection",function(e){tell({anthill:"wrong",text:String(e.reason&&e.reason.message||e.reason)})});'+
  'addEventListener("keydown",function(e){if(e.key==="Escape"&&!e.defaultPrevented)tell({anthill:"close"})})})()</script>';
/** Said first, so nothing in the page can come before it. */
const headed=(html:string,first:string)=>'<!doctype html><meta charset="utf-8">'+first+(/<meta[^>]+viewport/i.test(html)?'':'<meta name="viewport" content="width=device-width,initial-scale=1">')+html.replace(/^\s*(?:<!--[\s\S]*?-->\s*)*<!doctype[^>]*>/i,'');
export const guarded=(html:string)=>headed(html,rules+helper);
/** The file that is taken away: the same rules, without what only this app listens to. */
export const closing=(html:string)=>headed(html,rules);
