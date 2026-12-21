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
test('VND spellings and multipliers in local listings',()=>{
 for(const text of ['8 млн','8млнвнд','8 млн. донгов','8 млн донг','8 миллионов донгов','8 000 000 ВНД','8.000.000 донг','8000000донгов','8000000 VND','8 triệu đồng','8tr','8 000 000 VNĐ','8,000,000đ','8млн₫']){
   assert.equal(price(text),8000000,text);
 }
 for(const text of ['8,5млн ВНД','8.5 triệu','8 500 000 внд','8 500 тыс. донгов'])assert.equal(price(text),8500000,text);
 for(const text of ['300к внд','300k VND','300 nghìn đồng','300 тысяч донгов','300тыс.'])assert.equal(price(text),300000,text);
 assert.equal(price('Yamaha Nouvo 5, 125 cc, 2020 год, пробег 20 000 км\n8 млн донгов'),8000000);
 assert.equal(price('Чайник 85 000 внд'),85000);
 for(const text of ['8 км','20 тысяч км, цена договорная','8 млн рублей','5–7 млн','300к-400к','125 cc','8 м²'])assert.equal(price(text),null,text);
 assert.deepEqual(parse({text:'Продам байки\nYamaha NVX 155 — 23 000 000 ВНД\nSYM Galaxy 50сс — 10млн донгов'}).map(r=>r.cost),[23000000,10000000]);
 const flat=one('Сдам квартиру 8 млн внд в месяц, депозит 4 000 000 донгов');
 assert.deepEqual([flat.cost,flat.deposit],[8000000,4000000]);
});
test('Vietnamese shortcuts and combined amounts',()=>{
 for(const s of ['8tr5','8tr500','8 млн 500 тысяч','8 млн 500 тыс. внд','8.500.000 д','8,5 млн.донгов','8 500 000 VND / 330 USD','8,5 млн VND (320$)','Цена: 8500000','Цена: 8.500.000 торг'])assert.equal(price(s),8500000,s);
 assert.equal(price('350т. донгов'),350000);
});
test('technical specs, mileage, previous prices and unconfirmed bike amounts',()=>{
 for(const s of ['телевизор 4К 1.5 млн','Пробег 20 тыс км. Цена 1,5 млн','Купил за 3 млн, цена 1,5 млн','1,5 млн вместо 2 млн','Было 2 млн, сейчас 1,5 млн','iPhone 12 — 1,5 млн','Дата 01/12/2026, стоимость 1,5 млн'])assert.equal(price(s),1500000,s);
 for(const s of ['телевизор 4K','8 млн руб.','20 000 км','2020 год','Пробег: 8 тыс. км','125 см³','8–10 млн','+84 123 456 789'])assert.equal(price(s),null,s);
 const bike=one('Продам Yamaha Nouvo 5, 125 cc\n8 донгов');
 assert.equal(bike.tinyBike,true);assert.equal(bike.cost,null);assert.equal(stats([bike]).n,0);
 assert.equal(one('Продам чайник 85 000 донгов').cost,85000);
});
test('common seller formatting without a currency symbol',()=>{
 for(const s of ['8 млн 500','Продам байк 8.500.000','Продам Yamaha Nouvo — 8 500 000 торг','Цена: 8500000'])assert.equal(price(s),8500000,s);
 for(const s of ['Продам байк пробег 8.500.000','Продам байк, номер 123 456 789'])assert.equal(price(s),null,s);
});
test('realistic price formats across all Finder categories',()=>{
 for(const [text,cat,cost] of [
  ['Продам кофр Givi 36л — 350т','Мотоаксессуары',350000],
  ['Продам наволочки 35×35 см 100000','Дом и текстиль',100000],
  ['Продам байк Yamaha 125cc, цена 8.500 млн','Мототранспорт',8500000],
  ['Кастрюля 3 л — 90 000','Посуда',90000],
  ['Продам чайник — 85.000','Бытовая техника',85000],
  ['Стол 120×70 — 300к, доставка за 50к','Мебель',300000],
  ['Продам ноутбук 16/512 — 12 млн','Электроника',12000000],
  ['Продам телефон 150 000','Электроника',150000],
  ['Продам велосипед 1 млн 500 донгов','Спорт',1500000],
  ['Продам квартиру 2,5 млрд донгов','Жильё',2500000000],
  ['Продам вазу 120.000, торг','Прочее',120000]
 ])assert.deepEqual([one(text)?.cat,one(text)?.cost],[cat,cost],text);
});
test('daily rentals, contact numbers and unpriced specs are not VND prices',()=>{
 for(const text of ['Сдам студию 300к/ночь','Сдам дом 500к/день','Сдам комнату 150к за час','Продам байк\nПробег\n20000','Продам телефон +84 123 456 789','Продам стол 200000 рублей','Продам байк 85000','Продам диван, номер 0912 345 678','Продам монитор 4K','Продам стол 100 000–200 000'])assert.equal(one(text).cost,null,text);
 const r=one('Сдам квартиру 8tr5/мес + deposit 3 млн, вода 100к');
 assert.deepEqual([r.cost,r.deposit],[8500000,3000000]);
 assert.deepEqual(one('Продам байки 5 и 10 млн донгов').prices,[5000000,10000000]);
});
test('dimensions and model names before bare prices',()=>{
 for(const [text,cost] of [['Стол 120×70 — 300 000',300000],['Продам айфон 13 — 8.500.000',8500000],['Продам холодильник 1млн500',1500000]])assert.equal(price(text),cost,text);
});
test('suspected scooter unit typo stays out of the median',()=>{
 const r=one('Продам байк 8500млн');
 assert.equal(r.hint.value,8500000);assert.equal(r.cost,null);
 assert.equal(stats([r]).n,0);
 assert.equal(one('Продам квартиру 8500 млн').cost,8500000000);
});
test('seller shorthand from local motorbike ads, anonymized regression cases',()=>{
 for(const [text,expected] of [
  ['Продам мопед 50сс, пробег 6к, цена 16 мил донг ($,€, usdt)',16000000],
  ['Продам мопед 50cc\nПробег на приборке 7к\nЦенник 8 миллионов',8000000],
  ['Продам байк 50сс\n8,5mln vnd🍋🔥 торг на месте',8500000],
  ['Продам мопед 50cc\nПробег на приборке 7к\nЦенник 8 миллионов\n50 кубов, 50cc, права не нужны',8000000],
  ['Продам скутер 50cc\nВ подарок шлем\n8,5🍋',8500000],
  ['Продаю скутер 50cc\nПробег: 26.000 км\nЦена: 10.000.000 VN',10000000],
  ['Продаю скутер 50 сс\nЦена. 10.200 🍋',10200000],
  ['Продаю скутер 50 сс\nЦена. 10.200 🍋\nОсмотр центр',10200000],
  ['Продам байк 50 кубов, цена 10 милонов донг',10000000],
  ['Продам мопед, пробег 13к, цена 13.5 мил донг',13500000],
  ['Продам скутер 50сс, пробег 3.5к, цена 12.6 мил донг ($,€)',12600000],
  ['Продам байк 50сс, разгоняется до 60-65 км, цена 10.5  мил донг',10500000]
 ]){
   const rows=parse({text});
   assert.equal(rows.length,1,text);
   assert.equal(rows[0].cost,expected,text);
 }
});
test('unmarked decimal bike shorthand is an estimate and cannot distort stats',()=>{
 for(const [text,value] of [
  ['Продам личный мопед 50cc\nМасло, карбюратор, вариатор обслужены.\nПрошу за него 9.5, торг',9500000],
  ['Продам скутер 50 cc\n12.5 внд, лучше рублями, держатель телефона, новые запчасти.',12500000],
  ['Продам байк\n9,5 торг',9500000]
 ]){
   const r=one(text);assert.equal(r.cost,null,text);assert.equal(r.hint?.value,value,text);
   assert.equal(stats([r]).n,0);
 }
 for(const text of ['Продам байк\n9.5 км','Продам байк\nЦена 9.5 USD','Продам байк\nЦена 9.5, торг USD','Продам байк на запчасти\nЦена 9.5','Продам байк\nЦена 9.5, 12.5','Продам чайник\nЦена 9.5 внд']){
   assert.equal(one(text)?.hint,null,text);
 }
 assert.equal(one('Продам чайник 85к').cost,85000);
 assert.equal(one('Продам кастрюлю 300к').cost,300000);
 assert.equal(price('Диван 2🍋'),2000000);
 assert.equal(price('Сдам студию 8 мил донг в месяц'),8000000);
});

test('local million notation, irregular groups, and current price vs reference cost',()=>{
 for(const [text,cost] of [
  ['Продам мотоцикл 200 кубов\nЦена: 30М VND (Любая валюта)',30000000],
  ['Продам электробайк 6,0 млн в отличном состоянии!аренда 1млн месяц',6000000],
  ['Продам пылесос. Куплен в этом году за 13,5млн, отдам за 9млн.',9000000],
  ['Продам камеру 4K CMOS\nПодходит для записи видео в 4К\nОтдаю за 3.000.000 d, лежит без дела',3000000],
  ['Продам iPad 5-го поколения\nЦена: 2200.000 VND (торг)',2200000],
  ['Продам смартфон\nНовая глобальная версия в магазинах стоит 27–30 млн ₫\nЦена: 21 000 000 ₫, торг',21000000],
  ['Продам скутер 50cc\n🍋‍🟩15.5 vnd, можно рублями',15500000]
 ]){
   const r=one(text);assert.equal(r?.cost,cost,text);
 }
 assert.equal(price('Длина 30м'),null);
 assert.equal(price('Куплен в этом году за 13,5млн'),null);
 assert.equal(one('Продам байк\nВозможна аренда\nАренда 1млн месяц').cost,null);
});
test('omitted thousands are estimates only in the observed contexts',()=>{
 for(const [text,cat,value] of [
  ['Продам байк 110cc\nЦена 10 300 vnd.','Мототранспорт',10300000],
  ['🕯️Предновогодняя лекция\n💰200 донгов\nДом Культуры','Прочее',200000],
  ['Домашний зал\nСиловой комплекс, турник и брусья\n💰900 донгов','Спорт',900000],
  ['Продам Honda Airblade 2011, за 10.5, лучше рублями. Торг.','Мототранспорт',10500000]
 ]){
   const r=one(text);assert.equal(r.cat,cat,text);assert.equal(r.cost,null,text);assert.equal(r.hint?.value,value,text);
   assert.equal(stats([r]).n,0);
 }
 for(const [text,n] of [['Кастрюля 💰200 донгов',200],['Продам чайник цена 900 донгов',900],['Продам стол 10 300 VND',10300]]){
   assert.equal(one(text).cost,n,text);assert.equal(one(text).hint,null,text);
 }
 const unknown=one('Продаётся скутер 50сс. Возможна аренда скутера.\nПробег: 9к');
 assert.equal(unknown.cost,null);assert.equal(unknown.hint,null);
});
test('bare amount followed by a bargaining remark',()=>{
  for(const text of ['Продам ноутбук. Цена 12 000 000 (торг)','Продам ноутбук 12 000 000 или обмен','Продам ноутбук 12 000 000 срочно','Продам ноутбук 12 000 000 (торг уместен)'])
    assert.equal(one(text).cost,12000000,text);
});
test('slang and labelled latin m',()=>{
  assert.equal(one('Продам Sirius 110 2015 года, 8 лямов').cost,8000000);
  assert.equal(one('Продам шкаф, цена 3m').cost,3000000);
  assert.equal(one('Продам шкаф высотой 2m').cost??null,null);
});
test('dollar prices become display-only estimates',()=>{
  const r=one('Продам iPhone 13 128gb за 300$');
  assert.equal(r.cost,null);assert.equal(r.hint.usd,300);assert.ok(r.hint.value>1e6);
  assert.equal(stats([r]).n,0);
  assert.equal(one('Сдам квартиру 400$ в месяц').hint.usd,400);
  assert.equal(one('Продам ноутбук 300$ или 500 евро').hint,null);
  assert.equal(one('Купил за 900$, продам за 12 млн').hint,null);
});
test('monthly bike rental is marked',()=>{
  assert.equal(one('Аренда байка 3,5 млн/мес').monthlyRate,true);
  assert.equal(one('Аренда байка 150k в день').monthlyRate,false);
  assert.equal(one('Аренда байка 150k в день').daily,true);
});
