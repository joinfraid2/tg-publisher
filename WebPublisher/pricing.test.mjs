import test from 'node:test';
import assert from 'node:assert/strict';
import {price,parse,stats} from './pricing.mjs';
test('VND',()=>{for(const [s,p] of [['150к',150000],['5,5 млн',5500000],['5.500.000 ₫',5500000],['4-6 млн',null],['200 м',null],['20k и 50k',null]])assert.equal(price(s),p)});
test('moving',()=>assert.deepEqual(parse({text:'Север\nКастрюля 100к\nЧайник 200к'}).map(r=>r.cost),[100000,200000]));
test('median excludes rent',()=>assert.equal(stats([1,2,3,100].map(cost=>({cost,deal:'Продажа'})).concat({cost:1,deal:'Аренда'})).median,3));
