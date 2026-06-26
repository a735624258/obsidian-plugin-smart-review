"use strict";
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// main.ts
var main_exports = {};
__export(main_exports, {
  default: () => SmartReviewPlugin
});
module.exports = __toCommonJS(main_exports);
var import_obsidian = require("obsidian");
var VIEW_TYPE_REVIEW = "smart-review-view";
var REVIEW_INTERVAL_KEY = "review_interval";
var LAST_REVIEW_KEY = "last_review";
var REVIEW_COUNT_KEY = "review_count";
var REVIEW_STEP_KEY = "review_step";
var EBBINGHAUS = [2, 4, 7, 15, 30, 60, 120, 240, 365];
function intervalForStep(step) {
  if (step <= 0) return 0;
  const idx = step - 1;
  if (idx >= EBBINGHAUS.length) return EBBINGHAUS[EBBINGHAUS.length - 1];
  return EBBINGHAUS[idx];
}
function stepForInterval(interval) {
  if (interval <= 0) return 0;
  let best = 1;
  let bestDist = Infinity;
  for (let i = 0; i < EBBINGHAUS.length; i++) {
    const d = Math.abs(EBBINGHAUS[i] - interval);
    if (d < bestDist) {
      bestDist = d;
      best = i + 1;
    }
  }
  return best;
}
var MIN_FILE_SIZE = 50;
var EXCLUDE = [".obsidian", ".trash", ".workbuddy", "attachments"];
function splitFrontmatter(md) {
  const fm = {};
  const lines = md.split("\n");
  if (!lines.length || lines[0].trim() !== "---") return { fm, body: md };
  let end = -1;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].trim() === "---") {
      end = i;
      break;
    }
  }
  if (end < 0) return { fm, body: md };
  for (let i = 1; i < end; i++) {
    const m = lines[i].match(/^(\w[\w_]*)\s*:\s*(.*)$/);
    if (m) fm[m[1]] = m[2].trim();
  }
  return { fm, body: lines.slice(end + 1).join("\n") };
}
function readState(fm) {
  if (!fm[REVIEW_INTERVAL_KEY] && !fm[LAST_REVIEW_KEY] && !fm[REVIEW_STEP_KEY]) return null;
  const interval = parseInt(fm[REVIEW_INTERVAL_KEY] || "0", 10);
  let step = fm[REVIEW_STEP_KEY] !== void 0 ? parseInt(fm[REVIEW_STEP_KEY], 10) : stepForInterval(interval);
  // 迁移：旧版 step=0 有复习记录的自动升级到 step=1
  if (step <= 0 && parseInt(fm[REVIEW_COUNT_KEY] || "0") > 0) step = 1;
  return {
    interval: interval || intervalForStep(step),
    lastReview: fm[LAST_REVIEW_KEY] ? new Date(fm[LAST_REVIEW_KEY]).getTime() : 0,
    count: parseInt(fm[REVIEW_COUNT_KEY] || "0", 10),
    step: step || 1
  };
}
function isDue(s, now) {
  if (!s || !s.lastReview || s.step <= 0) return false;
  return (now - s.lastReview) / 864e5 >= s.interval;
}
function nextInterval(r, step) {
  let newStep;
  switch (r) {
    case "remembered":
      newStep = Math.min(step + 1, 9);
      break;
    case "fuzzy":
      newStep = step;
      break;
    case "forgot":
      newStep = Math.max(1, step - 1);
      break;
  }
  return { interval: intervalForStep(newStep), step: newStep };
}
function updateMd(md, interval, step, lastReview, count) {
  const { fm, body } = splitFrontmatter(md);
  fm[REVIEW_INTERVAL_KEY] = String(interval);
  fm[LAST_REVIEW_KEY] = new Date(lastReview).toISOString().split("T")[0];
  fm[REVIEW_COUNT_KEY] = String(count);
  fm[REVIEW_STEP_KEY] = String(step);
  const lines = Object.entries(fm).map(([k, v]) => `${k}: ${v}`);
  return `---
${lines.join("\n")}
---
${body}`;
}
var ReviewView = class {
  constructor(plugin) {
    this.plugin = plugin;
    this.queue = [];
    this.idx = 0;
    this.el = null;
    this.visible = false;
  }
  async show() {
    if (this.visible) return;
    this.queue = await this.plugin.buildQueue();
    this.idx = 0;
    // 队列为空时，用未入库笔记作为待处理队列
    if (this.queue.length === 0) {
      this.unreadMode = true;
      this.queue = await this.plugin.buildUnreadQueue();
      this.idx = 0;
    } else {
      this.unreadMode = false;
    }
    this.visible = true;
    this.el = document.body.createDiv("smart-review-panel");
    const saved = JSON.parse(localStorage.getItem("sr-panel") || "{}");
    const left = saved.left || "auto", top = saved.top || "48px";
    const width = saved.width || "140px", height = saved.height || "auto";
    this.el.style.cssText = `position:fixed;right:auto;left:${left};top:${top};width:${width};height:${height};z-index:100;background:var(--background-primary);border:1px solid var(--background-modifier-border);border-radius:5px;padding:4px 6px;box-shadow:0 2px 8px rgba(0,0,0,0.15);display:flex;flex-direction:column;gap:2px;font-size:10px;max-height:calc(100vh - 60px);overflow-y:auto;`;
    // 拖拽移动
    let drag = false, startX, startY, startLeft, startTop;
    this.el.addEventListener("mousedown", (e) => {
      if (e.target === this.el || e.target.classList.contains("sr-drag")) {
        drag = true; startX = e.clientX; startY = e.clientY;
        startLeft = this.el.offsetLeft; startTop = this.el.offsetTop;
        e.preventDefault();
      }
    });
    document.addEventListener("mousemove", (e) => {
      if (!drag) return;
      this.el.style.right = "auto";
      this.el.style.left = (startLeft + e.clientX - startX) + "px";
      this.el.style.top = (startTop + e.clientY - startY) + "px";
    });
    document.addEventListener("mouseup", () => {
      if (!drag) return;
      drag = false;
      // 磁性吸附
      const EDGE = 15;
      const vw = window.innerWidth, vh = window.innerHeight;
      const r = this.el.getBoundingClientRect();
      if (r.left < EDGE) this.el.style.left = "0px";
      else if (vw - r.right < EDGE) this.el.style.left = (vw - r.width) + "px";
      if (r.top < EDGE + 40) this.el.style.top = "40px";
      else if (vh - r.bottom < EDGE) this.el.style.top = (vh - r.height) + "px";
    });
    // 四边拖拽调大小
    const EDGE = 8;
    let resizeDir = null, rsStartX, rsStartY, rsStartW, rsStartH, rsStartL, rsStartT;
    this.el.addEventListener("mousemove", (e) => {
      if (resizeDir) return;
      const r = this.el.getBoundingClientRect();
      const onL = e.clientX - r.left < EDGE, onR = r.right - e.clientX < EDGE;
      const onT = e.clientY - r.top < EDGE, onB = r.bottom - e.clientY < EDGE;
      if (onL && onT) this.el.style.cursor = "nw-resize";
      else if (onR && onT) this.el.style.cursor = "ne-resize";
      else if (onL && onB) this.el.style.cursor = "sw-resize";
      else if (onR && onB) this.el.style.cursor = "nw-resize";
      else if (onL) this.el.style.cursor = "w-resize";
      else if (onR) this.el.style.cursor = "e-resize";
      else if (onT) this.el.style.cursor = "n-resize";
      else if (onB) this.el.style.cursor = "s-resize";
      else this.el.style.cursor = "";
    });
    this.el.addEventListener("mousedown", (e) => {
      const r = this.el.getBoundingClientRect();
      const onL = e.clientX - r.left < EDGE, onR = r.right - e.clientX < EDGE;
      const onT = e.clientY - r.top < EDGE, onB = r.bottom - e.clientY < EDGE;
      if (onL) resizeDir = "l"; else if (onR) resizeDir = "r";
      if (onT) resizeDir = (resizeDir||"") + "t"; else if (onB) resizeDir = (resizeDir||"") + "b";
      if (!resizeDir) return;
      rsStartX = e.clientX; rsStartY = e.clientY;
      rsStartW = this.el.offsetWidth; rsStartH = this.el.offsetHeight;
      rsStartL = this.el.offsetLeft; rsStartT = this.el.offsetTop;
      e.preventDefault(); e.stopPropagation();
    }, true);
      document.addEventListener("mousemove", (e) => {
      if (!resizeDir) return;
      const MIN_W = 80, MAX_W = 400, MIN_H = 50;
      if (resizeDir.includes("r")) this.el.style.width = Math.max(MIN_W, Math.min(MAX_W, rsStartW + e.clientX - rsStartX)) + "px";
      if (resizeDir.includes("l")) {
        const nw = Math.max(MIN_W, Math.min(MAX_W, rsStartW - (e.clientX - rsStartX)));
        this.el.style.left = (rsStartL + rsStartW - nw) + "px";
        this.el.style.width = nw + "px";
      }
      if (resizeDir.includes("b")) this.el.style.height = Math.max(MIN_H, rsStartH + e.clientY - rsStartY) + "px";
      if (resizeDir.includes("t")) {
        const nh = Math.max(MIN_H, rsStartH - (e.clientY - rsStartY));
        this.el.style.top = (rsStartT + rsStartH - nh) + "px";
        this.el.style.height = nh + "px";
      }
    });
    document.addEventListener("mouseup", () => { resizeDir = null; this.el.style.cursor = ""; });
    await this.render();
  }
  async render() {
    this.el.innerHTML = "";
    if (this.queue.length === 0) {
      this.el.innerHTML = `<div style="text-align:center;padding:12px;color:var(--text-muted);font-size:10px;">\u2705 \u5168\u90E8\u5B8C\u6210</div>`;
      return;
    }
    if (this.idx >= this.queue.length) {
      const label = this.unreadMode ? "\u5168\u90E8\u5904\u7406" : "\u5168\u90E8\u5B8C\u6210";
      this.el.innerHTML = `<div style="text-align:center;padding:12px;color:var(--text-muted);font-size:10px;">\u2705 ${label}</div>`;
      return;
    }
    const file = this.queue[this.idx];

    if (this.unreadMode) {
      // 未入库模式
      const top = this.el.createDiv();
      top.style.cssText = "display:flex;align-items:center;justify-content:space-between;margin-bottom:1px;";
      top.classList.add("sr-drag");
      const grip = top.createEl("span");
      grip.innerHTML = "&#9776;";
      grip.style.cssText = "font-size:9px;color:var(--text-faint);cursor:grab;margin-right:3px;";
      grip.classList.add("sr-drag");
      const closeBtn = top.createEl("button");
      closeBtn.innerHTML = "&#10005;";
      closeBtn.title = "\u5173\u95ED";
      closeBtn.style.cssText = "width:16px;height:16px;padding:0;font-size:9px;border:none;border-radius:2px;background:none;color:var(--text-muted);cursor:pointer;line-height:1;";
      closeBtn.onclick = () => this.hide();
      const prog = top.createEl("span");
      prog.style.cssText = "font-size:9px;color:var(--text-muted);";
      prog.innerText = `${this.idx + 1}/${this.queue.length}`;

      const nameEl = this.el.createDiv();
      nameEl.style.cssText = "font-size:11px;font-weight:500;text-align:center;word-break:break-all;line-height:1.3;margin-bottom:2px;";
      nameEl.innerText = file.basename;
      nameEl.style.cursor = "pointer";
      nameEl.title = "\u6253\u5F00\u7B14\u8BB0";
      nameEl.onclick = () => this.plugin.app.workspace.getLeaf(false).openFile(file);

      const tag = this.el.createDiv();
      tag.style.cssText = "text-align:center;margin-bottom:4px;";
      const t = tag.createEl("span");
      t.innerText = "\u672A\u5165\u5E93";
      t.style.cssText = "display:inline-block;background:var(--background-modifier-border);color:var(--text-muted);border-radius:3px;padding:1px 6px;font-size:10px;";

      const sep = this.el.createEl("hr");
      sep.style.cssText = "margin:2px 0;border:none;border-top:1px solid var(--background-modifier-border);";

      const btns = [
        ["\u6253\u5F00", "var(--interactive-normal)", "var(--text-normal)", () => this.plugin.app.workspace.getLeaf(false).openFile(file)],
        ["\u7EDF\u8BA1", "var(--interactive-normal)", "var(--text-muted)", () => this.plugin.showDashboard()],
        ["\u8DF3\u8FC7", "var(--interactive-normal)", "var(--text-muted)", () => { this.skip(file); this.render(); }],
        ["\u5FD8\u4E86", "#D85A30", "#fff", () => this.enroll(file, "forgot")],
        ["\u6A21\u7CCA", "#F6BD16", "#fff", () => this.enroll(file, "fuzzy")],
        ["\u8BB0\u4F4F\u4E86", "#1D9E75", "#fff", () => this.enroll(file, "remembered")],
      ];
      for (const [t, bg, c, h] of btns) {
        const b = this.el.createEl("button");
        b.innerText = t;
        b.style.cssText = `width:100%;padding:2px 0;border:none;border-radius:3px;cursor:pointer;font-size:10px;background:${bg};color:${c};font-weight:${bg.startsWith("#")?"600":"400"};`;
        b.onclick = h;
      }
      return;
    }

    // 正常复习模式
    const md = await this.plugin.app.vault.read(file);
    const { fm } = splitFrontmatter(md);
    const s = readState(fm);
    const step = s?.step ?? 1;
    const stepColors = ["#D32F2F","#F57C00","#FBC02D","#689F38","#388E3C","#00796B","#0097A7","#1976D2","#303F9F"];
    const stepColor = stepColors[Math.min(step, stepColors.length - 1)];

    const top = this.el.createDiv();
    top.style.cssText = "display:flex;align-items:center;justify-content:space-between;margin-bottom:1px;";
    top.classList.add("sr-drag");
    const grip = top.createEl("span");
    grip.innerHTML = "&#9776;";
    grip.style.cssText = "font-size:9px;color:var(--text-faint);cursor:grab;margin-right:3px;";
    grip.classList.add("sr-drag");
    const closeBtn = top.createEl("button");
    closeBtn.innerHTML = "&#10005;";
    closeBtn.title = "\u5173\u95ED";
    closeBtn.style.cssText = "width:16px;height:16px;padding:0;font-size:9px;border:none;border-radius:2px;background:none;color:var(--text-muted);cursor:pointer;line-height:1;";
    closeBtn.onclick = () => this.hide();
    const prog = top.createEl("span");
    prog.style.cssText = "font-size:9px;color:var(--text-muted);";
    prog.innerText = `${this.idx + 1}/${this.queue.length}`;

    const nameEl = this.el.createDiv();
    nameEl.style.cssText = "font-size:11px;font-weight:500;text-align:center;word-break:break-all;line-height:1.3;margin-bottom:2px;";
    nameEl.innerText = file.basename;
    nameEl.style.cursor = "pointer";
    nameEl.title = "\u6253\u5F00\u7B14\u8BB0";
    nameEl.onclick = () => this.plugin.app.workspace.getLeaf(false).openFile(file);

    const badgeEl = this.el.createDiv();
    badgeEl.style.cssText = "text-align:center;margin-bottom:4px;";
    const badgeSpan = badgeEl.createEl("span");
    badgeSpan.innerText = `Lv${step}`;
    badgeSpan.style.cssText = `display:inline-block;background:${stepColor};color:#fff;border-radius:3px;padding:1px 6px;font-size:10px;font-weight:500;`;

    const sep = this.el.createEl("hr");
    sep.style.cssText = "margin:2px 0;border:none;border-top:1px solid var(--background-modifier-border);";

    const btns = [
      ["\u6253\u5F00", "var(--interactive-normal)", "var(--text-normal)", () => this.plugin.app.workspace.getLeaf(false).openFile(file)],
      ["\u7EDF\u8BA1", "var(--interactive-normal)", "var(--text-muted)", () => this.plugin.showDashboard()],
      ["\u8DF3\u8FC7", "var(--interactive-normal)", "var(--text-muted)", () => { this.idx++; this.render(); }],
      ["\u5FD8\u4E86", "#D85A30", "#fff", () => this.rate("forgot")],
      ["\u6A21\u7CCA", "#F6BD16", "#fff", () => this.rate("fuzzy")],
      ["\u8BB0\u4F4F\u4E86", "#1D9E75", "#fff", () => this.rate("remembered")],
    ];
    for (const [t, bg, c, h] of btns) {
      const b = this.el.createEl("button");
      b.innerText = t;
      b.style.cssText = `width:100%;padding:2px 0;border:none;border-radius:3px;cursor:pointer;font-size:10px;background:${bg};color:${c};font-weight:${bg.startsWith("#")?"600":"400"};`;
      b.onclick = h;
    }
  }
  async rate(r) {
    const file = this.queue[this.idx];
    const md = await this.plugin.app.vault.read(file);
    const { fm } = splitFrontmatter(md);
    const s = readState(fm);
    const { interval, step } = nextInterval(r, s?.step ?? 0);
    const newMd = updateMd(md, interval, step, Date.now(), (s?.count || 0) + 1);
    await this.plugin.app.vault.modify(file, newMd);
    this.idx++;
    await this.render();
  }
  async enroll(file, rating) {
    const md = await this.plugin.app.vault.read(file);
    if (readState(splitFrontmatter(md).fm)) return new import_obsidian.Notice("\u5DF2\u5728\u961F\u5217\u4E2D");
    // 首次接触：忘了→Lv1 模糊→Lv2 记住了→Lv3
    const step = rating === "remembered" ? 3 : rating === "fuzzy" ? 2 : 1;
    const n = updateMd(md, intervalForStep(step), step, Date.now(), 1);
    await this.plugin.app.vault.modify(file, n);
    new import_obsidian.Notice(`\u5DF2\u5165\u5E93 Lv${step}`);
    this.idx++;
    this.render();
  }
  async skip(file) {
    const md = await this.plugin.app.vault.read(file);
    const { fm } = splitFrontmatter(md);
    fm["review_skip"] = "true";
    const lines = Object.entries(fm).map(([k, v]) => `${k}: ${v}`);
    const newMd = `---
${lines.join("\n")}
---
${splitFrontmatter(md).body}`;
    await this.plugin.app.vault.modify(file, newMd);
    this.queue.splice(this.idx, 1);
  }
  hide() {
    this.visible = false;
    if (this.el) {
      localStorage.setItem("sr-panel", JSON.stringify({
        left: this.el.style.left || "auto",
        top: this.el.style.top || "48px",
        width: this.el.style.width || "140px",
        height: this.el.style.height || "auto",
      }));
      this.el.remove(); this.el = null;
    }
  }
};
var VIEW_TYPE_DASHBOARD = "smart-review-dashboard";
var DashboardView = class {
  constructor(plugin) {
    this.plugin = plugin;
  }
  async show() {
    const overlay = document.body.createDiv();
    overlay.style.cssText = "position:fixed;inset:0;z-index:200;background:rgba(0,0,0,0.3);display:flex;align-items:center;justify-content:center;";
    overlay.onclick = (e) => { if (e.target === overlay) overlay.remove(); };
    const box = overlay.createDiv();
    box.style.cssText = "background:var(--background-primary);border:1px solid var(--background-modifier-border);border-radius:8px;padding:16px;width:420px;max-height:70vh;overflow-y:auto;box-shadow:0 4px 20px rgba(0,0,0,0.2);font-size:13px;";
    box.onclick = (e) => e.stopPropagation();

    const now = Date.now();
    const all = this.plugin.app.vault.getMarkdownFiles().filter(f => !this.plugin.isExcluded(f));
    const notes = [];
    for (const f of all) {
      const md = await this.plugin.app.vault.read(f);
      const s = readState(splitFrontmatter(md).fm);
      if (s && s.count > 0) notes.push({ file: f, state: s, due: isDue(s, now) });
    }
    const colors = ["#D32F2F","#F57C00","#FBC02D","#689F38","#388E3C","#00796B","#0097A7","#1976D2","#303F9F"];

    const renderOverview = () => {
      box.innerHTML = "";
      const hdr = box.createDiv();
      hdr.style.cssText = "display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;";
      const title = hdr.createEl("h3");
      title.style.cssText = "margin:0;font-size:15px;";
      title.innerText = "\u590D\u4E60\u7EDF\u8BA1";
      const closeBtn = hdr.createEl("button");
      closeBtn.innerHTML = "&#10005;";
      closeBtn.style.cssText = "width:24px;height:24px;padding:0;border:none;border-radius:4px;background:none;color:var(--text-muted);cursor:pointer;font-size:14px;";
      closeBtn.onclick = () => overlay.remove();

      const stats = box.createDiv();
      stats.style.cssText = "display:flex;gap:16px;margin-bottom:16px;font-size:13px;color:var(--text-muted);";
      const dueCount = notes.filter(n=>n.due).length;
      stats.innerHTML = `<span>\u5DF2\u5165\u5E93 <b style="color:var(--text-normal)">${notes.length}</b> \u7BC7</span><span>\u4ECA\u65E5\u5230\u671F <b style="color:#D85A30">${dueCount}</b> \u7BC7</span>`;

      if (notes.length === 0) {
        box.createDiv().innerText = "\u8FD8\u6CA1\u6709\u7B14\u8BB0\u8FDB\u5165\u590D\u4E60\u961F\u5217";
        return;
      }

      const byLv = {};
      for (const n of notes) {
        const lv = n.state.step || 1;
        if (!byLv[lv]) byLv[lv] = [];
        byLv[lv].push(n);
      }

      const grid = box.createDiv();
      grid.style.cssText = "display:grid;grid-template-columns:repeat(3,1fr);gap:8px;";
      for (let lv = 1; lv <= 9; lv++) {
        const list = byLv[lv] || [];
        const due = list.filter(n=>n.due).length;
        const card = grid.createEl("button");
        if (list.length > 0) {
          card.style.cssText = `padding:6px 8px;border:none;border-radius:4px;cursor:pointer;background:${colors[lv-1]};color:#fff;font-size:11px;font-weight:500;display:flex;align-items:center;gap:4px;white-space:nowrap;`;
          card.innerHTML = `<b>Lv${lv}</b> ${list.length}\u7BC7${due?" ("+due+")":""}`;
          card.onclick = () => renderLvDetail(lv, list);
        } else {
          card.style.cssText = `padding:6px 8px;border:none;border-radius:4px;background:var(--background-modifier-border);color:var(--text-faint);font-size:11px;display:flex;align-items:center;gap:4px;white-space:nowrap;opacity:0.5;`;
          card.innerHTML = `<b>Lv${lv}</b> 0\u7BC7`;
          card.disabled = true;
        }
      }
      // 未入库按钮
      const unreadSet = new Set(notes.map(n => n.file.path));
      const unreadFiles = all.filter(f => !unreadSet.has(f.path));
      const unreadCount = unreadFiles.length;
      const unrBtn = box.createEl("button");
      unrBtn.style.cssText = "width:100%;margin-top:8px;padding:8px;border:none;border-radius:4px;background:var(--background-modifier-border);color:var(--text-muted);font-size:12px;cursor:pointer;";
      unrBtn.innerHTML = `\u672A\u5165\u5E93 <b style="color:var(--text-normal)">${unreadCount}</b> \u7BC7`;
      if (unreadCount > 0) {
        unrBtn.onclick = () => renderUnread(unreadFiles);
      } else {
        unrBtn.style.cursor = "default";
      }
    };

    const renderLvDetail = (lv, list) => {
      box.innerHTML = "";
      const hdr = box.createDiv();
      hdr.style.cssText = "display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;";
      const left = hdr.createDiv();
      left.style.cssText = "display:flex;align-items:center;gap:8px;";
      const backBtn = left.createEl("button");
      backBtn.innerHTML = "&#8592;";
      backBtn.style.cssText = "width:28px;height:28px;padding:0;border:none;border-radius:4px;background:var(--background-modifier-hover);color:var(--text-muted);cursor:pointer;font-size:16px;";
      backBtn.onclick = renderOverview;
      const title = left.createEl("h3");
      title.style.cssText = "margin:0;font-size:15px;";
      title.innerText = `Lv${lv} (${list.length}\u7BC7)`;
      const closeBtn = hdr.createEl("button");
      closeBtn.innerHTML = "&#10005;";
      closeBtn.style.cssText = "width:24px;height:24px;padding:0;border:none;border-radius:4px;background:none;color:var(--text-muted);cursor:pointer;font-size:14px;";
      closeBtn.onclick = () => overlay.remove();

      list.forEach(n => {
        const row = box.createDiv();
        row.style.cssText = "display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid var(--background-modifier-border);cursor:pointer;";
        row.onclick = () => this.plugin.app.workspace.getLeaf(false).openFile(n.file);
        const name = row.createEl("span");
        name.style.cssText = "font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:260px;";
        name.innerText = n.file.basename;
        if (n.due) {
          const badge = row.createEl("span");
          badge.innerText = "\u5230\u671F";
          badge.style.cssText = "font-size:10px;padding:1px 6px;border-radius:3px;background:#D85A30;color:#fff;";
        }
      });
    };

    const renderUnread = (files) => {
      box.innerHTML = "";
      const hdr = box.createDiv();
      hdr.style.cssText = "display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;";
      const left = hdr.createDiv();
      left.style.cssText = "display:flex;align-items:center;gap:8px;";
      const backBtn = left.createEl("button");
      backBtn.innerHTML = "&#8592;";
      backBtn.style.cssText = "width:28px;height:28px;padding:0;border:none;border-radius:4px;background:var(--background-modifier-hover);color:var(--text-muted);cursor:pointer;font-size:16px;";
      backBtn.onclick = renderOverview;
      const title = left.createEl("h3");
      title.style.cssText = "margin:0;font-size:15px;";
      title.innerText = `\u672A\u5165\u5E93 (${files.length}\u7BC7)`;
      const closeBtn = hdr.createEl("button");
      closeBtn.innerHTML = "&#10005;";
      closeBtn.style.cssText = "width:24px;height:24px;padding:0;border:none;border-radius:4px;background:none;color:var(--text-muted);cursor:pointer;font-size:14px;";
      closeBtn.onclick = () => overlay.remove();
      files.forEach(f => {
        const row = box.createDiv();
        row.style.cssText = "display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid var(--background-modifier-border);cursor:pointer;";
        row.onclick = () => this.plugin.app.workspace.getLeaf(false).openFile(f);
        const name = row.createEl("span");
        name.style.cssText = "font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:300px;";
        name.innerText = f.basename;
      });
    };

    renderOverview();
  }
};
var SmartReviewPlugin = class extends import_obsidian.Plugin {
  async onload() {
    this.reviewView = new ReviewView(this);
    this.dashboardView = new DashboardView(this);
    this.addRibbonIcon("refresh-cw", "\u968F\u673A\u590D\u4E60", () => this.activate());
    this.addCommand({ id: "start-review", name: "\u5F00\u59CB\u968F\u673A\u590D\u4E60", callback: () => this.activate() });
    this.addCommand({
      id: "mark-review",
      name: "\u5C06\u5F53\u524D\u7B14\u8BB0\u52A0\u5165\u590D\u4E60",
      callback: async () => {
        const file = this.app.workspace.getActiveFile();
        if (!file || file.extension !== "md") return new import_obsidian.Notice("\u8BF7\u5728 md \u7B14\u8BB0\u4E2D\u4F7F\u7528");
        const md = await this.app.vault.read(file);
        const { fm } = splitFrontmatter(md);
        if (readState(fm)) return new import_obsidian.Notice("\u5DF2\u5728\u590D\u4E60\u961F\u5217\u4E2D");
        const n = updateMd(md, intervalForStep(1), 1, Date.now(), 0);
        await this.app.vault.modify(file, n);
        new import_obsidian.Notice("\u5DF2\u52A0\u5165\u590D\u4E60");
      }
    });
    this.addCommand({
      id: "review-stats",
      name: "\u590D\u4E60\u7EDF\u8BA1",
      callback: async () => {
        const now = Date.now();
        let total = 0, due = 0;
        for (const f of this.app.vault.getMarkdownFiles()) {
          if (this.isExcluded(f)) continue;
          const md = await this.app.vault.read(f);
          if (md.length < MIN_FILE_SIZE) continue;
          const s = readState(splitFrontmatter(md).fm);
          if (s && s.count > 0) {
            total++;
            if (isDue(s, now)) due++;
          }
        }
        new import_obsidian.Notice(`\u590D\u4E60\u961F\u5217: ${total} | \u4ECA\u65E5\u5230\u671F: ${due}`);
      }
    });
    this.addCommand({
      id: "review-dashboard",
      name: "\u590D\u4E60\u7EDF\u8BA1",
      callback: () => this.showDashboard()
    });
  }
  async activate() {
    this.reviewView.show();
  }
  async showDashboard() {
    this.dashboardView.show();
  }
  async buildQueue() {
    const now = Date.now();
    const files = [];
    for (const f of this.app.vault.getMarkdownFiles()) {
      if (this.isExcluded(f)) continue;
      const md = await this.app.vault.read(f);
      if (md.length < MIN_FILE_SIZE) continue;
      if (isDue(readState(splitFrontmatter(md).fm), now)) files.push(f);
    }
    for (let i = files.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [files[i], files[j]] = [files[j], files[i]];
    }
    return files;
  }
  async buildUnreadQueue() {
    const files = [];
    for (const f of this.app.vault.getMarkdownFiles()) {
      if (this.isExcluded(f)) continue;
      const md = await this.app.vault.read(f);
      if (md.length < MIN_FILE_SIZE) continue;
      const { fm } = splitFrontmatter(md);
      if (fm["review_skip"] === "true") continue;  // 跳过已标记的
      const s = readState(fm);
      if (!s || s.count === 0) files.push(f);
    }
    for (let i = files.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [files[i], files[j]] = [files[j], files[i]];
    }
    return files;
  }
  isExcluded(f) {
    return EXCLUDE.some((x) => f.path.toLowerCase().includes(`/${x}/`) || f.path.toLowerCase().startsWith(`${x}/`));
  }
};
