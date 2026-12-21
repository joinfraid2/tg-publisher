// Finder entry point: createMarket wires the modules and returns the API used by the app.
import {activeCity, changeCity, checked, cityLabel, flush, initCity, persist, restore} from "./city.mjs";
import {releaseRecognizer} from "../recognize.mjs";
import {initPriceEdit, priceDialog} from "./price-edit.mjs";
import {closeFilters, initLayout, reset, tab} from "./layout.mjs";
import {clearProgress} from "../progress.mjs";
import {ageLimit, blank, combine} from "../catalog.mjs";
import {photoRequests} from "./photos.mjs";
import {$, finderState, media, picked, saved, seen} from "./context.mjs";
import {initPriceLog, log, preview} from "./price-log.mjs";
import {filterGroups, initSources, refreshState, showReport, sources} from "./sources.mjs";
import {initCorrections} from "./corrections.mjs";
import {initFeed} from "./feed.mjs";
import {initDetails} from "./details.mjs";
import {initCards} from "./cards.mjs";

function clean(){
  if(finderState.prefsTimer||finderState.seenDirty)flush();
  finderState.seenDirty=false;releaseRecognizer();
  finderState.switching=false;priceDialog.close();closeFilters();clearProgress();finderState.running=false;finderState.pending=null;finderState.due=0;finderState.ready=false;clearInterval(finderState.ticker);finderState.store=null;finderState.state=blank();finderState.priorKeys.clear();photoRequests.clear();
  $('sources').querySelectorAll('input,select,#mark-shown,#clear-all').forEach(x=>x.disabled=false);
  $('refresh-all').disabled=false;$('cache-note').textContent='';$('interval-find').value='15';$('depth').value='300';
  $('watch-list').replaceChildren();$('inbox').replaceChildren();$('badge').textContent='';
  preview.close();log.close();$('changes').close();$('read-report').close();$('changes-list').replaceChildren();showReport();
  cityLabel();refreshState();finderState.version++;finderState.owner='';$('fix').close();finderState.visible=[];finderState.folders=[];$('finder-folder').replaceChildren(new Option('Все группы',''));$('finder-name').value='';$('marked').textContent='';saved.clear();seen.clear();picked.clear();finderState.rows=[];finderState.groups=[];finderState.until=0;
  for(const url of media.values())URL.revokeObjectURL(url);
  media.clear();$('details').close();$('detail-content').replaceChildren();$('choices').replaceChildren();refreshState();
}

async function addGroups(ids,city=activeCity()){
  if(!ids.length||!await changeCity(city))return false;
  const wanted=new Set(ids);
  $('finder-folder').value='';$('finder-name').value='';
  for(const c of $('choices').querySelectorAll('input'))if(wanted.has(c.value))c.checked=true;
  filterGroups();persist();tab('market');$('sources').open=true;
  $('info').textContent='Группы отмечены. Нажмите «Обновить объявления», чтобы загрузить сообщения.';
  $('quick-ads').focus();
  return true;
}
function directoryStats(){
  const stats=new Map(),records=[];
  for(const [gid,feed] of Object.entries(finderState.state.feeds)){
    stats.set(gid,{total:0,unique:0});
    for(const item of feed.items)if(!item.closed&&item.date>Date.now()-ageLimit)records.push(item);
  }
  const sources=new Map();
  for(const r of records){
    if(!sources.has(r.key))sources.set(r.key,new Set());
    sources.get(r.key).add(r.gid);
  }
  for(const r of combine(records)){
    const found=new Set(r.aliases.flatMap(k=>[...(sources.get(k)||[])]));
    for(const id of found){
      const stat=stats.get(id);
      if(stat){stat.total++;if(found.size===1)stat.unique++}
    }
  }
  return stats;
}
// Called once by the app. Setup that the closure used to run immediately is
// done by the init functions of each module, in the original order.
export function createMarket(clientFn,busyFn,authLostFn=()=>false,refreshGroupsFn=async()=>{}){
  finderState.client=clientFn;finderState.busy=busyFn;finderState.authLost=authLostFn;finderState.refreshGroups=refreshGroupsFn;
  initCorrections();
  initPriceLog();
  initSources();
  initPriceEdit();
  initCity();
  initFeed();
  initLayout();
  initDetails();
  initCards();
  refreshState();
  tab('account');
  return {groups:sources,addGroups,directoryStats,selection:()=>new Set(checked()),updating:()=>finderState.running||finderState.switching,async connected(account){
    clean();finderState.owner=String(account);$('tabs').hidden=false;$('me-tab').textContent='Аккаунт';$('mode').textContent='Telegram · Нячанг';$('sources').hidden=false;$('sources').open=true;$('info').textContent='Загрузка групп…';reset();tab('market');await restore(account);
  },logout(){
    clean();$('tabs').hidden=true;$('sources').hidden=true;$('info').textContent='';reset();tab('account');
  }};
}

