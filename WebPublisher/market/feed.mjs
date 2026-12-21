// Auto-update timer, new listings, subscriptions and rebuilding the catalogue.
import {$, finderState, media, money, node, saved, seen, value} from "./context.mjs";
import {loading} from "../progress.mjs";
import {filterGroups, showReport, sync} from "./sources.mjs";
import {activeCity, apply, filters, persist} from "./city.mjs";
import {ageLimit, blank, budget, combine, match} from "../catalog.mjs";
import {detail} from "./details.mjs";
import {identify, logFix} from "./corrections.mjs";
import {render} from "./cards.mjs";
import {photoRequests} from "./photos.mjs";
import {reset} from "./layout.mjs";
import {ago} from "../listing-format.mjs";

export function schedule(){
  clearInterval(finderState.ticker);
  const mins=Number(value('interval-find'));
  finderState.due=finderState.state.lastSync&&[5,10,15,30,60].includes(mins)?Date.now()+mins*60000:0;
  if(finderState.due)finderState.ticker=setInterval(tick,1000);
  tick();
}
export function tick(){
  const now=Date.now(),left=Math.ceil((Math.max(finderState.due,finderState.until)-now)/1000);
  const time=[Math.floor(left/60),left%60].map(x=>String(x).padStart(2,'0')).join(':');
  $('last-find').textContent=finderState.state.lastSync?'Обновлено '+new Date(finderState.state.lastSync).toLocaleString('ru-RU',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}):'Ещё не обновлялось';
  const waiting=!finderState.state.ids.length||finderState.state.ids.some(id=>!finderState.state.feeds[id]);
  $('next-find').textContent=finderState.running?'Обновляем…':!Number(value('interval-find'))?'Автообновление выключено':
    !finderState.due||waiting?'После загрузки групп':finderState.until>now?'Пауза Telegram · '+time:left>0?'До обновления '+time:'Ожидаем обновления';
  syncStatus();
  if(finderState.due&&left<=0&&!waiting&&!finderState.running&&finderState.ready&&finderState.owner&&!finderState.busy()&&!loading()&&!document.querySelector('dialog[open]'))sync(false,true);
}
// "Обновлено 5 мин назад · следующее через 09:41" above the feed.
export function syncStatus(){
  const now=Date.now(),last=finderState.state.lastSync;
  const auto=Number(value('interval-find'))&&finderState.due>now?' · следующее через '+Math.ceil((finderState.due-now)/60000)+' мин':'';
  $('sync-status').textContent=finderState.running?'Обновляем объявления…':
    finderState.until>now?'Пауза Telegram до '+new Date(finderState.until).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'}):
    last?'Обновлено '+ago(last,now)+auto:'Ещё не обновлялось';
}
export function showPending(){
  const btn=$('show-new');
  btn.hidden=!finderState.pending;
  if(!finderState.pending)return;
  const f=filters(),seen=new Set(finderState.rows.flatMap(r=>r.aliases)),costs=new Map(finderState.rows.map(r=>[r.key,r.cost]));
  const n=finderState.pending.filter(r=>!r.closed&&!r.aliases.some(k=>seen.has(k))&&match(r,f)&&(!f.likes||saved.has(r.key))).length;
  const form=n%100>=11&&n%100<=14?'новых объявлений':n%10===1?'новое объявление':n%10>=2&&n%10<=4?'новых объявления':'новых объявлений';
  btn.hidden=!n&&!finderState.pending.some(r=>match(r,f)&&(!f.likes||saved.has(r.key))&&costs.has(r.key)&&costs.get(r.key)!==r.cost);
  btn.textContent=n?'Показать '+n+' '+form:'Показать изменения';
}

export function button(label,action){
  const b=node('button',label);b.onclick=action;return b;
}
function subscriptions(){
  $('watch-list').replaceChildren();$('inbox').replaceChildren();
  for(const f of finderState.state.watches){
    const d=node('div',null,'row watch');
    d.append(button([f.term,f.kind,f.subtype,f.engine&&Array.from($('engine').options).find(o=>o.value===f.engine)?.text,f.kind==='Жильё'?'':f.deal,f.area,budget(f.low)?'от '+money(budget(f.low)):'',budget(f.high)?'до '+money(budget(f.high)):'',f.period+' дн.',f.pics?'с фото':''].filter(Boolean).join(' · '),()=>{apply(f);persist()}),
      button('Удалить',()=>{finderState.state.watches=finderState.state.watches.filter(x=>x!==f);persist();subscriptions()}));
    $('watch-list').append(d);
  }
  const available=finderState.pending||finderState.rows;
  finderState.state.inbox=finderState.state.inbox.filter(k=>available.some(r=>r.key===k));
  $('badge').textContent=finderState.state.inbox.length?' · Новых: '+finderState.state.inbox.length:'';
  $('read-all').hidden=!finderState.state.inbox.length;
  for(const key of finderState.state.inbox){
    const item=available.find(r=>r.key===key);
    $('inbox').append(button('Новое · '+item.title.slice(0,64),()=>detail(item)));
  }
  $('notify').textContent=finderState.state.notify?'Отключить уведомления браузера':'Включить уведомления браузера';
}

export async function rebuild(ids,gen,fresh=new Set(),background=false){
  const all=ids.flatMap(g=>finderState.state.feeds[g]?.items||[]).filter(r=>r.date>Date.now()-ageLimit);
  const next=[],news=[];
  const merged=combine(all);
  for(const record of merged){
    if(gen!==finderState.version)return;
    const item=await identify(record,finderState.owner);
    if(gen!==finderState.version)return;
    if(item.aliases.some(k=>saved.has(k)))saved.add(item.key);
    if(!seen.has(item.id)&&seen.size&&item.aliases.length>1){
      for(const alias of item.aliases){
        if(alias===item.key)continue;
        const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(alias));
        if(gen!==finderState.version)return;
        const id='tgma.fix.'+finderState.owner+'.'+Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('');
        if(seen.has(id)){seen.add(item.id);finderState.seenDirty=true;break}
      }
    }
    if(item.edited)logFix(item,'Ранее сохранено',item,true);
    next.push(item);
    if(next.length%100===0&&loading())$('load-note').textContent='Обработано объявлений: '+next.length+' из '+merged.length;
    if(!item.closed&&fresh.has(item.pid)&&item.aliases.every(k=>!finderState.priorKeys.has(k))&&finderState.state.watches.some(f=>match(item,f)))news.push(item.key);
  }
  if(background)finderState.pending=next;
  else {finderState.rows=next;finderState.pending=null;}
  if(news.length){
    finderState.state.inbox=[...new Set([...news.reverse(),...finderState.state.inbox])].slice(0,50);
    if(finderState.state.notify&&window.Notification?.permission==='granted'){
      try{new Notification('TG Market Assistant',{body:'Новых совпадений: '+news.length})}catch{}
    }
  }
  subscriptions();if(background)showPending();else render();
}

export function initFeed(){
  setInterval(()=>{if(finderState.owner)syncStatus()},30000);
  $('show-new').onclick=()=>{
    if(!finderState.pending)return;
    finderState.rows=finderState.pending;finderState.pending=null;subscriptions();render();
    $('tiles').scrollIntoView({block:'start'});
  };
  $('subscribe').onclick=()=>{
    const f={...filters(),likes:false,sort:''};
    if(!finderState.state.watches.some(x=>JSON.stringify(x)===JSON.stringify(f)))finderState.state.watches.push(f);
    subscriptions();persist();
  };
  $('notify').onclick=async()=>{
    const current=finderState.owner;
    if(!finderState.state.notify){
      try{
        if(!window.Notification||await Notification.requestPermission()!=='granted')throw Error();
        if(current!==finderState.owner)return;
        finderState.state.notify=true;
      }catch{alert('Системные уведомления недоступны. Новинки останутся в разделе подписок.');return}
    }else finderState.state.notify=false;
    subscriptions();persist();
  };
  $('read-all').onclick=()=>{finderState.state.inbox=[];subscriptions();persist()};
  $('interval-find').onchange=()=>{schedule();persist()};
  $('erase-catalog').onclick=()=>{
    if(finderState.running||loading()||!confirm('Удалить объявления, журнал, историю цен, избранное, подписки и настройки поиска этого аккаунта? Ручные исправления сохранятся.'))return;
    finderState.state={...blank(),city:activeCity()};saved.clear();seen.clear();finderState.seenDirty=true;finderState.rows=[];finderState.pending=null;clearInterval(finderState.ticker);
    for(const url of media.values())URL.revokeObjectURL(url);
    media.clear();photoRequests.clear();$('detail-content').replaceChildren();
    $('depth').value='300';$('interval-find').value='15';$('finder-folder').value='';$('finder-name').value='';
    for(const c of $('choices').querySelectorAll('input'))c.checked=false;
    reset();filterGroups();subscriptions();persist(true);schedule();showReport();$('changes-list').replaceChildren();
    $('info').textContent='Локальная база очищена.';
  };
}
