// Sign-in, saved encrypted login, lock and sign-out.
import {drawFolders, updatePhotos, waitNotice, writeDraft} from "./draft.mjs";
import {$, appState, credential, field, ledger, login, postedAt, saveLocal, selected, status} from "./context.mjs";
import {seal, unseal, vault} from "../vault.mjs";
import {Api, TelegramClient} from "teleproto";
import {LoggedWebSocketTransport, netEvents, netSummary, resetNetLog} from "./net-log.mjs";
import {deviceInfo} from "../device-info.mjs";
/* global __TGMA_VERSION__ */
const device = deviceInfo(navigator, typeof __TGMA_VERSION__ === "string" ? __TGMA_VERSION__.replace(/\.0$/, "") : "");
import {StringSession} from "teleproto/sessions/index.js";
import {loadLocal} from "./sending.mjs";
import {loadGroups} from "./groups.mjs";
import {deleteAccount, openStorage} from "../storage.mjs";
import {drawQr, ownKeyMode, qrMode, readKey, readPhone, resetLoginUi, sharedKey, showQr} from "./login-ui.mjs";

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
    OTHER_ACCOUNT: "Этот номер относится к другому аккаунту. Подключите Publisher тем же аккаунтом, что и Finder.",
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
  if (appState.loginCancelled) return Promise.resolve("");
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
  if(!enabled)appState.vaultStale=false;
  $('lock').hidden=!enabled;
  $('save-session').hidden=enabled&&!appState.vaultStale;
  $('save-session').textContent=appState.vaultStale?'Запомнить и Publisher':'Запомнить меня';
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
    connectionRetries:2,requestRetries:2,floodSleepThreshold:0,transport:new LoggedWebSocketTransport(),...device
  });
  instance.setLogLevel('none');
  return instance;
}
// shared: signed in with the site's Finder key, which is used only for
// reading. Publisher then needs its own session with a personal key.
async function activate(attempt,{shared=false,sender}={}){
  const me=await attempt.getMe();
  if(!me||me.bot)throw Error('Unauthorized');
  appState.account=me;
  appState.client=attempt;
  appState.shared=shared;
  appState.sender=shared?sender:attempt;
  updateGate();
  login.reset();
  resetLoginUi();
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
  if(!appState.client||(appState.remembered&&!appState.vaultStale)||appState.active)return;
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
    const own=appState.sender&&appState.sender!==appState.client?appState.sender:undefined;
    const box=await seal({apiId:appState.client.apiId,apiHash:appState.client.apiHash,session:appState.client.session.save(),shared:appState.shared,
      sender:own&&{apiId:own.apiId,apiHash:own.apiHash,session:own.session.save()}},password);
    // A saved copy without Publisher is replaced by the new one.
    if(appState.vaultStale)await vault('delete');
    await vault('save',box);
    appState.vaultStale=false;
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
    const {session,apiId,apiHash,shared,sender}=await unseal(await vault('get'),password);
    opened=true;
    attempt=createClient(session,apiId,apiHash);
    status('Восстанавливаю соединение…');
    await attempt.connect();
    if(!await attempt.checkAuthorization()){revoked=true;throw Error('Unauthorized')}
    // The Publisher session is optional: if it was ended, Finder still opens.
    let own;
    if(shared&&sender){
      own=createClient(sender.session,sender.apiId,sender.apiHash);
      try{await own.connect();if(!await own.checkAuthorization())throw Error()}catch{await own.disconnect().catch(()=>{});own=undefined}
    }
    await activate(attempt,{shared:Boolean(shared),sender:own});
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

// Callbacks shared by every phone sign-in: code, cloud password and email.
// Steps of a sign-in shown in the status line. Waiting for Telegram is limited
// per step; time spent typing a code or scanning a QR code does not count.
const stepLimit = 40000;
const stepNames = { connect: "подключение", code: "запрос кода", migrate: "переход на другой сервер Telegram", check: "проверка кода", password: "проверка пароля", qr: "подготовка QR-кода", account: "загрузка аккаунта" };
let activeWatch;
function watchLogin(attempt) {
  resetNetLog();
  $("net-details").hidden = true;
  let timer, current = "connect", connects = 0, stop;
  const stopped = new Promise((_, reject) => { stop = reject; });
  stopped.catch(() => {});
  const arm = () => {
    clearTimeout(timer);
    timer = setTimeout(() => stop(Object.assign(new Error("Login timeout"), { loginStep: current })), stepLimit);
  };
  const watch = {
    step(name, text) { current = name; status(text); arm(); },
    pause() { clearTimeout(timer); },
    cancel() { appState.loginCancelled = true; clearTimeout(timer); stop(new Error("AUTH_USER_CANCEL")); },
    // The library keeps no timeout of its own, so the flow is raced against the watch.
    run(flow) { flow.catch(() => {}); return Promise.race([flow, stopped]); },
    done() { clearTimeout(timer); if (activeWatch === watch) activeWatch = undefined; },
  };
  // A second connection during sign-in means Telegram moved the account to another data center.
  attempt.onConnecting?.(() => {
    if (++connects > 1) watch.step("migrate", "Переключаюсь на другой сервер Telegram…");
  });
  activeWatch = watch;
  return watch;
}
function timeoutText(error) {
  const step = error.loginStep, base = `Telegram не ответил за ${stepLimit / 1000} секунд (шаг: ${stepNames[step] ?? step}).`;
  // Without a connection a QR code does not help: it needs the same connection.
  if (step === "connect" || step === "migrate" || step === "qr") {
    showNetDetails();
    return `${base} ${netSummary()} Проверьте интернет, VPN или прокси. Подробности ниже.`;
  }
  return `${base} Проверьте интернет и попробуйте снова. Если повторяется, войдите по QR-коду.`;
}
// Technical details for a failed connection: events with times, browser name.
function showNetDetails() {
  const box = $("net-details");
  box.querySelector("pre").textContent = [...netEvents(), "", navigator.userAgent].join("\n");
  box.hidden = false;
}
async function askDuring(watch, kind, info, next, text) {
  watch?.pause();
  const value = await askCredential(kind, info);
  if (value) watch?.step(next, text);
  return value;
}

function codeSteps(state, watch) {
  return {
    phoneCode: viaApp => askDuring(watch, "code", { viaApp }, "check", "Проверяю код…"),
    password: () => askDuring(watch, "password", {}, "password", "Проверяю пароль…"),
    // Accounts with a login email get the code by email; some accounts must
    // first add an email before Telegram sends any code.
    emailAddress: () => askDuring(watch, "email", {}, "code", "Отправляю код на почту…"),
    emailVerification: options => askDuring(watch, "emailCode", options, "check", "Проверяю код…"),
    onError: error => {
      // A mistyped code or password is asked again with the same code.
      // Restarting would request a new code and can trigger Telegram limits.
      if (!appState.loginCancelled && /^(PHONE_CODE_INVALID|PASSWORD_HASH_INVALID|CODE_INVALID|EMAIL_INVALID)$/.test(error?.errorMessage) && ++state.retries < 5) {
        retryNote = errorText(error) + " Попробуйте ещё раз.";
        return false;
      }
      state.lastError = error;
      status(appState.loginCancelled ? "Вход отменён." : errorText(error), !appState.loginCancelled);
      return true;
    },
  };
}

let qrAbort;
$("qr-cancel").onclick = () => { activeWatch?.cancel(); qrAbort?.abort(); };
$("login-cancel").onclick = () => activeWatch?.cancel();
$("pub-cancel").onclick = () => activeWatch?.cancel();
// Telegram shows a fresh token about every 30 seconds; the phone that scans it
// confirms the sign-in, then a cloud password may still be asked.
async function signInWithQr(attempt, key, state, watch) {
  qrAbort = new AbortController();
  showQr(true);
  await watch.run(attempt.connect());
  watch.step("qr", "Готовлю QR-код…");
  await watch.run(attempt.signInUserWithQrCode(key, { ...codeSteps(state, watch), abortSignal: qrAbort.signal,
    qrCode: async ({ token }) => { drawQr(token); watch.pause(); status("Отсканируйте QR-код в Telegram на телефоне."); } }));
}

export async function signIn(event) {
  event.preventDefault();
  const submit = $("login-submit");
  if (submit.disabled || !canStartApp()) return;
  const own = ownKeyMode(), qr = qrMode();
  const key = own ? readKey($("api-id"), $("api-hash")) : sharedKey;
  const phone = qr ? "" : readPhone($("phone"));
  if (!key || (!qr && !phone)) {
    status(!key ? "Проверьте API ID и API hash." : "Введите телефон с кодом страны, например +84 90 000 00 00.", true);
    return;
  }
  $("api-hash").value = "";
  submit.disabled = true;
  appState.loginCancelled = false;
  retryNote = "";
  const state = { retries: 0, lastError: undefined };
  let attempt, watch;
  try {
    const remember = $("remember").checked;
    attempt = createClient("", key.apiId, key.apiHash);
    watch = watchLogin(attempt);
    $("login-cancel").hidden = qr;
    watch.step("connect", "Подключаюсь к Telegram…");
    if (qr) await signInWithQr(attempt, key, state, watch);
    else await watch.run(attempt.start({ ...codeSteps(state, watch),
      phoneNumber: async () => { watch.step("code", "Запрашиваю код у Telegram…"); return phone; } }));
    if (state.lastError) throw state.lastError;
    watch.step("account", "Загружаю аккаунт…");
    if (!await watch.run(attempt.checkAuthorization())) throw new Error("Unauthorized");
    watch.done();
    $("login-cancel").hidden = true;
    await activate(attempt, { shared: !own });
    if (remember) promptSave();
  } catch (error) {
    await attempt?.disconnect().catch(() => {});
    status(appState.loginCancelled ? "Вход отменён." : error?.loginStep ? timeoutText(error) : errorText(state.lastError ?? error), !appState.loginCancelled);
  } finally {
    watch?.done();
    if (credential.open) credential.close();
    $("login-cancel").hidden = true;
    showQr(false);
    qrAbort = undefined;
    submit.disabled = false;
  }
}

// Publisher gate: shown while the account is signed in with the shared key only.
export function updateGate() {
  const gated = Boolean(appState.account && !appState.sender);
  $("workspace").classList.toggle("gated", gated);
  $("pub-gate").hidden = !gated;
  $("pub-phone-row").hidden = Boolean(appState.account?.phone);
}
$("pub-key-form").onsubmit = async event => {
  event.preventDefault();
  const submit = $("pub-key-submit");
  if (submit.disabled || !appState.account || appState.sender || appState.active) return;
  const key = readKey($("pub-api-id"), $("pub-api-hash"));
  const phone = appState.account.phone ? "+" + appState.account.phone : readPhone($("pub-phone"));
  if (!key || !phone) { status(!key ? "Проверьте API ID и API hash." : "Введите телефон с кодом страны.", true); return; }
  $("pub-api-hash").value = "";
  submit.disabled = true;
  appState.loginCancelled = false;
  retryNote = "";
  const state = { retries: 0, lastError: undefined }, account = appState.account;
  let attempt, watch;
  try {
    attempt = createClient("", key.apiId, key.apiHash);
    watch = watchLogin(attempt);
    $("pub-cancel").hidden = false;
    watch.step("connect", "Подключаю Publisher к Telegram…");
    await watch.run(attempt.start({ ...codeSteps(state, watch),
      phoneNumber: async () => { watch.step("code", "Запрашиваю код у Telegram…"); return phone; } }));
    if (state.lastError) throw state.lastError;
    watch.step("account", "Проверяю аккаунт…");
    if (!await watch.run(attempt.checkAuthorization())) throw new Error("Unauthorized");
    watch.done();
    const me = await attempt.getMe();
    if (String(me?.id) !== String(account.id)) {
      // Never keep a session of another person's account in this tab.
      await attempt.invoke(new Api.auth.LogOut()).catch(() => {});
      throw Object.assign(new Error("Other account"), { errorMessage: "OTHER_ACCOUNT" });
    }
    if (appState.account !== account) throw new Error("Signed out");
    appState.sender = attempt;
    attempt = undefined;
    $("pub-key-form").reset();
    if (appState.remembered) { appState.vaultStale = true; savedState(true); }
    updateGate();
    status(appState.remembered ? "Publisher подключён. Чтобы не входить в него снова, нажмите «Запомнить и Publisher» во вкладке «Вход»." : "Publisher подключён.");
  } catch (error) {
    await attempt?.disconnect().catch(() => {});
    status(appState.loginCancelled ? "Подключение отменено." : error?.loginStep ? timeoutText(error) : errorText(state.lastError ?? error), !appState.loginCancelled);
  } finally {
    watch?.done();
    if (credential.open) credential.close();
    $("pub-cancel").hidden = true;
    submit.disabled = false;
  }
};

let signingOut = false;
// Local cleanup always runs, even when Telegram cannot be reached or the
// session was already revoked. Otherwise the saved copy and tab state remain.
export async function signOut({ remote, reason }) {
  if (signingOut || !appState.client) return;
  signingOut = true;
  const current = appState.client, owner = appState.account, wipe = $("wipe-local").checked;
  const sender = appState.sender && appState.sender !== current ? appState.sender : undefined;
  $("logout").disabled = true;
  appState.active?.abort();
  try {
    if (appState.dirty && reason !== "lost") await writeDraft().catch(() => {});
    let confirmed = false;
    if (remote) {
      status("Завершаю сеанс Telegram…");
      try {
        const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 15000));
        await Promise.race([Promise.all([current.invoke(new Api.auth.LogOut()), sender?.invoke(new Api.auth.LogOut())]), timeout]);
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
    await sender?.disconnect().catch(() => {});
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
  appState.sender = undefined;
  appState.shared = false;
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
  updateGate();
  login.hidden = false;
  $("account-title").textContent = "Вход в Telegram";
}

export function canStartApp() {
  return window.self === window.top && window.isSecureContext;
}
