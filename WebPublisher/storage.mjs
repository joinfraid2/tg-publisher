export function openStorage(factory = indexedDB) {
  return new Promise((resolve, reject) => {
    const request = factory.open("tg-publisher-web-data", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("records");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

// Remove every record of one Telegram account: drafts, templates, journal,
// Finder base and settings. Keys are stored as "<account id>:<kind>".
export function deleteAccount(db, id) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction("records", "readwrite");
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error);
    tx.objectStore("records").delete(IDBKeyRange.bound(`${id}:`, `${id}:\uffff`));
  });
}

export function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export function accountStorage(db, id) {
  const key = kind => `${id}:${kind}`;
  return {
    putMany(items) {
      return new Promise((resolve,reject)=>{
        const tx=db.transaction("records","readwrite");
        tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);
        for(const [kind,value] of Object.entries(items))tx.objectStore("records").put(value,key(kind));
      });
    },
    get(kind) {
      return requestResult(db.transaction("records").objectStore("records").get(key(kind)));
    },
    put(kind, value) {
      return new Promise((resolve, reject) => {
        const tx = db.transaction("records", "readwrite");
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
        tx.objectStore("records").put(value, key(kind));
      });
    },
  };
}

export function orderedNames(object) {
  return Object.keys(object).sort((left, right) => left.localeCompare(right, "ru", { sensitivity: "base" }));
}

export function safeName(value) {
  const name = value.trim();
  return name.length > 0 && name.length <= 80 && !["__proto__", "constructor", "prototype"].includes(name)
    ? name : "";
}

export function remainingGroups(batch, outcomes) {
  return batch.filter(group => outcomes.get(group.id) !== "sent").map(group => ({
    id: group.id,
    title: group.title,
    // A request without an acknowledgement requires manual verification.
    outcome: outcomes.get(group.id) ?? group.outcome ?? "pending",
  }));
}

export function scheduledTimes(first, interval, count, now = Date.now()) {
  if (!Number.isFinite(first) || first <= now + 5000) {
    throw new Error("Выберите время хотя бы на несколько секунд позже текущего.");
  }
  return Array.from({ length: count }, (_, index) => first + index * interval * 1000);
}
