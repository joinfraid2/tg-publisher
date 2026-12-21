import test from 'node:test';
import assert from 'node:assert/strict';
import {checkGroup} from './transport.mjs';
import {desktop,mergeCopies,backup} from './transfer.mjs';
test('photo and text rights, inactive chats, anonymous admins',async()=>{
  const check=(chat,photos)=>checkGroup({getEntity:async()=>chat},{peer:'g'},photos);
  const rules={defaultBannedRights:{sendPhotos:true}};
  assert.equal(await check(rules,true),false);
  assert.equal(await check(rules,false),true);
  assert.equal(await check({...rules,creator:true},true),true);
  assert.equal(await check({adminRights:{anonymous:true}},false),false);
  assert.equal(await check({left:true},false),false);
});
test('desktop folder format and non-destructive import',async()=>{
  const file='a'.repeat(64)+'.jpg';
  const meta={webkitRelativePath:'templates/key/template.json',size:250,text:async()=>JSON.stringify({version:1,name:'Test',body:'hi',photos:[{file,label:'a.jpg'}]})};
  const photo={webkitRelativePath:'templates/key/photos/'+file,type:'image/jpeg',size:123};
  const {entries}=await desktop([meta,photo]);
  assert.equal(mergeCopies({Test:{}},entries)['Test (2)'].photos[0].data,photo);
  await assert.rejects(desktop([meta]));
});
test('backup accepts only local image payloads',async()=>{
  const file=url=>({text:async()=>JSON.stringify({format:'TGMA-1',sets:[['A',['-1']]],interval:10,entries:[['A',{body:'ad',photos:[{name:'a.jpg',url}]}]]})});
  assert.equal((await backup(file('data:image/jpeg;base64,YWJj'))).entries.length,1);
  await assert.rejects(backup(file('https://example.com')));
});
import {Api} from 'teleproto';
import {sentPhotos,staleMedia,sendPost} from './transport.mjs';
test('sent photos are reused in attachment order',async()=>{
  const photo=id=>new Api.Photo({id:BigInt(id),accessHash:BigInt(1),fileReference:Buffer.from([1]),date:0,sizes:[],dcId:1});
  const message=(id,p)=>({id,media:{photo:p}});
  const response={updates:[{message:message(11,photo(2))},{message:message(10,photo(1))},{message:{id:9}}]};
  assert.deepEqual(sentPhotos(response).map(p=>Number(p.id)),[1,2]);
  assert.ok(staleMedia({errorMessage:'FILE_REFERENCE_EXPIRED'}));
  assert.ok(staleMedia({errorMessage:'FILE_PART_3_MISSING'}));
  assert.ok(!staleMedia({errorMessage:'PEER_FLOOD'}));
  // Stored photos skip UploadMedia for albums.
  const calls=[];
  await sendPost({invoke:async q=>{calls.push(q.className);return {}}},{peer:'g'},'text',[photo(1),photo(2)]);
  assert.deepEqual(calls,['messages.SendMultiMedia']);
});
