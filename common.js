// ===== Cloud Quick-Save: tiện ích dùng chung (ES module) =====

export const DEFAULTS = {
  language: "vi",
  folderName: "Cloud Quick-Save",
  subjects: ["Khác"],
  defaultSubject: "Khác",
  namingMode: "smart", // "smart" | "time"
  notifications: true,
  dedupe: true,
  historyLimit: 30
};
export const MAX_SUBJECTS = 12;

export class AppError extends Error {
  constructor(key, vars = {}) {
    super(key);
    this.key = key;
    this.vars = vars;
  }
}

// ---------- Cài đặt ----------
export async function getSettings() {
  const { settings } = await chrome.storage.local.get("settings");
  const s = { ...DEFAULTS, ...(settings || {}) };

  // Tự động chuyển đổi nếu trong bộ nhớ vẫn còn danh sách mặc định cũ ["Toán", "Lý", "Hóa", "Khác"]
  if (
    !Array.isArray(s.subjects) ||
    s.subjects.length === 0 ||
    JSON.stringify(s.subjects) === JSON.stringify(["Toán", "Lý", "Hóa", "Khác"])
  ) {
    s.subjects = [...DEFAULTS.subjects];
  }
  if (!s.subjects.includes(s.defaultSubject)) s.defaultSubject = s.subjects[0];
  return s;
}

export async function saveSettings(patch) {
  const cur = await getSettings();
  await chrome.storage.local.set({ settings: { ...cur, ...patch } });
}

// ---------- Ghi chú chờ áp dụng cho lần lưu kế tiếp ----------
export function parseTags(str) {
  return [...new Set(String(str || "").split(/[,;]/).map((s) => s.trim().replace(/^#/, "")).filter(Boolean))];
}

export async function takePending() {
  const { pendingNote } = await chrome.storage.local.get("pendingNote");
  const note = (pendingNote?.note || "").trim();
  const tags = parseTags(pendingNote?.tags);
  if (note || tags.length) await chrome.storage.local.set({ pendingNote: { note: "", tags: "" } });
  return { note, tags };
}

// ---------- Tên file ----------
export function timestamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
}

export function sanitize(name) {
  return String(name)
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/, "")
    .slice(0, 150);
}

export function firstWords(text, n = 6) {
  return String(text).replace(/\s+/g, " ").trim().split(" ").slice(0, n).join(" ");
}

export function extFromMime(mime) {
  const map = {
    "image/png": ".png", "image/jpeg": ".jpg", "image/gif": ".gif", "image/webp": ".webp",
    "image/svg+xml": ".svg", "image/avif": ".avif", "application/pdf": ".pdf",
    "application/msword": ".doc",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation": ".pptx",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ".xlsx",
    "text/plain": ".txt", "text/html": ".html"
  };
  return map[String(mime || "").split(";")[0]] || "";
}

// kind: text | image | file | page | shot | session
export function buildName({ mode = "smart", kind = "text", text = "", title = "", ext = "" }) {
  const ts = timestamp();
  const prefixes = {
    text: "QuickSave", image: "QuickSave_Image", file: "QuickSave_File",
    page: "QuickSave_Page", shot: "QuickSave_Screenshot", session: "QuickSave_Session"
  };
  const prefix = prefixes[kind] || "QuickSave";
  if (mode === "time") return `${prefix}_${ts}${ext}`;

  let base = "";
  if (kind === "text") base = firstWords(text, 6) || title;
  else if (kind === "shot") base = (title ? `${title} - ` : "") + "screenshot";
  else base = title || prefix;
  base = sanitize(base).slice(0, 60).trim() || prefix;
  return `${base}_${ts}${ext}`;
}

export function buildDescription({ note, tags, url }) {
  const parts = [];
  if (note) parts.push(note);
  if (tags?.length) parts.push("#" + tags.join(" #"));
  if (url) parts.push(url);
  return parts.join("\n");
}

export function buildSessionMarkdown(items, subject, t) {
  const lines = [`# ${t("session_heading")} – ${subject} – ${new Date().toLocaleDateString()}`, ""];
  items.forEach((it, i) => {
    lines.push(`## ${i + 1}. ${it.title || it.url || t("session_untitled")}`);
    if (it.url) lines.push(`${t("session_source")}: ${it.url}`);
    lines.push(`${t("session_time")}: ${new Date(it.time).toLocaleString()}`, "");
    lines.push(...String(it.text).split(/\r?\n/).map((l) => `> ${l}`), "");
  });
  return lines.join("\n");
}

// ---------- Đa ngôn ngữ ----------
const I18N = {
  vi: {
    menu_root: "Lưu vào Cloud Quick-Save",
    menu_session: "Thêm vào ghi chú",
    menu_page: "Lưu cả trang (.mhtml) → {subject}",
    menu_pdf: "Lưu PDF này → {subject}",
    menu_page_pdf: "Lưu cả trang (.pdf) → {subject}",
    save_page_pdf_btn: "🖨️ Lưu cả trang thành PDF",
    err_debugger: "Không in được trang thành PDF (có thể đang mở DevTools trên tab này hoặc đây là trang hệ thống của Chrome).",
    save_pdf_btn: "📄 Lưu PDF đang mở lên Drive",
    err_not_pdf: "Tab hiện tại không phải file PDF.",
    err_file_access: "Không đọc được file cục bộ. Vào chrome://extensions → Cloud Quick-Save → Details → bật \"Allow access to file URLs\".",
    menu_capture: "Chụp vùng màn hình → {subject}",
    menu_sidepanel: "Mở trình quét ảnh ở Thanh bên (Side Panel)",
    notif_saved: "Đã lưu lên Google Drive: {name}",
    notif_duplicate: "Nội dung này đã được lưu trước đó: {name}",
    notif_queued: "Chưa gửi được (mất mạng?). Đã xếp hàng, sẽ tự thử lại: {name}",
    notif_queue_done: "Đã gửi {n} mục trong hàng đợi lên Drive.",
    notif_queue_left: "Vẫn còn {n} mục trong hàng đợi.",
    notif_error: "Lỗi: {msg}",
    notif_nothing: "Không có nội dung nào để lưu.",
    notif_no_selection: "Hãy bôi đen văn bản trước.",
    notif_session_added: "Đã thêm vào ghi chú ({n} đoạn).",
    notif_session_empty: "Ghi chú đang trống.",
    err_auth: "Chưa đăng nhập Google Drive. Hãy mở popup để đăng nhập.",
    err_permission: "Thiếu quyền tải nội dung từ trang này. Mở popup, bấm “Cấp quyền tải ảnh/file” rồi thử lại.",
    err_fetch_status: "Không tải được nội dung (mã {status}).",
    err_fetch_blocked: "Không tải được nội dung (bị chặn hoặc không truy cập được).",
    err_no_page: "Không thao tác được trên trang này (trang hệ thống của Chrome hoặc trang bị hạn chế).",
    err_region: "Vùng chọn quá nhỏ hoặc không chụp được.",
    capture_hint: "Kéo chuột để chọn vùng cần chụp • Nhấn Esc để hủy",
    session_heading: "Ghi chú",
    session_source: "Nguồn",
    session_time: "Lúc",
    session_untitled: "(không có tiêu đề)",
    session_file: "Ghi chú",

    subtitle: "Chuột phải vào văn bản, ảnh, liên kết hoặc trang để lưu lên Google Drive.",
    options: "Cài đặt",
    open_sidepanel: "📌 Mở Thanh bên",
    login: "Đăng nhập Google Drive",
    logout: "Ngắt kết nối",
    open_folder: "Mở thư mục Drive",
    status_connected: "Trạng thái: Đã kết nối Google Drive",
    status_disconnected: "Trạng thái: Chưa kết nối",
    status_failed: "Trạng thái: Đăng nhập thất bại!",
    current_subject: " Lưu vào thư mục",
    current_subject_hint: "Dùng cho phím tắt, lưu cả trang, chụp màn hình, quét ảnh.",
    note_label: "Ghi chú & thẻ cho lần lưu kế tiếp",
    note_placeholder: "Ghi chú (tuỳ chọn)",
    tags_placeholder: "Thẻ, cách nhau bằng dấu phẩy",
    session_title: "Ghi chú",
    session_count: "{n} đoạn trích đang chờ",
    session_upload: "Tải lên Drive",
    session_clear: "Xóa",
    session_uploading: "Đang gửi…",
    queue_info: "Hàng đợi offline: {n} mục chờ gửi",
    queue_retry: "Thử lại ngay",
    perm_off: "Chưa cấp quyền tải ảnh/file từ mọi trang (sẽ hỏi từng trang khi cần).",
    perm_on: "Đã cấp quyền tải ảnh/file từ mọi trang.",
    perm_grant: "Cấp quyền tải ảnh/file",
    perm_revoke: "Thu hồi quyền",
    recent: "Đã lưu gần đây",
    search_placeholder: "Tìm theo tên hoặc thư mục…",
    empty_history: "Chưa có mục nào.",
    privacy_note: "Extension chỉ truy cập các file do chính nó tạo (quyền drive.file).",
    wipe: "Xóa toàn bộ dữ liệu cục bộ",
    wipe_confirm: "Xóa lịch sử, cài đặt, hàng đợi, ghi chú tạm và ngắt kết nối Google? File đã lưu trên Drive KHÔNG bị xóa.",

    scan_title: "Quét ảnh trên trang (Imageye → Drive)",
    scan_btn: "🔍 Quét toàn bộ ảnh trang này",
    scan_capture_tooltip: "Chụp vùng màn hình đưa vào danh sách!",
    scan_found: "Tìm thấy {n} ảnh ({s} đã chọn)",
    scan_select_all: "Chọn tất cả",
    scan_unselect_all: "Bỏ chọn",
    scan_save_drive: "Lưu {n} ảnh vào Drive",
    scan_size_all: "Size: Tất cả",
    scan_type_all: "Type: Tất cả",
    scan_layout_all: "Layout: Tất cả",
    scan_layout_square: "Vuông",
    scan_layout_wide: "Ngang",
    scan_layout_tall: "Dọc",
    scan_url_placeholder: "Lọc theo URL...",
    notif_batch_done: "Đã lưu {saved}/{total} ảnh lên Drive ({dup} trùng, {queued} xếp hàng).",

    opt_title: "Cài đặt Cloud Quick-Save",
    opt_language: "Ngôn ngữ",
    opt_folder: "Tên thư mục gốc trên Drive",
    opt_subjects: "Danh sách thư mục",
    opt_default_subject: "Lưu vào thư mục",
    opt_naming: "Cách đặt tên file",
    opt_naming_smart: "Thông minh (theo nội dung / tiêu đề trang)",
    opt_naming_time: "Theo thời gian (QuickSave_…)",
    opt_notifications: "Hiện thông báo khi lưu thành công",
    opt_dedupe: "Chống lưu trùng (so sánh nội dung)",
    opt_history_limit: "Số mục lịch sử lưu lại",
    opt_shortcuts: "Thiết lập phím tắt",
    opt_shortcuts_hint: "Mặc định: Alt+Shift+S lưu đoạn bôi đen • Alt+Shift+A thêm vào ghi chú • Alt+Shift+X chụp vùng màn hình.",
    opt_save: "Lưu cài đặt",
    opt_saved: "Đã lưu.",
    opt_privacy: "Quyền riêng tư",
    opt_privacy_text: "Extension dùng quyền drive.file: chỉ thấy các file/thư mục do chính nó tạo, không đọc được file khác trên Drive. Quyền truy cập mọi trang web là tùy chọn và bạn có thể thu hồi bất cứ lúc nào."
  },
  en: {
    menu_root: "Save to Cloud Quick-Save",
    menu_session: "Add to study-session notes",
    menu_page: "Save whole page (.mhtml) → {subject}",
    menu_pdf: "Save this PDF → {subject}",
    menu_page_pdf: "Save whole page (.pdf) → {subject}",
    save_page_pdf_btn: "🖨️ Save whole page as PDF",
    err_debugger: "Cannot print the page to PDF (DevTools may be open on this tab, or it is a Chrome system page).",
    save_pdf_btn: "📄 Save open PDF to Drive",
    err_not_pdf: "The current tab is not a PDF file.",
    err_file_access: "Cannot read local file. Go to chrome://extensions → Cloud Quick-Save → Details → enable \"Allow access to file URLs\".",
    menu_capture: "Capture screen region → {subject}",
    menu_sidepanel: "Open Image Scanner in Side Panel",
    notif_saved: "Saved to Google Drive: {name}",
    notif_duplicate: "This content was already saved: {name}",
    notif_queued: "Could not upload (offline?). Queued, will retry automatically: {name}",
    notif_queue_done: "Uploaded {n} queued item(s) to Drive.",
    notif_queue_left: "{n} item(s) still in the queue.",
    notif_error: "Error: {msg}",
    notif_nothing: "Nothing to save.",
    notif_no_selection: "Please select some text first.",
    notif_session_added: "Added to study-session notes ({n} excerpts).",
    notif_session_empty: "Study-session notes are empty.",
    err_auth: "Not signed in to Google Drive. Open the popup to sign in.",
    err_permission: "Permission to download from this site is missing. Open the popup, click “Grant image/file access”, then try again.",
    err_fetch_status: "Could not download the content (status {status}).",
    err_fetch_blocked: "Could not download the content (blocked or unreachable).",
    err_no_page: "Cannot act on this page (Chrome system page or restricted page).",
    err_region: "The selected region is too small or could not be captured.",
    capture_hint: "Drag to select an area • Press Esc to cancel",
    session_heading: "Study-session notes",
    session_source: "Source",
    session_time: "Time",
    session_untitled: "(untitled)",
    session_file: "Study notes",

    subtitle: "Right-click text, images, links or a page to save to Google Drive.",
    options: "Settings",
    open_sidepanel: "📌 Side Panel",
    login: "Sign in to Google Drive",
    logout: "Disconnect",
    open_folder: "Open Drive folder",
    status_connected: "Status: Connected to Google Drive",
    status_disconnected: "Status: Not connected",
    status_failed: "Status: Sign-in failed!",
    current_subject: "Default subject",
    current_subject_hint: "Used by shortcuts, whole-page save, screenshots, image scanner and study-session notes.",
    note_label: "Note & tags for the next save",
    note_placeholder: "Note (optional)",
    tags_placeholder: "Tags, comma separated",
    session_title: "Study-session notes",
    session_count: "{n} excerpt(s) waiting",
    session_upload: "Upload to Drive",
    session_clear: "Clear",
    session_uploading: "Uploading…",
    queue_info: "Offline queue: {n} item(s) waiting",
    queue_retry: "Retry now",
    perm_off: "Image/file access for all sites not granted (asked per site when needed).",
    perm_on: "Image/file access granted for all sites.",
    perm_grant: "Grant image/file access",
    perm_revoke: "Revoke access",
    recent: "Recently saved",
    search_placeholder: "Search by name or subject…",
    empty_history: "Nothing here yet.",
    privacy_note: "The extension can only access files it created itself (drive.file scope).",
    wipe: "Delete all local data",
    wipe_confirm: "Delete history, settings, queue, pending notes and disconnect Google? Files already saved on Drive are NOT deleted.",

    scan_title: "Page Image Scanner (Imageye → Drive)",
    scan_btn: "🔍 Scan all images on page",
    scan_capture_tooltip: "Capture your image!",
    scan_found: "Found {n} images ({s} selected)",
    scan_select_all: "Select all",
    scan_unselect_all: "Unselect all",
    scan_save_drive: "Save {n} to Drive",
    scan_size_all: "Size: All",
    scan_type_all: "Type: All",
    scan_layout_all: "Layout: All",
    scan_layout_square: "Square",
    scan_layout_wide: "Wide",
    scan_layout_tall: "Tall",
    scan_url_placeholder: "Filter by URL...",
    notif_batch_done: "Saved {saved}/{total} images to Drive ({dup} dup, {queued} queued).",

    opt_title: "Cloud Quick-Save settings",
    opt_language: "Language",
    opt_folder: "Root folder name on Drive",
    opt_subjects: "Subjects (one per line, max 12)",
    opt_default_subject: "Default subject",
    opt_naming: "File naming",
    opt_naming_smart: "Smart (from content / page title)",
    opt_naming_time: "Timestamp (QuickSave_…)",
    opt_notifications: "Show a notification after a successful save",
    opt_dedupe: "Skip duplicates (compare content)",
    opt_history_limit: "History entries to keep",
    opt_shortcuts: "Configure shortcuts",
    opt_shortcuts_hint: "Defaults: Alt+Shift+S save selection • Alt+Shift+A add to study-session notes • Alt+Shift+X capture screen region.",
    opt_save: "Save settings",
    opt_saved: "Saved.",
    opt_privacy: "Privacy",
    opt_privacy_text: "The extension uses the drive.file scope: it only sees files/folders it created and cannot read anything else on your Drive. Access to all websites is optional and can be revoked at any time."
  }
};

export function makeT(lang) {
  const dict = I18N[lang] || I18N.vi;
  return (key, vars = {}) => {
    let s = dict[key] ?? I18N.vi[key] ?? key;
    for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v));
    return s;
  };
}

export function applyI18n(t, root = document) {
  root.querySelectorAll("[data-i18n]").forEach((el) => { el.textContent = t(el.dataset.i18n); });
  root.querySelectorAll("[data-i18n-placeholder]").forEach((el) => { el.placeholder = t(el.dataset.i18nPlaceholder); });
  root.querySelectorAll("[data-i18n-title]").forEach((el) => { el.title = t(el.dataset.i18nTitle); });
}