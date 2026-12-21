import test from 'node:test';
import assert from 'node:assert/strict';
import {migratePrices,recordPrice,priceExport} from './price-log.mjs';
test('move legacy price actions once and preserve category log',()=>{
 const s={corrections:[{action:'Исправлена цена'},{action:'Возврат к автоматической цене'},{action:'Открыта форма'}]};
 migratePrices(s);
 assert.deepEqual(s.priceLog.map(e=>e.undo),[false,true]);
 assert.deepEqual(s.corrections,[{action:'Открыта форма'}]);
 s.priceLog=[];migratePrices(s);assert.equal(s.priceLog.length,0);
});
test('bounded, independent snapshots, no text or keys in default export',()=>{
 const s={},item={title:'secret',priceKey:'secret',line:'чайник 85.000 @testname +84 912 345 678 https://t.me/testname',cat:'Бытовая техника',deal:'Продажа',cost:null};
 for(let cost=1;cost<=305;cost++)recordPrice(s,item,item,{cost},false,'Далат',r=>String(r.cost));
 assert.equal(s.priceLog.length,300);assert.equal(s.priceLog[0].resultVnd,305);
 assert.equal(s.priceLog.at(-1).resultVnd,6);
 assert.doesNotMatch(JSON.stringify(priceExport(s.priceLog,false)),/secret|чайник|testname|912/);
 const [row]=priceExport(s.priceLog,true);
 assert.match(row.text,/85.000/);assert.doesNotMatch(row.text,/testname|912|https/);
 assert.equal(s.priceLog[0].text,item.line);
});
import {recoverPriceTexts} from './price-log.mjs';
test('legacy text recovery requires a unique matching listing, title and persisted price',()=>{
 const entry={id:'account.key',title:'Item',after:'8000000'};
 const item={id:entry.id,title:entry.title,priceKey:'private',manualPrice:8000000,line:'Item 8 mln'};
 const amount=r=>String(r.manualPrice);
 for(const rows of [[item,item],[{...item,id:'other'}],[{...item,title:'Other'}],[{...item,manualPrice:7}],[{...item,manualPrice:undefined}]]){
   assert.equal(recoverPriceTexts([entry],rows,amount),0);
 }
 assert.equal(recoverPriceTexts([entry],[item],amount),1);
 assert.equal(recoverPriceTexts([entry],[item],amount),0);
 assert.equal(priceExport([entry],false)[0].text,undefined);
 assert.equal(priceExport([entry],true)[0].text,item.line);
 assert.equal(priceExport([entry],true)[0].recovered,true);
});
