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
