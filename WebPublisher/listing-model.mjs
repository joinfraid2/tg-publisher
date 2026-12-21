// Model identity is used only for partitioning and corroborating duplicates.
// Engine and model conflicts must never be merged on a shared album.
export function bikeModels(text){
  const s=text.toLowerCase().normalize('NFD').replace(/\p{M}/gu,'')
    .replace(/сириус|sirus/g,'sirius').replace(/лид/g,'lead').replace(/аирбле[ий]д|айрбле[ий]д|air\s*blade/g,'airblade');
  const re=/(?<![\p{L}\d])(?:honda\s+)?(lead|sirius|airblade|nvx|aerox|vario|vision|wave|grande|janus|lexi|roma\s*(?:se|ce)?|pcx|exciter|click|sym\s+(?:galaxy|elite|pritti|passing)|kymco\s+(?:candy\s*hi|hermosa|like|hi)|yamaha\s+mio)(?!\p{L})/gu;
  return [...new Set([...s.matchAll(re)].map(m=>m[1].replace(/\s+/g,'')))];
}
