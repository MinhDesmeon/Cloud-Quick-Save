import { getSettings, saveSettings, makeT, applyI18n } from "./common.js";
import { getAuthToken, disconnect, wipeLocalData } from "./drive.js";
import { countJobs } from "./queue.js";

const $ = (id) => document.getElementById(id);
let settings, t;

function fmtTime(ms) {
  return new Date(ms).toLocaleString(settings.language === "en" ? "en-GB" : "vi-VN",
    { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

// ----- Đăng nhập -----
function setConnected(connected, failed = false) {
  $("loginBtn").classList.toggle("hidden", connected);
  $("connectedRow").classList.toggle("hidden", !connected);
  const el = $("status");
  el.textContent = t(connected ? "status_connected" : failed ? "status_failed" : "status_disconnected");
  el.className = connected ? "ok" : failed ? "err" : "";
}

async function refreshAuth() {
  try { await getAuthToken(false); setConnected(true); } catch (_) { setConnected(false); }
}

$("loginBtn").addEventListener("click", async () => {
  try { await getAuthToken(true); setConnected(true); } catch (_) { setConnected(false, true); }
});
$("logoutBtn").addEventListener("click", async () => {
  await disconnect();
  setConnected(false);
});
$("openBtn").addEventListener("click", async () => {
  const { folders } = await chrome.storage.local.get("folders");
  const id = folders?.root?.id;
  chrome.tabs.create({ url: id ? `https://drive.google.com/drive/folders/${id}` : "https://drive.google.com/drive/my-drive" });
});
$("optionsLink").addEventListener("click", (e) => { e.preventDefault(); chrome.runtime.openOptionsPage(); });

// Mở ở Thanh bên (Side Panel) giống Imageye
$("sidePanelLink")?.addEventListener("click", async (e) => {
  e.preventDefault();
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.windowId && chrome.sidePanel?.open) {
    await chrome.sidePanel.open({ windowId: tab.windowId });
    window.close();
  }
});

// ----- Thư mục mặc định + ghi chú cho lần lưu kế tiếp -----
function renderSubjects() {
  const sel = $("subjectSel");
  sel.replaceChildren();
  for (const s of settings.subjects) {
    const o = document.createElement("option");
    o.value = o.textContent = s;
    o.selected = s === settings.defaultSubject;
    sel.append(o);
  }
}
$("subjectSel").addEventListener("change", (e) => saveSettings({ defaultSubject: e.target.value }));

async function loadPending() {
  const { pendingNote } = await chrome.storage.local.get("pendingNote");
  $("noteInput").value = pendingNote?.note || "";
  $("tagsInput").value = pendingNote?.tags || "";
}
function savePending() {
  chrome.storage.local.set({ pendingNote: { note: $("noteInput").value, tags: $("tagsInput").value } });
}
$("noteInput").addEventListener("input", savePending);
$("tagsInput").addEventListener("input", savePending);

// ----- Ghi chú buổi học -----
async function refreshSession() {
  const { sessionNotes = [] } = await chrome.storage.local.get("sessionNotes");
  $("sessionInfo").textContent = t("session_count", { n: sessionNotes.length });
  $("sessionUpload").disabled = $("sessionClear").disabled = sessionNotes.length === 0;
}
$("sessionUpload").addEventListener("click", async () => {
  $("sessionUpload").disabled = true;
  $("sessionInfo").textContent = t("session_uploading");
  try { await chrome.runtime.sendMessage({ type: "UPLOAD_SESSION" }); } catch (_) {}
  setTimeout(refreshSession, 8000);
});
$("sessionClear").addEventListener("click", async () => {
  await chrome.storage.local.set({ sessionNotes: [] });
});

// ----- Lưu cả trang thành PDF -----
$("savePagePdfBtn").addEventListener("click", async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) return;
  try { await chrome.runtime.sendMessage({ type: "SAVE_PAGE_PDF", tabId: tab.id }); } catch (_) {}
  window.close?.();
});

// ----- Lưu PDF đang mở -----
$("savePdfBtn").addEventListener("click", async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) return;
  // Xin quyền domain ngay tại thao tác bấm nút (cần cử chỉ người dùng)
  try {
    const u = new URL(tab.url);
    if (/^https?:$/.test(u.protocol)) await chrome.permissions.request({ origins: [`${u.origin}/*`] });
  } catch (_) {}
  try { await chrome.runtime.sendMessage({ type: "SAVE_CURRENT_PDF", tabId: tab.id }); } catch (_) {}
  window.close?.();
});

// ----- Hàng đợi offline -----
async function refreshQueue() {
  const n = await countJobs().catch(() => 0);
  $("queueSec").classList.toggle("hidden", n === 0);
  $("queueInfo").textContent = t("queue_info", { n });
}
$("queueRetry").addEventListener("click", async () => {
  try { await chrome.runtime.sendMessage({ type: "RETRY_QUEUE" }); } catch (_) {}
  setTimeout(refreshQueue, 2500);
});

// ----- Quyền truy cập mọi trang (tuỳ chọn) -----
async function refreshPerm() {
  const on = await chrome.permissions.contains({ origins: ["<all_urls>"] });
  $("permInfo").textContent = t(on ? "perm_on" : "perm_off");
  $("permBtn").textContent = t(on ? "perm_revoke" : "perm_grant");
  $("permBtn").dataset.on = on ? "1" : "0";
}
$("permBtn").addEventListener("click", async () => {
  try {
    if ($("permBtn").dataset.on === "1") await chrome.permissions.remove({ origins: ["<all_urls>"] });
    else await chrome.permissions.request({ origins: ["<all_urls>"] });
  } catch (_) {}
  refreshPerm();
});

// ----- Lịch sử + tìm kiếm -----
async function renderHistory() {
  const { history = [] } = await chrome.storage.local.get("history");
  const q = $("searchInput").value.trim().toLowerCase();
  const items = history.filter((h) => !q || `${h.name} ${h.subject || ""}`.toLowerCase().includes(q));
  const ul = $("history");
  ul.replaceChildren();
  $("emptyHistory").classList.toggle("hidden", items.length > 0);
  for (const it of items) {
    const li = document.createElement("li");
    const top = document.createElement("div"); top.className = "top";
    const a = document.createElement("a");
    a.textContent = it.name; a.title = it.name;
    if (/^https?:/.test(it.link || "")) { a.href = it.link; a.target = "_blank"; }
    const meta = document.createElement("span"); meta.className = "meta"; meta.textContent = fmtTime(it.time);
    top.append(a, meta);
    li.append(top);
    if (it.subject) {
      const sub = document.createElement("div"); sub.className = "subj"; sub.textContent = it.subject;
      li.append(sub);
    }
    ul.append(li);
  }
}
$("searchInput").addEventListener("input", renderHistory);

// ----- Xóa toàn bộ dữ liệu cục bộ -----
$("wipeBtn").addEventListener("click", async () => {
  if (!confirm(t("wipe_confirm"))) return;
  await wipeLocalData();
  location.reload();
});

// ----- Quét ảnh trên trang (Imageye -> Google Drive, hỗ trợ tự động đổi trang & Live Scroll) -----
let scannedImages = [];
let selectedUrls = new Set();
let activeTabInfo = null;
let liveScanTimer = null;
let scannerActive = false;

function fmtBytes(bytes) {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  const kb = Math.round(bytes / 1024);
  return kb < 1024 ? `${kb} KB` : `${(kb / 1024).toFixed(1)} MB`;
}

async function scanPageImages(forceReset = false) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !/^https?:/i.test(tab.url || "")) {
    scannedImages = [];
    selectedUrls.clear();
    activeTabInfo = null;
    renderImageGrid();
    return;
  }

  const isDifferentPage = !activeTabInfo || activeTabInfo.id !== tab.id || activeTabInfo.url !== tab.url;
  const shouldReset = forceReset || isDifferentPage;

  activeTabInfo = { id: tab.id, url: tab.url, title: tab.title };
  if (shouldReset) {
    selectedUrls.clear();
  }

  try {
    const [res] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      args: [shouldReset],
      func: (resetCache) => {
        if (resetCache || window.__qsLastUrl !== location.href) {
          const prevMap = window.__qsCollectedImages;
          const nextMap = new Map();
          // Giữ lại các ảnh chụp màn hình trong cùng trang nếu người dùng bấm Quét lại
          if (prevMap && window.__qsLastUrl === location.href) {
            for (const [k, v] of prevMap.entries()) {
              if (v?.captured) nextMap.set(k, v);
            }
          }
          window.__qsCollectedImages = nextMap;
          window.__qsLastUrl = location.href;
        } else if (!window.__qsCollectedImages) {
          window.__qsCollectedImages = new Map();
          window.__qsLastUrl = location.href;
        }
        const map = window.__qsCollectedImages;

        const perfSizes = new Map();
        performance.getEntriesByType("resource").forEach((r) => {
          const sz = r.decodedBodySize || r.encodedBodySize || r.transferSize || 0;
          if (sz > 0) perfSizes.set(r.name, sz);
        });

        function detectType(url) {
          if (url.startsWith("data:image/svg")) return "SVG";
          if (url.startsWith("data:image/")) {
            const m = url.match(/^data:image\/([a-z0-9]+)/i);
            return m ? m[1].toUpperCase().replace("JPEG", "JPG") : "IMG";
          }
          try {
            const u = new URL(url);
            const ext = u.pathname.split(".").pop().toUpperCase();
            if (ext === "JPEG" || u.search.includes("dst-jpg")) return "JPG";
            if (u.search.includes("dst-png")) return "PNG";
            if (u.search.includes("dst-webp")) return "WEBP";
            if (["PNG", "JPG", "SVG", "WEBP", "GIF", "AVIF", "ICO"].includes(ext)) return ext;
          } catch (_) {}
          return "JPG";
        }

        function addImg(rawUrl, w, h) {
          if (!rawUrl || typeof rawUrl !== "string") return;
          if (rawUrl.includes("static.xx.fbcdn.net/rsrc.php")) return;
          if (rawUrl.startsWith("data:image/gif;base64,R0lGOD")) return;
          let url = rawUrl;
          try { url = new URL(rawUrl, location.href).href; } catch (_) { return; }
          if (!/^https?:|^data:image\//i.test(url)) return;

          const prev = map.get(url);
          const width = Math.round(Math.max(w || 0, prev?.width || 0));
          const height = Math.round(Math.max(h || 0, prev?.height || 0));
          if (width < 32 && height < 32) return;

          const size = perfSizes.get(url) || prev?.size || (url.startsWith("data:") ? Math.round(url.length * 0.75) : 0);
          map.set(url, {
            url,
            width,
            height,
            size,
            type: detectType(url),
            captured: prev?.captured || false,
            time: prev?.time || 0
          });
        }

        function parseSrcset(srcset) {
          if (!srcset) return null;
          const parts = srcset.split(",").map((s) => s.trim().split(/\s+/));
          return parts.length ? parts[parts.length - 1][0] : null;
        }

        // 1. Quét thẻ <img>
        document.querySelectorAll("img").forEach((img) => {
          const rect = img.getBoundingClientRect();
          const w = img.naturalWidth || img.width || rect.width;
          const h = img.naturalHeight || img.height || rect.height;
          const src = img.currentSrc || img.src || parseSrcset(img.srcset) || img.dataset?.src;
          addImg(src, w, h);
        });

        // 2. Quét thẻ <image> bên trong <svg> (Facebook dùng cho ảnh bài viết/album)
        document.querySelectorAll("svg image, image").forEach((svgImg) => {
          const href = svgImg.getAttribute("xlink:href") || svgImg.getAttribute("href");
          const rect = svgImg.getBoundingClientRect();
          const w = Number(svgImg.getAttribute("width")) || rect.width || 200;
          const h = Number(svgImg.getAttribute("height")) || rect.height || 200;
          addImg(href, w, h);
        });

        // 3. Quét CSS background-image
        document.querySelectorAll("div, span, a, i").forEach((el) => {
          const bg = getComputedStyle(el).backgroundImage;
          if (bg && bg !== "none" && bg.includes("url(")) {
            const matches = [...bg.matchAll(/url\(["']?([^"')]+)["']?\)/g)];
            const r = el.getBoundingClientRect();
            for (const m of matches) {
              if (m[1]) addImg(m[1], r.width, r.height);
            }
          }
        });

        // 4. Quét thẻ <svg> vector thuần (Bỏ qua SVG rỗng 300x150 / sprite dùng <use>)
        document.querySelectorAll("svg").forEach((svg) => {
          if (svg.querySelector("image, use")) return;
          if (!svg.querySelector("path, circle, rect, polygon, polyline, line, text")) return;

          const r = svg.getBoundingClientRect();
          if (r.width < 32 || r.height < 32) return;
          if (Math.round(r.width) === 300 && Math.round(r.height) === 150 && !svg.getAttribute("viewBox")) return;

          const clone = svg.cloneNode(true);
          if (!clone.getAttribute("xmlns")) clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
          if (!clone.getAttribute("viewBox")) clone.setAttribute("viewBox", `0 0 ${Math.round(r.width)} ${Math.round(r.height)}`);
          clone.setAttribute("width", Math.round(r.width));
          clone.setAttribute("height", Math.round(r.height));

          const xml = new XMLSerializer().serializeToString(clone);
          if (xml.length < 300) return;
          const dataUrl = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(xml);
          addImg(dataUrl, r.width, r.height);
        });

        return [...map.values()];
      }
    });

    const newList = res?.result || [];
    newList.sort((a, b) => {
      if (Boolean(b.captured) !== Boolean(a.captured)) return b.captured ? 1 : -1;
      if (a.captured && b.captured) return (b.time || 0) - (a.time || 0);
      return (b.width * b.height) - (a.width * a.height);
    });

    scannedImages = newList;
    $("scannerPanel").classList.remove("hidden");
    renderImageGrid();
  } catch (err) {
    if (shouldReset) {
      scannedImages = [];
      renderImageGrid();
    }
  }
}

function getFilteredImages() {
  const minSize = Number($("filterSize").value || 0);
  const type = $("filterType").value;
  const layout = $("filterLayout").value;
  const q = $("filterUrl").value.trim().toLowerCase();

  return scannedImages.filter((img) => {
    if (minSize > 0 && Math.max(img.width, img.height) < minSize) return false;
    if (type !== "ALL" && img.type !== type) return false;
    if (layout === "SQUARE" && Math.abs(img.width - img.height) > Math.max(img.width, img.height) * 0.15) return false;
    if (layout === "WIDE" && img.width <= img.height * 1.15) return false;
    if (layout === "TALL" && img.height <= img.width * 1.15) return false;
    if (q && !img.url.toLowerCase().includes(q)) return false;
    return true;
  });
}

function updateScannerStatus(filtered) {
  $("scanCount").textContent = t("scan_found", { n: filtered.length, s: selectedUrls.size });
  const allSelected = filtered.length > 0 && filtered.every((img) => selectedUrls.has(img.url));
  $("scanSelectAllBtn").textContent = t(allSelected ? "scan_unselect_all" : "scan_select_all");
  $("saveSelectedDriveBtn").disabled = selectedUrls.size === 0;
  $("saveSelectedDriveBtn").textContent = t("scan_save_drive", { n: selectedUrls.size });
}

function renderImageGrid() {
  const filtered = getFilteredImages();
  const grid = $("imageGrid");
  grid.replaceChildren();

  for (const img of filtered) {
    const card = document.createElement("div");
    card.className = "iye-card" + (selectedUrls.has(img.url) ? " selected" : "");

    const badges = document.createElement("div");
    badges.className = "iye-badges";
    const bType = document.createElement("span"); bType.className = "iye-badge"; bType.textContent = img.type;
    const bDim = document.createElement("span"); bDim.className = "iye-badge"; bDim.textContent = `${img.width}x${img.height}`;
    badges.append(bType, bDim);
    const szText = fmtBytes(img.size);
    if (szText) {
      const bSize = document.createElement("span"); bSize.className = "iye-badge"; bSize.textContent = szText;
      badges.append(bSize);
    }

    const wrap = document.createElement("div");
    wrap.className = "iye-thumb-wrap";
    const thumb = document.createElement("img");
    thumb.loading = "lazy";
    if (!img.url.startsWith("data:")) {
      thumb.referrerPolicy = "no-referrer";
    }
    // Tự động loại bỏ khỏi danh sách nếu ảnh bị vỡ hoặc lỗi tải
    thumb.addEventListener("error", () => {
      scannedImages = scannedImages.filter((item) => item.url !== img.url);
      selectedUrls.delete(img.url);
      card.remove();
      updateScannerStatus(getFilteredImages());
    });
    thumb.src = img.url;
    wrap.append(thumb);

    const urlDiv = document.createElement("div");
    urlDiv.className = "iye-url";
    urlDiv.textContent = img.url;
    urlDiv.title = img.url;

    card.append(badges, wrap, urlDiv);
    card.addEventListener("click", () => {
      if (selectedUrls.has(img.url)) selectedUrls.delete(img.url);
      else selectedUrls.add(img.url);
      card.classList.toggle("selected", selectedUrls.has(img.url));
      updateScannerStatus(getFilteredImages());
    });
    grid.append(card);
  }
  updateScannerStatus(filtered);
}

// Bấm nút Quét: làm mới danh sách của trang hiện tại và bật chế độ theo dõi tự động
$("scanBtn").addEventListener("click", async () => {
  scannerActive = true;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.url && /^https?:/i.test(tab.url)) {
    try {
      const origin = `${new URL(tab.url).origin}/*`;
      await chrome.permissions.request({ origins: [origin] });
    } catch (_) {}
  }
  await scanPageImages(true);

  if (!liveScanTimer) {
    liveScanTimer = setInterval(() => {
      if (scannerActive && selectedUrls.size === 0) {
        scanPageImages(false).catch(() => {});
      }
    }, 2000);
  }
});

// Bấm nút "Capture your image!" trong bộ quét
$("scanCaptureBtn")?.addEventListener("click", async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) return;
  await chrome.runtime.sendMessage({ type: "START_SCANNER_CAPTURE", tabId: tab.id });
  // Nếu đang mở ở chế độ Popup thường (không phải Side Panel), đóng popup để người dùng kéo chuột trên trang
  if (window.innerHeight < 650) window.close();
});

// Nhận ảnh vừa chụp từ background khi đang mở Side Panel
chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === "SCANNER_IMAGE_CAPTURED" && msg.item) {
    scannerActive = true;
    $("scannerPanel").classList.remove("hidden");
    scannedImages = [msg.item, ...scannedImages.filter((i) => i.url !== msg.item.url)];
    selectedUrls.add(msg.item.url); // Tự động tích chọn ảnh vừa chụp
    renderImageGrid();
  }
});

// Tự động quét lại danh sách khi người dùng bấm chuyển sang Tab khác
chrome.tabs?.onActivated?.addListener(() => {
  if (scannerActive) {
    scanPageImages(true).catch(() => {});
  }
});

// Tự động quét lại danh sách khi Tab hiện tại chuyển sang URL khác hoặc tải xong trang mới
chrome.tabs?.onUpdated?.addListener((tabId, changeInfo, tab) => {
  if (!scannerActive || !tab?.active) return;
  if (changeInfo.url || changeInfo.status === "complete") {
    scanPageImages(true).catch(() => {});
  }
});

["filterSize", "filterType", "filterLayout"].forEach((id) => $(id).addEventListener("change", renderImageGrid));
$("filterUrl").addEventListener("input", renderImageGrid);

$("scanSelectAllBtn").addEventListener("click", () => {
  const filtered = getFilteredImages();
  const allSelected = filtered.length > 0 && filtered.every((img) => selectedUrls.has(img.url));
  for (const img of filtered) {
    if (allSelected) selectedUrls.delete(img.url);
    else selectedUrls.add(img.url);
  }
  renderImageGrid();
});

$("saveSelectedDriveBtn").addEventListener("click", async () => {
  if (!selectedUrls.size) return;
  const urls = [...selectedUrls];
  const origins = [...new Set(urls.map((u) => {
    try { const o = new URL(u); return /^https?:$/.test(o.protocol) ? `${o.origin}/*` : null; } catch (_) { return null; }
  }).filter(Boolean))];
  if (origins.length) {
    try { await chrome.permissions.request({ origins }); } catch (_) {}
  }

  $("saveSelectedDriveBtn").disabled = true;
  await chrome.runtime.sendMessage({
    type: "BATCH_SAVE_IMAGES",
    urls,
    subject: $("subjectSel").value,
    tabInfo: activeTabInfo
  });
  selectedUrls.clear();
  renderImageGrid();
});

// ----- Khởi tạo -----
(async function init() {
  settings = await getSettings();
  t = makeT(settings.language);
  document.documentElement.lang = settings.language;
  applyI18n(t);
  renderSubjects();
  await loadPending();
  await Promise.all([refreshAuth(), refreshSession(), refreshQueue(), refreshPerm(), renderHistory()]);

  chrome.storage.onChanged.addListener((changes) => {
    if (changes.history) renderHistory();
    if (changes.sessionNotes) refreshSession();
    if (changes.queueCount) refreshQueue();
  });

  // Nếu vừa chụp vùng màn hình từ chế độ Popup và mở lại Popup trong vòng 60s -> tự hiển thị danh sách kèm ảnh vừa chụp
  const { lastCapturedScannerImage } = await chrome.storage.local.get("lastCapturedScannerImage");
  if (lastCapturedScannerImage?.item && Date.now() - lastCapturedScannerImage.time < 60000) {
    await chrome.storage.local.remove("lastCapturedScannerImage");
    scannerActive = true;
    await scanPageImages(false);
    selectedUrls.add(lastCapturedScannerImage.item.url);
    renderImageGrid();
  }
})();