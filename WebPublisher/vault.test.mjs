import test from 'node:test';
import assert from 'node:assert/strict';
import {seal,unseal} from './vault.mjs';
test('vault roundtrip and data minimization',async()=>{
 const input={apiId:123,apiHash:'test-hash',session:'test-session'},password='пароль для теста';
 const box=await seal({...input,phone:'ignore',code:'ignore'},password);
 assert.deepEqual(Object.keys(box).sort(),['data','iv','salt','v']);
 assert.deepEqual(await unseal(box,password),input);
 const other=await seal(input,password);
 assert.notDeepEqual(box.salt,other.salt);
 assert.notDeepEqual(box.iv,other.iv);
 await assert.rejects(unseal(box,'other password'));
 new Uint8Array(box.data)[0]^=1;
 await assert.rejects(unseal(box,password));
 await assert.rejects(seal(input,'short'));
});
