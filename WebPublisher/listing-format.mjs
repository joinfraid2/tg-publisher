// Compact text for listing cards. The full amount stays in the details view.

// 15 000 000 -> "15 млн ₫", 7 718 000 -> "7,7 млн ₫", 500 000 -> "500 тыс ₫".
export function shortMoney(n){
  if(!Number.isFinite(n)||n<=0)return '';
  const fmt=(v,d)=>new Intl.NumberFormat('ru-RU',{maximumFractionDigits:d}).format(v);
  if(n>=1e9)return fmt(n/1e9,n<1e10?1:0)+' млрд ₫';
  if(n>=1e6)return fmt(n/1e6,n<1e8?1:0)+' млн ₫';
  if(n>=1e3)return fmt(n/1e3,n<1e4?1:0)+' тыс ₫';
  return fmt(n,0)+' ₫';
}

// {text, note}: note is a short label such as the original dollar amount.
export function cardPrice(r){
  const unit=r.daily?' / день':r.rental||r.monthlyRate?' / мес.':'';
  if(r.manualPrice===null)return {text:'Цена не указана'};
  if(r.deal==='Бесплатно')return {text:'Бесплатно'};
  if(r.prices?.length>1)return {text:r.prices.slice(0,3).map(shortMoney).join(' · ')+(r.prices.length>3?' …':'')+(r.daily?' / день':'')};
  if(r.cost)return {text:shortMoney(r.cost)+unit};
  if(r.hint)return {text:'≈ '+shortMoney(r.hint.value)+unit,note:r.hint.usd?r.hint.raw.replace(/\s+/g,' '):'уточнить'};
  if(r.rental)return {text:'Аренда не уточнена'};
  if(r.tinyBike)return {text:'Цена требует уточнения'};
  return {text:'Цена не указана'};
}

const verbs=/^(?:продаю|продам|продаётся|продается|продаются|отдам|отдаю)\s+/i;
const num='\\$?\\s*\\d[\\d\\s.,]*';
const unit='(?:млн|млрд|тыс|тр|tr|к|k|m|₫|đ|vnd|донг\\S*|\\$|usd|долл\\S*)';
const per='(?:\\s*\\/\\s*(?:мес\\S*|день|сутки))?';
// A number is a price only with a unit or after a price word, so "2019" stays.
const priceTail=new RegExp('[\\s,.;:—-]*(?:(?:цена|стоимость|за|прошу)\\s*[:—-]?\\s*'+num+'\\s*'+unit+'?|'+num+'\\s*'+unit+')'+per+'\\.?$','i');
const remark=/[\s,.;—-]*\(?(?:торг|без торга|срочно|или обмен|обмен)[^()]*\)?\.?$/i;
const area=/[\s,.;—-]*(?:север|центр|юг)\.?$/i;

// "Продам Honda Vision 110cc 2019, цена 15 млн, Север" -> "Honda Vision 110cc 2019".
export function cleanTitle(title){
  let s=String(title||'').trim().replace(verbs,'');
  for(let i=0;i<4;i++){
    const next=s.replace(remark,'').replace(area,'').replace(priceTail,'').replace(/[\s,.;:—-]+$/,'');
    if(next===s||next.length<3)break;
    s=next;
  }
  s=s.replace(/[\s,;:—-]+$/,'');
  // Capitalise plain words only: keep brand spellings such as iPhone.
  return !s?String(title||''):/^[а-яё]+(?:\s|$)/.test(s)?s[0].toLocaleUpperCase('ru')+s.slice(1):s;
}

// "21 дек" this year, "21 дек 2025" otherwise.
export function shortDate(time,now=Date.now()){
  const d=new Date(time),same=d.getFullYear()===new Date(now).getFullYear();
  return d.toLocaleDateString('ru-RU',{day:'numeric',month:'short',...(same?{}:{year:'numeric'})}).replace('.','');
}

// "только что", "5 мин назад", "2 ч назад", then a date.
export function ago(time,now=Date.now()){
  const s=Math.max(0,Math.round((now-time)/1000));
  if(s<60)return 'только что';
  if(s<3600)return Math.floor(s/60)+' мин назад';
  if(s<86400)return Math.floor(s/3600)+' ч назад';
  return shortDate(time,now);
}
