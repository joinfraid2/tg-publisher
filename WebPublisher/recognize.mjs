// Run only on an explicit click. Pass pixels to the local worker, never the Telegram object.
export async function recognize(image){
  await image.decode();
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=224;
  const ctx=canvas.getContext('2d');
  const w=image.naturalWidth,h=image.naturalHeight,size=Math.min(w,h);
  ctx.drawImage(image,(w-size)/2,(h-size)/2,size,size,0,0,224,224);
  const pixels=ctx.getImageData(0,0,224,224).data;
  const worker=new Worker('./vision-18.js');
  let timer;
  try{
    return await new Promise((resolve,reject)=>{
      timer=setTimeout(()=>reject(Error('timeout')),30000);
      worker.onerror=reject;
      worker.onmessage=e=>resolve(e.data.label);
      worker.postMessage(pixels,[pixels.buffer]);
    });
  }finally{clearTimeout(timer);worker.terminate()}
}
