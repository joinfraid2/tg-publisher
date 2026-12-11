import { Api, TelegramClient, WebSocketTransport } from "teleproto";
import { generateRandomLong } from "teleproto/Helpers.js";
import { StringSession } from "teleproto/sessions/index.js";
import { runQueue, waitForEvent, waitSeconds } from "./queue.mjs";

const $ = id => document.getElementById(id);
const login = $("login");
const field = $("credential-value");
const credential = $("credential");
const confirmation = $("confirm");
const selected = new Set();
const ledger = new Map();
let client;
let account;
let groups = [];
let photo;
let photoUrl;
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
  };
  return Object.hasOwn(messages, code) ? messages[code] : "Telegram не завершил запрос. Проверь соединение и попробуй снова.";
}

function journal(message, error = false) {
  const line = document.createElement("li");
  line.textContent = message;
  if (error) line.className = "error";
  $("journal").append(line);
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
      if (event.type === "submit") event.preventDefault();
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

async function signIn(event) {
  event.preventDefault();
  const apiId = Number($("api-id").value);
  const apiHash = $("api-hash").value.trim();
  const phone = $("phone").value.replace(/[ ()-]/g, "");
  if (!Number.isInteger(apiId) || apiId < 1 || apiId > 2147483647 ||
      !/^[a-f\d]{32}$/i.test(apiHash) || !/^\+[1-9]\d{6,14}$/.test(phone)) {
    status("Проверь API ID, API hash и телефон с международным кодом.", true);
    return;
  }
  const submit = login.querySelector("button");
  submit.disabled = true;
  loginCancelled = false;
  let lastError;
  const attempt = new TelegramClient(new StringSession(""), apiId, apiHash, {
    connectionRetries: 2, requestRetries: 2, floodSleepThreshold: 0, transport: new WebSocketTransport(),
  });
  attempt.setLogLevel("none");
  try {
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
    account = await attempt.getMe();
    if (account.bot) throw new Error("Personal account required");
    client = attempt;
    login.reset();
    login.hidden = true;
    $("connected").hidden = false;
    $("workspace").hidden = false;
    $("account-name").textContent = [account.firstName, account.lastName].filter(Boolean).join(" ") || "Личный аккаунт";
    await loadGroups();
  } catch (error) {
    await attempt.disconnect().catch(() => {});
    status(loginCancelled ? "Вход отменён." : errorText(lastError ?? error), !loginCancelled);
  } finally {
    submit.disabled = false;
  }
}

async function loadGroups() {
  const current = client;
  $("reload").disabled = true;
  status("Загружаю группы…");
  try {
    const list = [];
    for await (const dialog of current.iterDialogs({})) {
      const entity = dialog.entity;
      if (!dialog.isGroup || !entity || entity.left || entity.deactivated || entity.migratedTo) continue;
      list.push({
        id: String(dialog.id), title: dialog.title || "Группа без названия",
        peer: dialog.inputEntity, supergroup: Boolean(entity.megagroup),
      });
    }
    if (client !== current) return;
    groups = list.sort((a, b) => a.title.localeCompare(b.title, "ru"));
    for (const id of selected) if (!groups.some(group => group.id === id)) selected.delete(id);
    renderGroups();
    status(`Групп загружено: ${groups.length}.`);
  } catch (error) {
    if (client === current) status(errorText(error), true);
  } finally {
    $("reload").disabled = Boolean(active);
  }
}

function renderGroups() {
  const container = $("groups");
  const query = $("search").value.trim().toLocaleLowerCase("ru");
  container.replaceChildren();
  for (const group of groups) {
    if (!group.title.toLocaleLowerCase("ru").includes(query)) continue;
    const label = document.createElement("label");
    label.className = "group";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = selected.has(group.id);
    input.disabled = Boolean(active) || (!input.checked && selected.size >= 2);
    input.addEventListener("change", () => {
      if (input.checked && selected.size < 2) selected.add(group.id);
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
  $("selection-count").textContent = `Выбрано ${selected.size} из 2`;
  $("review").disabled = Boolean(active) || selected.size === 0;
}

function updatePhoto(file) {
  if (photoUrl) URL.revokeObjectURL(photoUrl);
  photoUrl = undefined;
  photo = file;
  if (file) {
    photoUrl = URL.createObjectURL(file);
    $("photo-image").src = photoUrl;
    $("photo-name").textContent = file.name;
  } else {
    $("photo-image").removeAttribute("src");
    $("photo").value = "";
  }
  $("photo-preview").hidden = !file;
}

function askToSend(targets, body, interval) {
  $("summary").textContent = `${$("account-name").textContent} · пауза ${interval} сек.`;
  const list = $("target-summary");
  list.replaceChildren(...targets.map(group => {
    const item = document.createElement("li");
    item.textContent = group.title;
    return item;
  }));
  $("body-summary").textContent = body || "Только фотография";
  $("confirm-image").hidden = !photoUrl;
  if (photoUrl) $("confirm-image").src = photoUrl;
  else $("confirm-image").removeAttribute("src");
  confirmation.returnValue = "";
  const answer = new Promise(resolve => confirmation.addEventListener("close", () => {
    resolve(confirmation.returnValue === "send");
    $("confirm-image").removeAttribute("src");
  }, { once: true }));
  confirmation.showModal();
  return answer;
}

async function messageIdentity(body, file) {
  const photoHash = file ? new Uint8Array(await crypto.subtle.digest("SHA-256", await file.arrayBuffer())).join(".") : "";
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(
    JSON.stringify([String(account.id), body, photoHash])))).join(".");
}

async function publish() {
  if (active || !client) return;
  if (Date.now() < nextSendAt) {
    status(`Telegram просит подождать ${Math.ceil((nextSendAt - Date.now()) / 1000)} сек.`, true);
    return;
  }
  const targets = groups.filter(group => selected.has(group.id));
  const body = $("body").value.trim();
  const file = photo;
  const interval = $("interval").valueAsNumber;
  if (!targets.length || targets.length > 2 || (!body && !file) ||
      body.length > (file ? 1024 : 4096) || !Number.isInteger(interval) || interval < 1 || interval > 86400) {
    status("Проверь группы, объявление и интервал. Лимит — 1024 символа с фото или 4096 без фото.", true);
    return;
  }
  if (!await askToSend(targets, body, interval)) return;
  const signalController = new AbortController();
  active = signalController;
  const signal = signalController.signal;
  $("stop").disabled = false;
  for (const id of ["logout", "reload", "body", "photo", "interval", "remove-photo"]) $(id).disabled = true;
  renderGroups();
  try {
    const identity = await messageIdentity(body, file);
    let upload;
    if (file && targets.some(group => !ledger.has(`${identity}:${group.id}`)) && !signal.aborted) {
      status("Загружаю фото в Telegram…");
      upload = await client.uploadFile({ file, workers: 1 });
    }
    status("Отправляю объявление…");
    const result = await runQueue({
      groups: targets, identity, ledger, signal,
      pause: sig => {
        status(`Пауза между отправками: ${interval} сек.`);
        return waitSeconds(interval, sig);
      },
      beforeSend: sig => waitForEvent(document, "visibilitychange", () => !document.hidden, sig),
      send: group => {
        status(`Отправляю в «${group.title}»…`);
        const params = { peer: group.peer, message: body, randomId: generateRandomLong() };
        if (group.supergroup) params.sendAs = new Api.InputPeerSelf();
        const request = upload
          ? new Api.messages.SendMedia({ ...params, media: new Api.InputMediaUploadedPhoto({ file: upload }) })
          : new Api.messages.SendMessage(params);
        return client.invoke(request, undefined, { maxRetryCount: 0, timeout: 60000 });
      },
      notify: (group, outcome, error) => {
        const messages = {
          already: "объявление уже отправлено из этой вкладки",
          uncertain: "доставка не подтверждена, проверь группу в Telegram",
          sent: "опубликовано",
        };
        journal(`${group.title} · ${messages[outcome] ?? `Проверь доставку. ${errorText(error)}`}`,
          outcome === "failed" || outcome === "uncertain");
      },
    });
    status(`${result.failed || signal.aborted ? "Очередь остановлена" : "Очередь завершена"}. Отправлено: ${result.sent}.`, result.failed);
  } catch (error) {
    status(errorText(error), true);
  } finally {
    active = undefined;
    $("stop").disabled = true;
    for (const id of ["logout", "reload", "body", "photo", "interval", "remove-photo"]) $(id).disabled = false;
    renderGroups();
  }
}

login.addEventListener("submit", signIn);
$("search").addEventListener("input", renderGroups);
$("reload").addEventListener("click", loadGroups);
$("review").addEventListener("click", publish);
$("stop").addEventListener("click", () => active?.abort());
$("remove-photo").addEventListener("click", () => updatePhoto());
$("photo").addEventListener("change", () => {
  const file = $("photo").files[0];
  if (!file || !["image/jpeg", "image/png"].includes(file.type) || file.size === 0 || file.size > 10 * 1024 * 1024) {
    updatePhoto();
    if (file) status("Выбери фото JPEG или PNG размером до 10 МБ.", true);
    return;
  }
  updatePhoto(file);
});
$("logout").addEventListener("click", async () => {
  $("logout").disabled = true;
  try {
    await client.invoke(new Api.auth.LogOut());
    await client.disconnect().catch(() => {});
    client = undefined;
    account = undefined;
    selected.clear();
    ledger.clear();
    groups = [];
    nextSendAt = 0;
    $("body").value = "";
    $("journal").replaceChildren();
    updatePhoto();
    $("connected").hidden = true;
    $("workspace").hidden = true;
    login.hidden = false;
    status("Сеанс завершён.");
  } catch (error) {
    status(errorText(error), true);
  } finally {
    $("logout").disabled = false;
  }
});
status("Веб-версия готова к подключению.");
