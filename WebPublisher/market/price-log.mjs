// Price journal dialog and its JSON export.
import {$, cats, finderState, node, value} from "./context.mjs";
import {button} from "./feed.mjs";
import {detail} from "./details.mjs";
import {priceExport, recoverPriceTexts} from "../price-log.mjs";
import {cities} from "../directory.mjs";
import {amount} from "./price-edit.mjs";
import {persist} from "./city.mjs";
import {downloadLog} from "./corrections.mjs";

export const log=$('price-log'),preview=$('log-file');

function selectedPrices(){
  return (finderState.state.priceLog||[]).filter(e=>(!value('log-city')||e.city===value('log-city'))&&
    (!value('log-cat')||e.category===value('log-cat')));
}
function showPrices(){
  const list=$('log-list'),entries=selectedPrices();
  list.replaceChildren();
  $('log-count').textContent='Записей · '+entries.length+' из '+(finderState.state.priceLog?.length||0)+' · С текстом '+entries.filter(e=>e.text).length;
  $('log-clear').disabled=!finderState.state.priceLog?.length;
  $('log-preview').disabled=!entries.length;
  if(!entries.length)list.append(node('p',finderState.state.priceLog?.length?'Измените фильтры.':'Нажмите «Неверная цена?» в карточке и сохраните исправление.'));
  for(const e of entries){
    const row=node('section'),meta=[e.at&&new Date(e.at).toLocaleString('ru'),e.city,e.category,e.deal].filter(Boolean);
    row.append(node('small',meta.join(' · ')),node('strong',e.title),
      node('div','Автоматически · '+e.automatic),
      node('p',(e.undo?'Отмена':'Исправление')+' · '+e.before+' → '+e.after));
    if(e.text){
      const source=node('details');
      source.append(node('summary',e.recovered?'Текст из локальной базы':'Исходный текст'),node('pre',e.text));row.append(source);
    }else row.append(node('small','Старая запись без исходного текста'));
    const current=finderState.rows.find(r=>e.priceKey?r.priceKey===e.priceKey:r.id===e.id);
    if(current)row.append(button('Открыть объявление',()=>{log.close();detail(current)}));
    list.append(row);
  }
}

function updatePreview(){
  const entries=selectedPrices();
  const n=entries.filter(e=>e.text).length;
  $('log-text').disabled=!n;
  $('log-coverage').textContent=n?'Доступно текстов · '+n+' из '+entries.length:
    'Текстов нет. Для старых записей загрузите соответствующие группы и заново откройте журнал.';
  $('log-json').textContent=JSON.stringify(priceExport(entries,$('log-text').checked),null,2);
}

export function initPriceLog(){
  for(const city of cities)$('log-city').add(new Option(city,city));
  for(const category of cats)$('log-cat').add(new Option(category,category));
  $('price-log-open').onclick=()=>{
    $('log-city').value=$('log-cat').value='';
    if(recoverPriceTexts(finderState.state.priceLog||[],finderState.rows,amount))persist();
    showPrices();log.showModal();log.scrollTop=0;
  };
  $('log-city').onchange=$('log-cat').onchange=showPrices;
  $('price-log-close').onclick=()=>log.close();
  log.onclose=()=>$('log-list').replaceChildren();
  $('log-clear').onclick=()=>{
    if(!confirm('Удалить журнал цен по всем городам? Исправленные цены в карточках останутся.'))return;
    finderState.state.priceLog=[];persist();showPrices();
  };
  $('log-preview').onclick=()=>{$('log-text').checked=false;updatePreview();preview.showModal()};
  $('log-text').onchange=updatePreview;
  $('log-download').onclick=()=>downloadLog($('log-json').textContent,'finder-prices.json');
  $('log-back').onclick=()=>preview.close();
  preview.onclose=()=>{$('log-json').textContent='';$('log-text').checked=false};
}
