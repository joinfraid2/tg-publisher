import test from 'node:test';
import assert from 'node:assert/strict';
// plusPhone lives in a browser module; the same rule is checked here on its source.
import {readFileSync} from 'node:fs';
const src=readFileSync(new URL('./app/login-ui.mjs',import.meta.url),'utf8');
const body=src.match(/export function plusPhone\(value\) \{([\s\S]*?)\n\}/)[1];
const plusPhone=new Function('value',body);
test('phone numbers get a leading plus and keep only phone characters',()=>{
  for(const [input,out] of [['','' ],['+',''],['84901234567','+84901234567'],['+84 90 123','+84 90 123'],['++7 (900) 1-2','+7 (900) 1-2'],
    ['  79001234567','+79001234567'],['tel:+84901','+84901'],['abc',''],['8 900','+8 900']])
    assert.equal(plusPhone(input),out,JSON.stringify(input));
});
