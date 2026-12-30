const clean=(name:string)=>name.replace(/[\\/:*?"<>|\n]+/g,' ').trim().slice(0,120);
function offer(name:string,href:string){const a=document.createElement('a');a.href=href;a.download=clean(name);document.body.append(a);a.click();a.remove();}
export const saveText=(name:string,text:string,type:string)=>saveBlob(name,new Blob([text],{type:type+';charset=utf-8'}));
export function saveBlob(name:string,file:Blob){
  const url=URL.createObjectURL(file);
  offer(name,url);setTimeout(()=>URL.revokeObjectURL(url),10_000);
}
/** Paints a page made by sheetOf() into a PNG, in this window. Nothing is sent anywhere. */
export async function pictureOf({markup,css}:{markup:string;css:string},width:number):Promise<Blob>{
  // Measured the way it will be painted.
  const probe=document.createElement('iframe');
  probe.setAttribute('sandbox','allow-same-origin');probe.style.cssText='position:fixed;left:-9999px;top:0;border:0;height:10px;width:'+width+'px';
  probe.srcdoc='<!doctype html><style>body{margin:0}'+css+'</style>'+markup;
  await new Promise(done=>{probe.onload=done;document.body.append(probe);});
  const height=Math.ceil(probe.contentDocument!.querySelector('.sheet')!.getBoundingClientRect().height);
  probe.remove();
  // A very long sheet has to stay within what a canvas can hold.
  return paint({markup,css},width,height,Math.min(2,16000/height));
}
export async function paint({markup,css}:{markup:string;css:string},width:number,height:number,scale:number):Promise<Blob>{
  const svg='<svg xmlns="http://www.w3.org/2000/svg" width="'+width+'" height="'+height+'"><foreignObject width="100%" height="100%"><div xmlns="http://www.w3.org/1999/xhtml"><style>'+css.replace(/&/g,'&amp;').replace(/</g,'&lt;')+'</style>'+markup+'</div></foreignObject></svg>';
  const image=new Image();
  await new Promise((done,fail)=>{image.onload=done;image.onerror=fail;image.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg);});
  await image.decode?.().catch(()=>{});
  const canvas=document.createElement('canvas');
  canvas.width=Math.round(width*scale);canvas.height=Math.round(height*scale);
  const paint=canvas.getContext('2d')!;
  paint.scale(scale,scale);paint.drawImage(image,0,0);
  return new Promise((done,fail)=>canvas.toBlob(file=>file?done(file):fail(new Error('empty picture')),'image/png'));
}
export async function savePicture(name:string,sheet:{markup:string;css:string},width:number){saveBlob(name,await pictureOf(sheet,width));}
