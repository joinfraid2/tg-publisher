import {fallbackRates} from './rates.mjs';
import {bikeModels} from './listing-model.mjs';
import {engineSize} from './engine.mjs';
import {saleMark} from './insights.mjs';
export const types = {
  'Мотоаксессуары': /кофр|мотошлем|мотоперчат|мотокуртк|багажник|площадк[а-я]* givi|накладк[а-я]* на прибор|держател[а-я]* (?:для )?телефон[а-я]*[^\n]{0,35}(?:байк|мото|скутер)/i,
  'Дом и текстиль': /наволоч|наволок|подушк|одеял|постельн|простын|полотенц|штор[аыу]/i,
  'Мототранспорт': /motorbike|motorcycle|scooter|xe máy|байк|мотоцикл|мопед|скутер|yamaha|sirius|sirus|honda|kymco|suzuki|sym|wave|sym galaxy|сириус|\d{2,3}\s*(?:cc|сс|кубов)(?![а-яa-z])|\b(?:nvx|aerox|vario|pcx|roma se|lexi)\b/i,
  'Посуда': /кастрюл|сковород|посуд|тарелк|кружк|сотейник/i,
  'Бытовая техника': /чайник|вентилятор|холодильник|блендер|утюг|стирал|пылесос|мультиварк/i,
  'Мебель': /стол|стул|стуль|шкаф|диван|кроват|кресл/i,
  'Электроника': /nintendo|switch oled|playstation|xbox|ipad|apple ipad|камер[а-яё]+|телефон|ноутбук|айфон|iphone|samsung|наушник|монитор|планшет/i,
  'Спорт': /силов[а-яё]+\s+комплекс|турник|брусья|велосипед|ракетк|гантел|бадминтон|бегов[а-яё]+[\s-]+дорожк|тренаж[её]р|тредмил|treadmill|walking[ -]?pad|велостанок|эллипсоид|степпер/i,
  'Жильё': /квартир|студи[яию]|апартамент|вилл[аыу]|жиль[еёяю]|комнат[ауые]|кондоминиум|кондо(?![а-я])|(?:^|[^а-я])дом(?:а|ик)?(?![а-я])/i
};
// Prefer the first named item over amenities, contact details and pickup locations.
function category(line) {
  if(/^[^a-zа-яё]{0,20}(?:[а-яё-]+\s+){0,3}(?:лекция|мастер-класс)(?![а-яё])/iu.test(line.trim()))return 'Прочее';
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
    // Slang: "8 лямов" is eight million. Latin "m" is a million only after a price cue,
    // because "2m" or "2м" in a description is usually a length.
    .replace(/(\d)[ \t]*(?:лям(?:а|ов|ы)?|lyam)(?!\p{L})/gu,'$1млн')
    .replace(/((?<![a-zа-яё])(?:цена|за|💰)[ \t]*[:—-]?[ \t]*\d{1,3}(?:[.,]\d{1,2})?)[ \t]*m(?![a-zа-яё\d])/gu,'$1млн')
    .replace(/(\d)[ \t]*(?:млн\.?|миллион(?:а|ов)?|tr|triệu)[ \t]*(\d{3})(?=[ \t]*(?:$|[;!,\n]|торг|донг|внд|vn[dđ]|₫|đ|в месяц|\/мес))/gu,(_,a,b)=>a+b+'000₫')
    .replace(/(\d)[ \t]*tr(\d{1,3})(?!\d)/gu,(_,whole,part)=>whole+part.padEnd(6,'0')+'₫')
    .replace(/🍋(?:\u200d🟩)?\ufe0f?[ \t]*(\d+(?:[.,]\d{1,3})?)(?=[ \t]*(?:vnd|vnđ|внд|донг|₫|đ|$|[,!\n]))/gu,'$1млн')
    .replace(/(?<![\d.,])(\d{4,6})[.,](\d{3})(?=[ \t]*(?:vnd|vnđ|внд|донг|₫|đ|vn(?!\p{L})))/gu,'$1$2')
    .replace(/(\d)[ \t]*[mм](?=[ \t]*(?:vnd|vnđ|внд|донг|₫|đ))/gu,'$1млн')
    .replace(/(\d)[ \t]*т\.?(?=[ \t]*(?:внд|донг|vnd|₫|$|[;!\n]|торг))/gu,'$1 тыс')
    .replace(/(\d)[ \t]*(?:млрд|миллиард(?:а|ов)?|tỷ|tỉ)\.?(?!\p{L})/gu,'$1млрд')
    .replace(/(\d)[ \t]*(?:mln|мил(?:л?ион(?:а|ов|ы)?|л?он(?:а|ов|ы)?|л)?|🍋\uFE0F?)\.?(?=(?:vnd|vnđ|внд|донг|đồng|dong|đ|₫)|[^\p{L}]|$)/gu,'$1млн')
    .replace(/(\d{3})[ \t]*(?:dongs?|д\.|d)(?!\p{L})/gu,'$1₫')
    .replace(/(?<=\d[ \t]{0,8})(миллион(?:а|ов|ы)?|млн|trieu|triệu|tr|тысяч(?:а|и|у)?|тыс|nghìn|ngàn|nghin|ngan|[кk])\.?(?=(?:vnd|vnđ|внд|донг|đồng|dong|đ|₫)|[^\p{L}]|$)/gu,
      (_,unit)=>/^(м|tr)/.test(unit)?'млн':'тыс')
    .replace(/(?<=(?:\d|млн|млрд|тыс)[ \t]{0,8})(?:vnd|vnđ|vn|внд|(?:вьетнамских )?донг(?:а|и|ов|ах|ами)?|đồng|dong|đ|₫)(?!\p{L})/gu,'₫')
    .replace(/(\d{3})[ \t]+д\.?(?=\s|$)/gu,'$1₫')
    .replace(/(\d+(?:[.,]\d+)?)[ \t]+(?:и|или)[ \t]+(\d+(?:[.,]\d+)?)[ \t]*(млн|тыс)(?!\p{L})/gu,'$1 $3 и $2 $3')
    .replace(/(\d+)[ \t]*млн[ \t]+(\d{1,3})[ \t]*тыс(?:[ \t]*₫)?/gu,(_,a,b)=>String(Number(a)*1000000+Number(b)*1000)+'₫');
}
export const pricePattern=/(?<![\d.,+])((?:\d{1,3}(?:[ .,]\d{3}){1,3}|\d+(?:[.,]\d{1,2})?))[ \t]*(млрд|млн|тыс|₫)(?:[ \t]*₫)?(?!\p{L})/gu;
const foreign=/[$€₽£]|(?:usdt?|eur|руб(?:л[а-я]+)?|доллар[а-я]*|евро)(?!\p{L})/u;
const nonPrice=/(?:пробег(?:\s+(?:на\s+приборке|по\s+приборке|на\s+одометре|родной|реальный|общий|всего|около|примерно)){0,3}|одометр(?:\s+показывает)?|пробежал|проехал|километраж|купил[аи]? за|покупал[аи]? за|покупка за|старая цена|изначально|было|вместо|скидка(?: на)?|экономия|доставка|доставк[ау] за|скину|торг на|новый стоит)\s*[:—-]?\s*$/u;
const referencePrice=/(?:куплен[ао]?|купил[аи]?|купили|приобрета[а-яё]+|приобрет[её]н[ао]?|покупал[аи]?)(?![а-яё])[^!?,;\n]{0,65}\sза\s*[:—-]?\s*$/iu;
const storePrice=/(?:в\s+магазин[а-яё]*|нов[а-яё]+\s+(?:версия|модель|аналог))[^!?,;\n]{0,80}(?:стоит|стоимость|цена)\s*[:—-]?\s*(?:\d+(?:[.,]\d+)?\s*[-–—]\s*)?$/iu;
const rentalQuote=/(?:аренд[а-яё]*|прокат|сдам|сдаю)\s*(?:за\s+)?[:—-]?\s*$/iu;
const productSpec=/(?:\d+\s*[×хx*\/]\s*|(?:модель|iphone|айфон|galaxy|ipad|redmi|samsung|playstation|gopro|xiaomi|nvx|nouvo|wave|vario|lexi|sirius|sirus|lead|airblade|vision|pcx|aerox|click|grande|janus)\s*(?:vt|[a-z])?\s*)\d{1,4}\s*[-–—]?\s*$/u;
function amounts(text) {
  const s=priceText(text);
  const nums=new Set();
  let ambiguous=false;
  const lines=s.split(/[\n;]+/);
  const selling=/^(?:[^a-zа-яё]*)(?:прода[мюеё]|продаж)/iu.test(s)||/\b(?:sale|selling)\b/i.test(s);
  for(const [index,line] of lines.entries()){
    const previous=lines[index-1]||'';
    if(/^(?:\s*\d)/u.test(line)&&nonPrice.test(previous))continue;
    for(const m of line.matchAll(pricePattern)){
      const before=line.slice(0,m.index),after=line.slice(m.index+m[0].length);
      if(nonPrice.test(before)||referencePrice.test(before)||storePrice.test(before)||(selling&&rentalQuote.test(before))||/^\s*(?:км|km|часов|метров|подписчиков|просмотров|человек|mah|мач)(?!\p{L})/u.test(after))continue;
      if(foreign.test(line)&&!m[0].endsWith('₫')){ambiguous=true;continue}
      if(m[2]==='тыс'&&/^[248]$/.test(m[1])&&/телевизор|телек|монитор|экран|камер[а-яё]*|разрешен|видео|проектор|cmos|стриминг|записи|съемк|съёмк/u.test(line)&&!/цена\s*[:—-]?\s*$/u.test(before))continue;
      // A model number followed by a dash is common, e.g. NVX 155 — 23 млн.
      const left=before.match(/(\d+(?:[.,]\d+)?)\s*(млрд|млн|тыс|₫)?\s*[-–—/]\s*$/u);
      if(left&&!productSpec.test(before)&&!foreign.test(before)){ambiguous=true;continue}
      if(/^\s*[-–—/]\s*\d/u.test(after)&&!foreign.test(after)){ambiguous=true;continue}
      const scale=m[2]==='млрд'?1e9:m[2]==='млн'?1e6:m[2]==='тыс'?1e3:1;
      const grouped=/^\d{1,3}([ .,])\d{3}(?:\1\d{3})*$/u.test(m[1]);
      if(!grouped&&!/^\d+(?:[.,]\d{1,2})?$/u.test(m[1]))continue;
      if(scale>=1e6&&/^\d{1,3}[.,]\d{3}$/u.test(m[1])){
        const decimal=Math.round(Number(m[1].replace(',','.'))*scale);
        if(decimal>0)nums.add(decimal);
        continue;
      }
      const n=Number(grouped?m[1].replace(/[ .,]/g,''):m[1].replace(',','.'));
      if(n>0&&n*scale<1e13)nums.add(Math.round(n*scale));
    }
    // Bare VND amounts need an item, sale context or an explicit label.
    // Allow common trailing remarks such as "(торг)", "или обмен" or "срочно" after the amount.
    const raw=line.trim().match(/(?<![\p{L}\d.,+])([1-9]\d{0,2}([., ])\d{3}(?:\2\d{3})?|[1-9]\d{4,7})(?:[ \t]*[,!.]?[ \t]*\(?[ \t]*(?:торг(?:[ \t]+(?:уместен|возможен|есть))?|без торга|(?:или[ \t]+)?обмен(?:[ \t]+возможен)?|срочно|за штуку|\/мес(?:яц)?|в месяц|за месяц)[ \t]*\)?)*[.!]?$/u);
    if(!raw||foreign.test(line))continue;
    const prefix=line.trim().slice(0,raw.index).trimEnd();
    const value=Number(raw[1].replace(/[ .,]/g,''));
    if(!raw[2]&&value<100000&&category(s)==='Мототранспорт')continue;
    if(!prefix&&/(?:номер|телефон|тел\.|связь|zalo|whatsapp)\s*:?\s*$/u.test(previous))continue;
    const label=/(?:цена|стоимость|отдам за|продам за|цена продажи|аренда|депозит|залог|💰)\s*[:—-]?$/u.test(prefix);
    if(productSpec.test(prefix)&&value<1e8){nums.add(value);continue}
    if(!label&&/(?:\+\d[\d ()-]*|(?:ватсап|zalo|whatsapp|контакт|номер)\D*[\d ()-]*)$/u.test(prefix))continue;
    if(nonPrice.test(prefix)||referencePrice.test(prefix)||storePrice.test(prefix)||(selling&&rentalQuote.test(prefix))||/(?:пробег|одометр|номер|связь|whatsapp|zalo|тел\.|контакт|ватсап|телефон\s*:|\+|\d[.,]|\d\s*[-–—/])\s*[:—-]?\s*$/u.test(prefix))continue;
    if(!label&&(/(?:\+?84|\d{2,})[ .-]$/.test(line.trim().slice(0,raw.index))||/\b0\d{1,3}[ .-]/.test(prefix)||value>=1e8))continue;
    const standalone=!prefix&&((raw[2]&&value>=1e6)||sale.test(s)||rent.test(s)||category(s)!=='Прочее');
    if(label||standalone||sale.test(prefix)||rent.test(prefix)||category(prefix)!=='Прочее')nums.add(value);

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
const dailyRate=/(?:\/\s*(?:день|сутки|сут\.?|day)|(?:за|в)\s+(?:день|сутки)|посуточно)/i;
const rent=/аренд|сдам|сдаю|сда[её]тся|сда[её]м|прокат|освобожда[её]тся|освободится|посуточно/i;
const sale=/прода[мюеё]|продаж|распрода/i;
const free=/даром|бесплатно|за спасибо/i;
function classify(text){
  const s=text.replace(/^[^a-zа-яё]+/i,'');
  const categoryName=category(s);
  const pass=transfer.test(s)&&(!/замен[ау]/i.test(s)||types['Жильё'].test(s)||/аренд|контракт|договор|переуступ/i.test(s));
  const cat=pass&&categoryName==='Прочее'&&(/контракт|аренд|договор/i.test(s)||types['Жильё'].test(s))&&!/байк|скутер|авто/i.test(s)?'Жильё':categoryName;
  const deal=pass?'Переуступка':wanted.test(s)?'Спрос':
    /^прода[мюеё]/i.test(s)?'Продажа':(rent.test(s)||dailyRate.test(s))?'Аренда':free.test(s)&&!price(s)?'Бесплатно':'Продажа';
  return {cat,deal};
}
function rentAmounts(text,pass){
  const sums={monthly:new Set(),deposit:new Set(),fee:new Set()};
  const chunks=priceText(text).replace(/(\d[\d .,]*\s*(?:млн|тыс|к|k|₫|vnd))[ \t]+за переуступку(?![ \t:—-]*\d)/gi,'за переуступку $1').split(/[;\n]+|,(?!\d)|(?=\s+(?:депозит|залог|deposit|аренда|за переуступку|переуступка\s*[:—-]|комиссия|электричество|вода|стоимость переуступки))/i);
  for(const raw of chunks){
    const part=raw.trim();
    const n=price(part);
    if(!n||/за час|в час|\/час|сутк|ночь|ночи|посуточ|в день|за день|\/\s*(?:день|дн|day|night|нед)|недел|электр|коммунал|вода|квт|интернет|парковк|комисси/i.test(part))continue;
    const field=/депозит|залог|deposit/i.test(part)?'deposit':
      /за переуступку|(?:цена|плата|стоимость) переуступки|переуступка\s*[:—-]|за передачу/i.test(part)&&!/месяц|\/мес/i.test(part)?'fee':
      /месяц|\/\s*мес|ежемесяч|month|tháng|аренда\s*[:—-]?\s*\d/i.test(part)||!pass?'monthly':null;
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
// Local sellers omit "million" in prices such as "прошу за него 9.5"
// and sometimes type "12.5 внд". Keep these estimates out of confirmed sums.
function decimalBikeHint(text,cat,deal,confirmed){
  if(cat!=='Мототранспорт'||deal!=='Продажа'||!sale.test(text)||rent.test(text)||free.test(text))return null;
  if(/на\s+(?:запчасти|разбор|детали)|(?:не\s+на\s+ходу|не\s+заводится)|рассроч|первоначальн|залог|взнос/i.test(text))return null;
  // Do not reinterpret an ad that already contains a credible quoted price.
  if(confirmed==null||confirmed.some(n=>n>=100))return null;
  const values=[];
  for(const line of text.trim().split(/[\n;]+/)){
    const clean=line.trim();
    const matchLine=clean.replace(/^(?:[^a-zа-яё]*)(?:прода[мюеё])[^\n]*?[,;]\s*(?=за\s+\d)/iu,'');
    const m=matchLine.match(/^(?:(?:💰|(?:цена|ценник|стоимость|прошу\s+за\s+(?:него|неё|нее)|за|отдам\s+за|продам\s+за))\s*[:.—-]?\s*)?([1-9]\d{0,2}[.,]\d{1,2})\s*(внд|vn[dđ]?|донг(?:а|ов)?|₫)?(?=\s*(?:$|[!,.;]|торг(?!\p{L})|(?:лучше\s+рублями)))/iu);
    if(!m)continue;
    const tail=matchLine.slice(m[0].length);
    if((!m[2]&&foreign.test(tail.toLowerCase().replace(/(?:лучше|можно)\s+рублями/gu,'')))||/^[\s,.;]*\d/u.test(tail))continue;
    // Require price wording, an explicit local currency, or a bargaining cue.
    if(!m[2]&&!/цена|ценник|стоимость|прошу|отдам|продам|💰|^за\s/iu.test(m[0])&&!/торг/iu.test(tail))continue;
    if(/^[\s,.;]*(?:км|cc|сс|куб|л\b|час|год|кг|мм|см|вольт|usd|usdt|eur|руб|доллар|[$€₽£])/iu.test(tail))continue;
    const n=Number(m[1].replace(',','.'));
    if(n>=2&&n<=300)values.push({raw:m[1],value:Math.round(n*1e6)});
  }
  return values.length===1?values[0]:null;
}
// A few local sellers state prices in thousands but still write "VND".
// Only interpret strong price cues for substantial goods or event tickets.
function smallQuotedHint(text,cat,deal,cost){
  if(deal!=='Продажа'||!cost)return null;
  const s=text.normalize('NFC').toLowerCase();
  const currency='(?:vnd|vnđ|внд|донг(?:а|ов)?|₫|đ)';
  const bike=cat==='Мототранспорт'&&sale.test(s)&&!/(?:на\s+(?:запчасти|разбор)|рассроч|залог|взнос)/u.test(s)&&cost>=2000&&cost<=100000;
  const substantial=cat==='Спорт'&&/силов[а-яё]+\s+комплекс|турник|брусья|тренаж[её]р/u.test(s)||cat==='Прочее'&&/лекци[яию]|мастер-класс/u.test(s);
  if(!bike&&!(substantial&&cost>=100&&cost<=999))return null;
  const pattern=new RegExp('(?:цена|ценник|стоимость|💰)\\s*[:. —-]?\\s*([1-9]\\d{0,2}(?:[ .]\\d{3})?|[1-9]\\d{3,5})\\s*'+currency+'(?!\\p{L})','gu');
  const matches=[...s.matchAll(pattern)].filter(m=>Number(m[1].replace(/[ .]/g,''))===cost);
  if(matches.length!==1)return null;
  return {raw:matches[0][1],value:cost*1000,localThousands:true};
}
// Prices quoted only in US dollars. The VND value is a display-only estimate
// at the bundled reference rate and never enters filters or statistics.
const usdPattern=/(?:\$[ \t]*(\d{1,3}(?:[ ,]\d{3})+|\d{1,7}(?:[.,]\d{1,2})?)|(?<![\d.,])(\d{1,3}(?:[ ,]\d{3})+|\d{1,7}(?:[.,]\d{1,2})?)[ \t]*(?:\$|usdt?|долл(?:ар(?:а|ов)?)?\.?|бакс(?:а|ов)?))(?![\p{L}\d])/gu;
export function usdAmount(text){
  const s=text.normalize('NFC').toLowerCase();
  if(/€|₽|руб|евро|eur(?!\p{L})/u.test(s))return null;
  const values=new Set();
  for(const m of s.matchAll(usdPattern)){
    const before=s.slice(0,m.index);
    if(nonPrice.test(before)||referencePrice.test(before)||storePrice.test(before)||/(?:депозит|залог|deposit)[^\n]{0,12}$/u.test(before))continue;
    const v=m[1]||m[2];
    const n=Number(/^\d{1,3}(?:[ ,]\d{3})+$/.test(v)?v.replace(/[ ,]/g,''):v.replace(',','.'));
    if(n>=5&&n<=1000000)values.add(n);
  }
  return values.size===1?[...values][0]:null;
}
function usdHint(text,cat,deal){
  const usd=usdAmount(text);
  // "9.5 usd" for a scooter is a typo for 9.5 million dong, not a dollar price.
  if(!usd||(cat==='Мототранспорт'&&deal==='Продажа'&&usd<100))return null;
  const m=text.match(/\$\s*[\d ,.]+|[\d ,.]*\d\s*(?:\$|usdt?|долл\S*|бакс\S*)/iu);
  return {raw:(m?.[0]||usd+'$').trim(),value:Math.round(usd*fallbackRates.rubPerUsd/fallbackRates.rubPerVnd/1000)*1000,usd};
}
export function adjusted(item,fix={}){
  const cat=fix.cat||item.autoCat,deal=fix.deal||item.autoDeal;
  const housing=cat==='Жильё';
  const subtype=housing?Object.keys(subtypes).find(k=>subtypes[k].test(item.line))||'Другое':'';
  const rental=deal==='Переуступка'||(housing&&deal==='Аренда');
  const parts=rental?rentAmounts(item.line,deal==='Переуступка'):{monthly:null,deposit:null,fee:null};
  const daily=deal==='Аренда'&&!housing&&dailyRate.test(item.line);
  let cost=deal==='Бесплатно'?0:rental?parts.monthly:price(item.line);
  const tinyBike=cat==='Мототранспорт'&&deal==='Продажа'&&cost>0&&cost<100;
  if(tinyBike)cost=null;
  const prices=!tinyBike&&!cost&&(deal==='Продажа'||daily)&&!rental?(amounts(item.line)||[]):[];
  let hint=cost==null&&!prices.length?(decimalBikeHint(item.line,cat,deal,amounts(item.line))||bikeHint(item.line,cat,deal)):null;
  // A four-digit shorthand with a million suffix is ambiguous for a scooter.
  // Reuse the same safeguards as shorthand without a unit, never feed it to stats.
  if(cat==='Мототранспорт'&&deal==='Продажа'&&cost>=1e9){
    const normalized=priceText(item.line);
    const typo=normalized.match(/(?<![\d.,])(\d{4,5})[ \t]*млн(?:[ \t]*₫)?(?!\p{L})/u);
    if(typo&&Number(typo[1])*1e6===cost){
      hint=bikeHint(normalized.replace(typo[0],'цена '+typo[1]),cat,deal);
      if(hint){hint.raw=typo[0];cost=null}
    }
  }
  const shorthand=smallQuotedHint(item.line,cat,deal,cost);
  if(shorthand){hint=shorthand;cost=null}
  if(cost==null&&!prices.length&&!hint&&deal!=='Бесплатно')hint=usdHint(item.line,cat,deal);
  const monthlyRate=deal==='Аренда'&&!housing&&!daily&&/месяц|\/\s*мес|в\s+мес|month|tháng/i.test(item.line);
  const cc=cat==='Мототранспорт'?engineSize(item.line):null;
  return {...item,cat,deal,subtype,rental,daily,monthlyRate,cost,prices,hint,tinyBike,cc,...parts,edited:cat!==item.autoCat||deal!==item.autoDeal};
}
function splitBikes(lines){
  const blocks=[];
  let start=-1,model='';
  for(let i=0;i<lines.length;i++){
    const models=bikeModels(lines[i]);
    if(models.length!==1)continue;
    if(models[0]===model)continue;
    if(start>=0)blocks.push(lines.slice(start,i).join('\n'));
    start=i;model=models[0];
  }
  if(start>=0)blocks.push(lines.slice(start).join('\n'));
  if(blocks.length<2||blocks.some(b=>!price(b)))return [];
  // A model mentioned in passing should not create an invented product.
  if(new Set(blocks.map(b=>bikeModels(b)[0])).size!==blocks.length)return [];
  return blocks;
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
  let products=[];
  if(main.cat==='Мототранспорт'){
    products=splitBikes(lines);
    if(!products.length){
      const mixed=separate(lines);
      if(new Set(mixed.map(category)).size>1)products=mixed;
    }
  }else if(main.cat!=='Жильё'&&main.deal!=='Переуступка')products=separate(lines);
  const split=products.length>1;
  return (split?products:[s]).flatMap((line,index)=>{
    const classified=split?classify(line):main;
    const {cat}=classified,deal=split&&main.deal==='Аренда'?'Аренда':classified.deal;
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
