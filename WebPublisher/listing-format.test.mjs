import test from 'node:test';
import assert from 'node:assert/strict';
import {shortMoney,cardPrice,cleanTitle,ago} from './listing-format.mjs';
test('short money',()=>{
  assert.equal(shortMoney(15e6),'15 млн ₫');
  assert.equal(shortMoney(7718000),'7,7 млн ₫');
  assert.equal(shortMoney(3.5e6),'3,5 млн ₫');
  assert.equal(shortMoney(500000),'500 тыс ₫');
  assert.equal(shortMoney(150000),'150 тыс ₫');
  assert.equal(shortMoney(0),'');
});
test('card price',()=>{
  assert.deepEqual(cardPrice({cost:15e6}),{text:'15 млн ₫'});
  assert.deepEqual(cardPrice({cost:12e6,rental:true}),{text:'12 млн ₫ / мес.'});
  assert.deepEqual(cardPrice({cost:150000,daily:true}),{text:'150 тыс ₫ / день'});
  assert.deepEqual(cardPrice({hint:{value:7718000,raw:'300$',usd:300}}),{text:'≈ 7,7 млн ₫',note:'300$'});
  assert.deepEqual(cardPrice({prices:[5e5,2e5]}),{text:'500 тыс ₫ · 200 тыс ₫'});
  assert.deepEqual(cardPrice({deal:'Бесплатно'}),{text:'Бесплатно'});
  assert.deepEqual(cardPrice({manualPrice:null,cost:1}),{text:'Цена не указана'});
});
test('clean title',()=>{
  assert.equal(cleanTitle('Honda Vision 110cc 2019, цена 15 млн, Север'),'Honda Vision 110cc 2019');
  assert.equal(cleanTitle('холодильник Samsung 3 500 000 ₫, Центр'),'Холодильник Samsung');
  assert.equal(cleanTitle('iPhone 13 128gb за 300$'),'iPhone 13 128gb');
  assert.equal(cleanTitle('ноутбук. Цена 12 000 000 (торг)'),'Ноутбук');
  assert.equal(cleanTitle('Yamaha NVX 155 2021, пробег 12 000 км, цена 32 млн, Юг'),'Yamaha NVX 155 2021, пробег 12 000 км');
  assert.equal(cleanTitle('стол 500к'),'Стол');
  assert.equal(cleanTitle('Продаю офисное кресло с подголовником'),'Офисное кресло с подголовником');
  assert.equal(cleanTitle('Сдам квартиру 2 комнаты, 12 млн/мес, депозит 1 месяц, Юг'),'Сдам квартиру 2 комнаты, 12 млн/мес, депозит 1 месяц');
  assert.equal(cleanTitle('500 000'),'500 000');
});
test('ago',()=>{
  const now=Date.UTC(2026,11,21,12);
  assert.equal(ago(now-20e3,now),'только что');
  assert.equal(ago(now-5*60e3,now),'5 мин назад');
  assert.equal(ago(now-3*3600e3,now),'3 ч назад');
});
