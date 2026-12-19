import {beginProgress,loading} from "./progress.mjs";
import {seal,unseal,vault} from "./vault.mjs";
import { setupGuide } from "./guide.mjs";
import { createMarket } from "./market.mjs";
import { Api, TelegramClient, WebSocketTransport } from "teleproto";
import { StringSession } from "teleproto/sessions/index.js";
import { runQueue, waitForEvent, waitSeconds } from "./queue.mjs";
import { accountStorage, openStorage, orderedNames, remainingGroups, safeName, scheduledTimes } from "./storage.mjs";
import { cancelScheduled, groupFolders, preparePhoto, rescheduleMessage, scheduledIds, sendPost } from "./transport.mjs";

const $ = id => document.getElementById(id);
const login = $("login");
const field = $("credential-value");
const credential = $("credential");
const confirmation = $("confirm");
const selected = new Set();
const ledger = new Map();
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

function errorText(error) {
  const code = error?.errorMessage;
  const waits = typeof code === "string" && /^(FLOOD_WAIT|SLOWMODE_WAIT)(?:_(\d+))?$/.exec(code);
  if (waits) {
    const seconds = Number(error.seconds || waits[2]);
    if (seconds > 0) nextSendAt = Math.max(nextSendAt, Date.now() + seconds * 1000);
    return seconds > 0 ? `Telegram просит подождать ${seconds} сек.` : "Telegram ограничил отправку.";
  }
  const messages = {
    PHONE_CODE_INVALID: "Код Telegram не подошёл.",
    PHONE_CODE_EXPIRED: "Код истёк. Начни вход заново.",
    PASSWORD_HASH_INVALID: "Облачный пароль не подошёл.",
    API_ID_INVALID: "Проверь API ID и API hash.",
    PHONE_NUMBER_INVALID: "Проверь номер телефона.",
    CHAT_WRITE_FORBIDDEN: "Telegram запретил отправку в эту группу.",
    CHAT_SEND_MEDIA_FORBIDDEN: "В этой группе нельзя отправлять фотографии.",
    SEND_AS_PEER_INVALID: "Telegram не разрешил публикацию от твоего имени в этой группе.",
    USER_BANNED_IN_CHANNEL: "Доступ к отправке в эту группу ограничен.",
    PEER_FLOOD: "Telegram ограничил отправку для аккаунта.",
    SCHEDULE_DATE_INVALID: "Выбранное время уже прошло или Telegram отклонил дату.",
    SCHEDULE_TOO_MUCH: "В этой группе заполнена очередь отложенных сообщений.",
    SCHEDULE_BOT_NOT_ALLOWED: "Telegram отклонил постановку в расписание.",
    CHAT_SEND_PHOTOS_FORBIDDEN: "В этой группе нельзя отправлять фотографии.",
  };
  return Object.hasOwn(messages, code) ? messages[code] : "Telegram не завершил запрос. Проверь соединение и попробуй снова.";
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

function drawJournal() {
  $("journal").replaceChildren(...journalEntries.map(entry => {
    const row = document.createElement("li");
    row.textContent = `${new Date(entry.date).toLocaleString("ru")} · ${entry.message}`;
    if (entry.error) row.className = "error";
    return row;
  }));
}

async function journal(message, error = false) {
  journalEntries.unshift({ date: Date.now(), message, error });
  journalEntries = journalEntries.slice(0, 100);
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
  drawJournal();
  $("resume").hidden = !retryBatch?.groups.length;
}

function askCredential(password, viaApp) {
  $("credential-title").textContent = password ? "Облачный пароль" : "Код подтверждения";
  $("credential-label").textContent = password ? "Пароль Telegram" : "Код Telegram";
  $("credential-hint").textContent = password ? "Введи пароль двухэтапной защиты."
    : viaApp ? "Код пришёл в служебное сообщение в приложении Telegram."
      : "Введи код, который отправил Telegram.";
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
  let attempt,opened=false;
  try{
    status('Проверяю локальный пароль…');
    const {session,apiId,apiHash}=await unseal(await vault('get'),password);
    opened=true;
    attempt=createClient(session,apiId,apiHash);
    status('Восстанавливаю соединение…');
    await attempt.connect();
    if(!await attempt.checkAuthorization())throw Error('Unauthorized');
    await activate(attempt);
  }catch{
    await attempt?.disconnect().catch(()=>{});
    status(opened?'Не удалось восстановить сеанс. Проверьте сеть. Если Telegram завершил сеанс, удалите локальную копию и войдите заново.':'Неверный пароль или сохранённые данные недоступны.',true);
  }finally{controls.forEach(el=>el.disabled=false)}
};
$('forget').onclick=async()=>{
  $('local-pass').value='';
  if(!confirm('Удалить локальную копию и войти заново? Сеанс Telegram останется активным. Завершите его в Telegram → Настройки → Устройства.'))return;
  try{await vault('delete');loginMode(false);status('Локальная копия удалена.')}catch{status('Не удалось удалить данные браузера.',true)}
};
$('lock').onclick=()=>{
  if(!active&&remembered&&confirm('Заблокировать вкладку? Несохранённый черновик и текущая выдача будут очищены.'))location.reload();
};

async function signIn(event) {
  event.preventDefault();
  const submit = login.querySelector("button");
  if (submit.disabled || !canStartApp()) return;
  const apiId = Number($("api-id").value);
  const hashField = $("api-hash");
  const apiHash = hashField.value.trim();
  hashField.value = "";
  const phone = $("phone").value.replace(/[ ()-]/g, "");
  if (!Number.isInteger(apiId) || apiId < 1 || apiId > 2147483647 ||
      !/^[a-f\d]{32}$/i.test(apiHash) || !/^\+[1-9]\d{6,14}$/.test(phone)) {
    status("Проверь API ID, API hash и телефон с международным кодом.", true);
    return;
  }
  hashField.value = "";
  submit.disabled = true;
  loginCancelled = false;
  let lastError;
  let attempt;
  try {
    const remember=$('remember').checked;
    attempt=createClient("",apiId,apiHash);
    status("Подключаюсь к Telegram…");
    await attempt.start({
      phoneNumber: async () => phone,
      phoneCode: viaApp => askCredential(false, viaApp),
      password: () => askCredential(true),
      onError: error => {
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
    status(`Групп загружено: ${groups.length}.`);
    progress.finish(folderError?'Группы загружены без папок':'Группы загружены', 'Групп: '+groups.length+(folderError?' · Нажмите «Обновить папки», чтобы повторить.':' · Папок: '+availableFolders.length),folderError);
  } catch (error) {
    if (client === current) {
      status(errorText(error), true);
      $('info').textContent='Не удалось загрузить группы. Нажмите «Обновить папки».';
      progress.finish('Ошибка загрузки групп',errorText(error),true);
    }
  } finally {
    $("reload").disabled = Boolean(active);
  }
}

function renderGroups() {
  const container = $("groups");
  const query = $("search").value.trim().toLocaleLowerCase("ru");
  const folder = availableFolders.find(item => item.id === $("folders").value);
  container.replaceChildren();
  for (const group of groups) {
    if (folder && !folder.ids.has(group.id) || !group.title.toLocaleLowerCase("ru").includes(query)) continue;
    const label = document.createElement("label");
    label.className = "group";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = selected.has(group.id);
    input.disabled = Boolean(active);
    input.addEventListener("change", () => {
      if (input.checked) selected.add(group.id);
      else selected.delete(group.id);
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
}

function askToSend(targets, body, interval, times) {
  $("summary").textContent = `${$("account-name").textContent} · пауза ${interval} сек.`;
  const list = $("target-summary");
  list.replaceChildren(...targets.map((group, index) => {
    const item = document.createElement("li");
    item.textContent = times ? `${group.title} · ${new Date(times[index]).toLocaleString("ru")}` : group.title;
    return item;
  }));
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
    : "Выбери дату и местное время первой публикации.";
}

function setBusy(enabled) {
  for (const id of ["logout", "lock", "save-session", "reload", "body", "photo", "interval", "publish-mode", "schedule-date",
    "open-templates", "open-sets", "resume", "open-schedule", "repeat"]) $(id).disabled = enabled;
  $("stop").disabled = !enabled;
  showPhotos($("photo-list"), true);
  renderGroups();
}

async function publish() {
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
      || !Number.isInteger(interval) || interval < 1 || interval > 86400) {
    status("Проверь группы, объявление и интервал. Лимит — 1024 символа с фото или 4096 без фото.", true);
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

  const prior = new Set(retryBatch?.groups.filter(group => group.outcome !== "uncertain").map(group => group.id));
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
  resumingBatch = undefined;
  const outcomes = new Map();
  retryBatch = { groups: pending, body, files, interval, first };
  const persistQueue = async () => {
    retryBatch.groups = remainingGroups(pending, outcomes);
    $("resume").hidden = !retryBatch.groups.length;
    await saveLocal("retry", retryBatch);
  };
  await persistQueue();
  try {
    const identity = await messageIdentity(body, files);
    let uploads;
    const result = await runQueue({
      groups: targets, identity, ledger, signal, repeat,
      rejected: error => error.definitelyNotSent || /^(FLOOD_WAIT|SLOWMODE_WAIT|PEER_FLOOD|CHAT_WRITE_FORBIDDEN|CHAT_SEND_[A-Z_]+_FORBIDDEN|SCHEDULE_DATE_INVALID|SCHEDULE_TOO_MUCH|SEND_AS_PEER_INVALID)(?:_\d+)?$/.test(error.errorMessage ?? ""),
      pause: sig => {
        if (times) return Promise.resolve();
        status(`Пауза между отправками: ${interval} сек.`);
        return waitSeconds(interval, sig);
      },
      beforeSend: async (sig, group) => {
        await waitForEvent(document, "visibilitychange", () => !document.hidden, sig);
        if (sig.aborted) return;
        if (!uploads) {
          uploads = [];
          for (const file of files) {
            if (sig.aborted) return;
            status(`Загружаю фото ${uploads.length + 1} из ${files.length}…`);
            uploads.push(await client.uploadFile({ file: await preparePhoto(file), workers: 1 }));
          }
        }
        if (group.when && group.when <= Date.now() + 5000) {
          throw new Error("Время отложенного сообщения уже наступило. Выбери новое время и продолжи очередь.");
        }
      },
      record: async (group, outcome) => {
        outcomes.set(group.id, outcome);
        await saveLocal("ledger", [...ledger]);
        await persistQueue();
      },
      send: async group => {
        status(`Отправляю в «${group.title}»…`);
        const response = await sendPost(client, group, body, uploads,
          group.when ? Math.floor(group.when / 1000) : undefined);
        if (group.when) {
          stagedSchedules.unshift({ group: { id: group.id, title: group.title }, date: group.when,
            ids: scheduledIds(response) });
          await saveLocal("schedules", stagedSchedules);
        }
      },
      notify: async (group, outcome, error) => {
        if (outcome === "already") outcomes.set(group.id, "sent");
        if (outcome === "uncertain") outcomes.set(group.id, "uncertain");
        const messages = {
          already: "уже отправлено",
          uncertain: "доставка не подтверждена, проверь группу в Telegram",
          sent: times ? "принято планировщиком Telegram" : "опубликовано",
        };
        await journal(`${group.title} · ${messages[outcome] ?? `Проверь доставку. ${errorText(error)}`}`,
          outcome === "failed" || outcome === "uncertain");
      },
    });
    const final = result.failed || signal.aborted ? "Очередь остановлена" : "Очередь завершена";
    status(`${final}. ${times ? "Запланировано" : "Отправлено"}: ${result.sent}.`, result.failed);
  } catch (error) {
    status(error?.message?.startsWith("Время отложенного") ? error.message : errorText(error), true);
  } finally {
    await persistQueue();
    active = undefined;
    $("repeat").checked = false;
    setBusy(false);
  }
}

function restoreQueue() {
  if (!retryBatch || active) return;
  const pending = retryBatch.groups.filter(group => group.outcome !== "uncertain");
  if (!pending.length) {
    status("Проверь неподтверждённые отправки в самих группах Telegram.", true);
    return;
  }
  if (($("body").value.trim() || photos.length) && !window.confirm("Открыть сохранённую очередь вместо черновика?")) return;
  resumingBatch = retryBatch;
  $("body").value = retryBatch.body;
  updatePhotos(retryBatch.files);
  $("interval").value = String(retryBatch.interval);
  $("publish-mode").value = retryBatch.first === null ? "now" : "schedule";
  $("schedule-date").value = retryBatch.first > Date.now() ? localDateInput(retryBatch.first) : "";
  selected.clear();
  for (const group of pending) if (groups.some(item => item.id === group.id)) selected.add(group.id);
  scheduleLabel();
  renderGroups();
  status(`Очередь восстановлена. Доступно групп: ${selected.size} из ${pending.length}. Проверь объявление перед отправкой.`);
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
    templates: "Сохрани текст и фото под своим названием.",
    sets: "Отметь группы на главном экране и сохрани этот выбор как набор.",
    schedules: "Ранее принятые Telegram задания для этого аккаунта. Время показано по часам устройства.",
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
    status(`Выбрано доступных групп из набора: ${selected.size} из ${ids.size}.`);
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
    $("saved-note").textContent = "Введи название от 1 до 80 символов.";
    return;
  }
  if (copySource && existing) {
    $("saved-note").textContent = "Для копии введи новое название.";
    return;
  }
  const body = $("body").value.trim();
  if (templates && !copySource && !body && !photos.length || !templates && !selected.size) {
    $("saved-note").textContent = templates ? "Добавь текст или фото." : "Выбери хотя бы одну группу.";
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
      if (future && !entry.cancelled && group && entry.ids.length) {
        if (entry.ids.length === 1) row.append(" ", makeButton("Изменить время", () => {
          const field = $("reschedule-date");
          field.value = localDateInput(entry.date);
          $("reschedule-fields").hidden = false;
          $("reschedule-save").onclick = async () => {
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
          };
        }));
        row.append(" ", makeButton("Отменить в Telegram", async event => {
          if (!window.confirm("Убрать отложенные сообщения из этой группы?")) return;
          event.currentTarget.disabled = true;
          try {
            await cancelScheduled(client, group, entry.ids);
            entry.cancelled = true;
            await saveLocal("schedules", stagedSchedules);
            renderSaved();
          } catch (error) {
            $("saved-note").textContent = errorText(error);
            renderSaved();
          }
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

function canStartApp() {
  return window.self === window.top && window.isSecureContext;
}

let market;
function startApp() {
  if (!canStartApp()) {
    $("boot-status").textContent = "Открой TG Market Assistant отдельной вкладкой по защищённому адресу.";
    $("boot-status").hidden = false;
    return;
  }
  const app = $("app");
  market = createMarket(()=>client,()=>Boolean(active));
  app.inert = false;
  app.hidden = false;
  setupGuide();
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
    const valid = file => ["image/jpeg", "image/png"].includes(file.type) && file.size > 0 &&
      file.size <= 10 * 1024 * 1024;
    if (!files.every(valid) || files.length + photos.length > 10) {
      $("photo").value = "";
      status("Добавь до 10 фото JPEG или PNG по 10 МБ каждое.", true);
      return;
    }
    updatePhotos([...photos, ...files]);
  });
  $("logout").addEventListener("click", async () => {
    $("logout").disabled = true;
    try {
      await client.invoke(new Api.auth.LogOut());
      let removed=true;
      if(remembered)try{await vault('delete')}catch{removed=false}
      savedState(false);
      await client.disconnect().catch(() => {});
      client = undefined;
      account = undefined;
      market.logout();
      selected.clear();
      ledger.clear();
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
      $("resume").hidden = true;
      $("connected").hidden = true;
      $("workspace").hidden = true;
      login.hidden = false;
      $('account-title').textContent='Вход в Telegram';
      status(removed?"Сеанс завершён.":"Сеанс завершён, но копию в браузере удалить не удалось.",!removed);
    } catch (error) {
      status(errorText(error), true);
    } finally {
      $("logout").disabled = false;
    }
  });
  status("Веб-версия готова к подключению.");
}
startApp();
