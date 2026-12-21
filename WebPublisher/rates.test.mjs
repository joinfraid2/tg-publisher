import test from 'node:test';
import assert from 'node:assert/strict';
import {parseRates,convertVnd,quoteAmounts,validRates,fallbackRates} from './rates.mjs';
import worker from './rates-worker.mjs';
const sample='<ValCurs Date="19.12.2026"><Valute ID="x"><CharCode>VND</CharCode><Nominal>10000</Nominal><Value>32,4376</Value></Valute><Valute ID="y"><CharCode>USD</CharCode><Nominal>1</Nominal><Value>83,4458</Value></Valute></ValCurs>';
test('CBR nominal, conversion to both currencies',()=>{
  assert.equal(parseRates(sample).date,fallbackRates.date);
  assert.equal(parseRates(sample).rubPerUsd,fallbackRates.rubPerUsd);
  assert.ok(Math.abs(parseRates(sample).rubPerVnd-fallbackRates.rubPerVnd)<1e-12);
  const d=convertVnd(1e6,parseRates(sample));
  assert.ok(Math.abs(d.rub-3243.76)<1e-6);
  assert.ok(Math.abs(d.usd-38.87)<.01);
  assert.equal(convertVnd(0),null);
});
test('invalid rates are rejected',()=>{
  assert.throws(()=>parseRates(sample.replace('10000','0')));
  assert.throws(()=>parseRates(sample.replace('USD','XXX')));
  assert.equal(validRates({...fallbackRates,date:'2026-02-30'}),false);
});
test('multiple prices, rentals, estimates, duplicates and no amount',()=>{
  const prices=[100000,200000];
  assert.deepEqual(quoteAmounts([{cost:prices[0],prices,daily:true},{cost:prices[0],daily:true},{cost:5000000,rental:true},{manualPrice:null,cost:888},{cost:5,tinyBike:true},{cost:100,deal:'Бесплатно'},{hint:{value:8500000},cost:0}]),[
    {vnd:100000,unit:' / день',estimated:false},{vnd:200000,unit:' / день',estimated:false},{vnd:5000000,unit:' / мес.',estimated:false},{vnd:8500000,unit:'',estimated:true}
  ]);
  assert.deepEqual(prices,[100000,200000]);
  assert.deepEqual(quoteAmounts([{hint:{value:85000000,raw:'85000'}}]).map(x=>x.vnd),[8500000,85000000]);
});
test('worker caches rates, fixes request source, and falls back on upstream errors',async()=>{
  const original=globalThis.fetch, oldCache=globalThis.caches;
  const data=new Map(),calls=[],pending=[];
  globalThis.caches={default:{async match(k){return data.get(k.url)?.clone()},async put(k,v){data.set(k.url,v.clone())}}};
  globalThis.fetch=async(url,opts)=>{calls.push([url,opts]);return new Response(sample)};
  try{
    const env={ASSETS:{fetch:()=>new Response('asset')}},ctx={waitUntil:p=>pending.push(p)};
    const req=new Request('https://example.com/rates.json?private=x',{headers:{Cookie:'secret','X-Test':'secret'}});
    const r=await worker.fetch(req,env,ctx);
    assert.deepEqual(await r.json(),parseRates(sample));
    await Promise.all(pending);
    assert.equal(calls.length,1);
    assert.equal(calls[0][0],'https://www.cbr.ru/scripts/XML_daily.asp');
    assert.deepEqual(Object.keys(calls[0][1]),['signal']);
    assert.deepEqual(await (await worker.fetch(req,env,ctx)).json(),parseRates(sample));
    assert.equal(calls.length,1);
    data.delete('https://example.com/rates.json');
    globalThis.fetch=async()=>{throw Error('network')};
    assert.equal((await worker.fetch(req,env,ctx)).headers.get('X-Rates-Source'),'cache');
    data.clear();
    const r2=await worker.fetch(req,env,ctx);
    assert.equal(r2.headers.get('X-Rates-Source'),'snapshot');
    assert.deepEqual(await r2.json(),fallbackRates);
    assert.equal((await worker.fetch(new Request(req.url,{method:'POST'}),env,ctx)).status,405);
    assert.equal(await (await worker.fetch(new Request('https://example.com/'),env,ctx)).text(),'asset');
  }finally{globalThis.fetch=original;globalThis.caches=oldCache}
});
