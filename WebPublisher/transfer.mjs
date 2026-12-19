import {safeName} from './storage.mjs';

function valid(condition){
  if(!condition)throw new Error('Неверный формат копии, отсутствует фото или превышен лимит.');
}
function image(name,data){
  valid(typeof name==='string'&&name.length<=512&&data?.size>0&&data.size<=10485760&&['image/jpeg','image/png'].includes(data.type));
  return {name,data};
}
function entry(name,body,photos){
  valid(typeof name==='string'&&safeName(name)&&typeof body==='string'&&Array.isArray(photos)&&photos.length<=10&&(body.trim()||photos.length));
  return [name,{body,photos}];
}
export async function desktop(files){
  const paths=new Map(files.map(f=>[f.webkitRelativePath,f]));
  const entries=[];
  for(const [path,file] of paths){
    if(!path.endsWith('/template.json'))continue;
    valid(file.size<1000000);
    const t=JSON.parse(await file.text());
    valid(t.version===1&&Array.isArray(t.photos));
    entries.push(entry(t.name,t.body,t.photos.map(p=>{
      valid(/^[a-f0-9]{64}\.(jpg|jpeg|png)$/i.test(p.file));
      return image(p.label,paths.get(path.slice(0,-13)+'photos/'+p.file));
    })));
  }
  valid(entries.length);
  return {entries,sets:[]};
}
function encode(file){
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(reader.result);
    reader.onerror=()=>reject(reader.error);
    reader.readAsDataURL(file);
  });
}
export async function download(templates,groups,interval){
  const entries=[];
  for(const [name,t] of Object.entries(templates)){
    const photos=[];
    for(const photo of t.photos)photos.push({name:photo.name,url:await encode(photo.data)});
    entries.push([name,{body:t.body,photos}]);
  }
  const file=new Blob([JSON.stringify({format:'TGMA-1',entries,sets:Object.entries(groups),interval})],{type:'application/json'});
  const a=document.createElement('a');
  a.href=URL.createObjectURL(file);a.download='TGMA-Publisher.json';a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),30000);
}
export async function backup(file){
  const raw=JSON.parse(await file.text());
  valid(raw.format==='TGMA-1'&&Array.isArray(raw.entries)&&Array.isArray(raw.sets));
  const entries=raw.entries.map(([name,t])=>entry(name,t.body,t.photos.map(p=>{
    const type=/^data:(image\/(?:jpeg|png));base64,/.exec(p.url);
    valid(type&&p.url.length<14000000);
    const bytes=Uint8Array.from(atob(p.url.slice(type[0].length)),v=>v.charCodeAt(0));
    return image(p.name,new Blob([bytes],{type:type[1]}));
  })));
  for(const [name,ids] of raw.sets)valid(safeName(name)&&Array.isArray(ids)&&ids.every(v=>typeof v==='string'&&/^-?\d+$/.test(v)));
  valid(Number.isInteger(raw.interval)&&raw.interval>=1&&raw.interval<=86400);
  return {entries,sets:raw.sets,interval:raw.interval};
}
export function mergeCopies(current,entries){
  const result={...current};
  for(const [name,item] of entries){
    let key=safeName(name),i=1;
    while(Object.hasOwn(result,key))key=name.slice(0,65)+' ('+(++i)+')';
    result[key]=item;
  }
  return result;
}
