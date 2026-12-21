import {createCurrencyHints} from "../currency.mjs";
import {types} from "../pricing.mjs";
import {blank} from "../catalog.mjs";

// Shared state of Finder. Values that several modules read and change live in
// `finderState`; helpers and constants are exported directly.
export const finderState = {
state: blank(),
rows: [],
editing: undefined,
pending: null,
visible: [],
currentPhoto: 0,
running: false,
busy: undefined,
version: 0,
priorKeys: new Set(),
groups: [],
folders: [],
recent: false,
limit: 20,
owner: '',
ticker: undefined,
until: 0,
ready: false,
seenDirty: false,
switching: false,
client: undefined,
authLost: undefined,
refreshGroups: undefined,
prefsTimer: null,
due: 0,
store: undefined,
};

export const $=id=>document.getElementById(id);
export const node=(tag,text,cls)=>{const e=document.createElement(tag);if(text!=null)e.textContent=text;if(cls)e.className=cls;return e};
export const money=n=>n?new Intl.NumberFormat('ru-RU').format(n)+' ₫':'Цена не указана';

export const currencyHint=createCurrencyHints();

export const seen=new Set(),saved=new Set(),picked=new Set(),media=new Map();
export const value=id=>$(id).value;

export const cats=[...Object.keys(types),'Прочее'];
export const deals=[...$('deal').options].map(o=>o.value);
