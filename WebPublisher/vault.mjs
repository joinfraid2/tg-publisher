import {openStorage} from './storage.mjs';
const name='tgma.vault.1';
const enc=new TextEncoder();
async function derive(password,salt){
  const bytes=enc.encode(password);
  try{
    const material=await crypto.subtle.importKey('raw',bytes,'PBKDF2',false,['deriveKey']);
    return await crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt,iterations:600000},material,
      {name:'AES-GCM',length:256},false,['encrypt','decrypt']);
  }finally{bytes.fill(0)}
}
// sender: the optional Publisher session made with a personal key when the
// account signed in with the shared Finder key.
export async function seal({apiId,apiHash,session,shared,sender},password){
  if(!session||password.trim().length<12)throw Error('Invalid input');
  const salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12));
  const key=await derive(password,salt);
  const saved=shared?{apiId,apiHash,session,shared:true,...(sender?.session?{sender:{apiId:sender.apiId,apiHash:sender.apiHash,session:sender.session}}:{})}:{apiId,apiHash,session};
  const bytes=enc.encode(JSON.stringify(saved));
  try{
    const data=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:enc.encode(name)},key,bytes);
    return {v:1,salt,iv,data};
  }finally{bytes.fill(0)}
}
export async function unseal(record,password){
  const {v,salt,iv,data}=record;
  if(v!==1||salt.length!==16||iv.length!==12)throw Error('Invalid record');
  const key=await derive(password,salt);
  const bytes=new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData:enc.encode(name)},key,data));
  try{return JSON.parse(new TextDecoder().decode(bytes))}finally{bytes.fill(0)}
}
export async function vault(op,record){
  const db=await openStorage();
  try{
    return await new Promise((resolve,reject)=>{
      const tx=db.transaction('records',op==='get'?'readonly':'readwrite');
      const store=tx.objectStore('records');
      const req=op==='get'?store.get(name):op==='save'?store.add(record,name):store.delete(name);
      tx.oncomplete=()=>resolve(req.result);
      tx.onabort=()=>reject(tx.error);
    });
  }finally{db.close()}
}
