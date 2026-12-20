import {engineSize} from './engine.mjs';
import {saleMark} from './insights.mjs';
export const types = {
  'Мотоаксессуары': /кофр|мотошлем|мотоперчат|мотокуртк|багажник|площадк[а-я]* givi|накладк[а-я]* на прибор|держател[а-я]* (?:для )?телефон[а-я]*[^\n]{0,35}(?:байк|мото|скутер)/i,
  'Дом и текстиль': /наволоч|наволок|подушк|одеял|постельн|простын|полотенц|штор[аыу]/i,
  'Мототранспорт': /motorbike|motorcycle|scooter|xe máy|байк|мотоцикл|мопед|скутер|yamaha|sirius|honda|suzuki|wave|sym galaxy|сириус|\d{2,3}\s*(?:cc|сс|кубов)(?![а-яa-z])|\b(?:nvx|aerox|vario|pcx|roma se|lexi)\b/i,
  'Посуда': /кастрюл|сковород|посуд|тарелк|кружк|сотейник/i,
  'Бытовая техника': /чайник|вентилятор|холодильник|блендер|утюг|стирал|пылесос|мультиварк/i,
  'Мебель': /стол|стул|стуль|шкаф|диван|кроват|кресл/i,
  'Электроника': /nintendo|switch oled|playstation|xbox|телефон|ноутбук|айфон|iphone|samsung|наушник|монитор|планшет/i,
  'Спорт': /велосипед|ракетк|гантел|бадминтон|бегов[а-яё]+[\s-]+дорожк|тренаж[её]р|тредмил|treadmill|walking[ -]?pad|велостанок|эллипсоид|степпер/i,
  'Жильё': /квартир|студи[яию]|апартамент|вилл[аыу]|жиль[еёяю]|комнат[ауые]|кондоминиум|кондо(?![а-я])|(?:^|[^а-я])дом(?:а|ик)?(?![а-я])/i
};
// Prefer the first named item over amenities, contact details and pickup locations.
function category(line) {
  const text=line.replace(/(?:самовывоз|забрать|забирать|доставка)[^\n.!?]*/gi,' ')
    .replace(/(?:^|\s)(?:для|из|в|по)\s+(?:квартир[а-я]*|студи[иью]|апартамент[а-я]*|вилл[а-я]*|дома?|комнат[а-я]*)(?![а-я])/gi,' ')
    .replace(/телефон\s*(?::|для связи|\+?\d{5,})/gi,' ');
  let best='Прочее', first=Infinity;
  for(const [name,pattern] of Object.entries(types)){
    const pos=text.search(pattern);
    if(pos>=0 && pos<first){ best=name; first=pos; }
  }
  return best;
}
// Normalize currency spellings before pricing, rent classification and deduplication.
export function priceText(text){
  return text.normalize('NFC').toLowerCase().replace(/[\u00a0\u202f\u2009]/g,' ')
    .replace(/(\d)[ \t]*млн\.?[ \t]+(\d{3})(?=[ \t]*(?:$|[;!\n]|торг))/gu,(_,a,b)=>a+b+'000₫')
    .replace(/(\d)[ \t]*tr(\d{1,3})(?!\d)/gu,(_,whole,part)=>whole+part.padEnd(6,'0')+'₫')
    .replace(/(\d)[ \t]*т\.?[ \t]*(?=внд|донг|vnd|₫)/gu,'$1 тыс')
    .replace(/(?<=\d[ \t]{0,8})(миллион(?:а|ов|ы)?|млн|trieu|triệu|tr|тысяч(?:а|и|у)?|тыс|nghìn|ngàn|nghin|ngan|[кk])\.?(?=(?:vnd|vnđ|внд|донг|đồng|dong|đ|₫)|[^\p{L}]|$)/gu,
      (_,unit)=>/^(м|tr)/.test(unit)?'млн':'тыс')
    .replace(/(?<=(?:\d|млн|тыс)[ \t]{0,8})(?:vnd|vnđ|внд|донг(?:а|и|ов|ах|ами)?|đồng|dong|đ|₫)(?!\p{L})/gu,'₫')
    .replace(/(\d{3})[ \t]+д\.?(?=\s|$)/gu,'$1₫')
    .replace(/(\d+(?:[.,]\d+)?)[ \t]+(?:и|или)[ \t]+(\d+(?:[.,]\d+)?)[ \t]*(млн|тыс)(?!\p{L})/gu,'$1 $3 и $2 $3')
    .replace(/(\d+)[ \t]*млн[ \t]+(\d{1,3})[ \t]*тыс(?:[ \t]*₫)?/gu,(_,a,b)=>String(Number(a)*1000000+Number(b)*1000)+'₫');
}
export const pricePattern=/(?<![\d.,+])((?:\d{1,3}(?:[ .,]\d{3}){1,3}|\d+(?:[.,]\d{1,2})?))[ \t]*(млн|тыс|₫)(?:[ \t]*₫)?(?!\p{L})/gu;
const foreign=/[$€₽£]|(?:usd|eur|руб(?:л[а-я]+)?|доллар[а-я]*|евро)(?!\p{L})/u;
const nonPrice=/(?:пробег|одометр|пробежал|проехал|километраж|купил[аи]? за|покупал[аи]? за|старая цена|было|вместо|скидка|экономия|доставка)\s*[:—-]?\s*$/u;
function amounts(text) {
  const s=priceText(text);
  const nums=new Set();
  let ambiguous=false;
  for(const line of s.split(/[\n;]+/)){
    for(const m of line.matchAll(pricePattern)){
      const before=line.slice(0,m.index),after=line.slice(m.index+m[0].length);
      if(nonPrice.test(before)||/^\s*(?:км|km|часов|метров|подписчиков|просмотров|человек|mah|мач)(?!\p{L})/u.test(after))continue;
      if(foreign.test(line)&&!m[0].endsWith('₫')){ambiguous=true;continue}
      if(m[2]==='тыс'&&/^[248]$/.test(m[1])&&/телевизор|телек|монитор|экран|камера|разрешение|видео|проектор/u.test(line)&&!/цена\s*[:—-]?\s*$/u.test(before))continue;
      // A model number followed by a dash is common, e.g. NVX 155 — 23 млн.
      const left=before.match(/(\d+(?:[.,]\d+)?)\s*(млн|тыс|₫)?\s*[-–—/]\s*$/u);
      if(left&&!foreign.test(before)&&!/(?:nvx|nouvo|wave|vario|lexi|iphone|айфон|galaxy|sirius|pcx|aerox)\s*$/u.test(before.slice(0,left.index))){ambiguous=true;continue}
      if(/^\s*[-–—/]\s*\d/u.test(after)&&!foreign.test(after)){ambiguous=true;continue}
      const scale=m[2]==='млн'?1e6:m[2]==='тыс'?1e3:1;
      const grouped=/^\d{1,3}([ .,])\d{3}(?:\1\d{3})*$/u.test(m[1]);
      if(!grouped&&!/^\d+(?:[.,]\d{1,2})?$/u.test(m[1]))continue;
      const n=Number(grouped?m[1].replace(/[ .,]/g,''):m[1].replace(',','.'));
      if(n>0&&n*scale<1e13)nums.add(Math.round(n*scale));
    }
    const bare=line.trim().match(/^(?:💰\s*)?(?:(?:цена|стоимость)\s*[:—-]?\s*)?([1-9]\d{0,2}([., ])\d{3}\2\d{3})[.!]?$/u);
    const labeled=line.match(/(?:цена|стоимость|отдам за|цена продажи)\s*[:—-]?\s*([1-9]\d{5,7}|[1-9]\d{0,2}([., ])\d{3}(?:\2\d{3})?)(?:\s*торг)?[.!]?\s*$/u);
    const inline=line.match(/(?:продам|продаю|цена|отдам за|стоимость|сдам|за)\s+.*?(?<![\d.,+])([1-9]\d{0,2}([., ])\d{3}\2\d{3})(?:\s*торг)?[.!]?\s*$/u);
    const raw=bare||labeled||inline;
    if(raw&&!foreign.test(line)&&!/(?:старая цена|пробег|одометр|телефон|номер|связь|whatsapp|zalo|\+)/u.test(line))nums.add(Number(raw[1].replace(/[ .,]/g,'')));
  }
  return ambiguous?null:[...nums];
}
export function price(text){
  const nums=amounts(text);
  return nums?.length===1?nums[0]:null;
}
export const subtypes={
  'Квартиры':/квартир/i,'Студии':/студи[яию]/i,'Апартаменты':/апартамент/i,
  'Дома':/(?:^|[^а-я])дом(?:а|ик)?(?![а-я])/i,'Виллы':/вилл[аыу]/i,
  'Комнаты':/(?:^|[^а-я])комнат[ауые]/i,'Кондоминиумы':/кондо/i
};
const transfer=/переуступ|переда(?:ю|м|дим|ём|ем)\s+(?:договор|контракт|аренд)|(?:ищу|ищем|нужна)\s+(?:себе\s+)?замен[ау]/i;
const wanted=/^(?:куплю|ищу|ищем|купим|сниму|снимем|нужен|нужна|нужно|возьму в аренду)(?![а-я])/i;
const rent=/аренд|сдам|сдаю|сда[её]тся|сда[её]м|прокат|освобожда[её]тся|освободится|посуточно/i;
const sale=/прода[мюеё]|продаж|распрода/i;
const free=/даром|бесплатно|за спасибо/i;
function classify(text){
  const s=text.replace(/^[^a-zа-яё]+/i,'');
  const categoryName=category(s);
  const pass=transfer.test(s)&&(!/замен[ау]/i.test(s)||types['Жильё'].test(s)||/аренд|контракт|договор|переуступ/i.test(s));
  const cat=pass&&categoryName==='Прочее'&&(/контракт|аренд|договор/i.test(s)||types['Жильё'].test(s))&&!/байк|скутер|авто/i.test(s)?'Жильё':categoryName;
  const deal=pass?'Переуступка':wanted.test(s)?'Спрос':
    /^прода[мюеё]/i.test(s)?'Продажа':rent.test(s)?'Аренда':free.test(s)&&!price(s)?'Бесплатно':'Продажа';
  return {cat,deal};
}
function rentAmounts(text,pass){
  const sums={monthly:new Set(),deposit:new Set(),fee:new Set()};
  const chunks=priceText(text).replace(/(\d[\d .,]*\s*(?:млн|тыс|к|k|₫|vnd))[ \t]+за переуступку(?![ \t:—-]*\d)/gi,'за переуступку $1').split(/[;\n]+|,(?!\d)|(?=\s+(?:депозит|залог|аренда|за переуступку|переуступка\s*[:—-]|комиссия|электричество|вода|стоимость переуступки))/i);
  for(const raw of chunks){
    const part=raw.trim();
    const n=price(part);
    if(!n||/сутк|в день|за день|недел|электр|коммунал|вода|квт|интернет|парковк|комисси/i.test(part))continue;
    const field=/депозит|залог|deposit/i.test(part)?'deposit':
      /за переуступку|(?:цена|плата|стоимость) переуступки|переуступка\s*[:—-]|за передачу/i.test(part)&&!/месяц|\/мес/i.test(part)?'fee':
      /месяц|\/\s*мес|ежемесяч|month|аренда\s*[:—-]?\s*\d/i.test(part)||!pass?'monthly':null;
    if(field)sums[field].add(n);
  }
  return Object.fromEntries(Object.entries(sums).map(([k,v])=>[k,v.size===1?[...v][0]:null]));
}
// Guesses are display-only. Never mix them with quoted prices.
function bikeHint(text,cat,deal){
  if(cat!=='Мототранспорт'||deal!=='Продажа'||rent.test(text)||wanted.test(text)||free.test(text))return null;
  if(!/байк|скутер|мопед|мотоцикл|sirius|сириус|nvx|sym galaxy|honda wave|yamaha (?:mio|janus|lexi)/i.test(text))return null;
  if(/запчаст|разбор|на детали|слом|не на ходу|не завод|ремонт|залог|взнос|рассроч|за (?:день|сутки|месяц)|шлем|кофр|багажник|держател|колес|резин[ау]|аккумулятор|зеркал|амортизатор|глушител|карбюратор|вариатор|чехол|для (?:байка|скутера|мопеда|мотоцикла)|[$€₽₫đ£]|usd|eur|vnd|донг|доллар|рубл|бат[аов]*\s*$/i.test(text))return null;
  if(amounts(text)?.length!==0)return null;
  const candidates=[];
  const lines=text.trim().split(/\n|;/);
  for(const [i,line] of lines.entries()){
    const m=line.trim().match(/(?:^|\s)(?:(цена|стоимость|отдам за|продам за)\s*[:—-]?\s*|^💰?\s*)([1-9]\d{2,4})[.!]?$/iu);
    if(!m)continue;
    const n=Number(m[2]);
    if(!m[1]&&(i!==lines.length-1||/(?:пробег|год|номер|телефон|одометр|кубатура|км)\s*[:—-]?\s*$/i.test(lines[i-1]||'')))continue;
    if((n>=1900&&n<=2099)||(!m[1]&&n<=300)||n%10!==0)continue;
    const value=n*(n<1000?10000:1000);
    if(value>=2000000)candidates.push({raw:m[2],value});
  }
  return candidates.length===1?candidates[0]:null;
}
export function adjusted(item,fix={}){
  const cat=fix.cat||item.autoCat,deal=fix.deal||item.autoDeal;
  const housing=cat==='Жильё';
  const subtype=housing?Object.keys(subtypes).find(k=>subtypes[k].test(item.line))||'Другое':'';
  const rental=deal==='Переуступка'||(housing&&deal==='Аренда');
  const parts=rental?rentAmounts(item.line,deal==='Переуступка'):{monthly:null,deposit:null,fee:null};
  let cost=deal==='Бесплатно'?0:rental?parts.monthly:price(item.line);
  const tinyBike=cat==='Мототранспорт'&&deal==='Продажа'&&cost>0&&cost<100;
  if(tinyBike)cost=null;
  const prices=!tinyBike&&!cost&&deal==='Продажа'&&!rental?(amounts(item.line)||[]):[];
  const hint=cost==null&&!prices.length?bikeHint(item.line,cat,deal):null;
  const cc=cat==='Мототранспорт'?engineSize(item.line):null;
  return {...item,cat,deal,subtype,rental,cost,prices,hint,tinyBike,cc,...parts,edited:cat!==item.autoCat||deal!==item.autoDeal};
}
function separate(lines){
  const result=[];
  let start=0;
  for(let i=0;i<lines.length;i++){
    if(!price(lines[i]))continue;
    const block=lines.slice(start,i+1);
    const named=block.findIndex(l=>category(l)!=='Прочее'&&!/^(?:[^а-яa-z]*прода[мюёе]+\s+)?(?:байки|вещи|товары)\s*[:!]?$/i.test(l));
    if(named<0||/депозит|залог|комисси|покупал за|старая цена/i.test(lines[i]))return [];
    result.push(block.slice(named).join('\n'));
    start=i+1;
  }
  return result;
}
export function parse(post){
  const s=post.text.trim();
  if(!s)return [];
  const area=['Север','Центр','Юг'].find(a=>new RegExp('(?:^|[^а-я])'+a,'i').test(s))||'Район не указан';
  const main=classify(s);
  const lines=s.split(/[\n;]+/).map(x=>x.trim()).filter(Boolean);
  const products=main.cat!=='Жильё'&&main.deal!=='Переуступка'?separate(lines):[];
  const split=products.length>1;
  return (split?products:[s]).flatMap((line,index)=>{
    const {cat,deal}=split?classify(line):main;
    if(!price(line)&&!bikeHint(line,cat,deal)&&!(amounts(line)?.length>1)&&(split||(!sale.test(line)&&!rent.test(line)&&!free.test(line)&&!transfer.test(line)&&!(deal==='Спрос'&&cat!=='Прочее')&&!/отдам/i.test(line))))return [];
    if(deal==='Спрос'&&cat==='Прочее'&&!/куплю|сниму/i.test(line))return [];
    const title=line.split('\n')[0].replace(/^прода[мю]\s+/i,'').slice(0,110);
    const key=JSON.stringify([String(post.author||post.source),line.toLowerCase().replace(/\s+/g,' ').trim()]);
    return [adjusted({...post,title,line,closed:saleMark(line),autoCat:cat,autoDeal:deal,area,split,key,index})];
  });
}

export function stats(rows){
  const a=rows.filter(r=>!r.closed&&r.deal==='Продажа'&&r.cost>0).map(r=>r.cost).sort((x,y)=>x-y);
  const n=a.length;
  return {n,low:a[0],high:a[n-1],median:n?Math.round((a[(n-1)>>1]+a[n>>1])/2):null};
}
