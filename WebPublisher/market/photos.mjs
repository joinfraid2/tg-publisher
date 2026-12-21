// Listing photos, viewed marks.
import {$, finderState, media, money, node, seen} from "./context.mjs";
import {downloadPhoto} from "../photo.mjs";
import {persist} from "./city.mjs";

let chain=Promise.resolve();
let detailChain=Promise.resolve();
export const photoRequests=new Map();
export function picture(item,index=0,large=false){
  const mid=item.photos?.[index],box=node('div',null,'cover');
  if(!mid){box.classList.add('no-photo');box.textContent='Нет фото';return box}
  const gen=finderState.version,base=item.gid+':'+mid,key=large?base+':large':base;
  const active=()=>gen===finderState.version&&box.isConnected;
  function display(url){
    const img=node('img');img.alt=item.split?'Общий альбом':item.title;
    img.src=url;box.replaceChildren(img);
  }
  if(media.has(key)){display(media.get(key));return box}
  if(large&&media.has(base))display(media.get(base));
  else box.textContent='Загрузка…';
  const job=(large?detailChain:chain).then(async()=>{
    if(!active())return;
    if(!media.has(key)){
      if(Date.now()<finderState.until){
        if(media.has(base))display(media.get(base));
        else if(!box.querySelector('img'))box.textContent='Пауза Telegram';
        return;
      }
      const g=finderState.groups.find(g=>g.id===item.gid);
      if(!g)throw Error();
      let album=photoRequests.get(item.pid);
      if(!album){
        album=await finderState.client().getMessages(g.peer,{ids:item.photos});
        if(gen!==finderState.version)return;
        if(photoRequests.size>=80)photoRequests.delete(photoRequests.keys().next().value);
        photoRequests.set(item.pid,album);
      }
      const photo=album.find(m=>m?.id===mid);
      const result=await downloadPhoto(finderState.client(),photo,large,active,()=>media.has(base));
      if(!active())return;
      if(result){
        const target=result.preview?base:key;
        if(!media.has(target)){
          if(media.size>=200){const oldest=media.keys().next().value;URL.revokeObjectURL(media.get(oldest));media.delete(oldest)}
          media.set(target,URL.createObjectURL(new Blob([result.data],{type:'image/jpeg'})));
        }
      }
    }
    display(media.get(key)||media.get(base));
  }).catch(e=>{
    if(gen===finderState.version&&finderState.authLost(e))return;
    if(gen===finderState.version&&e?.seconds)finderState.until=Math.max(finderState.until,Date.now()+e.seconds*1000);
    if(!active())return;
    if(media.has(base))display(media.get(base));
    else if(!box.querySelector('img'))box.textContent='Фото недоступно';
  });
  if(large)detailChain=job;else chain=job;
  return box;
}
export function cover(item){
  if(!item.split||!item.photos?.length)return picture(item);
  const collage=node('div',null,'album-grid');
  for(let i=0;i<Math.min(4,item.photos.length);i++)collage.append(picture(item,i));
  collage.append(node('b','Общий пост · фото: '+item.photos.length));
  return collage;
}
export function change(item){
  const previous=item.history?.at(-2)?.cost;
  return previous&&item.cost&&previous!==item.cost&&!item.edited&&item.manualPrice===undefined?(item.cost<previous?'↓ ':'↑ ')+'Было '+money(previous):'';
}
export function mark(el,r){
  const read=seen.has(r.id);
  el.classList.toggle('read',read);
  el.classList.toggle('closed',!!r.closed);
  el.querySelector('.read-badge,.sold-badge')?.remove();
  if(r.closed||read)el.append(node('span',r.closed||'Просмотрено',r.closed?'sold-badge':'read-badge'));
}
export function readItem(item){
  seen.delete(item.id);seen.add(item.id);finderState.seenDirty=true;
  if(seen.size>10000)seen.delete(seen.values().next().value);
  for(const el of $('tiles').children)if(el.dataset.item===item.id)mark(el,item);
  persist();
}
