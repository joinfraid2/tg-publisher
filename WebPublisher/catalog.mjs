import {engineBand} from './engine.mjs';
import {search,saleMark} from './insights.mjs';
import {parse} from './pricing.mjs';

export const ageLimit=30*86400000;
export function blank(){
  return {feeds:{}, ids:[], saved:[], seen:[], filters:{}, watches:[], inbox:[], interval:'15', lastSync:0, depth:'300', folder:''};
}
export function match(r,f){
  const q=(f.term||'').trim().toLowerCase();
  return (!f.engine||(r.cat==='Мототранспорт'&&engineBand(r.cc)===f.engine))&&
    (!f.subtype||r.subtype===f.subtype)&&(!q||search(r,q))&&
    (!f.kind||f.kind===r.cat)&&(!f.area||f.area===r.area)&&(f.kind==='Жильё'||!f.deal||f.deal===r.deal)&&
    ((!Number(f.low)&&!Number(f.high))||(r.prices?.length?r.prices:[r.cost]).some(n=>n!=null&&n>=Number(f.low||0)&&(!Number(f.high)||n<=Number(f.high))))&&
    Date.now()-r.date<=Number(f.period||30)*86400000&&(!f.pics||r.photos?.length);
}
function signature(r){
  return r.line.toLowerCase().replace(/ё/g,'е')
    .replace(/(?:\d{1,3}(?:[ .,]\d{3})+|\d+(?:[.,]\d{1,2})?)\s*(?:млн|тыс|миллион[а-я]*|[кk]|tr|vnd|₫|донг[а-я]*|đ)(?![a-zа-я])/gu,' ')
    .replace(/(?:^|[^а-я])(?:прода[мюе]м?|срочно|цена|отдам|торг|скидка|актуально|дешевле|возможен|возможна|север|юг|центр|нячанг)(?![а-я])/g,' ')
    .match(/[a-zа-я0-9]+/g)||[];
}
function same(a,b){
  if(a.join(' ')===b.join(' '))return a.length>0;
  if(Math.min(a.length,b.length)<4)return false;
  if(a.filter(w=>/\d/.test(w)).join()!==b.filter(w=>/\d/.test(w)).join())return false;
  const x=new Set(a),y=new Set(b);
  return [...x].filter(w=>y.has(w)).length/Math.max(x.size,y.size)>=.82;
}
export function combine(records){
  const buckets=new Map(), hits=[];
  for(const item of [...records].sort((a,b)=>a.date-b.date||a.mid-b.mid)){
    const words=signature(item);
    const k=JSON.stringify([item.author,item.autoCat,item.autoDeal,words[0]||item.key]);
    if(!buckets.has(k))buckets.set(k,[]);
    const group=buckets.get(k);
    let hit=group.find(x=>x.item.key===item.key||(
      x.item.pid!==item.pid&&(words.length>1||x.item.cost===item.cost)&&same(x.words,words)&&
      (x.item.area===item.area||[item.area,x.item.area].includes('Район не указан'))));
    if(!hit){
      hit={words,key:item.key,history:[],item,aliases:[]};
      group.push(hit);hits.push(hit);
    }
    hit.aliases.push(item.key);
    hit.item=item;
    for(const entry of [...(item.previous||[]),{cost:item.cost,date:item.priceDate||item.date}]){
      if(entry.cost&&hit.history.at(-1)?.cost!==entry.cost)hit.history.push(entry);
    }
  }
  return hits.map(h=>({...h.item,key:h.key,aliases:h.aliases,history:h.history.slice(-20)}));
}
export function loadMode(old,depth,full,background=false){
  if(full)return 'Перечитывание';
  if(!old?.cursor)return 'Первая загрузка';
  if(!background&&(!old.depth||depth>old.depth))return 'Проверка глубины';
  return 'Только новые';
}
// The Telegram iterator may finish after a short server page. Continue from
// the last ID until the requested depth, the time boundary or an empty page.
async function* history(api,peer,depth,minId){
  // A reverse tail can include IDs already seen on the previous page.
  // Restart the iterator at each new cursor to skip overlap without
  // terminating before the unseen end of that page.
  let offsetId=minId,left=depth;
  while(left>0){
    const options={limit:minId?Math.min(100,left):left,waitTime:1};
    if(minId)Object.assign(options,{minId:offsetId,reverse:true});
    else if(offsetId)options.offsetId=offsetId;
    const previous=offsetId,remaining=left;
    for await(const message of api.iterMessages(peer,options)){
      if(minId?message.id<=offsetId:previous&&message.id>=previous)continue;
      offsetId=message.id;
      yield message;
      if(--left===0)return;
    }
    if(previous===offsetId||(minId&&remaining-left<options.limit))return;
    await new Promise(resolve=>setTimeout(resolve,1000));
  }
}
export async function fetchFeed(api,g,old,depth,full,check,background=false){
  const mode=loadMode(old,depth,full,background);
  const minId=mode==='Только новые'?old.cursor:0;
  const albums=new Map();
  let cursor=minId,read=0,boundary=false,oldest=Infinity;
  for await(const m of history(api,g.peer,depth,minId)){
    if(!check(read+1))throw Error('cancelled');
    cursor=Math.max(cursor,m.id);read++;
    oldest=Math.min(oldest,m.id);
    if(m.date*1000<Date.now()-ageLimit){if(minId)continue;boundary=true;break}
    if(m.noforwards)continue;
    const id=m.groupedId?'a'+String(m.groupedId):'m'+m.id;
    if(!albums.has(id))albums.set(id,{pid:g.id+':'+id,gid:g.id,mid:m.id,photos:[],source:g.title,text:'',date:m.date*1000,forwarded:Boolean(m.fwdFrom),author:m.senderId?.toString()||g.id});
    const p=albums.get(id);
    if(m.photo)p.photos.push(m.id);
    if(m.message){
      p.mid=m.id;p.text=m.message;p.forwarded=Boolean(m.fwdFrom);p.author=m.senderId?.toString()||g.id;p.date=m.date*1000;p.priceDate=(m.editDate||m.date)*1000;
      p.link=g.supergroup?'https://t.me/c/'+g.raw.slice(1)+'/'+m.id:null;
    }
  }
  const previous=new Map((old?.items||[]).map(r=>[r.pid+'#'+r.index,r]));
  const retainOlder=mode==='Проверка глубины'&&read===depth&&!boundary;
  const items=[...previous.values()].filter(r=>(minId||retainOlder&&r.mid<oldest)&&r.date>Date.now()-ageLimit);
  const retained=items.length;
  for(const post of albums.values()){
    post.photos.sort((a,b)=>a-b);
    const parsed=parse(post);
    const priorSingle=previous.get(post.pid+'#0');
    if(!parsed.length&&priorSingle&&!priorSingle.split&&saleMark(post.text)){
      items.push({...priorSingle,closed:saleMark(post.text),text:post.text});
    }
    for(const item of parsed){
      const prior=previous.get(item.pid+'#'+item.index);
      if(prior&&prior.autoCat===item.autoCat&&prior.autoDeal===item.autoDeal&&(same(signature(prior),signature(item))||(!prior.split&&!item.split&&item.closed))){
        item.previous=prior.previous||[];
        if(prior.cost&&prior.cost!==item.cost)item.previous=[...item.previous,{cost:prior.cost,date:prior.priceDate||prior.date}].slice(-19);
        item.key=prior.key;
      }
      items.push(item);
    }
  }
  const reason=boundary?'граница 30 дней':read===depth?'достигнут лимит':minId?'новых больше нет':'конец доступной истории';
  return {cursor,items,read,mode,reason,parsed:items.length-retained,
    depth:minId?old.depth:depth,more:Boolean(minId&&read===depth)};
}
