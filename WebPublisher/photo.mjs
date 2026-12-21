// Teleproto accepts a type string for all Telegram photo sizes, including
// PhotoSizeProgressive. Passing a progressive size object returns zero bytes.
export async function downloadPhoto(client,message,large,active,hasPreview){
  if(!message?.photo||message.noforwards)throw Error('Unavailable photo');
  const sizes=(message.photo.sizes||[]).filter(s=>s.w>0).sort((a,b)=>a.w-b.w);
  const preview=sizes.find(s=>s.w>=320)??sizes.at(-1);
  const preferred=large?(sizes.find(s=>s.w>=1024)??sizes.at(-1)):preview;
  const candidates=[preferred];
  if(large&&preferred!==preview)candidates.push(preview);
  for(const size of candidates){
    if(!active())return;
    if(large&&size===preview&&hasPreview())return;
    try{
      const data=await client.downloadMedia(message,{thumb:size?.type||undefined});
      if(data?.length)return {data,preview:size===preview};
    }catch(error){
      if(error?.seconds||size===preview)throw error;
    }
  }
  throw Error('Empty photo');
}
