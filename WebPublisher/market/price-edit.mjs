// Manual price corrections and price formatting.
import {$, finderState, money, node, picked} from "./context.mjs";
import {originalPrice, withPrice} from "./corrections.mjs";
import {recordPrice} from "../price-log.mjs";
import {activeCity, persist} from "./city.mjs";
import {render} from "./cards.mjs";
import {detail} from "./details.mjs";

let priceItem;
export const priceDialog=$('price-dialog'),priceInput=$('price-input');
export function priceButton(item){
  const b=node('button',item.manualPrice!==undefined?'Цена исправлена · изменить':'Неверная цена?','price-edit');
  b.onclick=()=>{
    priceItem=item;
    $('price-name').textContent=item.title;
    $('price-auto').textContent='Автоматически · '+amount(originalPrice(item));
    $('price-label').textContent=item.rental?'Аренда за месяц, ₫':item.daily?'Аренда за день, ₫':'Цена, ₫';
    $('price-error').textContent='';
    $('price-undo').hidden=item.manualPrice===undefined;
    $('price-none').checked=priceInput.disabled=item.manualPrice===null;
    priceInput.value=item.cost?item.cost.toLocaleString('ru-RU'):'';
    priceDialog.showModal();
    if(!priceInput.disabled){priceInput.focus();priceInput.select()}
  };
  return b;
}

function savePrice(undo){
  const item=priceItem;
  if(!item||(!finderState.rows.includes(item)&&!finderState.pending?.includes(item))){
    $('price-error').textContent='Объявление обновилось. Откройте его заново.';return;
  }
  const raw=priceInput.value.trim().replace(/\s/g,' ');
  let value;
  if(!undo){
    value=null;
    if(!$('price-none').checked){
      if(!/^(?:[1-9]\d{0,12}|[1-9]\d{0,2}([.,\s])\d{3}(?:\1\d{3})*)$/u.test(raw)||raw.replace(/\D/g,'').length>13){
        $('price-error').textContent='Введите целую сумму в донгах, например 8 500 000.';return;
      }
      value=Number(raw.replace(/\D/g,''));
    }
  }
  const auto=originalPrice(item),next=withPrice(auto,value);
  try{
    if(undo)localStorage.removeItem(item.priceKey);
    else localStorage.setItem(item.priceKey,JSON.stringify({value}));
    for(const alias of item.priceAliases||[])localStorage.removeItem(alias);
  }catch{
    $('price-error').textContent='Браузер не дал сохранить исправление. Проверьте доступ к хранилищу.';return;
  }
  recordPrice(finderState.state,item,auto,next,undo,activeCity(),amount);
  persist();
  for(const row of [...finderState.rows,...(finderState.pending||[])]){
    if(row.priceKey===item.priceKey)Object.assign(row,withPrice(originalPrice(row),value));
  }
  if(!item.cost)picked.delete(item.key);
  priceDialog.close();render();
  if($('details').open)detail(item,{photo:finderState.currentPhoto,restoring:true});
  $('info').textContent=(undo?'Автоопределение восстановлено':'Цена исправлена')+' · '+amount(item)+(finderState.visible.includes(item)?'':' · Скрыто фильтрами');
}
export function amount(r){
  if(r.manualPrice===null)return 'Цена не указана';
  if(r.deal==='Бесплатно')return 'Бесплатно';
  if(r.prices?.length>1)return r.prices.map(n=>n>=1e6&&n%10000===0?String(n/1e6).replace('.',',')+' млн ₫':money(n)).join(' · ')+(r.daily?' / день':'');
  if(r.rental)return r.cost?money(r.cost)+' / мес.':r.hint?.usd?'≈ '+money(r.hint.value)+' / мес. (в тексте «'+r.hint.raw+'»)':'Аренда не уточнена';
  if(r.hint)return '≈ '+(!r.hint.usd&&!r.hint.localThousands&&r.hint.value>=20000000&&r.hint.raw.endsWith('00')?money(r.hint.value/10)+' или ':'')+money(r.hint.value)+(r.daily?' / день':r.monthlyRate?' / мес.':'')+' (в тексте «'+r.hint.raw+'»)';
  if(r.tinyBike)return 'Цена требует уточнения';
  return (r.daily&&r.cost&&r.manualPrice===undefined&&/(?:^|[^а-я])от\s*\d/i.test(r.line)?'от ':'')+money(r.cost)+(r.daily&&r.cost?' / день':r.monthlyRate&&r.cost?' / мес.':'');
}
export function describeItem(r){
  return [r.cat,r.subtype,r.cat==='Мототранспорт'?(r.cc?r.cc.toLocaleString('ru')+' см³':'Объём не определён'):'',r.deal,r.edited?'исправлено':''].filter(Boolean).join(' · ');
}

export function initPriceEdit(){
  $('price-none').onchange=()=>{
    priceInput.disabled=$('price-none').checked;
    $('price-error').textContent='';
    if(!priceInput.disabled)priceInput.focus();
  };
  priceInput.oninput=()=>{
    $('price-error').textContent='';
    const digits=priceInput.value.replace(/\s/g,'');
    if(/^\d{1,13}$/.test(digits)&&priceInput.selectionStart===priceInput.value.length)
      priceInput.value=Number(digits).toLocaleString('ru-RU');
  };
  $('price-cancel').onclick=()=>priceDialog.close();
  priceDialog.onclose=()=>{priceItem=null;priceInput.value='';$('price-name').textContent=''};
  $('price-form').onsubmit=e=>{e.preventDefault();savePrice(false)};
  $('price-undo').onclick=()=>savePrice(true);
}
