// Leave vertical scroll and two-finger zoom to the browser.
export function swipeStep(x,y){
  return Math.abs(x)>=40&&Math.abs(x)>1.4*Math.abs(y)?(x<0?1:-1):0;
}
export function enableSwipe(surface,move){
  let start=null;
  surface.addEventListener('dragstart',e=>e.preventDefault());
  surface.addEventListener('pointerdown',e=>{
    start=null;
    if(!e.isPrimary||e.button!==0||e.target.closest('button'))return;
    start={id:e.pointerId,x:e.clientX,y:e.clientY};
    surface.setPointerCapture(e.pointerId);
  });
  surface.addEventListener('pointerup',e=>{
    if(start?.id!==e.pointerId)return;
    const step=swipeStep(e.clientX-start.x,e.clientY-start.y);
    start=null;
    if(step)move(step);
  });
  for(const name of ['lostpointercapture','pointercancel']){
    surface.addEventListener(name,e=>{if(e.pointerId===start?.id)start=null});
  }
}
