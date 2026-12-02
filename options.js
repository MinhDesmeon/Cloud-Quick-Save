import { getSettings, saveSettings, makeT, applyI18n, MAX_SUBJECTS } from "./common.js";
import { wipeLocalData } from "./drive.js";

const $ = (id) => document.getElementById(id);
let t;

function fillDefaultSubject(subjects, current) {
  const sel = $("defaultSubject");
  sel.replaceChildren();
  for (const s of subjects) {
    const o = document.createElement("option");
    o.value = o.textContent = s;
    o.selected = s === current;
    sel.append(o);
  }
}

function parseSubjects() {
  const list = [...new Set($("subjects").value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean))];
  return list.slice(0, MAX_SUBJECTS);
}

async function load() {
  const s = await getSettings();
  t = makeT(s.language);
  document.documentElement.lang = s.language;
  applyI18n(t);
  $("language").value = s.language;
  $("folderName").value = s.folderName;
  $("subjects").value = s.subjects.join("\n");
  fillDefaultSubject(s.subjects, s.defaultSubject);
  $("namingMode").value = s.namingMode;
  $("notifications").checked = s.notifications;
  $("dedupe").checked = s.dedupe;
  $("historyLimit").value = s.historyLimit;
  refreshPerm();
}

// Cập nhật danh sách "thư mục mặc định" ngay khi sửa danh sách thư mục
$("subjects").addEventListener("input", () => {
  const subjects = parseSubjects();
  if (subjects.length) fillDefaultSubject(subjects, $("defaultSubject").value);
});

$("saveBtn").addEventListener("click", async () => {
  const subjects = parseSubjects();
  if (!subjects.length) subjects.push("Khác");
  const defaultSubject = subjects.includes($("defaultSubject").value) ? $("defaultSubject").value : subjects[0];
  const limit = Math.min(200, Math.max(5, parseInt($("historyLimit").value, 10) || 30));
  await saveSettings({
    language: $("language").value,
    folderName: $("folderName").value.trim() || "Cloud Quick-Save",
    subjects,
    defaultSubject,
    namingMode: $("namingMode").value,
    notifications: $("notifications").checked,
    dedupe: $("dedupe").checked,
    historyLimit: limit
  });
  await load();
  $("saved").textContent = t("opt_saved");
  setTimeout(() => { $("saved").textContent = ""; }, 2500);
});

$("shortcutsBtn").addEventListener("click", () => chrome.tabs.create({ url: "chrome://extensions/shortcuts" }));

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

$("wipeBtn").addEventListener("click", async () => {
  if (!confirm(t("wipe_confirm"))) return;
  await wipeLocalData();
  await load();
});

load();
