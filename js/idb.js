// Tiny IndexedDB key-value wrapper, shared by the app and the data worker.
const DB_NAME = 'edh-manager';
const DB_VERSION = 1;
let dbPromise = null;

export function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

export async function get(key) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const r = db.transaction('kv').objectStore('kv').get(key);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

export async function getMany(keys) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const store = db.transaction('kv').objectStore('kv');
    const out = new Array(keys.length);
    let left = keys.length;
    if (!left) resolve(out);
    keys.forEach((k, i) => {
      const r = store.get(k);
      r.onsuccess = () => { out[i] = r.result; if (--left === 0) resolve(out); };
      r.onerror = () => reject(r.error);
    });
  });
}

// entries: object of key -> value. A value of undefined deletes the key.
export async function putMany(entries, deleteKeys = []) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('kv', 'readwrite');
    const store = tx.objectStore('kv');
    for (const k of deleteKeys) store.delete(k);
    for (const [k, v] of Object.entries(entries)) {
      if (v === undefined) store.delete(k); else store.put(v, k);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export async function put(key, value) { return putMany({ [key]: value }); }

export async function keys() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const r = db.transaction('kv').objectStore('kv').getAllKeys();
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
