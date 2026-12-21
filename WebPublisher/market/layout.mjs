// Tabs, categories, icons, the filter sheet and Finder views.
import {$, finderState, node, picked} from "./context.mjs";
import {render} from "./cards.mjs";
import {persist} from "./city.mjs";
import {types} from "../pricing.mjs";

export function tab(id){
  for(const name of ['account','market','workspace'])$(name).hidden=name!==id;
  for(const [key,on] of [['find-tab',id==='market'],['sell-tab',['workspace'].includes(id)],['me-tab',id==='account']])$(key).classList.toggle('primary',on);
  window.scrollTo(0,0);
}

const paths={
  refresh:'M21 4v6h-6M3 20v-6h6M4 9a8.5 8.5 0 0 1 15-3l2 4M20 15a8.5 8.5 0 0 1-15 3l-2-4',
  ads:'M3 10v5h4l12 5V4L7 10H3M7 15l2 6h3l-2-5M22 10v4',
  heart:'M12 21 3 12C-2 5 7 0 12 7 17 0 26 5 21 12Z',
  time:'M3 12a9 9 0 1 0 2-6L3 9m0-5v5h5m4-2v6l4 2',
  users:'M16 21v-2a7 5 0 0 0-14 0v2M13 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M17 4q6 3 0 7m1 4q4 1 4 6',
  bell:'M4 17h16l-2-4V9a6 6 0 0 0-12 0v4Zm6 3q2 3 4 0',
  search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6',
  tune:'M2 6h5m3 0h12M2 12h12m3 0h5M2 18h6m3 0h11M7 4v4m10 2v4m-9 2v4',
  pin:'M12 22S4 14 4 9a8 8 0 1 1 16 0q0 5-8 13M15 9a3 3 0 1 0-6 0 3 3 0 1 0 6 0',
  grid:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  list:'M3 6h1m4 0h13M3 12h1m4 0h13M3 18h1m4 0h13',
  tag:'M3 12V3h9l9 9-9 9zM7.5 7.5h.01',
  send:'M3 11 21 3l-8 18-2-8z',
  lock:'M6 11h12v10H6zM8 11V7a4 4 0 0 1 8 0v4',
  Жильё:'M2 11 12 2l10 9m-18-2v12h6v-7h4v7h6V9',
  Мототранспорт:'M8 17a3 3 0 1 1-6 0 3 3 0 1 1 6 0m14 0a3 3 0 1 1-6 0 3 3 0 1 1 6 0M5 17l4-7h7l-5 7H5m14 0L15 5h-3M5 9h4',
  Электроника:'M4 5h16v12H4zM2 20h20',
  'Бытовая техника':'M4 2h16v20H4zM4 7h16M7 5h1m8 9a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
  Спорт:'M2 10v4m3-7v10m3-5h8m3-5v10m3-7v4M8 9v6m8-6v6',
  Посуда:'M4 9h16v9H4zM2 11h2m16 0h2M4 6h16m-10-3h4',
  Мебель:'M5 12V6h14v6M3 10v9h18v-9M3 15h18M6 19v2m12-2v2',
  'Дом и текстиль':'M3 5h18v14H3zM8 5v14m8-14v14',
  Мотоаксессуары:'M3 15a9 9 0 1 1 18 0v3H9l-3-4h8v-3H4',
  Прочее:'M4 12h1m6 0h1m6 0h1'
};
const priority=['','Мототранспорт','Жильё','Электроника','Бытовая техника','Дом и текстиль','Мебель','Посуда','Спорт','Мотоаксессуары','Прочее'];

export const mobile=matchMedia('(max-width:780px)');
const sheet=$('filter-sheet'),fields=$('refinements');
const home=document.createComment('inline filters');

export function closeFilters(){
  if(sheet.open)sheet.close();
  home.after(fields);fields.hidden=true;$('refine').setAttribute('aria-expanded','false');
}

function refine(show){
  if(mobile.matches&&show){$('filters-show').before(fields);fields.hidden=false;sheet.showModal()}

  $('refinements').hidden=!show;
  $('refine').setAttribute('aria-expanded',String(show));
}

function view(name){
  if(mobile.matches){$('sources').open=false;$('monitor').open=false}
  finderState.recent=name==='recent';$('likes').checked=name==='stars';
  finderState.limit=20;render();persist();window.scrollTo(0,0);
}

export function reset(){
  finderState.recent=false;
  for(const e of document.querySelectorAll('.filters input,#term'))e.value='';
  for(const e of document.querySelectorAll('.filters select,#sort'))e.selectedIndex=0;
  $('hide-read').checked=$('include-closed').checked=$('likes').checked=$('pics').checked=false;
  picked.clear();finderState.limit=20;render();
}

export function initLayout(){
  $('find-tab').onclick=()=>{tab('market');render()};
  $('me-tab').onclick=()=>tab('account');
  $('sell-tab').onclick=()=>tab('workspace');
  for(const name of [...Object.keys(types),'Прочее'])$('kind').add(new Option(name,name));
  for(const opt of Array.from($('kind').options).sort((a,b)=>priority.indexOf(a.value)-priority.indexOf(b.value))){
    const b=node('button',opt.text);
    b.dataset.icon=opt.value||'grid';
    b.value=opt.value;
    b.onclick=()=>{$('kind').value=b.value;$('kind').dispatchEvent(new Event('input'));window.scrollTo(0,0)};
    $('categories').append(b);
  }
  for(const el of document.querySelectorAll('[data-icon]')){
    const svg=tag=>document.createElementNS('http://www.w3.org/2000/svg',tag);
    const icon=svg('svg'),path=svg('path');
    icon.setAttribute('viewBox','0 0 24 24');icon.setAttribute('aria-hidden','true');
    path.setAttribute('d',paths[el.dataset.icon]||paths.grid);icon.append(path);el.prepend(icon);
  }
  for(const mode of ['grid','list'])$(mode).onclick=()=>{
    $('tiles').classList.toggle('list',mode==='list');
    for(const key of ['grid','list'])$(key).setAttribute('aria-pressed',String(key===mode));
  };
  fields.before(home);
  sheet.oncancel=event=>{event.preventDefault();closeFilters()};
  sheet.onclick=event=>{if(event.target===sheet&&event.clientY<sheet.getBoundingClientRect().top)closeFilters()};
  $('filters-close').onclick=closeFilters;
  $('filters-show').onclick=()=>{closeFilters();$('heading').scrollIntoView({block:'start'})};
  mobile.addEventListener('change',closeFilters);
  $('refine').onclick=()=>refine($('refinements').hidden);
  $('mygroups').onclick=()=>{if(mobile.matches)$('monitor').open=false;$('sources').open=!$('sources').open;window.scrollTo(0,0)};
  $('alerts').onclick=()=>{if(mobile.matches)$('sources').open=false;$('monitor').open=!$('monitor').open;if($('monitor').open)$('monitor').scrollIntoView({block:'center'})};
  $('browse').onclick=()=>view('browse');
  $('stars').onclick=()=>view($('likes').checked?'browse':'stars');
  $('recent').onclick=()=>view('recent');
  $('search-now').onclick=()=>{view('browse');$('heading').scrollIntoView({block:'nearest'})};
  $('term').onkeydown=e=>{if(e.key==='Enter')$('search-now').click()};
}
