// ===================== Cloud Quick-Save - Service Worker (ES module) =====================
import {
  getSettings, makeT, buildName, buildDescription, buildSessionMarkdown,
  extFromMime, sanitize, takePending, AppError
} from "./common.js";
import { uploadBlob, sha256Hex } from "./drive.js";
import { enqueue, listJobs, removeJob, updateJob, countJobs } from "./queue.js";

const QUEUE_ALARM = "retry-queue";
let processing = false;
let menuChain = Promise.resolve();

// ---------- Tiện ích ----------
const run = (fn) => Promise.resolve().then(fn).catch(handleError);

async function ctx() {
  const s = await getSettings();
  return { s, t: makeT(s.language) };
}

function errorMessage(e, t) {
  if (e instanceof AppError) return t(e.key, e.vars || {});
  if (e?.auth) return t("err_auth");
  return e?.message || String(e);
}

async function handleError(e) {
  console.error("[Quick-Save]", e);
  try {
    const { s, t } = await ctx();
    flash("✗", "#D93025");
    notify(t("notif_error", { msg: errorMessage(e, t) }), s, true);
  } catch (_) { /* bỏ qua */ }
}

function notify(message, s, force = false) {
  if (!force && s && s.notifications === false) return;
  chrome.notifications.create({
    type: "basic",
    iconUrl: "icons/icon128.png",
    title: "Cloud Quick-Save",
    message
  });
}

// ---------- Badge (tiến trình / trạng thái / hàng đợi) ----------
function setBadge(text, color) {
  chrome.action.setBadgeText({ text });
  if (color) chrome.action.setBadgeBackgroundColor({ color });
}
async function refreshBadge() {
  const n = await countJobs().catch(() => 0);
  if (n > 0) setBadge(String(n), "#F9AB00");
  else setBadge("");
}
function flash(text, color) {
  setBadge(text, color);
  setTimeout(refreshBadge, 3000);
}
async function syncQueueCount() {
  const n = await countJobs().catch(() => 0);
  await chrome.storage.local.set({ queueCount: n });
}

// ---------- Context menu (có menu con theo thư mục) ----------
function createMenu(props) {
  return new Promise((resolve) => chrome.contextMenus.create(props, () => { void chrome.runtime.lastError; resolve(); }));
}

function buildMenus() {
  menuChain = menuChain.then(async () => {
    const { s, t } = await ctx();
    await new Promise((r) => chrome.contextMenus.removeAll(r));
    await createMenu({ id: "root", title: t("menu_root"), contexts: ["selection", "image", "link", "page"] });
    for (const subject of s.subjects) {
      await createMenu({ id: `save|${subject}`, parentId: "root", title: subject, contexts: ["selection", "image", "link"] });
    }
    await createMenu({ id: "sep1", parentId: "root", type: "separator", contexts: ["selection"] });
    await createMenu({ id: "session-add", parentId: "root", title: t("menu_session"), contexts: ["selection"] });
    await createMenu({ id: "save-page", parentId: "root", title: t("menu_page", { subject: s.defaultSubject }), contexts: ["page"] });
    await createMenu({ id: "save-page-pdf", parentId: "root", title: t("menu_page_pdf", { subject: s.defaultSubject }), contexts: ["page"] });
    await createMenu({ id: "save-pdf", parentId: "root", title: t("menu_pdf", { subject: s.defaultSubject }), contexts: ["page"] });
    await createMenu({ id: "capture-region", parentId: "root", title: t("menu_capture", { subject: s.defaultSubject }), contexts: ["page"] });
    await createMenu({ id: "open-sidepanel", parentId: "root", title: t("menu_sidepanel"), contexts: ["page", "image"] });
  }).catch((e) => console.error("[Quick-Save] menu", e));
  return menuChain;
}

chrome.runtime.onInstalled.addListener(() => {
  buildMenus();
  ensureAlarm();
});
chrome.runtime.onStartup.addListener(() => {
  buildMenus();
  refreshBadge();
  run(() => processQueue({}));
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !changes.settings) return;
  const pick = (v = {}) => JSON.stringify([v.language, v.subjects, v.defaultSubject]);
  if (pick(changes.settings.oldValue) !== pick(changes.settings.newValue)) buildMenus();
});

function ensureAlarm() {
  chrome.alarms.get(QUEUE_ALARM, (a) => {
    if (!a) chrome.alarms.create(QUEUE_ALARM, { periodInMinutes: 1 });
  });
}
ensureAlarm();
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === QUEUE_ALARM) run(() => processQueue({}));
});

// ---------- Sự kiện: menu, phím tắt, tin nhắn ----------
chrome.contextMenus.onClicked.addListener((info, tab) => {
  const id = String(info.menuItemId);
  if (id === "open-sidepanel" && tab?.windowId) {
    chrome.sidePanel?.open({ windowId: tab.windowId }).catch(() => {});
    return;
  }
  run(async () => {
    const { s, t } = await ctx();
    if (id.startsWith("save|")) {
      const subject = id.slice(5);
      let result;
      if (info.selectionText) result = await saveText(info.selectionText, tab, subject, s);
      else if (info.mediaType === "image" && info.srcUrl) result = await saveFromUrl(info.srcUrl, "image", subject, tab, s);
      else if (info.linkUrl) result = await saveFromUrl(info.linkUrl, "file", subject, tab, s);
      else return notify(t("notif_nothing"), s, true);
      report(result, t, s);
    } else if (id === "session-add") {
      await addToSession(info.selectionText, tab, s, t);
    } else if (id === "save-page") {
      report(await savePage(tab, s), t, s);
    } else if (id === "save-page-pdf") {
      report(await savePagePdf(tab, s), t, s);
    } else if (id === "save-pdf") {
      report(await savePdfTab(tab, s), t, s);
    } else if (id === "capture-region") {
      await startCapture(tab, t, "drive");
    }
  });
});

chrome.commands.onCommand.addListener((command, tab) => run(async () => {
  const { s, t } = await ctx();
  tab = tab || (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
  if (!tab?.id) throw new AppError("err_no_page");

  if (command === "capture-region") return startCapture(tab, t, "drive");

  const text = (await getSelectionText(tab)).trim();
  if (!text) return notify(t("notif_no_selection"), s, true);
  if (command === "save-selection") report(await saveText(text, tab, s.defaultSubject, s), t, s);
  else if (command === "session-add") await addToSession(text, tab, s, t);
}));

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type === "REGION_SELECTED" && sender.tab) {
    run(() => handleRegion(msg, sender.tab));
  } else if (msg?.type === "START_SCANNER_CAPTURE") {
    run(async () => {
      const { t } = await ctx();
      const tab = msg.tabId
        ? await chrome.tabs.get(msg.tabId)
        : (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
      await startCapture(tab, t, "scanner");
    });
  } else if (msg?.type === "SAVE_PAGE_PDF") {
    run(async () => {
      const { s, t } = await ctx();
      const tab = msg.tabId
        ? await chrome.tabs.get(msg.tabId)
        : (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
      report(await savePagePdf(tab, s), t, s);
    });
  } else if (msg?.type === "SAVE_CURRENT_PDF") {
    run(async () => {
      const { s, t } = await ctx();
      const tab = msg.tabId
        ? await chrome.tabs.get(msg.tabId)
        : (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
      report(await savePdfTab(tab, s), t, s);
    });
  } else if (msg?.type === "UPLOAD_SESSION") {
    run(uploadSession);
  } else if (msg?.type === "RETRY_QUEUE") {
    run(() => processQueue({ manual: true }));
  } else if (msg?.type === "BATCH_SAVE_IMAGES") {
    run(() => saveBatchImages(msg.urls, msg.subject, msg.tabInfo));
  } else {
    return;
  }
  sendResponse({ ok: true });
});

async function getSelectionText(tab) {
  try {
    const [r] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => String(window.getSelection())
    });
    return r?.result || "";
  } catch (_) {
    throw new AppError("err_no_page");
  }
}

// ---------- Báo kết quả ----------
function report(result, t, s) {
  if (!result) return;
  if (result.duplicate) notify(t("notif_duplicate", { name: result.name }), s, true);
  else if (result.queued) notify(t("notif_queued", { name: result.name }), s, true);
  else notify(t("notif_saved", { name: result.name }), s);
}

// ---------- Ghi chú đi kèm ----------
async function makeMeta(tab, extraUrl) {
  const { note, tags } = await takePending();
  const urls = [tab?.url, extraUrl].filter(Boolean);
  const description = buildDescription({ note, tags, url: [...new Set(urls)].join("\n") });
  return { note, tags, description };
}

// ---------- Lưu văn bản ----------
async function saveText(text, tab, subject, s) {
  const { note, tags, description } = await makeMeta(tab);
  let header = "";
  if (tab?.url) header += `Nguồn: ${tab.title || ""}\n${tab.url}\n`;
  if (note) header += `Ghi chú: ${note}\n`;
  if (tags.length) header += `Thẻ: ${tags.join(", ")}\n`;
  if (header) header += "-".repeat(40) + "\n\n";

  const blob = new Blob([header + text], { type: "text/plain;charset=utf-8" });
  const name = buildName({ mode: s.namingMode, kind: "text", text, title: tab?.title, ext: ".txt" });
  return saveBlobFresh(blob, { name, subject, description }, s);
}

// ---------- Lưu ảnh / file từ URL ----------
async function ensureOriginPermission(url) {
  let u;
  try { u = new URL(url); } catch (_) { return; }
  if (!/^https?:$/.test(u.protocol)) return;
  const origins = [`${u.origin}/*`];
  if (await chrome.permissions.contains({ origins })) return;
  let granted = false;
  try { granted = await chrome.permissions.request({ origins }); } catch (_) { /* không có cử chỉ người dùng */ }
  if (!granted) throw new AppError("err_permission");
}

function pickFileName(res, url, mime, kind, title, s) {
  const cd = res.headers.get("content-disposition") || "";
  let m = cd.match(/filename\*=UTF-8''([^;]+)/i);
  if (m) { try { return sanitize(decodeURIComponent(m[1])); } catch (_) {} }
  m = cd.match(/filename="?([^";]+)"?/i);
  if (m) return sanitize(m[1]);
  try {
    const last = new URL(url).pathname.split("/").filter(Boolean).pop();
    if (last && /\.[a-z0-9]{2,5}$/i.test(last)) return sanitize(decodeURIComponent(last));
  } catch (_) {}
  return buildName({ mode: s.namingMode, kind, title, ext: extFromMime(mime) });
}

async function fetchSource(url, kind, title, s) {
  await ensureOriginPermission(url);
  let res;
  try {
    res = await fetch(url, { credentials: "include" });
  } catch (_) {
    if (!navigator.onLine) { const e = new Error("offline"); e.networkDown = true; throw e; }
    throw new AppError("err_fetch_blocked");
  }
  if (!res.ok) throw new AppError("err_fetch_status", { status: res.status });
  const blob = await res.blob();
  return { blob, name: pickFileName(res, url, blob.type, kind, title, s) };
}

async function saveFromUrl(url, kind, subject, tab, s) {
  const { description } = await makeMeta(tab, url);
  let src;
  try {
    src = await fetchSource(url, kind, tab?.title, s);
  } catch (e) {
    if (e.networkDown) {
      await enqueue({ kind: "url", url, urlKind: kind, title: tab?.title || "", subject, description, name: url, time: Date.now(), attempts: 0 });
      await syncQueueCount(); flash("!", "#F9AB00");
      return { queued: true, name: url };
    }
    throw e;
  }
  return saveBlobFresh(src.blob, { name: src.name, subject, description }, s);
}

// ---------- Lưu hàng loạt ảnh từ Imageye Scanner ----------
async function saveBatchImages(urls = [], subject, tabInfo) {
  const { s, t } = await ctx();
  const targetSubject = subject || s.defaultSubject;
  const total = urls.length;
  if (!total) return;

  let saved = 0, dup = 0, queued = 0;

  for (let i = 0; i < total; i++) {
    setBadge(`${i + 1}/${total}`, "#4285F4");
    const url = urls[i];
    try {
      let r;
      if (url.startsWith("data:image/")) {
        const res = await fetch(url);
        const blob = await res.blob();
        const ext = extFromMime(blob.type) || ".png";
        const name = buildName({ mode: s.namingMode, kind: "image", title: tabInfo?.title, ext });
        const { description } = await makeMeta(tabInfo, "");
        r = await saveBlobFresh(blob, { name, subject: targetSubject, description }, s);
      } else {
        r = await saveFromUrl(url, "image", targetSubject, tabInfo, s);
      }
      if (r?.duplicate) dup++;
      else if (r?.queued) queued++;
      else if (r?.saved) saved++;
    } catch (e) {
      console.warn("[Quick-Save] Lỗi lưu ảnh lẻ:", url, e);
    }
  }

  flash("✓", "#0F9D58");
  notify(t("notif_batch_done", { saved, total, dup, queued }), s, true);
}

// ---------- Lưu PDF đang mở (http/https hoặc file://) ----------
function pdfNameFromUrl(url, title) {
  try {
    const last = decodeURIComponent(new URL(url).pathname.split("/").filter(Boolean).pop() || "");
    if (last) return sanitize(/\.pdf$/i.test(last) ? last : last + ".pdf");
  } catch (_) {}
  return sanitize((title || "document").replace(/\.pdf$/i, "") + ".pdf");
}

async function savePdfTab(tab, s) {
  const url = tab?.url;
  if (!url) throw new AppError("err_no_page");
  const isFile = url.startsWith("file://");
  if (!isFile && !/^https?:/.test(url)) throw new AppError("err_not_pdf");

  let raw, name;
  if (isFile) {
    if (!/\.pdf$/i.test(new URL(url).pathname)) throw new AppError("err_not_pdf");
    try {
      const res = await fetch(url);
      raw = await res.blob();
    } catch (_) {
      throw new AppError("err_file_access");
    }
    name = pdfNameFromUrl(url, tab.title);
  } else {
    const src = await fetchSource(url, "file", tab.title, s);
    const looksPdf = src.blob.type === "application/pdf" || /\.pdf$/i.test(new URL(url).pathname);
    if (!looksPdf) throw new AppError("err_not_pdf");
    raw = src.blob;
    name = /\.pdf$/i.test(src.name) ? src.name : pdfNameFromUrl(url, tab.title);
  }
  const blob = new Blob([raw], { type: "application/pdf" });
  const { description } = await makeMeta(tab, isFile ? "" : url);
  return saveBlobFresh(blob, { name, subject: s.defaultSubject, description, mime: "application/pdf" }, s);
}

// ---------- Lưu cả trang thành PDF (chrome.debugger + Page.printToPDF) ----------
const dbgAttach = (target) => new Promise((res, rej) =>
  chrome.debugger.attach(target, "1.3", () => chrome.runtime.lastError ? rej(new AppError("err_debugger")) : res()));
const dbgSend = (target, method, params) => new Promise((res, rej) =>
  chrome.debugger.sendCommand(target, method, params, (r) => chrome.runtime.lastError ? rej(new AppError("err_debugger")) : res(r)));
const dbgDetach = (target) => new Promise((res) => chrome.debugger.detach(target, () => { void chrome.runtime.lastError; res(); }));

async function savePagePdf(tab, s) {
  if (!tab?.id || !/^(https?|file):/.test(tab.url || "")) throw new AppError("err_no_page");
  const target = { tabId: tab.id };
  let data;
  await dbgAttach(target);
  try {
    const r = await dbgSend(target, "Page.printToPDF", { printBackground: true, preferCSSPageSize: true });
    data = r?.data;
  } finally {
    await dbgDetach(target);
  }
  if (!data) throw new AppError("err_debugger");
  const blob = await (await fetch(`data:application/pdf;base64,${data}`)).blob();
  const { description } = await makeMeta(tab);
  const name = buildName({ mode: s.namingMode, kind: "page", title: tab.title, ext: ".pdf" });
  return saveBlobFresh(blob, { name, subject: s.defaultSubject, description, mime: "application/pdf" }, s);
}

// ---------- Lưu cả trang (.mhtml) ----------
function capturePage(tabId) {
  return new Promise((resolve, reject) => {
    chrome.pageCapture.saveAsMHTML({ tabId }, (blob) => {
      if (chrome.runtime.lastError || !blob) reject(new AppError("err_no_page"));
      else resolve(blob);
    });
  });
}

async function savePage(tab, s) {
  if (!tab?.id) throw new AppError("err_no_page");
  const raw = await capturePage(tab.id);
  const blob = new Blob([raw], { type: "application/octet-stream" });
  const { description } = await makeMeta(tab);
  const name = buildName({ mode: s.namingMode, kind: "page", title: tab.title, ext: ".mhtml" });
  return saveBlobFresh(blob, { name, subject: s.defaultSubject, description }, s);
}

// ---------- Chụp vùng màn hình ----------
async function startCapture(tab, t, mode = "drive") {
  if (!tab?.id) throw new AppError("err_no_page");
  try {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: (hint, m) => {
        window.__qsHint = hint;
        window.__qsCaptureMode = m;
      },
      args: [t("capture_hint"), mode]
    });
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["selector.js"] });
  } catch (_) {
    throw new AppError("err_no_page");
  }
}

async function blobToDataUrl(blob) {
  const buf = await blob.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return `data:${blob.type || "image/png"};base64,${btoa(binary)}`;
}

async function handleRegion(msg, tab) {
  const { s, t } = await ctx();
  const r = msg.rect || {};
  if (![r.x, r.y, r.w, r.h, msg.vw].every(Number.isFinite) || r.w < 5 || r.h < 5) throw new AppError("err_region");

  const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" });
  const bmp = await createImageBitmap(await (await fetch(dataUrl)).blob());
  const scale = bmp.width / msg.vw;
  const sx = Math.max(0, Math.round(r.x * scale));
  const sy = Math.max(0, Math.round(r.y * scale));
  const sw = Math.min(bmp.width - sx, Math.round(r.w * scale));
  const sh = Math.min(bmp.height - sy, Math.round(r.h * scale));
  if (sw < 2 || sh < 2) throw new AppError("err_region");

  const canvas = new OffscreenCanvas(sw, sh);
  canvas.getContext("2d").drawImage(bmp, sx, sy, sw, sh, 0, 0, sw, sh);
  const blob = await canvas.convertToBlob({ type: "image/png" });

  // Nếu chụp từ nút "Capture your image!" trong bộ quét -> đưa vào danh sách ảnh đã quét
  if (msg.mode === "scanner") {
    const croppedDataUrl = await blobToDataUrl(blob);
    const item = {
      url: croppedDataUrl,
      width: sw,
      height: sh,
      size: blob.size,
      type: "PNG",
      captured: true,
      time: Date.now()
    };

    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        args: [item],
        func: (imgItem) => {
          if (!window.__qsCollectedImages) window.__qsCollectedImages = new Map();
          window.__qsCollectedImages.set(imgItem.url, imgItem);
        }
      });
    } catch (_) {}

    await chrome.storage.local.set({
      lastCapturedScannerImage: { tabId: tab.id, item, time: Date.now() }
    });

    chrome.runtime.sendMessage({ type: "SCANNER_IMAGE_CAPTURED", tabId: tab.id, item }).catch(() => {});
    flash("✓", "#0F9D58");
    return;
  }

  // Mặc định (từ Context Menu hoặc phím tắt): lưu thẳng lên Drive
  const { description } = await makeMeta(tab);
  const name = buildName({ mode: s.namingMode, kind: "shot", title: tab.title, ext: ".png" });
  report(await saveBlobFresh(blob, { name, subject: s.defaultSubject, description }, s), t, s);
}

// ---------- Ghi chú buổi học (gộp nhiều đoạn trích vào một file) ----------
async function addToSession(text, tab, s, t) {
  const { sessionNotes = [] } = await chrome.storage.local.get("sessionNotes");
  sessionNotes.push({ text, url: tab?.url || "", title: tab?.title || "", time: Date.now() });
  await chrome.storage.local.set({ sessionNotes });
  notify(t("notif_session_added", { n: sessionNotes.length }), s);
}

async function uploadSession() {
  const { s, t } = await ctx();
  const { sessionNotes = [] } = await chrome.storage.local.get("sessionNotes");
  if (!sessionNotes.length) return notify(t("notif_session_empty"), s, true);

  const md = buildSessionMarkdown(sessionNotes, s.defaultSubject, t);
  const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
  const name = buildName({
    mode: s.namingMode, kind: "session", title: `${t("session_file")} ${s.defaultSubject}`, ext: ".md"
  });
  const result = await saveBlobFresh(blob, { name, subject: s.defaultSubject, description: "" }, s);
  await chrome.storage.local.set({ sessionNotes: [] });
  report(result, t, s);
}

// ---------- Lõi: upload + chống trùng + lịch sử ----------
async function findDup(hash, subject) {
  const { hashes = {} } = await chrome.storage.local.get("hashes");
  return hashes[`${subject || ""}|${hash}`] || null;
}

async function rememberHash(hash, subject, result) {
  const { hashes = {} } = await chrome.storage.local.get("hashes");
  hashes[`${subject || ""}|${hash}`] = { name: result.name, link: result.link, time: Date.now() };
  const keys = Object.keys(hashes);
  if (keys.length > 500) {
    keys.sort((a, b) => hashes[a].time - hashes[b].time).slice(0, keys.length - 500).forEach((k) => delete hashes[k]);
  }
  await chrome.storage.local.set({ hashes });
}

async function addHistory(item, limit) {
  const { history = [] } = await chrome.storage.local.get("history");
  history.unshift(item);
  await chrome.storage.local.set({ history: history.slice(0, limit || 30) });
}

async function uploadAndRecord(blob, meta, s, { interactive = true, progress = true } = {}) {
  let hash = null;
  if (s.dedupe) {
    hash = await sha256Hex(blob);
    if (hash) {
      const dup = await findDup(hash, meta.subject);
      if (dup) return { duplicate: true, name: dup.name, link: dup.link };
    }
  }
  const result = await uploadBlob(blob, {
    ...meta,
    interactive,
    onProgress: (p) => { if (progress) setBadge(`${Math.round(p * 100)}%`, "#4285F4"); }
  });
  if (hash) await rememberHash(hash, meta.subject, result);
  await addHistory({ ...result, subject: meta.subject, time: Date.now() }, s.historyLimit);
  return { ...result, saved: true };
}

async function saveBlobFresh(blob, meta, s) {
  setBadge("…", "#4285F4");
  try {
    const r = await uploadAndRecord(blob, meta, s);
    flash(r.duplicate ? "=" : "✓", r.duplicate ? "#F9AB00" : "#0F9D58");
    return r;
  } catch (e) {
    if (e.retryable) {
      await enqueue({ kind: "blob", blob, ...meta, time: Date.now(), attempts: 0 });
      await syncQueueCount(); flash("!", "#F9AB00");
      return { queued: true, name: meta.name };
    }
    throw e;
  }
}

// ---------- Hàng đợi offline ----------
async function processQueue({ manual = false }) {
  if (processing) return;
  const total = await countJobs().catch(() => 0);
  if (!total) return;
  processing = true;
  try {
    const { s, t } = await ctx();
    const jobs = await listJobs();
    let done = 0;
    for (const job of jobs) {
      try {
        if (job.kind === "url") {
          const src = await fetchSource(job.url, job.urlKind, job.title, s);
          await uploadAndRecord(src.blob, { name: src.name, subject: job.subject, description: job.description }, s, { interactive: manual, progress: false });
        } else {
          await uploadAndRecord(job.blob, { name: job.name, subject: job.subject, description: job.description }, s, { interactive: manual, progress: false });
        }
        await removeJob(job.id);
        done++;
      } catch (e) {
        if (e.auth || e.retryable || e.networkDown) {
          job.attempts = (job.attempts || 0) + 1;
          await updateJob(job);
          break;
        }
        await removeJob(job.id);
        notify(t("notif_error", { msg: `${job.name}: ${errorMessage(e, t)}` }), s, true);
      }
    }
    await syncQueueCount();
    await refreshBadge();
    const left = await countJobs().catch(() => 0);
    if (done) notify(t("notif_queue_done", { n: done }), s, true);
    else if (manual && left) notify(t("notif_queue_left", { n: left }), s, true);
  } finally {
    processing = false;
  }
}