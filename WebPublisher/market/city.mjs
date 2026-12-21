// City selection, filters and saving Finder settings.
import {blank, reparseCached} from "../catalog.mjs";
import {$, finderState, picked, saved, seen, value} from "./context.mjs";
import {cities, defaultCity, fillCities} from "../directory.mjs";
import {loading} from "../progress.mjs";
import {refreshState, showReport, sources} from "./sources.mjs";
import {reset} from "./layout.mjs";
import {render} from "./cards.mjs";
import {accountStorage, openStorage} from "../storage.mjs";
import {migratePrices} from "../price-log.mjs";
import {adjusted} from "../pricing.mjs";

export const citySelect=$('finder-city');

export const activeCity=()=>finderState.state.city||defaultCity;
export function cityLabel(){
  citySelect.value=activeCity();
  $('source-city').textContent=activeCity();
  $('mode').textContent='Telegram · '+activeCity();
}
// Keep one cache per Telegram group. Only selections and search settings
// change with the city. Never copy cached posts into the preferences record.
const localFields=['ids','folder','filters','depth','watches','inbox','lastSync','report','includeClosed','hideRead'];
export async function changeCity(city){
  if(!cities.includes(city)||!finderState.ready||finderState.switching||finderState.running||finderState.busy()||loading()){
    cityLabel();return false;
  }
  if(city===activeCity())return true;
  persist();
  const profiles=finderState.state.profiles??={};
  profiles[activeCity()]=Object.fromEntries(localFields.map(k=>[k,finderState.state[k]]));
  const target={...blank(),...profiles[city]};
  delete profiles[city];
  for(const k of localFields)finderState.state[k]=target[k];
  finderState.state.city=city;
  const gen=++finderState.version;
  finderState.switching=true;finderState.ready=false;clearInterval(finderState.ticker);
  finderState.rows=[];finderState.pending=null;finderState.priorKeys.clear();
  cityLabel();refreshState();
  $('finder-name').value='';$('sources').open=false;$('monitor').open=false;
  $('depth').value=finderState.state.depth;
  reset();apply(finderState.state.filters);showReport();subscriptionsAfterSwitch();
  $('info').textContent='Загружаем подборку · '+city;
  try{
    await sources(finderState.groups,finderState.folders);
    return gen===finderState.version;
  }finally{
    if(gen===finderState.version){finderState.switching=false;refreshState()}
  }
}
function subscriptionsAfterSwitch(){
  $('hide-read').checked=!!finderState.state.hideRead;
  $('include-closed').checked=!!finderState.state.includeClosed;
  $('watch-list').replaceChildren();$('inbox').replaceChildren();$('badge').textContent='';
}

const filterIds=['kind','area','deal','subtype','engine','term','period','low','high','sort'];
export const checked=()=>[...$('choices').querySelectorAll(':checked')].map(x=>x.value);
export function filters(){
  const f=Object.fromEntries(filterIds.map(k=>[k,value(k)]));
  if(f.kind==='Жильё')f.deal='';
  return {...f,pics:$('pics').checked,likes:$('likes').checked};
}
export function apply(f){
  finderState.recent=false;
  $('engine').value='';
  for(const k of filterIds)if(f[k]!=null&&(k!=='deal'||f.kind!=='Жильё'))$(k).value=f[k];
  $('pics').checked=!!f.pics;$('likes').checked=!!f.likes;
  picked.clear();finderState.limit=20;render();
}
// Settings are collected at once but written with a short delay, so typing
// in the search box does not rewrite the whole record on every key press.
// Viewed listings are a separate record, written only when they change.

const failed=current=>()=>{if(finderState.owner===current)$('cache-note').textContent='Не удалось записать данные. Проверьте свободное место и настройки браузера.'};
export function persist(data=false){
  if(!finderState.ready||!finderState.owner)return;
  finderState.state.hideRead=$('hide-read').checked;finderState.state.includeClosed=$('include-closed').checked;
  finderState.state.filters=filters();finderState.state.saved=[...saved];finderState.state.depth=value('depth');
  finderState.state.ids=checked();finderState.state.folder=value('finder-folder');finderState.state.interval=value('interval-find');
  if(!finderState.store)return;
  clearTimeout(finderState.prefsTimer);
  finderState.prefsTimer=setTimeout(flush,400);
  if(data)finderState.store.put('finder-feeds',finderState.state.feeds).catch(failed(finderState.owner));
}
export function flush(){
  clearTimeout(finderState.prefsTimer);finderState.prefsTimer=null;
  if(!finderState.store||!finderState.owner)return;
  const {feeds,seen:legacy,...prefs}=finderState.state;
  const items={'finder-prefs':prefs};
  if(finderState.seenDirty){items['finder-seen']=[...seen];finderState.seenDirty=false}
  finderState.store.putMany(items).catch(failed(finderState.owner));
}

export async function restore(account){
  const current=String(account);
  try{
    const db=await openStorage();
    const local=accountStorage(db,current);
    const [prefs,feeds,viewed]=await Promise.all([local.get('finder-prefs'),local.get('finder-feeds'),local.get('finder-seen')]);
    if(finderState.owner!==current)return;
    finderState.store=local;
    finderState.state={...blank(),...prefs,feeds:feeds||{}};
    // Older versions kept viewed listings inside the settings record.
    if(viewed)finderState.state.seen=viewed;else if(finderState.state.seen?.length)finderState.seenDirty=true;
    migratePrices(finderState.state);
    if(!cities.includes(finderState.state.city))finderState.state.city=defaultCity;
    cityLabel();subscriptionsAfterSwitch();
    // Refresh cached price fields before building duplicate groups and price history.
    for(const feed of Object.values(finderState.state.feeds)){
      feed.items=reparseCached(feed).map(item=>adjusted(item));
    }
    for(const k of finderState.state.saved)saved.add(k);
    for(const k of finderState.state.seen)seen.add(k);
    $('depth').value=finderState.state.depth;
    $('interval-find').value=finderState.state.interval;
    for(const watch of finderState.state.watches)if(watch.kind==='Жильё')watch.deal='';
    apply(finderState.state.filters);showReport();
  }catch{
    if(finderState.owner===current)$('cache-note').textContent='Локальное хранилище недоступно. Поиск работает только в этой вкладке.';
  }
}

export function initCity(){
  fillCities(citySelect);
  citySelect.onchange=()=>changeCity(citySelect.value);
  window.addEventListener('pagehide',()=>{if(finderState.prefsTimer||finderState.seenDirty)flush()});
  document.addEventListener('visibilitychange',()=>{if(document.hidden&&(finderState.prefsTimer||finderState.seenDirty))flush()});
}
