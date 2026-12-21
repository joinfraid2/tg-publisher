import snapshot from './rates.json' with {type:'json'};
export const fallbackRates=snapshot;
export function validRates(r){
  if(!r||!/^\d{4}-\d{2}-\d{2}$/.test(r.date)||!Number.isFinite(Date.parse(r.date))||new Date(r.date).toISOString().slice(0,10)!==r.date)return false;
  return Number.isFinite(r.rubPerVnd)&&r.rubPerVnd>0&&r.rubPerVnd<1&&
    Number.isFinite(r.rubPerUsd)&&r.rubPerUsd>=1&&r.rubPerUsd<=10000;
}
// The CBR daily XML contains ASCII currency codes, decimal digits and dates.
// Do not interpret any other parts of the XML or forward them to clients.
export function parseRates(xml){
  const date=xml.match(/<ValCurs\b[^>]*\bDate="(\d{2})\.(\d{2})\.(\d{4})"/i);
  if(!date)throw Error('Missing quote date');
  const rates={date:date[3]+'-'+date[2]+'-'+date[1]};
  for(const block of xml.matchAll(/<Valute\b[^>]*>([\s\S]*?)<\/Valute>/gi)){
    const code=block[1].match(/<CharCode>(VND|USD)<\/CharCode>/i)?.[1];
    if(!code)continue;
    const count=Number(block[1].match(/<Nominal>\s*(\d+)\s*<\/Nominal>/i)?.[1]);
    const value=Number(block[1].match(/<Value>\s*(\d+(?:[.,]\d+)?)\s*<\/Value>/i)?.[1].replace(',','.'));
    rates[code==='USD'?'rubPerUsd':'rubPerVnd']=value/count;
  }
  if(!validRates(rates))throw Error('Invalid rates');
  return rates;
}
export function convertVnd(vnd,rates=fallbackRates){
  if(!Number.isFinite(vnd)||vnd<=0||!validRates(rates))return null;
  const rub=vnd*rates.rubPerVnd;
  return {rub,usd:rub/rates.rubPerUsd};
}
export function quoteAmounts(rows){
  const result=new Map();
  for(const r of rows){
    const unit=r.daily?' / день':r.rental||r.monthlyRate?' / мес.':'';
    if(r.manualPrice===null||r.deal==='Бесплатно'||r.tinyBike)continue;
    const prices=r.prices?.length>1?[...r.prices]:r.hint&&(!r.rental||r.hint.usd)?[r.hint.value]:r.cost>0?[r.cost]:[];
    if(r.hint&&!r.hint.usd&&!r.hint.localThousands&&!r.rental&&prices.length===1&&r.hint.value>=20000000&&r.hint.raw?.endsWith('00'))
      prices.unshift(r.hint.value/10);
    for(const n of prices){
      if(!(Number.isFinite(n)&&n>0))continue;
      const key=n+unit;
      if(!result.has(key)||result.get(key).estimated)result.set(key,{vnd:n,unit,estimated:!!r.hint});
    }
  }
  return [...result.values()];
}
