// ===== Google Drive: xác thực, thư mục, upload =====
import { getSettings } from "./common.js";
import { clearJobs } from "./queue.js";

const DRIVE_API = "https://www.googleapis.com/drive/v3";
const UPLOAD_API = "https://www.googleapis.com/upload/drive/v3";
const MULTIPART_LIMIT = 5 * 1024 * 1024;
const CHUNK = 4 * 1024 * 1024; // phải là bội của 256KB
const FOLDER_MIME = "application/vnd.google-apps.folder";
const HASH_LIMIT = 50 * 1024 * 1024;

export class DriveError extends Error {
  constructor(message, { status = 0, retryable = false, auth = false } = {}) {
    super(message);
    this.status = status;
    this.retryable = retryable; // lỗi tạm thời (mất mạng, 429, 5xx) -> nên xếp hàng thử lại
    this.auth = auth;           // lỗi đăng nhập
  }
}

// ---------- Xác thực ----------
export function getAuthToken(interactive = true) {
  return new Promise((resolve, reject) => {
    chrome.identity.getAuthToken({ interactive }, (result) => {
      const token = typeof result === "string" ? result : result?.token;
      if (chrome.runtime.lastError || !token) {
        reject(new DriveError(chrome.runtime.lastError?.message || "No token", { auth: true }));
      } else {
        resolve(token);
      }
    });
  });
}

function removeCachedToken(token) {
  return new Promise((resolve) => chrome.identity.removeCachedAuthToken({ token }, resolve));
}

async function httpError(res) {
  let detail = "";
  try { detail = (await res.json())?.error?.message || ""; } catch (_) {}
  const retryable = res.status === 429 || res.status === 408 || res.status >= 500;
  return new DriveError(`Drive ${res.status}${detail ? ": " + detail : ""}`, {
    status: res.status, retryable, auth: res.status === 401
  });
}

export async function driveFetch(url, options = {}, opts = {}, canRetry = true) {
  const { interactive = true } = opts;
  const token = await getAuthToken(interactive);
  let res;
  try {
    res = await fetch(url, { ...options, headers: { ...(options.headers || {}), Authorization: `Bearer ${token}` } });
  } catch (_) {
    throw new DriveError("Network error", { retryable: true });
  }
  if (res.status === 401 && canRetry) {
    await removeCachedToken(token);
    return driveFetch(url, options, opts, false);
  }
  return res;
}

// ---------- Thư mục: gốc + thư mục con theo thư mục ----------
const locks = new Map();
function once(key, fn) {
  if (locks.has(key)) return locks.get(key);
  const p = fn().finally(() => locks.delete(key));
  locks.set(key, p);
  return p;
}

async function patchFolders(fn) {
  const { folders = {} } = await chrome.storage.local.get("folders");
  await chrome.storage.local.set({ folders: fn(folders) || folders });
}

async function folderAlive(id, opts) {
  const r = await driveFetch(`${DRIVE_API}/files/${id}?fields=id,name,trashed`, {}, opts);
  if (r.status === 404) return null;
  if (!r.ok) throw await httpError(r);
  const f = await r.json();
  return f.trashed ? null : f;
}

async function createFolder(name, parentId, opts) {
  const body = { name, mimeType: FOLDER_MIME };
  if (parentId) body.parents = [parentId];
  const r = await driveFetch(`${DRIVE_API}/files?fields=id`, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=UTF-8" },
    body: JSON.stringify(body)
  }, opts);
  if (!r.ok) throw await httpError(r);
  return (await r.json()).id;
}

export function getRootFolderId(opts = {}) {
  return once("root", async () => {
    const s = await getSettings();
    const { folders = {} } = await chrome.storage.local.get("folders");
    const cur = folders.root;
    if (cur?.id) {
      const f = await folderAlive(cur.id, opts);
      if (f) {
        if (f.name !== s.folderName) {
          await driveFetch(`${DRIVE_API}/files/${cur.id}?fields=id`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json; charset=UTF-8" },
            body: JSON.stringify({ name: s.folderName })
          }, opts);
          await patchFolders((fo) => { fo.root = { id: cur.id, name: s.folderName }; });
        }
        return cur.id;
      }
    }
    const id = await createFolder(s.folderName, null, opts);
    await chrome.storage.local.set({ folders: { root: { id, name: s.folderName } } });
    return id;
  });
}

export function getSubjectFolderId(subject, opts = {}) {
  return once("sub:" + subject, async () => {
    const rootId = await getRootFolderId(opts);
    const { folders = {} } = await chrome.storage.local.get("folders");
    const cur = folders["sub:" + subject];
    if (cur?.id && cur.parent === rootId && (await folderAlive(cur.id, opts))) return cur.id;
    const id = await createFolder(subject.replace(/[\\/]/g, "_"), rootId, opts);
    await patchFolders((fo) => { fo["sub:" + subject] = { id, parent: rootId }; });
    return id;
  });
}

// ---------- Upload ----------
export async function uploadBlob(blob, { name, subject, description, mime, onProgress, interactive = true } = {}) {
  const opts = { interactive };
  const parentId = subject ? await getSubjectFolderId(subject, opts) : await getRootFolderId(opts);
  const metadata = { name, parents: [parentId] };
  if (description) metadata.description = description;
  const type = mime || blob.type || "application/octet-stream";
  const fields = "id,name,webViewLink";

  let file;
  if (blob.size <= MULTIPART_LIMIT) {
    const boundary = "qs_" + crypto.randomUUID();
    const body = new Blob([
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n`,
      `--${boundary}\r\nContent-Type: ${type}\r\n\r\n`,
      blob,
      `\r\n--${boundary}--`
    ]);
    const res = await driveFetch(`${UPLOAD_API}/files?uploadType=multipart&fields=${fields}`, {
      method: "POST",
      headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
      body
    }, opts);
    if (!res.ok) throw await httpError(res);
    file = await res.json();
    onProgress?.(1);
  } else {
    file = await resumableUpload(blob, metadata, type, fields, onProgress, opts);
  }
  return { id: file.id, name: file.name, link: file.webViewLink };
}

// Upload theo từng khối 4MB để báo tiến trình và tránh service worker bị ngắt giữa chừng
async function resumableUpload(blob, metadata, type, fields, onProgress, opts) {
  const init = await driveFetch(`${UPLOAD_API}/files?uploadType=resumable&fields=${fields}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json; charset=UTF-8",
      "X-Upload-Content-Type": type,
      "X-Upload-Content-Length": String(blob.size)
    },
    body: JSON.stringify(metadata)
  }, opts);
  if (!init.ok) throw await httpError(init);
  const session = init.headers.get("Location");
  if (!session) throw new DriveError("Drive did not return an upload URL");

  const total = blob.size;
  let start = 0;
  while (start < total) {
    const end = Math.min(start + CHUNK, total);
    let res;
    try {
      res = await fetch(session, {
        method: "PUT",
        headers: { "Content-Range": `bytes ${start}-${end - 1}/${total}`, "Content-Type": type },
        body: blob.slice(start, end)
      });
    } catch (_) {
      throw new DriveError("Network error", { retryable: true });
    }
    if (res.status === 308) {
      const m = /bytes=0-(\d+)/.exec(res.headers.get("Range") || "");
      let next = m ? Number(m[1]) + 1 : end;
      if (next <= start) next = end;
      start = next;
      onProgress?.(start / total);
      continue;
    }
    if (res.ok) {
      onProgress?.(1);
      return await res.json();
    }
    throw await httpError(res);
  }
  throw new DriveError("Upload finished without a response");
}

// ---------- Băm nội dung để chống lưu trùng ----------
export async function sha256Hex(blob) {
  if (blob.size > HASH_LIMIT) return null;
  const buf = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// ---------- Ngắt kết nối / xóa dữ liệu ----------
export async function disconnect() {
  try {
    const token = await getAuthToken(false);
    await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(token)}`, { method: "POST" });
    await removeCachedToken(token);
  } catch (_) { /* chưa đăng nhập thì bỏ qua */ }
}

export async function wipeLocalData() {
  await disconnect();
  try { await clearJobs(); } catch (_) {}
  await chrome.storage.local.clear();
  try { await chrome.permissions.remove({ origins: ["<all_urls>"] }); } catch (_) {}
}
