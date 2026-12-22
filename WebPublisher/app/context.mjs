// Shared state of the sign-in and Publisher screens. Values that several
// modules read and change live in `appState`; constants are exported directly.
export const appState = {
  account: undefined,
  client: undefined,
  // Client for publishing. Equals `client` unless the account signed in with
  // the shared Finder key; then it is a second session with a personal key.
  sender: undefined,
  shared: false,
  vaultStale: false,
  nextSendAt: 0,
  loginCancelled: false,
  market: undefined,
  active: undefined,
  dirty: false,
  recentFolders: [],
  draftReady: false,
  draftTimer: undefined,
  draftVersion: 0,
  verified: new Set(),
  clearDirectory: ()=>{},
  cachedStats: undefined,
  groups: [],
  storage: undefined,
  retryBatch: undefined,
  resumingBatch: undefined,
  journalEntries: [],
  savedTemplates: {},
  savedSets: {},
  stagedSchedules: [],
  availableFolders: [],
  photos: [],
  photoUrls: [],
  studioMode: undefined,
  studioBusy: false,
  remembered: false,
};

export const $ = id => document.getElementById(id);
export const login = $("login");
export const field = $("credential-value");
export const credential = $("credential");
export const confirmation = $("confirm");
export const selected = new Set();
export const ledger = new Map();
// Last publication time per group, to warn about rules such as "once in three days".
export const postedAt = new Map();
export const minInterval = 30, recentPost = 3 * 86400000, manyGroups = 10;



















export function status(message, error = false) {
  $("app-status").textContent = message;
  $("app-status").dataset.error = String(error);
}

export async function saveLocal(kind, data) {
  try {
    await appState.storage?.put(kind, data);
  } catch {
    $("storage-note").hidden = false;
    return false;
  }
  return Boolean(appState.storage);
}

export function makeButton(text, action, disabled = false) {
  const button = document.createElement("button");
  button.textContent = text;
  button.type = "button";
  button.disabled = disabled;
  button.addEventListener("click", action);
  return button;
}

