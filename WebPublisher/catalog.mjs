import {bikeModels} from './listing-model.mjs';
import {engineBand} from './engine.mjs';
import {search,saleMark} from './insights.mjs';
import {parse,pricePattern,priceText} from './pricing.mjs';

export const ageLimit=30*86400000;
export function blank(){
  return {feeds:{}, ids:[], saved:[], seen:[], filters:{}, watches:[], inbox:[], interval:'15', lastSync:0, depth:'300', folder:''};
}
// Budget input: "5 млн", "5m", "5tr", "500k", "5 000 000" or a short number
// such as "5" or "5,5", which is read as millions of dong.
export function budget(value){
  let s=String(value??'').toLowerCase().replace(/[\s\u00a0]/g,'').replace(/₫|đ|vnd|донг(?:ов|а)?$/g,'');
  if(!s)return 0;
  if(/^\d{1,3}(?:[.,]\d{3})+$/.test(s))return Number(s.replace(/[.,]/g,''));
  const m=s.replace(',','.').match(/^(\d+(?:\.\d+)?)(млн|mln|m|м|tr|лям|k|к|тыс|т)?$/);
  if(!m)return NaN;
  const n=Number(m[1]);
  if(m[2])return Math.round(n*(/^(млн|mln|m|м|tr|лям)$/.test(m[2])?1e6:1e3));
  return Math.round(n<1000?n*1e6:n);
}
export function match(r,f){
  const q=(f.term||'').trim().toLowerCase();
  const low=budget(f.low)||0,high=budget(f.high)||0;
  return (!f.engine||(r.cat==='Мототранспорт'&&engineBand(r.cc)===f.engine))&&
    (!f.subtype||r.subtype===f.subtype)&&(!q||search(r,q))&&
    (!f.kind||f.kind===r.cat)&&(!f.area||f.area===r.area)&&(f.kind==='Жильё'||!f.deal||f.deal===r.deal)&&
    ((!low&&!high)||(r.prices?.length?r.prices:[r.cost]).some(n=>n!=null&&n>=low&&(!high||n<=high)))&&
    Date.now()-r.date<=Number(f.period||30)*86400000&&(!f.pics||r.photos?.length);
}
function signature(r){
  return priceText(r.line).replace(/ё/g,'е').replace(pricePattern,' ')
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
function bikeIdentity(r){
  if(r.autoCat!=='Мототранспорт')return '';
  const models=bikeModels(r.line);
  return models.length===1?models[0]:'';
}
function sharedPhoto(a,b){
  const ids=new Set(a.photoRefs||[]);
  return !!b.photoRefs?.some(id=>ids.has(id));
}
function bikeDuplicate(a,b,x,y){
  const model=bikeIdentity(a);
  if(!model||model!==bikeIdentity(b)||a.pid===b.pid||a.author===a.gid||b.author===b.gid)return false;
  if(a.cc&&b.cc&&a.cc!==b.cc)return false;
  const years=r=>new Set(r.line.match(/\b(?:19[89]\d|20[0-2]\d)\b/g)||[]);
  const ay=years(a),by=years(b);
  if(ay.size&&by.size&&![...ay].some(n=>by.has(n)))return false;
  if(sharedPhoto(a,b))return true;
  // Old caches do not contain Telegram photo identities. Require both the
  // same price and a substantial common description before merging.
  if(!a.cost||a.cost!==b.cost)return false;
  const u=new Set(x.filter(w=>w.length>=4&&!/\d/.test(w))),v=new Set(y.filter(w=>w.length>=4&&!/\d/.test(w)));
  const common=[...u].filter(w=>v.has(w)).length;
  return common>=4&&common/Math.min(u.size,v.size)>=.85;
}
export function combine(records){
  const buckets=new Map(),hits=[];
  for(const item of [...records].sort((a,b)=>a.date-b.date||a.mid-b.mid)){
    const words=signature(item);
    const k=JSON.stringify([item.author,item.autoCat,item.autoDeal]);
    if(!buckets.has(k))buckets.set(k,[]);
    const group=buckets.get(k);
    let hit=group.find(x=>x.aliases.has(item.key)||(
      x.item.pid!==item.pid&&
      (words.length>1||x.item.cost===item.cost)&&
      (x.item.area===item.area||[item.area,x.item.area].includes('Район не указан'))&&
      (same(x.words,words)||bikeDuplicate(x.item,item,x.words,words))));
    if(!hit){
      hit={words,key:item.key,history:[],item,aliases:new Set()};
      group.push(hit);hits.push(hit);
    }
    hit.aliases.add(item.key);
    for(const k of item.legacyKeys||[])hit.aliases.add(k);
    // Prefer the standalone ad when it has the same current price.
    // A newer multi-item post still supplies a changed price.
    if(hit.item.cost!==item.cost||hit.item.split||!item.split){
      hit.item=item;hit.words=words;
    }
    for(const entry of [...(item.previous||[]),{cost:item.cost,date:item.priceDate||item.date}]){
      if(entry.cost&&hit.history.at(-1)?.cost!==entry.cost)hit.history.push(entry);
    }
  }
  return hits.map(h=>({...h.item,key:h.key,aliases:[...h.aliases],history:h.history.slice(-20)}));
}
// Keep per-product records for filtering and pricing, but show one card
// for a post even if several products match the current query.
export function groupedCards(records){
  const cards=new Map();
  for(const r of records){
    const k=r.pid||r.key;
    if(!cards.has(k))cards.set(k,[]);
    cards.get(k).push(r);
  }
  return [...cards.values()];
}
// Reparse cached posts locally once. Exact text keeps its original
// item key and history; collapsed fragments keep aliases for favorites.
export function reparseCached(feed){
  if(feed.parserRevision===4)return feed.items;
  const items=[];
  for(const old of groupedCards(feed.items)){
    const first=old[0];
    if(!first.text||old.some(r=>r.text!==first.text)){items.push(...old);continue}
    const {pid,gid,mid,photos,photoRefs,source,text,date,forwarded,author,priceDate,link}=first;
    const parsed=parse({pid,gid,mid,photos,photoRefs,source,text,date,forwarded,author,priceDate,link});
    if(!parsed.length){items.push(...old);continue}
    for(const item of parsed){
      const exact=old.find(r=>r.line===item.line);
      const matching=old.filter(r=>r.line===item.line||
        (bikeIdentity(item)&&bikeIdentity(r)===bikeIdentity(item))||parsed.length===1);
      item.legacyKeys=[...new Set(matching.flatMap(r=>[r.key,...(r.legacyKeys||[])]))];
      if(exact){item.key=exact.key;item.previous=exact.previous||[]}
      // Only carry prior text-specific overrides when the cached original
      // caption itself is unchanged and the fragment belongs to this item.
      const compatible=matching.filter(r=>r.line!==item.line&&
        (bikeIdentity(r)&&bikeIdentity(r)===bikeIdentity(item)||
          parsed.length===1&&bikeIdentity(item)&&!r.cost|| 
          parsed.length===1&&bikeIdentity(item)&&r.cost===item.cost));
      item.legacyPriceRefs=[...(exact?.legacyPriceRefs||[]),...compatible.map(r=>({key:r.key,line:r.line}))];
      if(old.length===1&&!first.split&&parsed.length===1&&first.closed)item.closed=first.closed;
      items.push(item);
    }
  }
  feed.parserRevision=4;
  return items;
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
    if(!albums.has(id))albums.set(id,{pid:g.id+':'+id,gid:g.id,mid:m.id,photos:[],photoRefs:[],source:g.title,text:'',date:m.date*1000,forwarded:Boolean(m.fwdFrom),author:m.senderId?.toString()||g.id});
    const p=albums.get(id);
    if(m.photo){p.photos.push(m.id);if(m.photo.id!=null)p.photoRefs.push(String(m.photo.id));}
    if(m.message){
      p.mid=m.id;p.text=m.message;p.forwarded=Boolean(m.fwdFrom);p.author=m.senderId?.toString()||g.id;p.date=m.date*1000;p.priceDate=(m.editDate||m.date)*1000;
      // A public @address opens for anyone; t.me/c links work only for members.
      p.link=g.names?.[0]?'https://t.me/'+g.names[0]+'/'+m.id:g.supergroup?'https://t.me/c/'+g.raw.slice(1)+'/'+m.id:null;
    }
  }
  const previous=new Map((old?.items||[]).map(r=>[r.pid+'#'+r.index,r]));
  const retainOlder=mode==='Проверка глубины'&&read===depth&&!boundary;
  const items=[...previous.values()].filter(r=>!albums.has(r.pid.slice(g.id.length+1))&&(minId||retainOlder&&r.mid<oldest)&&r.date>Date.now()-ageLimit);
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
  return {cursor,items,parserRevision:4,read,mode,reason,parsed:items.length-retained,
    depth:minId?old.depth:depth,more:Boolean(minId&&read===depth)};
}
