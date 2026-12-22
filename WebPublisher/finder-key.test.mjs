import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {finderKey}=createRequire(import.meta.url)('./finder-key.cjs');
test('shared Finder key comes only from valid build variables',()=>{
  assert.equal(finderKey({}),null);
  assert.deepEqual(finderKey({TGMA_FINDER_API_ID:' 123456 ',TGMA_FINDER_API_HASH:'0123456789ABCDEF0123456789abcdef'}),{apiId:123456,apiHash:'0123456789abcdef0123456789abcdef'});
  for(const env of [{TGMA_FINDER_API_ID:'123'},{TGMA_FINDER_API_HASH:'0123456789abcdef0123456789abcdef'},
    {TGMA_FINDER_API_ID:'12a',TGMA_FINDER_API_HASH:'0123456789abcdef0123456789abcdef'},
    {TGMA_FINDER_API_ID:'123',TGMA_FINDER_API_HASH:'short'},{TGMA_FINDER_API_ID:'0',TGMA_FINDER_API_HASH:'0123456789abcdef0123456789abcdef'}])
    assert.throws(()=>finderKey(env),undefined,JSON.stringify(env));
});
