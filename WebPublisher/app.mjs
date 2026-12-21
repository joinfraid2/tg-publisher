import {enableSwipe} from './swipe.mjs';
import {setupDirectory} from './directory.mjs';
import {beginProgress,loading} from "./progress.mjs";
import {seal,unseal,vault} from "./vault.mjs";
import { setupGuide } from "./guide.mjs";
import { createMarket } from "./market.mjs";
import { Api, TelegramClient, WebSocketTransport } from "teleproto";
import { StringSession } from "teleproto/sessions/index.js";
import { runQueue, waitForEvent, waitSeconds } from "./queue.mjs";
import { accountStorage, deleteAccount, openStorage, orderedNames, remainingGroups, safeName, scheduledTimes } from "./storage.mjs";
import {download,backup,desktop,mergeCopies} from "./transfer.mjs";
import { checkGroup, cancelScheduled, groupFolders, preparePhoto, rescheduleMessage, scheduledIds, sendPost, sentPhotos, staleMedia } from "./transport.mjs";

const $ = id => document.getElementById(id);
const login = $("login");
const field = $("credential-value");
const credential = $("credential");
const confirmation = $("confirm");
const selected = new Set();
const ledger = new Map();
// Last publication time per group, to warn about rules such as "once in three days".
const postedAt = new Map();
const minInterval = 30, recentPost = 3 * 86400000, manyGroups = 10;
let storage;
let journalEntries = [];
let savedTemplates = {};
let savedSets = {};
let stagedSchedules = [];
let retryBatch;
let resumingBatch;
let availableFolders = [];
let studioMode;
let studioBusy = false;
let client;
let account;
let groups = [];
let photos = [];
let photoUrls = [];
let active;
let loginCancelled = false;
let nextSendAt = 0;

function status(message, error = false) {
  $("app-status").textContent = message;
  $("app-status").dataset.error = String(error);
}

// Telegram answers with these codes when the session was ended elsewhere
// (Settings → Devices), expired or the account was deactivated.
const authLostCodes = /^(AUTH_KEY_UNREGISTERED|AUTH_KEY_INVALID|AUTH_KEY_DUPLICATED|SESSION_REVOKED|SESSION_EXPIRED|USER_DEACTIVATED(?:_BAN)?)$/;
function authLost(error) {
  if (!authLostCodes.test(error?.errorMessage ?? "") || !account || !client) return false;
  queueMicrotask(() => signOut({ remote: false, reason: "lost" }));
  return true;
}

function errorText(error) {
  const code = error?.errorMessage;
  if (authLost(error)) return "Сеанс Telegram завершён на другом устройстве. Войдите заново.";
  const waits = typeof code === "string" && /^(FLOOD_WAIT|SLOWMODE_WAIT)(?:_(\d+))?$/.exec(code);
  if (waits) {
    const seconds = Number(error.seconds || waits[2]);
    if (seconds > 0) nextSendAt = Math.max(nextSendAt, Date.now() + seconds * 1000);
    if(account&&nextSendAt){waitNotice();void saveLocal('sendWait',nextSendAt)}
    return seconds > 0 ? `Telegram просит подождать ${seconds} сек.` : "Telegram ограничил отправку.";
  }
  const messages = {
    PHONE_CODE_INVALID: "Код Telegram не подошёл.",
    PHONE_CODE_EXPIRED: "Код истёк. Начните вход заново.",
    PASSWORD_HASH_INVALID: "Облачный пароль не подошёл.",
    API_ID_INVALID: "Проверьте API ID и API hash.",
    PHONE_NUMBER_INVALID: "Проверьте номер телефона.",
    PHONE_NUMBER_BANNED: "Telegram заблокировал этот номер.",
    PHONE_PASSWORD_FLOOD: "Слишком много попыток. Подождите и попробуйте позже.",
    CHAT_WRITE_FORBIDDEN: "Telegram запретил отправку в эту группу.",
    CHAT_SEND_MEDIA_FORBIDDEN: "В этой группе нельзя отправлять фотографии.",
    SEND_AS_PEER_INVALID: "Telegram не разрешил публикацию от вашего имени в этой группе.",
    USER_BANNED_IN_CHANNEL: "Доступ к отправке в эту группу ограничен.",
    PEER_FLOOD: "Telegram ограничил отправку для аккаунта.",
    SCHEDULE_DATE_INVALID: "Выбранное время уже прошло или Telegram отклонил дату.",
    SCHEDULE_TOO_MUCH: "В этой группе заполнена очередь отложенных сообщений.",
    SCHEDULE_BOT_NOT_ALLOWED: "Telegram отклонил постановку в расписание.",
    CHAT_SEND_PHOTOS_FORBIDDEN: "В этой группе нельзя отправлять фотографии.",
    TOPIC_CLOSED: "Тема в этой группе закрыта.",
    CHAT_RESTRICTED: "Отправка в эту группу ограничена.",
  };
  return Object.hasOwn(messages, code) ? messages[code] : "Telegram не завершил запрос. Проверьте соединение и попробуйте снова.";
}

async function saveLocal(kind, data) {
  try {
    await storage?.put(kind, data);
  } catch {
    $("storage-note").hidden = false;
    return false;
  }
  return Boolean(storage);
}

let draftReady=false, restoring=false, draftTimer, dirty=false, draftVersion=0, photosDirty=false;
function changed(){
  if(!draftReady||restoring||!account)return;
  dirty=true;
  $('draft-state').textContent='Сохраняем…';
  clearTimeout(draftTimer);
  draftTimer=setTimeout(writeDraft,250);
}
async function writeDraft(){
  clearTimeout(draftTimer);
  if(!draftReady||!account)return;
  dirty=false;
  const seq=++draftVersion;
  // Photos are written only when they change, not on every keystroke.
  const items={draft:{body:$('body').value,groups:[...selected],interval:$('interval').value,separateFiles:true}};
  if(photosDirty){items.draftFiles=photos;photosDirty=false}
  let ok=Boolean(storage);
  try{await storage?.putMany(items)}catch{ok=false;$('storage-note').hidden=false;if(items.draftFiles)photosDirty=true}
  if(seq!==draftVersion||!account||dirty)return;
  $('draft-state').dataset.error=String(!ok);
  $('draft-state').textContent=ok?'Сохранено на устройстве · '+new Date().toLocaleTimeString('ru'):'Не удалось сохранить черновик';
}
function loadDraft(d,files){
  restoring=true;
  $('body').value=d?.body||'';
  $('interval').value=String(Math.max(minInterval,Number(d?.interval)||60));
  $('publish-mode').value='now';$('schedule-date').value='';$('repeat').checked=false;scheduleLabel();
  selected.clear();
  for(const id of d?.groups||[])selected.add(id);
  updatePhotos((d?.separateFiles?files:d?.files)||[]);
  restoring=false;draftReady=true;photosDirty=false;bodyCount();
  $('draft-state').textContent=d?'Черновик восстановлен':'';
}
// Telegram limits: 1024 characters for a caption with photos, 4096 for text only.
function bodyCount(){
  const limit=photos.length?1024:4096,length=$('body').value.trim().length;
  const el=$('body-count');
  el.textContent=length?length.toLocaleString('ru')+' / '+limit.toLocaleString('ru')+(photos.length?' с фото':''):'';
  el.dataset.error=String(length>limit);
  $('body').setAttribute('aria-invalid',String(length>limit));
}
function waitNotice(){
  const seconds=Math.ceil((nextSendAt-Date.now())/1000);
  $('pub-wait').textContent=account&&seconds>0?'Пауза Telegram · '+Math.floor(seconds/60)+' мин '+seconds%60+' с':'';
}
let recentFolders=[];
function drawFolders(){
  const list=$('recent-folders');
  list.replaceChildren();
  recentFolders.forEach(({name,handle})=>{
    list.append(makeButton(name,()=>pickPhotos(handle)));
  });
  if(recentFolders.length)list.append(makeButton('Забыть папки',()=>{
    recentFolders=[];drawFolders();void saveLocal('folders',[]);
  }));
}
async function pickPhotos(startIn){
  const owner=account;
  try{
    const files=await window.showOpenFilePicker({startIn,multiple:true,types:[{description:'Фотографии',accept:{'image/jpeg':['.jpg','.jpeg'],'image/png':['.png']}}]});
    const images=await Promise.all(files.map(f=>f.getFile()));
    if(account===owner&&!active)addImages(images);
  }catch(error){if(error.name!=='AbortError')status('Папка недоступна. Выберите фото обычным способом.',true)}
}
async function chooseFolder(){
  const owner=account;
  try{
    const handle=await window.showDirectoryPicker({mode:'read'});
    if(owner!==account||active)return;
    const next=[];
    for(const item of recentFolders)if(!await handle.isSameEntry(item.handle))next.push(item);
    if(owner!==account)return;
    recentFolders=[{name:handle.name,handle},...next.slice(0,4)];
    drawFolders();void saveLocal('folders',recentFolders);
  }catch(error){if(error.name!=='AbortError')status('Не удалось добавить папку. Выберите фото через поле выше.',true)}
}
function addImages(files){
  if(!files.every(file=>['image/jpeg','image/png'].includes(file.type)&&file.size>0&&file.size<=10485760)||files.length+photos.length>10){
    status('Добавьте до 10 фото JPEG или PNG по 10 МБ каждое.',true);return;
  }
  updatePhotos([...photos,...files]);
}
function publisherTools(){
  $('photo-folders').hidden=!(window.showDirectoryPicker&&window.showOpenFilePicker);
  $('add-folder').onclick=chooseFolder;
  for(const id of ['body','interval'])$(id).addEventListener('input',changed);
  $('body').addEventListener('input',bodyCount);
  $('save-draft').onclick=writeDraft;
  window.addEventListener('pagehide',()=>{if(dirty)writeDraft()});
  document.addEventListener('visibilitychange',()=>{if(document.hidden&&dirty)writeDraft()});
  setInterval(waitNotice,1000);
  $('unselect').onclick=()=>{selected.clear();renderGroups();changed()};
  $('remove-all').onclick=()=>{if(photos.length&&confirm('Убрать все фотографии?'))updatePhotos()};
  $('preview-all').onclick=()=>previewAt(0);
  enableSwipe($('gallery-img'),step=>previewAt(galleryIndex+step));
  $('prev-img').onclick=()=>previewAt(galleryIndex-1);
  $('next-img').onclick=()=>previewAt(galleryIndex+1);
  $('gallery').onkeydown=e=>{
    if(e.key==='ArrowLeft')previewAt(galleryIndex-1);
    if(e.key==='ArrowRight')previewAt(galleryIndex+1);
  };
  $('export-studio').onclick=async()=>{
    try{await download(savedTemplates,savedSets,$('interval').valueAsNumber||60)}
    catch{$('import-result').textContent='Не удалось создать копию.'}
  };
  for(const [button,input,pc] of [['import-studio','backup-file',false],['import-pc','pc-folder',true]]){
    $(button).onclick=()=>$(input).click();
    $(input).onchange=async()=>{
      const files=[...$(input).files],local=storage;
      $(input).value='';
      if(!files.length||active)return;
      if(!local){$('import-result').textContent='Локальная база недоступна.';return}
      try{
        const data=pc?await desktop(files):await backup(files[0]);
        if(local!==storage||active||!confirm('Добавить шаблоны ('+data.entries.length+') и наборы ('+data.sets.length+')'+(pc?'?':' и восстановить паузу?')))return;
        const templates=mergeCopies(savedTemplates,data.entries),sets=mergeCopies(savedSets,data.sets);
        await local.putMany({templates,sets});
        if(local!==storage)return;
        savedTemplates=templates;savedSets=sets;
        if(data.interval){$('interval').value=String(Math.max(minInterval,data.interval));changed()}
        $('import-result').textContent='Добавлено шаблонов: '+data.entries.length+' · наборов: '+data.sets.length;
      }catch{$('import-result').textContent='Импорт не выполнен. Проверьте формат, наличие всех фотографий и свободное место.'}
    };
  }
}
let galleryIndex=0;
function previewAt(index){
  if(!photos.length)return;
  galleryIndex=(index+photos.length)%photos.length;
  $('gallery-title').textContent='Фото '+(galleryIndex+1)+' из '+photos.length;
  $('gallery-img').src=photoUrls[galleryIndex];
  if(!$('gallery').open)$('gallery').showModal();
}

function drawJournal() {
  $("journal").replaceChildren(...journalEntries.map(entry => {
    const row = document.createElement("li");
    row.textContent = `${new Date(entry.date).toLocaleString("ru")} · ${entry.message}`;
    row.className = entry.error ? "error" : /пропуск|уже отправлено/i.test(entry.message) ? "warn" : "ok";
    return row;
  }));
}

async function journal(message, error = false) {
  journalEntries.unshift({ date: Date.now(), message, error });
  journalEntries = journalEntries.slice(0, 500);
  drawJournal();
  await saveLocal("journal", journalEntries);
}

async function loadLocal() {
  storage = undefined;
  try {
    storage = accountStorage(await openStorage(), String(account.id));
    const [templates, sets, entries, retry, schedules, receipts] = await Promise.all(
      ["templates", "sets", "journal", "retry", "schedules", "ledger"].map(kind => storage.get(kind)));
    savedTemplates = templates ?? {};
    savedSets = sets ?? {};
    journalEntries = entries ?? [];
    retryBatch = retry;
    stagedSchedules = schedules ?? [];
    for (const [key, state] of receipts ?? []) ledger.set(key, state);
    $("storage-note").hidden = true;
  } catch {
    storage = undefined;
    $("storage-note").hidden = false;
  }
  recentFolders=await storage?.get('folders').catch(()=>[])||[];drawFolders();
  const [draft,files,wait,posted]=await Promise.all(['draft','draftFiles','sendWait','posted'].map(k=>storage?.get(k).catch(()=>undefined)));
  postedAt.clear();for(const [id,time] of posted||[])postedAt.set(id,time);
  nextSendAt=Number(wait)||0;waitNotice();loadDraft(draft,files);
  drawJournal();
  $("resume").hidden = !retryBatch?.groups.length;
}

let retryNote = "";
function askCredential(password, viaApp) {
  $("credential-title").textContent = password ? "Облачный пароль" : "Код подтверждения";
  $("credential-label").textContent = password ? "Пароль Telegram" : "Код Telegram";
  $("credential-hint").textContent = (retryNote ? retryNote + " " : "") + (password ? "Введите пароль двухэтапной защиты."
    : viaApp ? "Код пришёл в служебное сообщение в приложении Telegram."
      : "Введите код, который отправил Telegram.");
  $("credential-hint").dataset.error = String(Boolean(retryNote));
  retryNote = "";
  field.type = password ? "password" : "text";
  field.inputMode = password ? "text" : "numeric";
  field.autocomplete = password ? "off" : "one-time-code";
  field.value = "";
  return new Promise(resolve => {
    const done = event => {
      if (event.type === "submit" || event.type === "cancel") event.preventDefault();
      const value = event.type === "submit" ? field.value : "";
      if (!value) loginCancelled = true;
      $("credential-form").removeEventListener("submit", done);
      credential.removeEventListener("cancel", done);
      $("cancel-login").removeEventListener("click", done);
      field.value = "";
      if (credential.open) credential.close();
      resolve(value);
    };
    $("credential-form").addEventListener("submit", done);
    credential.addEventListener("cancel", done);
    $("cancel-login").addEventListener("click", done);
    credential.showModal();
    field.focus();
  });
}

let remembered=false;
function savedState(enabled){
  remembered=enabled;
  $('lock').hidden=!enabled;
  $('save-session').hidden=enabled;
  $('vault-status').textContent=enabled?'Сессия защищена локальным паролем в этом браузере.':'';
}
function loginMode(locked){
  savedState(locked);
  login.hidden=locked;
  $('unlock').hidden=!locked;
  $('account-title').textContent=locked?'Разблокировка TG Market Assistant':'Вход в Telegram';
}
async function setupVault(){
  const supports=Boolean(globalThis.crypto?.subtle);
  login.hidden=true;
  try{
    loginMode(Boolean(await vault('get')));
    if(!supports)throw Error();
  }catch{
    loginMode(false);
    $('remember').disabled=true;
    $('save-session').disabled=true;
    $('vault-status').textContent='Браузер не поддерживает локальное сохранение. Доступен обычный вход.';
  }
}
function createClient(session,apiId,apiHash){
  const instance=new TelegramClient(new StringSession(session),apiId,apiHash,{
    connectionRetries:2,requestRetries:2,floodSleepThreshold:0,transport:new WebSocketTransport()
  });
  instance.setLogLevel('none');
  return instance;
}
async function activate(attempt){
  const me=await attempt.getMe();
  if(!me||me.bot)throw Error('Unauthorized');
  account=me;
  client=attempt;
  login.reset();
  login.hidden=true;
  $('unlock').hidden=true;
  $('account-title').textContent='Аккаунт Telegram';
  $('connected').hidden=false;
  await market.connected(String(account.id));
  $('account-name').textContent=[account.firstName,account.lastName].filter(Boolean).join(' ')||'Личный аккаунт';
  await loadLocal();
  await loadGroups();
}
function promptSave(){
  if(!client||remembered||active)return;
  $('protect-error').textContent='';
  $('protect').showModal();
}
$('save-session').onclick=promptSave;
$('no-save').onclick=()=>$('protect').close();
$('protect').onclose=()=>$('protect-form').reset();
$('protect').oncancel=e=>{if($('no-save').disabled)e.preventDefault()};
$('protect-form').onsubmit=async event=>{
  event.preventDefault();
  const password=$('new-pass').value;
  const same=password===$('repeat-pass').value;
  $('protect-form').reset();
  if(!same||password.trim().length<12){
    $('protect-error').textContent='Пароли должны совпадать и содержать не менее 12 символов.';
    return;
  }
  const controls=$('protect-form').querySelectorAll('input,button');
  controls.forEach(el=>el.disabled=true);
  try{
    const box=await seal({apiId:client.apiId,apiHash:client.apiHash,session:client.session.save()},password);
    await vault('save',box);
    savedState(true);
    $('protect').close();
    status('Сессия сохранена. В следующий раз введите локальный пароль.');
  }catch{
    $('protect-error').textContent='Не удалось сохранить сессию. Проверьте хранилище браузера и другие вкладки приложения.';
  }finally{controls.forEach(el=>el.disabled=false)}
};
$('unlock').onsubmit=async event=>{
  event.preventDefault();
  if(client||!canStartApp())return;
  const password=$('local-pass').value;
  $('local-pass').value='';
  const controls=$('unlock').querySelectorAll('input,button');
  controls.forEach(el=>el.disabled=true);
  let attempt,opened=false,revoked=false;
  try{
    status('Проверяю локальный пароль…');
    const {session,apiId,apiHash}=await unseal(await vault('get'),password);
    opened=true;
    attempt=createClient(session,apiId,apiHash);
    status('Восстанавливаю соединение…');
    await attempt.connect();
    if(!await attempt.checkAuthorization()){revoked=true;throw Error('Unauthorized')}
    await activate(attempt);
  }catch(error){
    await attempt?.disconnect().catch(()=>{});
    revoked||=authLostCodes.test(error?.errorMessage??'');
    if(revoked){
      // The saved session no longer works. Keeping it would only invite retries.
      try{await vault('delete')}catch{}
      loginMode(false);
      status('Telegram завершил сохранённый сеанс. Войдите заново.',true);
    }else status(opened?'Не удалось восстановить сеанс. Проверьте сеть и попробуйте ещё раз.':'Неверный пароль или сохранённые данные недоступны.',true);
  }finally{controls.forEach(el=>el.disabled=false)}
};
$('forget').onclick=async()=>{
  $('local-pass').value='';
  if(!confirm('Удалить локальную копию и войти заново? Сеанс Telegram останется активным. Завершите его в Telegram → Настройки → Устройства.'))return;
  try{await vault('delete');loginMode(false);status('Локальная копия удалена.')}catch{status('Не удалось удалить данные браузера.',true)}
};
$('lock').onclick=()=>{
  if(!active&&remembered&&confirm('Заблокировать вкладку?'))(dirty?writeDraft():Promise.resolve()).then(()=>location.reload());
};

async function signIn(event) {
  event.preventDefault();
  const submit = login.querySelector("button");
  if (submit.disabled || !canStartApp()) return;
  const apiId = Number($("api-id").value);
  const hashField = $("api-hash");
  const apiHash = hashField.value.trim();
  const phone = $("phone").value.replace(/[ ()-]/g, "");
  if (!Number.isInteger(apiId) || apiId < 1 || apiId > 2147483647 ||
      !/^[a-f\d]{32}$/i.test(apiHash) || !/^\+[1-9]\d{6,14}$/.test(phone)) {
    status("Проверьте API ID, API hash и телефон с международным кодом.", true);
    return;
  }
  hashField.value = "";
  submit.disabled = true;
  loginCancelled = false;
  retryNote = "";
  let lastError;
  let attempt;
  let retries = 0;
  try {
    const remember=$('remember').checked;
    attempt=createClient("",apiId,apiHash);
    status("Подключаюсь к Telegram…");
    await attempt.start({
      phoneNumber: async () => phone,
      phoneCode: viaApp => askCredential(false, viaApp),
      password: () => askCredential(true),
      onError: error => {
        // A mistyped code or password is asked again with the same code.
        // Restarting would request a new code and can trigger Telegram limits.
        if (!loginCancelled && /^(PHONE_CODE_INVALID|PASSWORD_HASH_INVALID)$/.test(error?.errorMessage) && ++retries < 5) {
          retryNote = errorText(error) + " Попробуйте ещё раз.";
          return false;
        }
        lastError = error;
        status(loginCancelled ? "Вход отменён." : errorText(error), !loginCancelled);
        return true;
      },
    });
    if (lastError || !await attempt.checkAuthorization()) throw lastError ?? new Error("Unauthorized");
    await activate(attempt);
    if(remember)promptSave();
  } catch (error) {
    await attempt?.disconnect().catch(() => {});
    status(loginCancelled ? "Вход отменён." : errorText(lastError ?? error), !loginCancelled);
  } finally {
    submit.disabled = false;
  }
}

async function loadGroups() {
  if(loading()||!client)return;
  const progress=beginProgress('Загружаем группы Telegram');
  const current = client;
  $("reload").disabled = true;
  status("Загружаю группы…");
  try {
    const list = [];
    for await (const dialog of current.iterDialogs({})) {
      if(client!==current)return;
      const entity = dialog.entity;
      if (!dialog.isGroup || !entity || entity.left || entity.deactivated || entity.migratedTo) continue;
      list.push({
        id: String(dialog.id), title: dialog.title || "Группа без названия",
        names:[entity.username,...(entity.usernames||[]).filter(u=>u.active).map(u=>u.username)].filter(Boolean),
        members:entity.participantsCount,
        protectedContent: Boolean(entity.noforwards), peer: dialog.inputEntity, supergroup: Boolean(entity.megagroup),
        raw: `${entity.megagroup ? "c" : "g"}${entity.id}`,
        archived: Boolean(dialog.archived), unread: Boolean(dialog.unreadCount || dialog.dialog?.unreadMark),
        muted: (dialog.dialog?.notifySettings?.muteUntil ?? 0) > Date.now() / 1000,
      });
      progress.update('Загружаем группы Telegram','Найдено групп: '+list.length);
    }
    progress.update('Загружаем папки Telegram','Найдено групп: '+list.length);
    let folderError=false;
    const dialogFilters = await current.invoke(new Api.messages.GetDialogFilters(), undefined, { timeout: 12000 })
      .then(response => response.filters ?? []).catch(() => {folderError=true;return []});
    if (client !== current) return;
    groups = list.sort((a, b) => a.title.localeCompare(b.title, "ru"));
    for (const id of selected) if (!groups.some(group => group.id === id)) selected.delete(id);
    availableFolders = groupFolders(dialogFilters, groups);
    await market.groups(groups.filter(g=>!g.protectedContent),availableFolders);
    $("folders").replaceChildren(new Option("Все группы", ""), ...availableFolders.map(
      folder => new Option(folder.title, folder.id)));
    renderGroups();
    cachedStats=null;
    status(`Групп загружено: ${groups.length}.`);
    progress.finish(folderError?'Группы загружены без папок':'Группы загружены', 'Групп: '+groups.length+(folderError?' · Нажмите «Обновить группы», чтобы повторить.':' · Папок: '+availableFolders.length),folderError);
    return true;
  } catch (error) {
    if (client === current) {
      status(errorText(error), true);
      $('info').textContent='Не удалось загрузить группы. Нажмите «Обновить группы».';
      progress.finish('Ошибка загрузки групп',errorText(error),true);
    }
  } finally {
    $("reload").disabled = Boolean(active);
  }
}

function renderGroups() {
  const container = $("groups");
  const query = $("search").value.trim().toLocaleLowerCase("ru");
  const handle = query.replace(/^@/, "");
  const folder = availableFolders.find(item => item.id === $("folders").value);
  container.replaceChildren();
  for (const group of groups) {
    if (folder && !folder.ids.has(group.id) || !(group.title.toLocaleLowerCase("ru").includes(query) ||
      handle && group.names?.some(name => name.toLowerCase().includes(handle)))) continue;
    const label = document.createElement("label");
    label.className = "group";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = selected.has(group.id);
    input.disabled = Boolean(active);
    input.addEventListener("change", () => {
      if (input.checked) selected.add(group.id);
      else selected.delete(group.id);changed();
      renderGroups();
      for (const candidate of container.querySelectorAll("input")) {
        if (candidate.value === group.id) { candidate.focus({ preventScroll: true }); break; }
      }
    });
    input.value = group.id;
    label.append(input, document.createTextNode(group.title));
    container.append(label);
  }
  if (!container.children.length) container.textContent = groups.length ? "Нет совпадений." : "Доступных групп пока нет.";
  $("selection-count").textContent = `Выбрано ${selected.size}`;
  $("review").disabled = Boolean(active) || selected.size === 0;
}

function clearPhotoUrls() {
  for (const url of photoUrls) URL.revokeObjectURL(url);
  photoUrls = [];
}

function makeButton(text, action, disabled = false) {
  const button = document.createElement("button");
  button.textContent = text;
  button.type = "button";
  button.disabled = disabled;
  button.addEventListener("click", action);
  return button;
}

function showPhotos(target, edit = false) {
  target.replaceChildren(...photos.map((file, index) => {
    const figure = document.createElement("figure");
    const preview = document.createElement("img");
    preview.src = photoUrls[index];
    if(edit)preview.onclick=()=>previewAt(index);
    preview.alt = `Фото ${index + 1}: ${file.name}`;
    const caption = document.createElement("figcaption");
    caption.textContent = `${index + 1}. ${file.name}`;
    figure.append(preview, caption);
    if (edit) {
      const controls = document.createElement("div");
      controls.className = "row";
      for (const [step, buttonText, disabled] of [[-1, "←", index === 0], [1, "→", index === photos.length - 1]]) {
        const button = makeButton(buttonText, () => {
          const ordered = [...photos];
          [ordered[index], ordered[index + step]] = [ordered[index + step], ordered[index]];
          updatePhotos(ordered);
        }, disabled || Boolean(active));
        button.setAttribute("aria-label", step < 0 ? "Переместить раньше" : "Переместить позже");
        controls.append(button);
      }
      const remove = makeButton("×", () => updatePhotos(photos.filter((_, i) => i !== index)), Boolean(active));
      remove.setAttribute("aria-label", "Убрать фото");
      controls.append(remove);
      figure.append(controls);
    }
    return figure;
  }));
}

function updatePhotos(files = []) {
  clearPhotoUrls();
  photos = [...files];
  photoUrls = photos.map(file => URL.createObjectURL(file));
  $("photo").value = "";
  showPhotos($("photo-list"), true);
  $('preview-all').disabled=!photos.length;$('remove-all').disabled=!photos.length;
  if(!restoring)photosDirty=true;bodyCount();changed();
}

function daysAgo(time) {
  const days = Math.floor((Date.now() - time) / 86400000);
  return days < 1 ? "сегодня" : days === 1 ? "вчера" : `${days} дн. назад`;
}
function askToSend(targets, body, interval, times) {
  $("summary").textContent = targets.length > 1 ? `${$("account-name").textContent} · пауза ${interval} сек.` : $("account-name").textContent;
  const list = $("target-summary");
  let recent = 0;
  list.replaceChildren(...targets.map((group, index) => {
    const item = document.createElement("li");
    const last = postedAt.get(group.id);
    const fresh = last && Date.now() - last < recentPost;
    if (fresh) { recent++; item.className = "warn"; }
    item.textContent = (times ? `${group.title} · ${new Date(times[index]).toLocaleString("ru")}` : group.title) +
      (last && Date.now() - last < 7 * 86400000 ? ` · последняя публикация ${daysAgo(last)}` : "");
    return item;
  }));
  const warnings = [];
  if (targets.length > manyGroups) warnings.push(`Выбрано групп: ${targets.length}. Одинаковые сообщения во многие группы подряд Telegram может счесть спамом и ограничить аккаунт. Разбейте отправку на части или увеличьте паузу.`);
  if (recent) warnings.push(`В ${recent} из групп вы публиковали меньше трёх дней назад. Во многих барахолках повтор разрешён раз в несколько дней. Проверьте правила.`);
  $("confirm-warn").textContent = warnings.join(" ");
  $("confirm-warn").hidden = !warnings.length;
  $("body-summary").textContent = body || "Только фотографии";
  showPhotos($("confirm-photos"));
  confirmation.returnValue = "";
  const answer = new Promise(resolve => confirmation.addEventListener("close", () => {
    resolve(confirmation.returnValue === "send");
    $("confirm-photos").replaceChildren();
  }, { once: true }));
  confirmation.showModal();
  return answer;
}

async function messageIdentity(body, files) {
  const hashes = await Promise.all(files.map(async file =>
    Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", await file.arrayBuffer()))).join(".")));
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(
    JSON.stringify([String(account.id), body, hashes]))))).join(".");
}

function localDateInput(timestamp) {
  return new Date(timestamp - new Date(timestamp).getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function scheduleLabel() {
  const date = new Date($("schedule-date").value);
  $("schedule-fields").hidden = $("publish-mode").value !== "schedule";
  $("schedule-note").textContent = Number.isFinite(date.getTime())
    ? `${date.toLocaleString("ru", { weekday: "long", year: "numeric", month: "long", day: "numeric",
      hour: "2-digit", minute: "2-digit" })} · местное время устройства`
    : "Выберите дату и местное время первой публикации.";
}

function setBusy(enabled) {
  for (const id of ["logout", "lock", "save-session", "reload", "body", "photo", "interval", "publish-mode", "schedule-date",
    "unselect","remove-all","import-studio","import-pc","open-templates", "open-sets", "resume", "open-schedule", "repeat"]) $(id).disabled = enabled;
  $("stop").disabled = !enabled;
  $("stop").hidden = !enabled;
  showPhotos($("photo-list"), true);
  renderGroups();
}

async function publish() {
  if(!account||active||loading())return;
  if(!navigator.locks)return status('Для безопасной очереди нужен браузер с поддержкой Web Locks.',true);
  const current=account;
  try{
    await navigator.locks.request('tgma-send-'+account.id,{ifAvailable:true},async lock=>{
      if(!lock)return status('Публикация уже открыта в другой вкладке.',true);
      if(current!==account)return;
      if(storage){
        const [recent,wait,batch,schedules,logs]=await Promise.all(['ledger','sendWait','retry','schedules','journal'].map(k=>storage.get(k)));
        if(current!==account)return;
        for(const [key,v] of recent||[])ledger.set(key,v);
        nextSendAt=Math.max(nextSendAt,Number(wait)||0);
        stagedSchedules=schedules||[];journalEntries=logs||[];
        if(batch?.revision!==retryBatch?.revision){
          retryBatch=batch;drawJournal();resumingBatch=undefined;verified.clear();
          $('resume').hidden=!batch?.groups.length;
          return status('Очередь изменилась в другой вкладке. Проверьте журнал и пропуски перед отправкой.',true);
        }
      }
      await publishLocked();
    });
  }catch{status('Не удалось открыть очередь. Проверьте локальное хранилище.',true)}
}
async function publishLocked() {
  if (active || !client) return;
  if (Date.now() < nextSendAt) {
    status(`Telegram просит подождать ${Math.ceil((nextSendAt - Date.now()) / 1000)} сек.`, true);
    return;
  }
  const groupsToSend = groups.filter(group => selected.has(group.id));
  const body = $("body").value.trim();
  const files = [...photos];
  const interval = $("interval").valueAsNumber;
  const first = $("publish-mode").value === "schedule" ? new Date($("schedule-date").value).getTime() : null;
  const repeat = $("repeat").checked;
  if (!groupsToSend.length || (!body && !files.length) || body.length > (files.length ? 1024 : 4096)
      || !Number.isInteger(interval) || interval < minInterval || interval > 86400) {
    status(`Проверьте группы, текст и паузу: от ${minInterval} сек. Лимит текста — 1024 символа с фото или 4096 без фото.`, true);
    return;
  }
  let times;
  if (first !== null) {
    try {
      times = scheduledTimes(first, interval, groupsToSend.length);
    } catch (error) {
      status(error.message, true);
      return;
    }
  }
  if (!await askToSend(groupsToSend, body, interval, times)) return;

  const prior = new Set(retryBatch?.groups.filter(group => group.outcome !== "uncertain" || verified.has(group.id)).map(group => group.id));
  const restored = retryBatch && resumingBatch === retryBatch && retryBatch.body === body &&
    groupsToSend.every(group => prior.has(group.id)) &&
    files.length === retryBatch.files.length && files.every((file, i) => file === retryBatch.files[i]);
  if (retryBatch?.groups.length && !restored && !window.confirm(
    "В журнале есть незавершённая очередь. Заменить её новым объявлением?")) return;

  const signalController = new AbortController();
  active = signalController;
  const { signal } = signalController;
  setBusy(true);
  const targets = groupsToSend.map((group, index) => ({ ...group, when: times?.[index] }));
  const pending = restored ? [...retryBatch.groups] : targets.map(group => ({ id: group.id, title: group.title }));
  const approved=restored?new Set(verified):new Set();
  verified.clear();
  resumingBatch = undefined;
  const outcomes = new Map();
  const batchId=crypto.randomUUID();
  const scheduledDraft={body,files,interval};
  retryBatch = { groups: pending, body, files, interval, first, revision:batchId };
  // Keep a local reference: signing out during the queue clears retryBatch.
  const batch = retryBatch;
  await writeDraft();
  $('pub-progress').hidden=false;
  $('pub-bar').max=targets.length;$('pub-bar').value=0;
  $('pub-step').textContent='Подготовка · '+targets.length+' групп';
  const persistQueue = async () => {
    batch.groups = remainingGroups(pending, outcomes);
    if (retryBatch !== batch) return;
    $("resume").hidden = !batch.groups.length;
    await saveLocal("retry", batch);
  };
  await persistQueue();
  try {
    const identity = await messageIdentity(body, files);
    let uploads;
    let stored=null;
    const upload = async () => {
      const list = [];
      for (const file of files) {
        if (signal.aborted) throw Object.assign(new Error("Stopped"), { definitelyNotSent: true });
        status(`Загружаю фото ${list.length + 1} из ${files.length}…`);
        list.push(await client.uploadFile({ file: await preparePhoto(file), workers: 1 }));
      }
      return list;
    };
    let skipped=0;
    const reviewed=new Set();
    const result = await runQueue({
      groups: targets, identity, ledger, signal, repeat,
      approved,
      check:async group=>{
        $('pub-step').textContent='Проверка прав · '+(reviewed.size+1)+' из '+targets.length+' · '+group.title;
        return checkGroup(client,group,files.length>0);
      },
      rejected: error => error.definitelyNotSent || /^(FLOOD_WAIT|SLOWMODE_WAIT|PEER_FLOOD|CHAT_WRITE_FORBIDDEN|CHAT_SEND_[A-Z_]+_FORBIDDEN|SCHEDULE_DATE_INVALID|SCHEDULE_TOO_MUCH|SEND_AS_PEER_INVALID)(?:_\d+)?$/.test(error.errorMessage ?? ""),
      pause: sig => {
        if (times) return Promise.resolve();
        status(`Пауза между отправками: ${interval} сек.`);
        return waitSeconds(interval, sig);
      },
      beforeSend: async (sig, group) => {
        if (document.hidden) {
          // Browsers throttle background tabs; sending waits until the tab is visible again.
          const step = $("pub-step").textContent;
          $("pub-step").textContent = "Пауза: вкладка в фоне. Вернитесь на неё, чтобы продолжить.";
          status("Отправка на паузе, пока вкладка в фоне. Вернитесь на неё, чтобы продолжить.");
          await waitForEvent(document, "visibilitychange", () => !document.hidden, sig);
          $("pub-step").textContent = step;
        }
        if (sig.aborted) return;
        if (!uploads && !stored && files.length) uploads = await upload();
        if (group.when && group.when <= Date.now() + 5000) {
          throw new Error("Время отложенного сообщения уже наступило. Выберите новое время и продолжите очередь.");
        }
      },
      record: async (group, outcome) => {
        outcomes.set(group.id, outcome);
        await saveLocal("ledger", [...ledger]);
        await persistQueue();
      },
      send: async group => {
        status(`Отправляю в «${group.title}»…`);
        const when = group.when ? Math.floor(group.when / 1000) : undefined;
        let response;
        try {
          response = await sendPost(client, group, body, stored ?? uploads ?? [], when);
        } catch (error) {
          // Telegram rejected the media before sending: upload fresh copies once.
          if (!files.length || !staleMedia(error)) throw error;
          stored = null;
          uploads = await upload();
          response = await sendPost(client, group, body, uploads, when);
        }
        if (files.length && !stored) {
          const photosSent = sentPhotos(response);
          if (photosSent.length === files.length) stored = photosSent;
        }
        if (group.when) {
          stagedSchedules.unshift({ group: { id: group.id, title: group.title }, date: group.when,
            draft:scheduledDraft, ids: scheduledIds(response) });
          await saveLocal("schedules", stagedSchedules);
        }
      },
      notify: async (group, outcome, error) => {
        reviewed.add(group.id);
        $('pub-bar').value=reviewed.size;
        $('pub-step').textContent='Проверено '+reviewed.size+' из '+targets.length+' · '+group.title;
        if(outcome==='skipped')skipped++;
        if (outcome === "already") outcomes.set(group.id, "sent");
        if (outcome === "sent") {
          postedAt.set(group.id, group.when || Date.now());
          await saveLocal("posted", [...postedAt]);
        }
        if (outcome === "uncertain") outcomes.set(group.id, "uncertain");
        const messages = {
          skipped: "пропуск · нет прав или группа недоступна",
          already: "уже отправлено",
          uncertain: "доставка не подтверждена, проверьте группу в Telegram",
          sent: times ? "принято планировщиком Telegram" : "опубликовано",
        };
        await journal(`${group.title} · ${messages[outcome] ?? `Проверьте доставку. ${errorText(error)}`}`,
          outcome === "failed" || outcome === "uncertain");
      },
    });
    const final = result.failed || signal.aborted ? "Очередь остановлена" : "Очередь завершена";
    $('pub-step').textContent=final+' · проверено '+reviewed.size+' из '+targets.length+' · пропусков по правам: '+skipped;
    status(`${final}. ${times ? "Запланировано" : "Отправлено"}: ${result.sent}.`, result.failed);
  } catch (error) {
    status(error?.message?.startsWith("Время отложенного") ? error.message : errorText(error), true);
  } finally {
    await persistQueue();
    if(batch.groups.length)$('pub-step').textContent+=' · осталось: '+batch.groups.length;
    active = undefined;
    $("repeat").checked = false;
    setBusy(false);
  }
}

let verified=new Set();
function restoreQueue(){
  if(!retryBatch||active)return;
  const list=$('retry-list');
  list.replaceChildren();
  const choices=[];
  for(const g of retryBatch.groups){
    const row=document.createElement('label'),box=document.createElement('input');
    const absent=!groups.some(item=>item.id===g.id);
    box.type='checkbox';box.disabled=absent;
    box.checked=!absent&&g.outcome!=='uncertain';
    const reason=absent?'недоступна':g.outcome==='uncertain'?'доставка не подтверждена':g.outcome==='failed'?'ограничена отправка':'ожидает';
    row.append(box,g.title+' · '+reason);list.append(row);choices.push([g,box]);
  }
  $('retry-apply').onclick=()=>{
    const chosen=choices.filter(([,box])=>box.checked&&!box.disabled).map(([g])=>g);
    if(!chosen.length)return alert('Отметьте хотя бы одну доступную группу.');
    const unsure=chosen.filter(g=>g.outcome==='uncertain');
    if(unsure.length&&!confirm('Вы проверили в Telegram, включая отложенные сообщения, что публикаций нет? При повторе возможны дубли.'))return;
    if(($('body').value.trim()||photos.length)&&!confirm('Заменить текущий черновик сохранённой очередью?'))return;
    verified=new Set(unsure.map(g=>g.id));
    resumingBatch=retryBatch;
    $('body').value=retryBatch.body;
    updatePhotos(retryBatch.files);
    $('interval').value=retryBatch.interval;
    $('publish-mode').value=retryBatch.first===null?'now':'schedule';
    $('schedule-date').value=retryBatch.first>Date.now()?localDateInput(retryBatch.first):'';
    $('repeat').checked=false;
    selected.clear();for(const g of chosen)selected.add(g.id);
    scheduleLabel();renderGroups();changed();$('retry-dialog').close();
    status('Восстановлено групп: '+selected.size+'. Проверьте объявление перед отправкой.');
  };
  $('retry-dialog').showModal();
}
function openSaved(mode) {
  studioMode = mode;
  $("saved-title").textContent = { templates: "Шаблоны", sets: "Наборы групп", schedules: "Отложенные публикации" }[mode];
  $("saved-name-label").hidden = mode === "schedules";
  $("reschedule-fields").hidden = true;
  $("save-current").hidden = mode === "schedules";
  $("new-template").hidden = mode !== "templates";
  $("saved-name").value = "";
  $("saved-note").textContent = ({
    templates: "Сохраните текст и фото под своим названием.",
    sets: "Отметьте группы в списке и сохраните этот выбор как набор.",
    schedules: "Время устройства. Для замены альбома, текста или групп отмените задание и отредактируйте его копию. Действие касается только выбранной группы. Прошедшая дата не подтверждает доставку.",
  })[mode];
  renderSaved();
  $("saved-dialog").showModal();
}

function templateFiles(items) {
  return items.map(item => new File([item.data], item.name, { type: item.data.type }));
}

function clearDraft() {
  if (($("body").value.trim() || photos.length) && !window.confirm("Очистить текст и фотографии черновика?")) return;
  $("body").value = "";
  updatePhotos();
  $("saved-dialog").close();
  $("body").focus();
}

function applySaved(name) {
  if (studioMode === "templates") {
    if (($("body").value.trim() || photos.length) && !window.confirm("Заменить текущий черновик шаблоном?")) return;
    $("body").value = savedTemplates[name].body;
    updatePhotos(templateFiles(savedTemplates[name].photos));
  } else {
    selected.clear();
    const ids = new Set(savedSets[name]);
    for (const group of groups) if (ids.has(group.id)) selected.add(group.id);
    renderGroups();
    changed();status(`Выбрано доступных групп из набора: ${selected.size} из ${ids.size}.`);
  }
  $("saved-dialog").close();
}

async function saveCurrent(copySource) {
  if (studioBusy) return;
  const name = safeName($("saved-name").value);
  const templates = studioMode === "templates";
  const mode = studioMode;
  const items = templates ? savedTemplates : savedSets;
  const existing = Object.keys(items).find(key => key.toLocaleLowerCase("ru") === name.toLocaleLowerCase("ru"));
  if (!name) {
    $("saved-note").textContent = "Введите название от 1 до 80 символов.";
    return;
  }
  if (copySource && existing) {
    $("saved-note").textContent = "Для копии введите новое название.";
    return;
  }
  const body = $("body").value.trim();
  if (templates && !copySource && !body && !photos.length || !templates && !selected.size) {
    $("saved-note").textContent = templates ? "Добавьте текст или фото." : "Выберите хотя бы одну группу.";
    return;
  }
  if (existing && !window.confirm(`Заменить «${existing}»?`)) return;
  if (existing) delete items[existing];
  items[name] = templates ? copySource ? items[copySource] :
    { body, photos: photos.map(file => ({ name: file.name, data: file })) } : [...selected];
  studioBusy = true;
  const saved = await saveLocal(mode, items);
  studioBusy = false;
  $("saved-note").textContent = saved ? `Сохранено: ${name}.` : "Сохранено до закрытия вкладки.";
  renderSaved();
}

async function scheduleAction(entry,action){
  const current=account;
  try{
    await navigator.locks.request('tgma-send-'+current.id,{ifAvailable:true},async lock=>{
      if(!lock)throw Error('Другая вкладка сейчас работает с очередью.');
      if(current!==account)return;
      if(storage){
        const stored=await storage.get('schedules')||[];
        if(current!==account)return;
        const signature=items=>JSON.stringify(items.map(e=>[e.group.id,e.date,e.ids,e.cancelled]));
        if(signature(stored)!==signature(stagedSchedules)){
          stagedSchedules=stored;renderSaved();
          throw Error('Расписание изменилось в другой вкладке. Проверьте список.');
        }
      }
      await action();
    });
  }catch(error){
    $('saved-note').textContent=error.errorMessage?errorText(error):error.message;
  }
}
async function editScheduled(entry,group){
  if(active||!entry.draft)return;
  const future=!entry.cancelled&&entry.date>Date.now();
  const question=future?'Отменить задание в группе «'+entry.group.title+'» в Telegram и заменить текущий черновик его копией? Новую версию нужно будет отправить вручную.':
    'Заменить черновик копией? Если время уже прошло, сначала проверьте в Telegram, не было ли сообщение отправлено.';
  if(!confirm(question))return;
  if(future){
    if(!group||!entry.ids.length||entry.date<=Date.now()+10000)throw Error('Проверьте задание в Telegram. До отправки слишком мало времени или нет доступа.');
    await cancelScheduled(client,group,entry.ids);
    entry.cancelled=true;
    await saveLocal('schedules',stagedSchedules);
    renderSaved();
  }
  $('body').value=entry.draft.body;updatePhotos(entry.draft.files);
  $('interval').value=entry.draft.interval;
  selected.clear();if(group)selected.add(group.id);
  $('publish-mode').value='schedule';$('repeat').checked=false;
  $('schedule-date').value=future?localDateInput(entry.date):'';
  scheduleLabel();renderGroups();await writeDraft();
  $('saved-dialog').close();$('body').focus();
  status('Проверьте текст, фото, группы и время. Для публикации подтвердите отправку.');
}

function renderSaved() {
  const list = $("saved-list");
  list.replaceChildren();
  if (studioMode === "schedules") {
    for (const entry of stagedSchedules) {
      const row = document.createElement("div");
      row.className = "saved-item";
      const future = entry.date > Date.now();
      row.textContent = `${entry.group.title} · ${new Date(entry.date).toLocaleString("ru")} · ${entry.cancelled
        ? "Отменено" : future ? "Запланировано" : "Время отправки прошло"}`;
      const group = groups.find(candidate => candidate.id === entry.group.id);
      if(entry.draft){
        row.append(document.createElement('br'),entry.draft.body.slice(0,80)||'Фото без подписи',' · фото: '+entry.draft.files.length);
        if(!future||entry.cancelled||group&&entry.ids.length)row.append(' ',makeButton(future&&!entry.cancelled?'Отменить и редактировать':'Открыть копию',()=>scheduleAction(entry,()=>editScheduled(entry,group))));
      }
      if (future && !entry.cancelled && group && entry.ids.length) {
        if (entry.ids.length === 1) row.append(" ", makeButton("Изменить время", () => {
          const field = $("reschedule-date");
          field.value = localDateInput(entry.date);
          $("reschedule-fields").hidden = false;
          $("reschedule-save").onclick = () => scheduleAction(entry,async () => {
            const button = $("reschedule-save");
            button.disabled = true;
            const date = new Date(field.value).getTime();
            try {
              scheduledTimes(date, 1, 1);
              if (entry.cancelled || entry.date <= Date.now()) throw new Error("Задание больше не ожидает отправки.");
              await rescheduleMessage(client, group, entry.ids[0], date);
              entry.date = date;
              await saveLocal("schedules", stagedSchedules);
              $("reschedule-fields").hidden = true;
              renderSaved();
            } catch (error) {
              $("saved-note").textContent = error.errorMessage ? errorText(error) : error.message;
            } finally {
              button.disabled = false;
            }
          });
        }));
        row.append(" ", makeButton("Отменить в Telegram", event => {
          const cancel=event.currentTarget;
          return scheduleAction(entry,async()=>{
          if (!window.confirm("Убрать отложенные сообщения из этой группы?")) return;
          cancel.disabled = true;
          try {
            await cancelScheduled(client, group, entry.ids);
            entry.cancelled = true;
            await saveLocal("schedules", stagedSchedules);
            renderSaved();
          } catch (error) {
            $("saved-note").textContent = errorText(error);
            renderSaved();
          }
          });
        }));
      }
      list.append(row);
    }
  } else {
    const mode = studioMode;
    const items = mode === "templates" ? savedTemplates : savedSets;
    for (const name of orderedNames(items)) {
      const row = document.createElement("div");
      row.className = "saved-item";
      row.textContent = mode === "templates" ? `${name} · фото: ${items[name].photos.length}`
        : `${name} · групп: ${items[name].length}`;
      const buttons = document.createElement("div");
      buttons.className = "row";
      buttons.append(makeButton("Открыть", () => applySaved(name)));
      if (mode === "templates") buttons.append(makeButton("Копия", () => {
        const value = window.prompt("Название копии", `${name.slice(0, 70)} — копия`);
        if (value !== null) {
          $("saved-name").value = value;
          void saveCurrent(name);
        }
      }));
      buttons.append(makeButton("Удалить", async () => {
        if (studioBusy || !window.confirm(`Удалить «${name}»?`)) return;
        delete items[name];
        studioBusy = true;
        await saveLocal(mode, items);
        studioBusy = false;
        renderSaved();
      }));
      row.append(buttons);
      list.append(row);
    }
  }
  if (!list.children.length) list.textContent = "Список пока пуст.";
}

let signingOut = false;
// Local cleanup always runs, even when Telegram cannot be reached or the
// session was already revoked. Otherwise the saved copy and tab state remain.
async function signOut({ remote, reason }) {
  if (signingOut || !client) return;
  signingOut = true;
  const current = client, owner = account, wipe = $("wipe-local").checked;
  $("logout").disabled = true;
  active?.abort();
  try {
    if (dirty && reason !== "lost") await writeDraft().catch(() => {});
    let confirmed = false;
    if (remote) {
      status("Завершаю сеанс Telegram…");
      try {
        await Promise.race([current.invoke(new Api.auth.LogOut()),
          new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 15000))]);
        confirmed = true;
      } catch {}
    }
    let removed = true;
    try { if (await vault("get")) await vault("delete"); } catch { removed = false; }
    // Reset first: it stops draft timers and flushes pending Finder settings,
    // so nothing is written back after the account data is wiped.
    savedState(false);
    resetSession();
    await current.disconnect().catch(() => {});
    let wiped = !wipe;
    if (wipe) {
      try {
        const db = await openStorage();
        try { await deleteAccount(db, String(owner.id)); } finally { db.close(); }
        const prefix = "tgma.fix." + owner.id + ".";
        for (const key of Object.keys(localStorage)) if (key.startsWith(prefix)) localStorage.removeItem(key);
        wiped = true;
      } catch {}
    }
    const notes = [reason === "lost" ? "Сеанс Telegram завершён на другом устройстве или истёк. Войдите заново."
      : confirmed ? "Сеанс завершён." : "Вы вышли на этом устройстве, но Telegram не подтвердил завершение сеанса. Завершите его в Telegram → Настройки → Устройства."];
    if (!removed) notes.push("Сохранённый вход удалить не удалось. Очистите данные сайта.");
    if (wipe) notes.push(wiped ? "Данные аккаунта удалены с устройства." : "Не все локальные данные удалось удалить.");
    status(notes.join(" "), !removed || !wiped || (remote && !confirmed) || reason === "lost");
  } finally {
    signingOut = false;
    $("logout").disabled = false;
  }
}

function resetSession() {
  client = undefined;
  account = undefined;
  recentFolders = []; drawFolders(); $("import-result").textContent = "";
  draftReady = false; dirty = false; clearTimeout(draftTimer); draftVersion++; verified.clear();
  $("pub-progress").hidden = true; $("pub-wait").textContent = ""; $("retry-list").replaceChildren();
  $("saved-list").replaceChildren(); $("gallery-img").removeAttribute("src");
  for (const id of ["confirm", "saved-dialog", "retry-dialog", "gallery", "protect"]) if ($(id).open) $(id).close();
  clearDirectory(); cachedStats = null; market.logout();
  selected.clear();
  ledger.clear();
  postedAt.clear();
  groups = [];
  nextSendAt = 0;
  $("body").value = "";
  $("journal").replaceChildren();
  updatePhotos();
  storage = undefined;
  retryBatch = undefined;
  resumingBatch = undefined;
  journalEntries = [];
  savedTemplates = {};
  savedSets = {};
  stagedSchedules = [];
  availableFolders = [];
  $("wipe-local").checked = false;
  $("resume").hidden = true;
  $("connected").hidden = true;
  $("workspace").hidden = true;
  login.hidden = false;
  $("account-title").textContent = "Вход в Telegram";
}

function canStartApp() {
  return window.self === window.top && window.isSecureContext;
}

let market,cachedStats,clearDirectory=()=>{};
function directorySession(){
  const blocked=Boolean(active||loading()||market.updating()||studioBusy);
  if(!$('directory').open)cachedStats=null;
  return {groups,logged:Boolean(account&&client),blocked,ids:market.selection(),
    get stats(){return cachedStats??=market.directoryStats()}};
}
async function directorySet(ids,city){
  const proposed=window.prompt('Название набора. Проверьте правила каждой группы перед отправкой.',city+' · Барахолки');
  if(proposed===null)return '';
  const name=safeName(proposed);
  if(!name)return 'Введите название длиной от 1 до 80 символов.';
  if(Object.keys(savedSets).some(k=>k.toLowerCase()===name.toLowerCase()))return 'Такой набор уже есть. Выберите другое название.';
  savedSets[name]=ids;
  const saved=await saveLocal('sets',savedSets);
  return 'Набор «'+name+'» создан. Откройте Publisher → «Наборы».'+(saved?'':' Доступен только в этой вкладке.');
}
function startApp() {
  if (!canStartApp()) {
    $("boot-status").textContent = "Откройте TG Market Assistant отдельной вкладкой по защищённому адресу.";
    $("boot-status").hidden = false;
    return;
  }
  const app = $("app");
  market = createMarket(()=>client,()=>Boolean(active),authLost,loadGroups);
  app.inert = false;
  app.hidden = false;
  clearDirectory=setupDirectory({session:directorySession,refresh:loadGroups,add:market.addGroups,save:directorySet});
  publisherTools();setupGuide();
  setupVault();
  login.addEventListener("submit", signIn);
  $("search").addEventListener("input", renderGroups);
  $("folders").addEventListener("change", renderGroups);
  $("publish-mode").addEventListener("change", scheduleLabel);
  $("schedule-date").addEventListener("input", scheduleLabel);
  $("open-templates").addEventListener("click", () => openSaved("templates"));
  $("open-sets").addEventListener("click", () => openSaved("sets"));
  $("open-schedule").addEventListener("click", () => openSaved("schedules"));
  $("save-current").addEventListener("click", () => saveCurrent());
  $("new-template").addEventListener("click", clearDraft);
  $("resume").addEventListener("click", restoreQueue);
  $("reload").addEventListener("click", loadGroups);
  $("review").addEventListener("click", publish);
  $("stop").addEventListener("click", () => active?.abort());
  $("photo").addEventListener("change", () => {
    const files = Array.from($("photo").files);
    $('photo').value='';
    addImages(files);
  });
  $("logout").addEventListener("click", () => signOut({ remote: true }));
  $("brand").addEventListener("click", event => {
    // Reloading would silently end a session that was not saved.
    event.preventDefault();
    if (account) $("find-tab").click(); else window.scrollTo(0, 0);
  });
  window.addEventListener("beforeunload", event => {
    if (account && !remembered) { event.preventDefault(); event.returnValue = true; }
  });
  status("Веб-версия готова к подключению.");
}
startApp();
