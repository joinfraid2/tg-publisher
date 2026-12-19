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
