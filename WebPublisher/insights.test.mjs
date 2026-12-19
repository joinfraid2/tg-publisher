import test from 'node:test';
import assert from 'node:assert/strict';
import {parse,stats} from './pricing.mjs';
import {match} from './catalog.mjs';
import {bySeller,similar,estimate,saleMark} from './insights.mjs';
const post=(text,id=1,author=id)=>parse({text,mid:id,pid:'g:'+id,date:Date.now(),author:String(author),gid:'-9'})[0];
test('synonyms, typos, word order and exact numbers',()=>{
 for(const term of ['Кастрюля','кастрюлка','кастюрля','каструля'])assert.ok(match(post('Продам кастрюлю 100к'),{term}),term);
 for(const text of ['Скутер','Мопед','Scooter','Xe máy','Мотоцикл'])assert.ok(match(post('Продам '+text+' за 5 млн'),{term:'байк'}));
 assert.ok(match(post('Yamaha Sirius 50cc 8 млн'),{term:'сириус ямаха'}));
 assert.ok(!match(post('Yamaha NVX 155 8 млн'),{term:'NVX 15'}));
});
test('only explicit sold statements, adjacent listings unaffected',()=>{
 for(const text of ['Не продано','Когда будет продано?','пока не продан','если продано','not sold','Продам за 1 млн','Бронь','ещё не продано','Продано?'])assert.equal(saleMark(text),'',text);
 assert.equal(saleMark('✅ ПРОДАНО!'),'Продано');
 const items=parse({text:'Скутер 10 млн продано\nКастрюля 200к'});
 assert.deepEqual(items.map(i=>i.closed),['Продано','']);assert.equal(stats(items).n,1);
});
test('comparison uses other sellers, characteristics and confirmed prices only',()=>{
 const bike=(i,n)=>post('Yamaha NVX 155 2019 '+n+' млн',i);
 const target=bike(1,8),others=[2,3,4,5,6].map(i=>bike(i,6+i));
 const ignored=[target,post('Yamaha NVX 125 2019 25 млн',9),post('Yamaha NVX 155 2018 25 млн',10),
  post('Yamaha NVX 155 2019 40 млн\nПродано',11),post('Yamaha NVX 155 2019 3 млн',12,1),post('Продам Yamaha NVX 155 2019\n8500',13)];
 assert.equal(estimate(target,[...others.slice(1),...ignored]).median,undefined);
 const result=estimate(target,[...others,...ignored,...others]);
 assert.equal(result.n,5);assert.equal(result.median,1e7);assert.equal(result.delta,-20);
 assert.equal(estimate(post('Кастрюля 500к'),others),null);
});
test('history excludes forwards, unknown senders and other people',()=>{
 const one=post('Кастрюля 100к'),two=post('Чайник 500к',2,1),three=post('Кастрюля красная 200к',3);
 assert.deepEqual(bySeller(one,[one,two,three,{...two,forwarded:true}]),[two]);
 assert.deepEqual(bySeller({...one,author:'-9'},[two]),[]);
 assert.deepEqual(similar(one,[one,two,three]),[three]);
});
test('sold edit replaces the whole original post, missing messages are not sales',async()=>{
 const {fetchFeed}=await import('./catalog.mjs');
 let message='Продам скутер 9 млн';
 const api={async *iterMessages(){if(message)yield {id:1,senderId:99,date:Date.now()/1000,message}}};
 const read=old=>fetchFeed(api,{id:'-100'},old,100,true,()=>true);
 const initial=await read();
 message='ПРОДАНО';
 const edited=await read(initial);
 assert.equal(edited.items[0].closed,'Продано');
 assert.equal(edited.items[0].key,initial.items[0].key);
 message='';
 assert.deepEqual((await read(initial)).items,[]);
});
test('search respects capacities, typos and distinct phone variants',()=>{
 assert.ok(match(post('Продам скутер 155cc 8 млн'),{term:'скутре 155'}));
 const phone=(n,variant)=>post('iPhone 14 '+variant+' 128 GB '+n+' млн',n);
 const others=[6,7,8,9,10].map(n=>phone(n,'Pro'));
 assert.equal(estimate(phone(5,'Pro'),others).median,8e6);
 assert.equal(estimate(phone(5,'Pro Max'),others).n,0);
});
