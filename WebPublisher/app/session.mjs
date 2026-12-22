// Sign-in, saved encrypted login, lock and sign-out.
import {drawFolders, updatePhotos, waitNotice, writeDraft} from "./draft.mjs";
import {$, appState, credential, field, ledger, login, postedAt, saveLocal, selected, status} from "./context.mjs";
import {seal, unseal, vault} from "../vault.mjs";
import {Api, TelegramClient, WebSocketTransport} from "teleproto";
import {StringSession} from "teleproto/sessions/index.js";
import {loadLocal} from "./sending.mjs";
import {loadGroups} from "./groups.mjs";
import {deleteAccount, openStorage} from "../storage.mjs";

// Telegram answers with these codes when the session was ended elsewhere
// (Settings → Devices), expired or the account was deactivated.
const authLostCodes = /^(AUTH_KEY_UNREGISTERED|AUTH_KEY_INVALID|AUTH_KEY_DUPLICATED|SESSION_REVOKED|SESSION_EXPIRED|USER_DEACTIVATED(?:_BAN)?)$/;
export function authLost(error) {
  if (!authLostCodes.test(error?.errorMessage ?? "") || !appState.account || !appState.client) return false;
  queueMicrotask(() => signOut({ remote: false, reason: "lost" }));
  return true;
}

export function errorText(error) {
  const code = error?.errorMessage;
  if (authLost(error)) return "Сеанс Telegram завершён на другом устройстве. Войдите заново.";
  const waits = typeof code === "string" && /^(FLOOD_WAIT|SLOWMODE_WAIT)(?:_(\d+))?$/.exec(code);
  if (waits) {
    const seconds = Number(error.seconds || waits[2]);
    if (seconds > 0) appState.nextSendAt = Math.max(appState.nextSendAt, Date.now() + seconds * 1000);
    if(appState.account&&appState.nextSendAt){waitNotice();void saveLocal('sendWait',appState.nextSendAt)}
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
    CODE_INVALID: "Код из письма не подошёл.",
    EMAIL_INVALID: "Telegram не принял этот адрес почты.",
    EMAIL_NOT_ALLOWED: "Telegram не разрешил использовать этот адрес почты.",
    EMAIL_VERIFY_EXPIRED: "Код из письма истёк. Начните вход заново.",
    EMAIL_HASH_EXPIRED: "Код из письма истёк. Начните вход заново.",
    PHONE_NUMBER_UNOCCUPIED: "Этот номер не зарегистрирован в Telegram. Сначала создайте аккаунт в приложении Telegram.",
    PHONE_NUMBER_FLOOD: "Слишком много запросов кода для этого номера. Попробуйте позже.",
    API_ID_PUBLISHED_FLOOD: "Telegram заблокировал этот API ID. Создайте новый на my.telegram.org.",
    UPDATE_APP_TO_LOGIN: "Telegram разрешает вход в этот аккаунт только из официального приложения.",
  };
  if (Object.hasOwn(messages, code)) return messages[code];
  // Steps the web version cannot complete, reported by the Telegram library.
  if (/payment/i.test(error?.message)) return "Telegram требует платную отправку кода для этого номера. Войдите в него из официального приложения Telegram.";
  // Unknown Telegram codes are shown as is, so the cause can be found.
  if (typeof code === "string" && /^[A-Z0-9_]{3,60}$/.test(code)) return "Telegram отклонил запрос: " + code + ".";
  return "Telegram не завершил запрос. Проверьте соединение и попробуйте снова.";
}

let retryNote = "";
// kind: "code", "password", "email" (address for a new login email) or
// "emailCode" (code that Telegram sent to the login email).
function askCredential(kind, info = {}) {
  const password = kind === "password";
  const texts = {
    code: ["Код подтверждения", "Код Telegram", info.viaApp ? "Код пришёл в служебное сообщение в приложении Telegram." : "Введите код, который отправил Telegram."],
    password: ["Облачный пароль", "Пароль Telegram", "Введите пароль двухэтапной защиты."],
    email: ["Почта для входа", "Адрес почты", "Telegram просит привязать почту для входа в этот аккаунт. На неё придёт код."],
    emailCode: ["Код из письма", "Код из письма", "Telegram отправил код на почту " + (info.emailPattern || "аккаунта") + "."],
  }[kind];
  $("credential-title").textContent = texts[0];
  $("credential-label").textContent = texts[1];
  $("credential-hint").textContent = (retryNote ? retryNote + " " : "") + texts[2];
  $("credential-hint").dataset.error = String(Boolean(retryNote));
  retryNote = "";
  field.type = password ? "password" : kind === "email" ? "email" : "text";
  field.inputMode = password ? "text" : kind === "email" ? "email" : "numeric";
  field.autocomplete = password ? "off" : kind === "email" ? "email" : "one-time-code";
  field.value = "";
  return new Promise(resolve => {
    const done = event => {
      if (event.type === "submit" || event.type === "cancel") event.preventDefault();
      const value = event.type === "submit" ? field.value : "";
      if (!value) appState.loginCancelled = true;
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


function savedState(enabled){
  appState.remembered=enabled;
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
export async function setupVault(){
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
  appState.account=me;
  appState.client=attempt;
  login.reset();
  login.hidden=true;
  $('unlock').hidden=true;
  $('account-title').textContent='Аккаунт Telegram';
  $('connected').hidden=false;
  await appState.market.connected(String(appState.account.id));
  $('account-name').textContent=[appState.account.firstName,appState.account.lastName].filter(Boolean).join(' ')||'Личный аккаунт';
  await loadLocal();
  await loadGroups();
}
function promptSave(){
  if(!appState.client||appState.remembered||appState.active)return;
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
    const box=await seal({apiId:appState.client.apiId,apiHash:appState.client.apiHash,session:appState.client.session.save()},password);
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
  if(appState.client||!canStartApp())return;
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
  if(!appState.active&&appState.remembered&&confirm('Заблокировать вкладку?'))(appState.dirty?writeDraft():Promise.resolve()).then(()=>location.reload());
};

export async function signIn(event) {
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
  appState.loginCancelled = false;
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
      phoneCode: viaApp => askCredential("code", { viaApp }),
      password: () => askCredential("password"),
      // Accounts with a login email get the code by email; some accounts must
      // first add an email before Telegram sends any code.
      emailAddress: () => askCredential("email"),
      emailVerification: options => askCredential("emailCode", options),
      onError: error => {
        // A mistyped code or password is asked again with the same code.
        // Restarting would request a new code and can trigger Telegram limits.
        if (!appState.loginCancelled && /^(PHONE_CODE_INVALID|PASSWORD_HASH_INVALID|CODE_INVALID|EMAIL_INVALID)$/.test(error?.errorMessage) && ++retries < 5) {
          retryNote = errorText(error) + " Попробуйте ещё раз.";
          return false;
        }
        lastError = error;
        status(appState.loginCancelled ? "Вход отменён." : errorText(error), !appState.loginCancelled);
        return true;
      },
    });
    if (lastError || !await attempt.checkAuthorization()) throw lastError ?? new Error("Unauthorized");
    await activate(attempt);
    if(remember)promptSave();
  } catch (error) {
    await attempt?.disconnect().catch(() => {});
    status(appState.loginCancelled ? "Вход отменён." : errorText(lastError ?? error), !appState.loginCancelled);
  } finally {
    submit.disabled = false;
  }
}

let signingOut = false;
// Local cleanup always runs, even when Telegram cannot be reached or the
// session was already revoked. Otherwise the saved copy and tab state remain.
export async function signOut({ remote, reason }) {
  if (signingOut || !appState.client) return;
  signingOut = true;
  const current = appState.client, owner = appState.account, wipe = $("wipe-local").checked;
  $("logout").disabled = true;
  appState.active?.abort();
  try {
    if (appState.dirty && reason !== "lost") await writeDraft().catch(() => {});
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
  appState.client = undefined;
  appState.account = undefined;
  appState.recentFolders = []; drawFolders(); $("import-result").textContent = "";
  appState.draftReady = false; appState.dirty = false; clearTimeout(appState.draftTimer); appState.draftVersion++; appState.verified.clear();
  $("pub-progress").hidden = true; $("pub-wait").textContent = ""; $("retry-list").replaceChildren();
  $("saved-list").replaceChildren(); $("gallery-img").removeAttribute("src");
  for (const id of ["confirm", "saved-dialog", "retry-dialog", "gallery", "protect"]) if ($(id).open) $(id).close();
  appState.clearDirectory(); appState.cachedStats = null; appState.market.logout();
  selected.clear();
  ledger.clear();
  postedAt.clear();
  appState.groups = [];
  appState.nextSendAt = 0;
  $("body").value = "";
  $("journal").replaceChildren();
  updatePhotos();
  appState.storage = undefined;
  appState.retryBatch = undefined;
  appState.resumingBatch = undefined;
  appState.journalEntries = [];
  appState.savedTemplates = {};
  appState.savedSets = {};
  appState.stagedSchedules = [];
  appState.availableFolders = [];
  $("wipe-local").checked = false;
  $("resume").hidden = true;
  $("connected").hidden = true;
  $("workspace").hidden = true;
  login.hidden = false;
  $("account-title").textContent = "Вход в Telegram";
}

export function canStartApp() {
  return window.self === window.top && window.isSecureContext;
}
