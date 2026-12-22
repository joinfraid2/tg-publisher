// Installable app: registers the service worker, offers updates and install.
// Updates are never applied by themselves: reloading would end a session that
// was not saved or interrupt a send queue, so the person decides when.
import {appState, status} from "./context.mjs";

const $ = id => document.getElementById(id);
const standalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;

export function setupPwa(busy) {
  setupInstall();
  if (!("serviceWorker" in navigator) || !isSecureContext) return;
  let asked = false, reloading = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (asked && !reloading) { reloading = true; location.reload(); }
  });
  navigator.serviceWorker.register("./sw.js", { scope: "./", updateViaCache: "none" }).then(registration => {
    const offer = worker => {
      if (!worker || !navigator.serviceWorker.controller) return;
      const box = $("update-box");
      const refresh = () => {
        const working = busy();
        $("update-now").disabled = working;
        $("update-note").textContent = working ? "Обновим, когда закончится отправка или загрузка."
          : appState.account && !appState.remembered ? "Сеанс не сохранён: после обновления нужно будет войти заново."
            : "Обновление займёт пару секунд.";
      };
      refresh();
      const timer = setInterval(refresh, 2000);
      box.hidden = false;
      $("update-now").onclick = () => {
        if (busy()) return;
        asked = true;
        $("update-now").disabled = true;
        worker.postMessage("activate-update");
      };
      $("update-later").onclick = () => { box.hidden = true; clearInterval(timer); };
    };
    if (registration.waiting) offer(registration.waiting);
    registration.addEventListener("updatefound", () => {
      const worker = registration.installing;
      worker?.addEventListener("statechange", () => { if (worker.state === "installed") offer(worker); });
    });
    // Look for a new version when the app comes back to the screen and every hour.
    const check = () => registration.update().catch(() => {});
    document.addEventListener("visibilitychange", () => { if (!document.hidden) check(); });
    setInterval(check, 3600000);
  }).catch(() => {});
}

// Which steps to show first. iPadOS reports itself as a Mac with touch.
const ua = navigator.userAgent;
const ios = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const android = /Android/.test(ua);
// Browsers built into Telegram and other apps cannot add a site to the home
// screen: Android web views carry "; wv)", iOS ones lack "Safari/".
const inApp = /Telegram|FBAN|FBAV|Instagram|Line\//.test(ua) || (android && /; wv\)/.test(ua)) ||
  (ios && !/Safari\//.test(ua) && !/CriOS|FxiOS|EdgiOS/.test(ua));
const laterKey = "tgma.installLater", laterFor = 7 * 86400000;
function postponed() {
  try { return Date.now() - Number(localStorage.getItem(laterKey) || 0) < laterFor; } catch { return false; }
}

function showSteps(os) {
  for (const button of document.querySelectorAll(".install-tabs button")) button.setAttribute("aria-pressed", String(button.dataset.os === os));
  for (const list of document.querySelectorAll(".install-steps")) list.classList.toggle("active", list.dataset.os === os);
}

function setupInstall() {
  let prompt = null;
  const help = $("install-help");
  const paint = () => {
    $("install-app").hidden = !prompt || standalone();
    $("install-now").hidden = !prompt;
    $("install-help-open").hidden = standalone();
    // Offered on the sign-in screen of phones, and wherever the browser can install.
    $("install-card").hidden = standalone() || postponed() || !(ios || android || prompt);
  };
  addEventListener("beforeinstallprompt", event => { event.preventDefault(); prompt = event; paint(); });
  addEventListener("appinstalled", () => { prompt = null; paint(); help.open && help.close(); status("Приложение установлено. Его можно открыть с главного экрана или из меню приложений."); });
  const openHelp = () => {
    showSteps(ios ? "ios" : android ? "android" : "desktop");
    $("install-inapp").hidden = !inApp;
    help.showModal();
  };
  const install = async () => {
    if (!prompt) { openHelp(); return; }
    const event = prompt;
    prompt = null; paint();
    await event.prompt();
    await event.userChoice.catch(() => {});
  };
  for (const button of document.querySelectorAll(".install-tabs button")) button.onclick = () => showSteps(button.dataset.os);
  $("install-app").onclick = install;
  $("install-now").onclick = install;
  $("install-card-go").onclick = install;
  $("install-card-later").onclick = () => {
    try { localStorage.setItem(laterKey, String(Date.now())); } catch {}
    $("install-card").hidden = true;
  };
  $("install-help-open").onclick = openHelp;
  $("install-close").onclick = () => help.close();
  paint();
}
