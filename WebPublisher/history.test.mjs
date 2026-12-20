import test from 'node:test';
import assert from 'node:assert/strict';
import {Api,TelegramClient} from 'teleproto';
import {match,fetchFeed,ageLimit} from './catalog.mjs';
import {parse} from './pricing.mjs';

const g={id:'-123',title:'Test',peer:new Api.InputPeerChat({chatId:123})};
function mock(count){
  const calls=[];
  const api={
    count,calls,async getInputEntity(peer){return peer},
    iterMessages(...args){
      const iter=TelegramClient.prototype.iterMessages.call(this,...args);
      iter.waitTime=-1; // Only remove the delay in this synthetic test.
      return iter;
    },
    async invoke(req){
      assert.ok(req instanceof Api.messages.GetHistory);
      const {offsetId,limit,addOffset}=req;
      calls.push({offsetId,limit,addOffset});
      const end=Math.min(this.count,(offsetId?offsetId-1:this.count)-addOffset);
      const size=Math.min(end,limit,this.short||100);
      this.short=0;
      const messages=Array.from({length:size},(_,i)=>{
        const id=end-i;
        return {id,date:Math.floor(Date.now()/1000),message:id%10===0?'Продам чайник '+id+'к':'привет',senderId:id};
      });
      return {users:[],chats:[],messages,count:this.count};
    }
  };
  api.read=(old,n,full=false,auto=false)=>fetchFeed(api,g,old,n,full,()=>true,auto);
  return api;
}
test('Teleproto pagination, expanding 300 to 2000, incremental and forced history',async()=>{
 const api=mock(3000);
 const first=await api.read(null,300);
 assert.equal(first.read,300);assert.equal(api.calls.length,3);
 api.calls.length=0;
 const deep=await api.read(first,2000);
 assert.equal(deep.read,2000);assert.equal(deep.parsed,200);
 assert.equal(api.calls.length,20);assert.equal(api.calls[19].offsetId,1101);
 assert.equal(new Set(deep.items.map(r=>r.mid)).size,200);
 const unchanged=await api.read(deep,2000);
 assert.equal(unchanged.read,0);assert.equal(unchanged.items.length,200);
 api.count+=230;
 const next=await api.read(unchanged,2000);
 assert.equal(next.read,230);assert.equal(next.parsed,23);assert.equal(next.cursor,3230);
 assert.equal((await api.read(next,2000,true)).read,2000);
});
test('short Telegram page is followed by an offset request',async()=>{
 const api=mock(2500);api.short=47;
 const r=await api.read(null,2000);
 assert.equal(r.read,2000);assert.equal(api.calls[1].offsetId,2454);assert.equal(r.items.length,200);
});
test('legacy cache is refreshed on manual request, not during background polling',async()=>{
 const api=mock(2500);
 const old=await api.read(null,300);delete old.depth;
 const auto=await api.read(old,2000,false,true);
 assert.equal(auto.read,0);
 assert.equal((await api.read(auto,2000)).read,2000);
});
test('30-day boundary is shown separately from message limit',async()=>{
 const api={async *iterMessages(){yield {id:3,date:(Date.now()-ageLimit-10000)/1000,message:'Чайник 100к'}}};
 const result=await fetchFeed(api,g,null,2000,false,()=>true);
 assert.equal(result.reason,'граница 30 дней');assert.equal(result.items.length,0);
});
test('housing ignores stale deal filter but keeps room type and monthly budget',()=>{
 const ads=['Сдам студию 5 млн в месяц','Переуступлю студию 5 млн в месяц','Сдам квартиру 9 млн в месяц'].map(text=>parse({text,date:Date.now()})[0]);
 for(const deal of ['Продажа','Аренда','Переуступка','Спрос','']){
   assert.equal(ads.filter(r=>match(r,{kind:'Жильё',deal})).length,3);
   assert.equal(ads.filter(r=>match(r,{kind:'Жильё',deal,subtype:'Студии',high:5e6})).length,2);
 }
 assert.equal(ads.filter(r=>match(r,{deal:'Аренда'})).length,2);
});
