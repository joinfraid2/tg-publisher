import test from 'node:test';
import assert from 'node:assert/strict';
import {swipeStep} from './swipe.mjs';
test('horizontal swipe moves in the direction of the next or previous photograph',()=>{
 assert.equal(swipeStep(-90,15),1);
 assert.equal(swipeStep(70,-20),-1);
});
test('taps, jitter, diagonal movements and vertical scrolling keep the photo',()=>{
 for(const pair of [[0,0],[-39,0],[50,-51],[-40,125]])assert.equal(swipeStep(...pair),0);
});
