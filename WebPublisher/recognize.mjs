// Run only on an explicit click. Pass pixels to the local worker, never the Telegram object.
// The worker holds the model, so it is kept between clicks instead of being
// parsed again each time. It is restarted only after an error or a timeout.
let worker=null,queue=Promise.resolve();
function reset(){worker?.terminate();worker=null}
function classify(pixels){
  worker??=new Worker('./vision.js');
  const current=worker;
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{reset();reject(Error('timeout'))},30000);
    current.onerror=e=>{clearTimeout(timer);reset();reject(e)};
    current.onmessage=e=>{clearTimeout(timer);resolve(e.data.label)};
    current.postMessage(pixels,[pixels.buffer]);
  });
}
export async function recognize(image){
  await image.decode();
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=224;
  const ctx=canvas.getContext('2d');
  const w=image.naturalWidth,h=image.naturalHeight,size=Math.min(w,h);
  ctx.drawImage(image,(w-size)/2,(h-size)/2,size,size,0,0,224,224);
  const pixels=ctx.getImageData(0,0,224,224).data;
  const job=queue.then(()=>classify(pixels));
  queue=job.catch(()=>{});
  return job;
}
export function releaseRecognizer(){reset()}
