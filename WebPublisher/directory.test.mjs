import test from 'node:test';
import assert from 'node:assert/strict';
import {catalog,linkGroups} from './directory.mjs';
test('public group directory addresses are valid and unique',()=>{
  const names=catalog.map(e=>e.user.toLowerCase());
  assert.equal(new Set(names).size,names.length);
  assert.ok(names.every(n=>/^[a-z][a-z0-9_]{4,31}$/.test(n)));
  assert.ok(catalog.filter(e=>e.start).length);
  assert.ok(catalog.filter(e=>e.sets).every(e=>e.tags.includes('Барахолки')));
});
test('directory links by active public name, never by display title',()=>{
 const found=linkGroups([{id:'1',names:['other','barakholka_nhatrang']},{id:'2',title:catalog[1].title,names:[]}]);
 assert.equal(found[0].group.id,'1');assert.equal(found[1].group,undefined);
});
import {cities,cityGroups,defaultCity} from './directory.mjs';
test('city directories partition the catalog and include places to start',()=>{
 assert.equal(defaultCity,'Нячанг');
 assert.equal(cityGroups(defaultCity).length,41);
 for(const city of ['Далат','Дананг','Ханой','Хошимин','Хойан','Фукуок','Муйне']){
   assert.ok(cities.includes(city));
   assert.ok(cityGroups(city).some(e=>e.start&&e.tags.includes('Барахолки')));
 }
 assert.equal(cities.flatMap(cityGroups).length,catalog.length);
 assert.equal(cityGroups('Далат').some(e=>e.user==='avito_danang'),false);
 assert.equal(cityGroups('Дананг').some(e=>e.user==='danang_nedvijimost'),true);
});
import {proposal} from './directory.mjs';
test('suggestions accept public addresses and prepare a review draft',()=>{
 for(const input of ['@new_chat','t.me/new_chat',' https://t.me/new_chat/ ']){
  const url=new URL(proposal(input,'Далат','Жильё').url);
  assert.equal(url.origin+url.pathname,'https://github.com/joinfraid2/tg-publisher/issues/new');
  assert.equal(url.searchParams.get('body'),'Город — Далат\n\nТематика — Жильё\n\nГруппа — https://t.me/new_chat');
 }
 assert.match(proposal('@'+catalog[0].user.toUpperCase()).error,/уже/);
 for(const input of ['','t.me/+secret','https://t.me/joinchat/secret','t.me/abcde/10','t.me/abcde?x=y','https://evil.tld/t.me/abcde','@some_bot','@bad name'])
  assert.ok(proposal(input).error,input);
});
