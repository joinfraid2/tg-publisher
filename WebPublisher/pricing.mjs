export const types = {
  'Мототранспорт': /байк|мотоцикл|мопед|скутер|yamaha|sirius|honda|suzuki|wave|sym galaxy|сириус/i,
  'Посуда': /кастрюл|сковород|посуд|тарелк|кружк|сотейник/i,
  'Бытовая техника': /чайник|вентилятор|холодильник|блендер|утюг|стирал|пылесос|мультиварк/i,
  'Мебель': /стол|стул|стуль|шкаф|диван|кроват|кресл/i,
  'Электроника': /телефон|ноутбук|айфон|iphone|samsung|наушник|монитор|планшет/i,
  'Спорт': /велосипед|ракетк|гантел|бадминтон|бегов[а-яё]+[\s-]+дорожк|тренаж[её]р|тредмил|treadmill|walking[ -]?pad|велостанок|эллипсоид|степпер/i,
  'Жильё': /квартир|студи[яию]|апартамент|вилл[аыу]/i
};
// Prefer the first named item over amenities, contact details and pickup locations.
function category(line) {
  const text=line.replace(/(?:самовывоз|забрать|забирать|доставка)[^\n.!?]*/gi,' ')
    .replace(/(?:^|\s)(?:для|из|в|по)\s+(?:квартир[а-я]*|студи[иью]|апартамент[а-я]*|вилл[а-я]*)(?![а-я])/gi,' ')
    .replace(/телефон\s*(?::|для связи|\+?\d{5,})/gi,' ');
  let best='Прочее', first=Infinity;
  for(const [name,pattern] of Object.entries(types)){
    const pos=text.search(pattern);
    if(pos>=0 && pos<first){ best=name; first=pos; }
  }
  return best;
}
export function price(text) {
  const s=text.toLowerCase().replace(/[\u00a0\u202f]/g,' ');
  if (/\d\s*(?:к|k|млн|tr)?\s*[-–—]\s*\d|\$|₽|usd|рубл|\d\s*\/\s*\d/.test(s)) return null;
  const nums=new Set();
  for(const m of s.matchAll(/(?<![\d.,+])((?:\d{1,3}(?:[ .,]\d{3})+|\d+(?:[.,]\d{1,2})?))\s*(миллион[а-я]*|млн|тыс[а-я]*|tr|[кk]|vnd|₫|донг[а-я]*|đ)(?![a-zа-я])/gu)){
    const n=Number(m[1].replace(/[ .,](?=\d{3}(?:[ .,]|$))/g,'').replace(',','.'));
    const scale=/^(м|tr)/.test(m[2])?1e6:/^[ктk]/.test(m[2])?1e3:1;
    if(n>0&&n*scale<1e13) nums.add(Math.round(n*scale));
  }
  return nums.size===1?[...nums][0]:null;
}
export function parse(post) {
  const s=post.text.trim();
  if(!s||/^(?:куплю|ищу|ищем|купим|сниму|нужен|нужна)|продано|сдана/i.test(s))return [];
  const area=['Север','Центр','Юг'].find(a=>new RegExp('(?:^|[^а-я])'+a,'i').test(s))||'Район не указан';
  const lines=s.split(/[\n;]+/).map(x=>x.trim()).filter(Boolean);
  const split=lines.filter(l=>price(l)).length>1;
  return (split?lines:[s]).flatMap(line=>{
    const cat=category(line);
    const cost=price(line);
    const deal=/аренд|сдам|сдаю|прокат/i.test(s)?'Аренда':/даром|бесплатно/i.test(line)&&!cost?'Бесплатно':'Продажа';
    if(!cost&&(split||!/прода[мюе]|распрода|отдам|даром|бесплатно|сдам|сдаю/i.test(line)))return [];
    const title=line.split('\n')[0].replace(/^прода[мю]\s+/i,'').slice(0,110);
    return [{...post,title,cat,area,cost,deal,split,key:[post.author||post.source,line.toLowerCase().replace(/[^а-яa-z0-9]/g,''),cost].join('|')}];
  });
}
export function stats(rows){
  const a=rows.filter(r=>r.deal==='Продажа'&&r.cost>0).map(r=>r.cost).sort((x,y)=>x-y);
  const n=a.length;
  return {n,low:a[0],high:a[n-1],median:n?Math.round((a[(n-1)>>1]+a[n>>1])/2):null};
}
