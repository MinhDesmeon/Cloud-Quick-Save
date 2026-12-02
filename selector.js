// Content script được chèn theo yêu cầu (chụp vùng màn hình). Không chạy tự động trên mọi trang.
(() => {
  if (window.__qsSelectorActive) return;
  window.__qsSelectorActive = true;

  const hintText = window.__qsHint || "Drag to select an area • Press Esc to cancel";
  const captureMode = window.__qsCaptureMode || "drive";
  const host = document.createElement("div");
  host.style.cssText = "all:initial;position:fixed;inset:0;z-index:2147483647;";
  const root = host.attachShadow({ mode: "closed" });

  const style = document.createElement("style");
  style.textContent = `
    .ov { position: fixed; inset: 0; cursor: crosshair; background: transparent; }
    .box { position: fixed; border: 2px solid #4285F4; box-shadow: 0 0 0 99999px rgba(0,0,0,.4); display: none; pointer-events: none; }
    .hint { position: fixed; top: 12px; left: 50%; transform: translateX(-50%); background: #202124; color: #fff;
            font: 13px Arial, sans-serif; padding: 8px 14px; border-radius: 6px; pointer-events: none; }
  `;
  const ov = document.createElement("div"); ov.className = "ov";
  const box = document.createElement("div"); box.className = "box";
  const hint = document.createElement("div"); hint.className = "hint"; hint.textContent = hintText;
  root.append(style, ov, box, hint);
  document.documentElement.appendChild(host);

  let sx = 0, sy = 0, dragging = false;

  function rectFrom(ex, ey) {
    return { x: Math.min(sx, ex), y: Math.min(sy, ey), w: Math.abs(ex - sx), h: Math.abs(ey - sy) };
  }
  function cleanup() {
    window.removeEventListener("keydown", onKey, true);
    host.remove();
    window.__qsSelectorActive = false;
  }
  function onKey(e) {
    if (e.key === "Escape") { e.preventDefault(); cleanup(); }
  }

  ov.addEventListener("mousedown", (e) => {
    e.preventDefault();
    dragging = true; sx = e.clientX; sy = e.clientY;
    box.style.display = "block";
    Object.assign(box.style, { left: sx + "px", top: sy + "px", width: "0px", height: "0px" });
  });
  ov.addEventListener("mousemove", (e) => {
    if (!dragging) return;
    const r = rectFrom(e.clientX, e.clientY);
    Object.assign(box.style, { left: r.x + "px", top: r.y + "px", width: r.w + "px", height: r.h + "px" });
  });
  ov.addEventListener("mouseup", (e) => {
    if (!dragging) return;
    dragging = false;
    const rect = rectFrom(e.clientX, e.clientY);
    cleanup();
    if (rect.w < 5 || rect.h < 5) return;
    // Chờ trình duyệt vẽ lại trang (đã ẩn lớp phủ) rồi mới báo cho background chụp
    requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => {
      chrome.runtime.sendMessage({
        type: "REGION_SELECTED",
        mode: captureMode,
        rect,
        vw: window.innerWidth,
        vh: window.innerHeight
      });
    }, 60)));
  });
  window.addEventListener("keydown", onKey, true);
})();