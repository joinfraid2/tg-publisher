import test from 'node:test';
import assert from 'node:assert/strict';
import {price,parse,stats} from './pricing.mjs';
test('VND',()=>{for(const [s,p] of [['150к',150000],['5,5 млн',5500000],['5.500.000 ₫',5500000],['4-6 млн',null],['200 м',null],['20k и 50k',null]])assert.equal(price(s),p)});
test('moving',()=>assert.deepEqual(parse({text:'Север\nКастрюля 100к\nЧайник 200к'}).map(r=>r.cost),[100000,200000]));
test('median excludes rent',()=>assert.equal(stats([1,2,3,100].map(cost=>({cost,deal:'Продажа'})).concat({cost:1,deal:'Аренда'})).median,3));
test('classify item before pickup location or amenities',()=>{
  for(const [text,category] of [
    ['Продаем электрическую беговую дорожку. Дорожка в отличном состоянии, полностью рабочая. Самовывоз из квартиры.','Спорт'],
    ['Беговая дорожка для квартиры, телефон для связи','Спорт'],
    ['Продам велотренажёр в студии','Спорт'],
    ['Walking pad, самовывоз','Спорт'],
    ['Сдам квартиру с беговой дорожкой, холодильником и диваном','Жильё'],
    ['Продаю студию с тренажерным залом','Жильё'],
    ['Продам вазу. Самовывоз из квартиры','Прочее'],
    ['Кастрюля, самовывоз из квартиры','Посуда']
  ])assert.equal(parse({text:text+' 1 000 000 ₫'})[0].cat,category,text)
});
import {adjusted} from './pricing.mjs';
const one=text=>parse({text})[0];
test('housing intent and subtypes',()=>{
  for(const [text,deal] of [
    ['Переуступлю аренду жилья','Переуступка'],['Передам контракт','Переуступка'],
    ['Ищу замену на квартиру','Переуступка'],['Освобождается квартира','Аренда'],
    ['Сдам на месяц виллу','Аренда'],['Сниму квартиру','Спрос'],['Ищу комнату','Спрос'],
    ['Продам квартиру','Продажа'],['Сдаётся дом с бассейном','Аренда']
  ])assert.deepEqual([one(text).cat,one(text).deal],['Жильё',deal],text);
  assert.equal(one('Сдаётся комната в доме 3 млн').subtype,'Комнаты');
  assert.equal(one('Переуступлю аренду байка Honda').cat,'Мототранспорт');
});
test('keep rental, deposit and transfer amounts together',()=>{
 const posts=parse({text:'Переуступлю аренду студии\nАренда 5,5 млн в месяц\nДепозит 3 млн\nЗа переуступку 500к'});
 assert.equal(posts.length,1);
 const r=posts[0];
 assert.deepEqual([r.subtype,r.cost,r.deposit,r.fee],['Студии',5500000,3000000,500000]);
 assert.equal(stats(posts).n,0);
});
test('no monthly estimate from one-off or daily costs',()=>{
 for(const text of ['Переуступлю аренду квартиры. Депозит 3 млн','Сдам квартиру 300к в сутки','Переуступлю аренду жилья за 2 млн','Переуступлю студию. За переуступку 500к'])assert.equal(one(text).cost,null,text);
});
test('manual fix recalculates comparison and undo',()=>{
 const a=one('Продам стол 200к');
 const b=adjusted(a,{cat:'Жильё',deal:'Переуступка'});
 assert.equal(b.cost,null);assert.equal(stats([b]).n,0);
 assert.deepEqual(adjusted(b),a);
});
test('demand cannot affect sale price',()=>{
 const r=one('Куплю кастрюлю 900к');
 assert.equal(r.deal,'Спрос');assert.equal(stats([r,one('Кастрюля 100к')]).median,100000)
});
