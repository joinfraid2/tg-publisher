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
