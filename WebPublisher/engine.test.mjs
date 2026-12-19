import test from 'node:test';
import assert from 'node:assert/strict';
import {parse,adjusted} from './pricing.mjs';
import {match} from './catalog.mjs';
import {engineSize} from './engine.mjs';
const post=text=>parse({text,date:Date.now()});
test('50 cc inclusive, decimals, explicit units and model numbers',()=>{
 for(const [line,n] of [['49,9 куба',49.9],['50сс',50],['50 cc',50],['50 кубов',50],['50-кубовый',50],['50 см³',50],['50см3',50],['50.1 cc',50.1],['Yamaha NVX 155 (2019 год)',155],['SYM Galaxy 50',50],['Honda Wave 110',110]]){
  const [r]=post('Продам байк '+line+'\n8 млн');
  assert.equal(r.cc,n,line);
  for(const engine of ['small','large','unknown'])assert.equal(match(r,{engine}),engine===(n<=50?'small':'large'));
 }
});
test('no inference from mileage, price, license statement or conflicting figures',()=>{
 for(const t of ['Пробег 50 000 км','без прав','по документам 50, по факту 80 кубов','Sirius 50к','Sirius 50 000','50/125 cc','50cc по документам, 80 кубов по факту','8.500.000','2020 год'])assert.equal(engineSize(t),null,t);
 const [r]=post('Продам мопед без прав');
 assert.ok(match(r,{engine:'unknown'}));
 assert.equal(match(adjusted(r,{cat:'Бытовая техника'}),{engine:'unknown'}),false);
});
test('engine filter respects individual products and category corrections',()=>{
 const items=post('Продам байки\nYamaha NVX 155 (2019 год)\nДвигатель 155 см³\n23 млн\nSYM Galaxy\n50cc 2020г.\n10 млн');
 assert.deepEqual(items.map(r=>r.cc),[155,50]);
 assert.equal(items.filter(r=>match(r,{kind:'Мототранспорт',engine:'small'}))[0].cost,10000000);
 assert.equal(adjusted(items[0],{cat:'Мотоаксессуары'}).cc,null);
});
