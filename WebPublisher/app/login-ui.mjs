// Sign-in screen: phone or QR code, the optional personal key and the
// "how to get an API ID" dialog. Authorization itself lives in session.mjs.
/* global __TGMA_FINDER_KEY__ */
import qrcode from "qrcode-generator";
import {$, login} from "./context.mjs";

// Set at build time from Cloudflare build variables; null without them.
export const sharedKey = typeof __TGMA_FINDER_KEY__ === "object" && __TGMA_FINDER_KEY__ ? __TGMA_FINDER_KEY__ : null;

export const qrMode = () => $("mode-qr").getAttribute("aria-pressed") === "true";
// With a shared key the personal key is used only when the person asks for it.
export const ownKeyMode = () => !sharedKey || login.classList.contains("own");

export function readKey(idField, hashField) {
  const apiId = Number(idField.value), apiHash = hashField.value.trim();
  return Number.isInteger(apiId) && apiId >= 1 && apiId <= 2147483647 && /^[a-f\d]{32}$/i.test(apiHash) ? {apiId, apiHash} : null;
}
export function readPhone(input) {
  const phone = plusPhone(input.value).replace(/[ ()-]/g, "");
  return /^\+[1-9]\d{6,14}$/.test(phone) ? phone : null;
}

// Phone numbers always start with "+": it is added on focus and when a number
// is typed or pasted without it. Only digits, spaces, brackets and dashes stay.
export function plusPhone(value) {
  const rest = value.replace(/[^\d ()-]/g, "").replace(/^[ ()-]+/, "");
  return rest ? "+" + rest : "";
}
function plusField(input) {
  input.addEventListener("focus", () => { if (!input.value) input.value = "+"; });
  input.addEventListener("blur", () => { if (input.value === "+") input.value = ""; });
  input.addEventListener("input", () => {
    const before = input.value, caret = input.selectionStart ?? before.length;
    const next = plusPhone(before) || (document.activeElement === input ? "+" : "");
    if (next === before) return;
    input.value = next;
    const shift = next.length - before.length;
    const at = Math.max(1, Math.min(next.length, caret + shift));
    try { input.setSelectionRange(at, at); } catch {}
  });
}

function base64url(bytes) {
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
// Drawn as SVG elements, so the strict CSP needs no data: images.
export function drawQr(token) {
  const qr = qrcode(0, "M");
  qr.addData("tg://login?token=" + base64url(token));
  qr.make();
  const size = qr.getModuleCount(), ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg"), path = document.createElementNS(ns, "path");
  svg.setAttribute("viewBox", `0 0 ${size} ${size}`);
  svg.setAttribute("shape-rendering", "crispEdges");
  let d = "";
  for (let row = 0; row < size; row++) for (let col = 0; col < size; col++) if (qr.isDark(row, col)) d += `M${col} ${row}h1v1h-1z`;
  path.setAttribute("d", d);
  path.setAttribute("fill", "#0b1a33");
  svg.append(path);
  $("qr-code").replaceChildren(svg);
}
export function showQr(on) {
  $("qr-box").hidden = !on;
  $("qr-code").replaceChildren();
  for (const id of ["mode-phone", "mode-qr", "login-submit", "own-key-toggle"]) $(id).disabled = on;
}

function setMode(qr) {
  $("mode-phone").setAttribute("aria-pressed", String(!qr));
  $("mode-qr").setAttribute("aria-pressed", String(qr));
  $("phone-row").hidden = qr;
  $("qr-note").hidden = !qr;
  $("login-submit").textContent = qr ? "Показать QR-код" : "Войти в Telegram";
}
function setOwn(own) {
  login.classList.toggle("own", own);
  $("own-key-toggle").textContent = own ? "Войти без своего API ID" : "Войти со своим API ID";
  $("api-help-link").hidden = !own;
}

export function setupLoginUi() {
  plusField($("phone"));
  plusField($("pub-phone"));
  $("mode-phone").onclick = () => setMode(false);
  $("mode-qr").onclick = () => setMode(true);
  for (const button of document.querySelectorAll(".api-help-open")) button.addEventListener("click", () => $("api-help").showModal());
  setMode(false);
  if (!sharedKey) return;
  login.classList.add("quick");
  $("own-key-toggle").hidden = false;
  $("own-key-toggle").onclick = () => setOwn(!login.classList.contains("own"));
  $("own-key-note").firstChild.textContent = "Свой ключ нужен только для публикаций. ";
  $("account-lead").textContent = "Войдите в свой аккаунт Telegram по номеру телефона или QR-коду. Finder будет готов сразу, без настроек.";
  setOwn(false);
}
// Cleared after a successful sign-in, so the next sign-in starts simple again.
export function resetLoginUi() {
  showQr(false);
  setMode(false);
  if (sharedKey) setOwn(false);
}
