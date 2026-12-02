// ===== Hàng đợi offline (IndexedDB, lưu được cả Blob) =====
const DB_NAME = "qs-queue";
const STORE = "jobs";

function open() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "id", autoIncrement: true });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx(mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    let out;
    const r = fn(t.objectStore(STORE));
    if (r) r.onsuccess = () => { out = r.result; };
    t.oncomplete = () => { db.close(); resolve(out); };
    t.onerror = t.onabort = () => { db.close(); reject(t.error); };
  });
}

export const enqueue = (job) => tx("readwrite", (s) => s.add(job));
export const listJobs = () => tx("readonly", (s) => s.getAll());
export const removeJob = (id) => tx("readwrite", (s) => s.delete(id));
export const updateJob = (job) => tx("readwrite", (s) => s.put(job));
export const countJobs = () => tx("readonly", (s) => s.count());
export const clearJobs = () => tx("readwrite", (s) => s.clear());
