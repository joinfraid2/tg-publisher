import test from 'node:test';
import assert from 'node:assert/strict';
import {Api} from 'teleproto';
import {_downloadPhoto} from 'teleproto/client/methods/downloads.js';
import {downloadPhoto} from './photo.mjs';
const small=new Api.PhotoSize({type:'m',w:320,h:240,size:900});
const large=new Api.PhotoSizeProgressive({type:'y',w:1280,h:960,sizes:[3500,40000]});
const message={photo:new Api.Photo({id:1n,accessHash:2n,dcId:2,sizes:[small,large]})};
const yes=()=>true,no=()=>false;
test('real Teleproto resolves the progressive size to a full download',async()=>{
  const stop=new Error('stop before network');
  const local={_files:{acquireDownload:async(dc,size)=>{assert.equal(dc,2);assert.equal(size,40000);throw stop}}};
  const client={downloadMedia:async(m,{thumb})=>{
    assert.equal(thumb,'y');
    await assert.rejects(_downloadPhoto(local,m.photo,undefined,0,thumb),stop);
    return Uint8Array.of(42);
  }};
  assert.equal((await downloadPhoto(client,message,true,yes,no)).data[0],42);
});
test('empty or failed full image falls back to the same photo preview',async()=>{
  for(const failure of [true,false]){
    const calls=[];
    const client={downloadMedia:async(m,{thumb})=>{
      calls.push(thumb);assert.equal(m,message);
      if(thumb==='m')return Uint8Array.of(1);
      if(failure)throw Error();
      return new Uint8Array();
    }};
    assert.equal((await downloadPhoto(client,message,true,yes,no)).preview,true);
    assert.deepEqual(calls,['y','m']);
    calls.length=0;
    assert.equal(await downloadPhoto(client,message,true,yes,yes),undefined);
    assert.deepEqual(calls,['y']);
  }
});
test('no retries during flood waits, after navigation or for protected posts',async()=>{
  let calls=0;
  const client={downloadMedia:async()=>{calls++;throw Object.assign(Error('wait'),{seconds:20})}};
  await assert.rejects(downloadPhoto(client,message,true,yes,no),/wait/);
  await assert.rejects(downloadPhoto(client,{...message,noforwards:true},true,yes,no));
  await downloadPhoto(client,message,true,no,no);
  assert.equal(calls,1);
});
