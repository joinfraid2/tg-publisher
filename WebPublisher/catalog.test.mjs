import test from 'node:test';
import assert from 'node:assert/strict';
import {parse,stats} from './pricing.mjs';
import {combine,match,fetchFeed} from './catalog.mjs';
const post=(text,id=1,author='A')=>parse({text,author,mid:id,pid:'g:'+id,date:Date.now()});
test('multiline bike prices',()=>{
 const rows=post('🏍 Продам байки\nYamaha NVX 155 (2019 год)\nДвигатель 155 см³\nСистема ABS\nПробег 20 000\n💰 Цена: 23 000 000 донгов\n\nSYM Galaxy (Черныш)\n50cc 2020г. (можно без прав)\n10 млн. донгов');
 assert.deepEqual(rows.map(r=>r.cost),[23000000,10000000]);
 assert.ok(rows[0].title.startsWith('Yamaha')&&rows[1].title.startsWith('SYM'));
 assert.equal(match(rows[0],{high:11000000}),false);
 assert.equal(match(rows[1],{high:11000000}),true);
});
test('unassigned prices excluded from median',()=>{
 const r=post('Продам два байка за 5 и 10 млн');
 assert.deepEqual(r[0].prices,[5000000,10000000]);assert.equal(stats(r).n,0);
 assert.ok(!match(r[0],{low:6e6,high:9e6}));
});
test('same seller, new price, distinct model and seller',()=>{
 const items=combine([...post('Продам Yamaha Sirius 50cc 8 млн'),...post('Срочно! Yamaha Sirius 50cc 7 млн',2),...post('Yamaha Sirius 110cc 7 млн',3),...post('Yamaha Sirius 50cc 7 млн',4,'B')]);
 assert.equal(items.length,3);assert.deepEqual(items.find(r=>r.mid===2).history.map(h=>h.cost),[8000000,7000000]);
});
test('five accessories from one post',()=>{
 const items=post('Кофр Givi новый на 36 литров 1,5 млн\nДержатель для телефона на байк 200к\nПластиковая накладка на приборку 50к\nНовая площадка Givi на байк 150к\nБагажник на топливный бак NVX v3 100к');
 assert.equal(items.length,5);assert.ok(items.every(r=>r.cat==='Мотоаксессуары'));
});
test('incremental cursor, unchanged cache, full edit and deletion',async()=>{
 let messages=['Yamaha Sirius 8 млн'];let opts;
 const api={async *iterMessages(peer,o){opts=o;for(const [i,message] of messages.entries())yield {id:i+1,message,date:Date.now()/1000}}};
 const read=(old,full=false)=>fetchFeed(api,{id:'1'},old,100,full,()=>true);
 const first=await read();messages.push('Кофр Givi 500к');
 const next=await read(first);assert.equal(opts.minId,1);assert.equal(next.read,1);
 assert.equal((await read(next)).read,0);
 messages=['Yamaha Sirius 7 млн'];const last=await read(next,true);
 assert.equal(last.items.length,1);assert.equal(last.items[0].previous[0].cost,8000000)
});
test('location and generic noun do not establish identity',()=>{
 assert.equal(combine([...post('Кастрюля 100к, север'),...post('Кастрюля 200к, север',2)]).length,2);
});
test('different engine models keep separate prices',()=>{
 assert.equal(combine([...post('Yamaha NVX 155 23 млн'),...post('Yamaha NVX 125 16 млн',2)]).length,2)
});
test('photo ids, not Telegram objects, survive offline storage',async()=>{
 const api={async *iterMessages(){yield {id:22,groupedId:32n,photo:{},date:Date.now()/1000};yield {id:21,groupedId:32n,photo:{},message:'Кофр Givi 1 млн\nБагажник NVX 100к',date:Date.now()/1000}}};
 const feed=await fetchFeed(api,{id:'1'},null,100,false,()=>true);
 assert.equal(feed.items.length,2);assert.deepEqual(feed.items[0].photos,[21,22]);assert.equal(feed.cursor,22);
});
test('filter does not match second product in a split post',()=>{
 const rows=post('Кофр Givi 1 млн\nБагажник NVX 100к');
 assert.equal(rows.filter(r=>match(r,{term:'багажник'})).length,1)
});
test('standalone grouped VND price without currency',()=>{
 for(const line of ['8.500.000','8 500 000','8,500,000','Цена: 8.500.000']){
  assert.equal(post('Продам хороший байк\nВодительское ненужно\nНа полном ходу\nПолный комплект документов\nЗапускается без проблем\nПричина продажи стоит без дела , покупал для жены , жена боится ездить 🤣\n'+line)[0].cost,8500000);
 }
 for(const line of ['Пробег 8.500.000','19.12.2026','098.123.4567','8.500.000 $','8.500,000'])
  assert.equal(post('Продам хороший байк\n'+line)[0].cost,null);
});
test('bike shorthand stays separate from confirmed prices',()=>{
 for(const [raw,value] of [['850',8500000],['8500',8500000],['85000',85000000]]){
  const [r]=post('Продам хороший байк\n'+raw);
  assert.deepEqual(r.hint,{raw,value});
  assert.equal(r.cost,null);
  assert.equal(stats([r]).n,0);
 }
 assert.equal(post('Продам скутер цена 8500')[0].hint.value,8500000);
 for(const text of ['чайник','пылесос','кофр на байк','зеркало для скутера','байк на разбор','байк\nПробег:','байк\nАренда']){
  assert.equal(post('Продам '+text+'\n8500')[0].hint,null,text);
 }
 {
  const [r]=post('Продам байк\n850 USD');
  assert.equal(r.hint.usd,850);assert.equal(r.cost,null);assert.equal(stats([r]).n,0);
 }
 for(const raw of ['2020','125','8500 ₽','8500 км','8500 ₫','1,5 млн','850к','8500\n10 млн']){
  assert.equal(post('Продам байк\n'+raw)[0].hint,null,raw);
 }
 assert.equal(post('Продам байк\n1,5 млн')[0].cost,1500000);
});

import {groupedCards,reparseCached} from './catalog.mjs';
test('repeated header price stays one bike, multi-bike post one visible card',()=>{
 const lead='Продам Honda Lead 110 — 6 800 000 VND\nСеребристый автомат, 108 см³. Свежее ТО\nЦена 6,8 млн';
 const single=post(lead);
 assert.equal(single.length,1);assert.equal(single[0].cost,6800000);
 const twice=post('Продам два байка\nHonda Lead 110 — 6.8 млн\nСеребристый автомат, свежее ТО\nЦена 6.8 млн\nViệt Thái Sirus VT 50cc — 8 млн\nЧерный с красным, полуавтомат 50cc\nЦена 8 млн',2);
 assert.deepEqual(twice.map(r=>r.cost),[6800000,8000000]);
 assert.equal(groupedCards(twice).length,1);
 assert.equal(twice.filter(r=>match(r,{term:'sirus'})).length,1);
});
test('motor rental price list is one card and excluded from sale statistics',()=>{
 const rows=post('БАЙКИ С ПРАВАМИ\nSYM Pritti 50cc — от 100 000 VND/день\nHonda Airblade — от 76 000 VND/день\nHonda Lead — от 83 000 VND/день\nYamaha NVX 155 — от 200 000 VND/день');
 assert.equal(rows.length,4);assert.equal(groupedCards(rows).length,1);
 assert.ok(rows.every(r=>r.deal==='Аренда'&&r.daily));
 assert.equal(stats(rows).n,0);
 assert.equal(rows.filter(r=>match(r,{deal:'Продажа'})).length,0);
});
test('same seller, shared Telegram photo and model merge, distinct bikes survive',()=>{
 const single=post('Продам Honda Lead 110 — 6.8 млн',1);
 const duo=post('Продам два байка\nHonda Lead 110 6.8 млн\nYamaha Sirius 50cc 8 млн',2);
 const different=post('Honda Lead 125 6.8 млн',3);
 const other=post('Honda Lead 110 6.8 млн',4,'B');
 for(const r of [...single,...duo,...different,...other])r.photoRefs=['photo1','photo2'];
 const merged=combine([...single,...duo,...different,...other]);
 assert.equal(merged.length,4);
 assert.equal(merged.filter(r=>r.author==='A'&&r.title.includes('Lead 110')).length,1);
 assert.equal(merged.find(r=>r.title.includes('Lead 110')&&r.author==='A').aliases.length,2);
 assert.equal(combine([...post('Honda Lead 110 2019 6.8 млн'),...post('Honda Lead 110 2020 6.8 млн',2)]).length,2);
});
test('reparse legacy split listing locally and retain favorite keys',()=>{
 const text='Продам Honda Lead 110 — 6 800 000 VND\nСеребристый автомат, свежее ТО\nЦена 6.8 млн';
 const old=post(text)[0];
 const feed={items:[{...old,split:true,line:'Honda Lead 110 — 6 800 000 VND',key:'legacy1'},
 { ...old,split:true,line:'Серебристый автомат, свежее ТО\nЦена 6.8 млн',key:'legacy2'}]};
 feed.items=reparseCached(feed);
 assert.equal(feed.items.length,1);
 assert.deepEqual(new Set(combine(feed.items)[0].aliases),new Set([feed.items[0].key,'legacy1','legacy2']));
});
import {budget} from './catalog.mjs';
test('budget input accepts millions and shorthand',()=>{
  for(const [v,n] of [['5',5e6],['5,5',5.5e6],['5 млн',5e6],['5m',5e6],['5tr',5e6],['500k',5e5],['5 000 000',5e6],['5.000.000',5e6],['5000000',5e6],['',0],['abc',NaN]])
    assert.deepEqual(budget(v),n,v);
  const r={cat:'Мебель',deal:'Продажа',cost:3e6,date:Date.now(),area:'Центр'};
  assert.ok(match(r,{low:'2',high:'4 млн'}));
  assert.ok(!match(r,{low:'3500000'}));
  assert.ok(match(r,{low:'3000000'}));
});
