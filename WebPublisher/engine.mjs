// Only infer unlabelled numbers directly after known model names.
const models=/(?:^|[^a-zа-я0-9])(?:nvx|aerox|sirius|сириус|vario|vision|air\s*blade|wave|lead|grande|janus|lexi|roma\s*se|pcx|exciter|honda\s+click|sym\s+galaxy|cub)\s*[-:]?\s*(49|50|100|110|115|125|135|150|155|160|175)(?![\d.,]\d|\d|\s*(?:км|km|тыс|млн|vnd|донг|₫|000|[kк](?![а-я])|\$))/gu;
export function engineSize(line){
  const s=line.toLowerCase().replace(/ё/g,'е');
  const sizes=new Set();
  for(const m of s.matchAll(/(?<![\d.,])(\d{1,4}(?:[.,]\d{1,2})?)\s*[-–]?\s*(?:[сc]\s*[сc]|[сc][мm]\s*\^?[³3]|куб(?:ов(?:ый|ая|ых)?|а|ика|иков|ический|ических|овый|овая|овик)?)(?![a-zа-я0-9])/gu)){
    const before=s.slice(0,m.index);
    if(/\d\s*[-–—/]\s*$/.test(before)||/(?:свыше|более|больше|от|>)\s*$/.test(before))return null;
    const n=Number(m[1].replace(',','.'));
    if(n>0&&n<=3000)sizes.add(n);
  }
  for(const m of s.matchAll(/(?:по документам|по факту|фактически|объем двигателя|кубатура|двигатель)\s*[:—-]?\s*(\d{2,3})(?!\d|[.,]\d|\s*(?:000|км|тыс|млн|vnd|₫))/gu))sizes.add(Number(m[1]));
  for(const m of s.matchAll(models))sizes.add(Number(m[1]));
  return sizes.size===1&&!sizes.has(0)?[...sizes][0]:null;
}
export function engineBand(size){
  return size==null?'unknown':size<=50?'small':'large';
}
