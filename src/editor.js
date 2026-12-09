// Редактор карт (город и помещения): перетаскивание, добавление и удаление объектов,
// отмена действий (Ctrl+Z), сохранение раскладок через dev-сервер или скачивание файла.

export class Editor {
  constructor(world) {
    this.world = world;
    this.active = false;
    this.items = [];
    this.sel = null;
    this.hover = null;
    this.drag = null;
    this.mouse = { x: 0, y: 0 };
    this.history = new Map(); // ключ карты → массив снимков для Ctrl+Z
    this.$ = (id) => document.getElementById(id);
    this.panel = this.$("editor");
    this.list = this.$("ed-list");
    this.tip = this.$("ed-tip");
    this.status = this.$("ed-status");
    this.layerBox = this.$("ed-layer");
    this.layerVal = this.$("ed-layer-val");
    this.bind();
  }

  bind() {
    this.$("ed-save").addEventListener("click", () => this.save());
    this.$("ed-download").addEventListener("click", () => this.download());
    this.$("ed-reset").addEventListener("click", () => this.reset());
    this.$("ed-close").addEventListener("click", () => this.setActive(false));
    this.$("ed-add").addEventListener("click", () => this.addSelected());
    this.addSel = this.$("ed-add-kind");
    this.$("ed-layer-down").addEventListener("click", () => this.adjustLayer(-1));
    this.$("ed-layer-up").addEventListener("click", () => this.adjustLayer(1));

    // Выбор карты: город или одно из помещений.
    this.mapSel = this.$("ed-map");
    const ICONS = { office: "🏢", school: "🏫", city_hall: "🏛", hospital: "🏥", news: "📰" };
    this.mapSel.innerHTML = "";
    const options = [["city", "🗺 Город"]];
    for (const [id, conf] of Object.entries(this.world.game.D.interiors ?? {})) {
      options.push([id, `${ICONS[id] ?? "🚪"} ${conf?.name ?? id}`]);
    }
    for (const [value, label] of options) {
      const o = document.createElement("option");
      o.value = value; o.textContent = label;
      this.mapSel.appendChild(o);
    }
    this.mapSel.addEventListener("change", () => this.openMap(this.mapSel.value));

    const canvas = this.world.canvas;
    canvas.addEventListener("pointermove", (e) => this.onMove(e));
    canvas.addEventListener("pointerdown", (e) => this.onDown(e));
    canvas.addEventListener("pointerup", (e) => this.onUp(e));
    canvas.addEventListener("pointercancel", () => { this.drag = null; });
    canvas.addEventListener("wheel", (e) => e.preventDefault(), { passive: false });

    window.addEventListener("keydown", (e) => {
      if (e.code === "F2") {
        this.setActive(!this.active);
        e.preventDefault();
        return;
      }
      if (!this.active) return;
      if (e.code === "KeyZ" && (e.ctrlKey || e.metaKey)) {
        this.undo();
        e.preventDefault();
        return;
      }
      if (e.code === "Delete" || e.code === "Backspace") {
        this.deleteSelected();
        e.preventDefault();
        return;
      }
      if (e.code === "Escape") {
        this.sel = null;
        this.refreshPanel();
        e.preventDefault();
        return;
      }
      // Alt+↑/↓: слой выбранного объекта (выше = поверх мебели).
      if (e.altKey && (e.code === "ArrowUp" || e.code === "ArrowDown") && this.sel?.getLayer) {
        this.adjustLayer(e.code === "ArrowUp" ? 1 : -1);
        e.preventDefault();
        return;
      }
      // Стрелки: точное перемещение выбранного объекта (1px, Shift — 10px)
      const step = e.shiftKey ? 10 : 1;
      let dx = 0, dy = 0;
      if (e.code === "ArrowLeft") dx = -step;
      else if (e.code === "ArrowRight") dx = step;
      else if (e.code === "ArrowUp") dy = -step;
      else if (e.code === "ArrowDown") dy = step;
      if ((dx || dy) && this.sel) {
        this.pushHistory();
        const [x, y] = this.sel.get();
        this.sel.set(Math.round(x + dx), Math.round(y + dy));
        this.world.rebuildCurrent();
        this.refreshPanel();
        e.preventDefault();
      }
    });
  }

  setActive(on) {
    this.active = on;
    if (on && this.mapSel) this.mapSel.value = this.world.mode === "city" ? "city" : this.world.mapId;
    this.world.editorActive = on;
    this.world.editor = this;
    this.panel.classList.toggle("hidden", !on);
    this.$("hud").style.opacity = on ? "0.25" : "";
    this.$("prompt").classList.add("hidden");
    if (on) {
      this.items = this.world.editorItems();
      this.refreshAddOptions();
      this.refreshPanel();
      this.toast("Редактор: перетаскивай объекты мышью, F2 — выход");
    } else {
      this.sel = null;
      this.hover = null;
      this.tip.classList.add("hidden");
    }
  }

  openMap(loc) {
    if (loc === "city" && this.world.mode === "city") return;
    if (loc !== "city" && this.world.mode !== "city" && this.world.mapId === loc) return;
    this.sel = null; this.hover = null; this.drag = null;
    if (loc === "city") this.world.gotoMap("city", { x: 460, y: 930 });
    else this.world.gotoMap(loc, { x: 550, y: 600 });
    this.setActive(true);
    this.toast(`Редактируем: ${this.mapSel.options[this.mapSel.selectedIndex].text}`);
  }

  historyKey() {
    return this.world.mode === "city" ? "city" : this.world.mapId;
  }

  currentData() {
    if (this.world.mode === "city") return this.world.layout;
    return this.world.game.D.interiors_layout?.[this.world.mapId];
  }

  pushHistory() {
    const data = this.currentData();
    if (!data) return;
    const key = this.historyKey();
    const stack = this.history.get(key) ?? [];
    stack.push(JSON.parse(JSON.stringify(data)));
    if (stack.length > 60) stack.shift();
    this.history.set(key, stack);
  }

  undo() {
    const key = this.historyKey();
    const stack = this.history.get(key);
    if (!stack || stack.length === 0) { this.toast("Нечего отменять"); return; }
    const data = this.currentData();
    const snap = stack.pop();
    if (data) {
      for (const k of Object.keys(data)) delete data[k];
      Object.assign(data, snap);
    }
    this.sel = null;
    this.drag = null;
    this.world.rebuildCurrent();
    this.refreshPanel();
    this.toast("↶ Отменено");
  }

  deleteSelected() {
    if (!this.sel || typeof this.sel.remove !== "function") {
      this.toast(this.sel ? "Этот объект нельзя удалить" : "Сначала выбери объект");
      return;
    }
    this.pushHistory();
    this.sel.remove();
    this.sel = null;
    this.world.rebuildCurrent();
    this.refreshPanel();
    this.refreshAddOptions();
    this.toast("🗑 Объект удалён — Ctrl+Z вернёт");
  }

  addSelected() {
    const spec = this.addSel?.value;
    if (!spec) return;
    this.pushHistory();
    const ref = this.world.addEditorItem(spec, Math.round(this.world.cam.x), Math.round(this.world.cam.y));
    this.world.rebuildCurrent();
    this.refreshPanel();
    this.sel = this.items.find((it) => it.ref === ref) ?? null;
    this.refreshPanel();
    this.refreshAddOptions();
    this.toast(this.sel ? `➕ Добавлено: ${this.sel.label}` : "➕ Объект добавлен");
  }

  refreshAddOptions() {
    if (!this.addSel) return;
    const prev = this.addSel.value;
    const opts = [];
    if (this.world.mode === "city") {
      for (const [v, l] of [
        ["house", "🏠 Дом"], ["tree", "🌳 Дерево"], ["bench", "🪑 Скамья"],
        ["lamp", "💡 Фонарь"], ["car", "🚗 Машина"], ["dropbox", "📮 Ящик"],
        ["road", "🛣 Дорога"], ["bus_stop", "🚌 Остановка"],
      ]) opts.push([v, l]);
      const spots = this.world.layout?.npc_spots ?? {};
      for (const n of this.world.game.D.npcs?.npcs ?? []) {
        if (!spots[n.id]) opts.push([`npc:${n.id}`, `🧍 ${n.name ?? n.id} (точка)`]);
      }
    } else {
      for (const [v, l] of [
        ["furniture", "🪑 Мебель (стол)"], ["prop:printer", "🖨 Принтер"],
        ["prop:paper", "📰 Газета"], ["prop:bed", "🛏 Кровать"],
        ["prop:info_board", "📌 Стенд"], ["prop:flavor", "❔ Декорация"],
        ["prop:exit", "🚪 Выход"],
      ]) opts.push([v, l]);
      const spots = this.world.conf?.npc_spots ?? {};
      for (const n of this.world.game.D.npcs?.npcs ?? []) {
        if (String(n.location) === this.world.mapId && !spots[n.id]) opts.push([`npc:${n.id}`, `🧍 ${n.name ?? n.id}`]);
      }
    }
    this.addSel.innerHTML = "";
    for (const [v, l] of opts) {
      const o = document.createElement("option");
      o.value = v; o.textContent = l;
      this.addSel.appendChild(o);
    }
    if (opts.some(([v]) => v === prev)) this.addSel.value = prev;
  }

  toast(text) {
    const el = document.createElement("div");
    el.className = "ed-toast";
    el.textContent = text;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 3200);
  }

  refreshPanel() {
    if (!this.list) return;
    this.items = this.world.editorItems();
    // После пересборки карты элементы создаются заново — находим выбранный по ссылке на данные.
    if (this.sel) {
      this.sel = this.items.find((it) => it.ref === this.sel.ref && it.kind === this.sel.kind) ?? null;
    }
    this.list.innerHTML = "";
    for (const it of this.items) {
      const row = document.createElement("button");
      row.className = "ed-row" + (it === this.sel ? " sel" : "");
      row.textContent = it.label;
      const [x, y] = it.get();
      const coords = document.createElement("span");
      coords.className = "ed-coords";
      const layer = it.getLayer?.() ?? 0;
      coords.textContent = `${Math.round(x)}, ${Math.round(y)}${layer ? ` · слой ${layer}` : ""}`;
      row.appendChild(coords);
      row.addEventListener("click", () => {
        this.sel = it;
        this.centerOn(x, y);
        this.refreshPanel();
      });
      this.list.appendChild(row);
    }
    this.refreshLayer();
    this.updateStatus();
  }

  refreshLayer() {
    if (!this.layerBox) return;
    const it = this.sel;
    const has = !!(it && typeof it.getLayer === "function");
    this.layerBox.classList.toggle("hidden", !has);
    if (!has) return;
    const v = it.getLayer();
    if (this.layerVal) this.layerVal.textContent = String(v);
    const hint = this.$("ed-layer-hint");
    if (hint) hint.textContent = v > 0 ? "поверх мебели" : v < 0 ? "позади мебели" : "по y-sort";
  }

  adjustLayer(delta) {
    const it = this.sel;
    if (!it || typeof it.setLayer !== "function") {
      this.toast("Выбери мебель или объект помещения");
      return;
    }
    const next = Math.max(-50, Math.min(50, it.getLayer() + delta));
    if (next === it.getLayer()) return;
    this.pushHistory();
    it.setLayer(next);
    this.world.rebuildCurrent();
    this.refreshPanel();
    this.toast(`Слой ${next}: ${next > 0 ? "поверх мебели" : next < 0 ? "позади мебели" : "обычный y-sort"}`);
  }

  updateStatus() {
    if (!this.status) return;
    const where = this.world.mode === "city" ? "Город" : (this.world.conf?.name ?? this.world.mapId);
    if (this.sel) {
      const [x, y] = this.sel.get();
      const layerHint = typeof this.sel.getLayer === "function" ? " Alt+↑/↓ — слой." : "";
      this.status.textContent = `${where}: ${this.sel.label} — ${Math.round(x)}, ${Math.round(y)} (стрелки — точнее, Shift — ×10).${layerHint}`;
    } else {
      this.status.textContent = `${where}. Клик — выбрать, тяни — двигать. Delete — удалить, Ctrl+Z — отменить.`;
    }
  }

  centerOn(x, y) {
    this.world.cam.x = x;
    this.world.cam.y = y;
  }

  // экранные координаты → мировые
  toWorld(e) {
    const r = this.world.canvas.getBoundingClientRect();
    const camX = this.world.cam.x - this.world.view.w / 2;
    const camY = this.world.cam.y - this.world.view.h / 2;
    return { x: e.clientX - r.left + camX, y: e.clientY - r.top + camY };
  }

  hitTest(wx, wy) {
    // сверху вниз: последние в списке — поверх
    for (let i = this.items.length - 1; i >= 0; i -= 1) {
      const b = this.items[i].bounds();
      if (wx >= b.x && wx <= b.x + b.w && wy >= b.y && wy <= b.y + b.h) return this.items[i];
    }
    return null;
  }

  onMove(e) {
    if (!this.active) return;
    this.mouse = { x: e.clientX, y: e.clientY };
    const w = this.toWorld(e);
    if (this.drag) {
      const nx = Math.round(w.x - this.drag.offX);
      const ny = Math.round(w.y - this.drag.offY);
      if (!this.drag.changed) { this.pushHistory(); this.drag.changed = true; }
      this.drag.item.set(nx, ny);
      this.world.rebuildCurrent();
      this.updateStatus();
      if (this.sel === this.drag.item) {
        const st = this.status;
        if (st) st.textContent = `Двигаем: ${this.drag.item.label} — ${nx}, ${ny}`;
      }
      return;
    }
    this.hover = this.hitTest(w.x, w.y);
    if (this.hover) {
      this.tip.classList.remove("hidden");
      this.tip.textContent = this.hover.label;
      this.tip.style.left = `${e.clientX + 14}px`;
      this.tip.style.top = `${e.clientY + 12}px`;
      this.world.canvas.style.cursor = "grab";
    } else {
      this.tip.classList.add("hidden");
      this.world.canvas.style.cursor = "default";
    }
  }

  onDown(e) {
    if (!this.active || e.button !== 0) return;
    const w = this.toWorld(e);
    const it = this.hitTest(w.x, w.y);
    if (!it) {
      this.sel = null;
      this.refreshPanel();
      return;
    }
    this.sel = it;
    this.items = this.world.editorItems();
    const [x, y] = it.get();
    this.drag = { item: it, offX: w.x - x, offY: w.y - y, changed: false };
    this.world.canvas.style.cursor = "grabbing";
    this.refreshPanel();
    e.preventDefault();
  }

  onUp() {
    if (!this.active) return;
    this.drag = null;
    if (this.world.canvas) this.world.canvas.style.cursor = "grab";
    this.refreshPanel();
  }

  // ---------- сохранение ----------

  // Городу нужен city_layout.json, помещениям — interiors_layout.json.
  saveTarget() {
    if (this.world.mode !== "city") {
      return { file: "interiors_layout.json", data: this.world.game.D.interiors_layout ?? {} };
    }
    return { file: "city_layout.json", data: this.world.layout };
  }

  async save() {
    const { file, data } = this.saveTarget();
    try {
      const r = await fetch("/__save__", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ file, data }),
      });
      const j = await r.json();
      if (j.ok) this.toast(`💾 Сохранено в data/${file}`);
      else this.toast(`⚠ Не сохранилось: ${j.error ?? "ошибка"}`);
    } catch {
      this.toast("⚠ Сервер не пишет файлы — скачай JSON кнопкой «Скачать JSON»");
    }
  }

  download() {
    const { file, data } = this.saveTarget();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = file;
    a.click();
    URL.revokeObjectURL(a.href);
    this.toast(`⬇ ${file} скачан — положи в data/`);
  }

  reset() {
    this.pushHistory();
    if (this.world.mode !== "city") {
      const loc = this.world.mapId;
      const original = (this.world.game.D.interiors ?? {})[loc];
      const base = original?.name ? original : { name: loc, size: [1100, 700], obstacles: [], npc_spots: {}, props: [] };
      this.world.game.D.interiors_layout[loc] = JSON.parse(JSON.stringify(base));
      this.toast("↺ Интерьер сброшен к interiors.json (не забудь сохранить)");
    } else {
      this.world.layout = this.world.defaultLayout();
      this.toast("↺ Раскладка сброшена к city.json (не забудь сохранить)");
    }
    this.world.rebuildCurrent();
    this.sel = null;
    this.refreshPanel();
  }

  // ---------- отрисовка ----------

  drawOverlay(ctx, camX, camY) {
    if (!this.active) return;
    ctx.save();
    ctx.translate(-camX, -camY);
    // подписи всех объектов
    ctx.font = "16px system-ui, sans-serif";
    ctx.textAlign = "left";
    for (const it of this.items) {
      const b = it.bounds();
      const isSel = it === this.sel;
      const isHover = it === this.hover;
      let color = "rgba(160,220,255,0.75)";
      if (isSel) color = "rgba(255,220,90,0.9)";
      else if (isHover) color = "rgba(255,255,255,0.95)";
      // рамка объекта (для точек — маленький маркер)
      ctx.strokeStyle = color;
      ctx.lineWidth = isSel ? 3 : 1.5;
      if (b.w > 90 || b.h > 90) {
        ctx.strokeRect(b.x, b.y, b.w, b.h);
      } else {
        ctx.strokeRect(b.x + b.w / 2 - 6, b.y + b.h / 2 - 6, 12, 12);
      }
      // подпись (только для видимых на экране)
      if (b.x + b.w > camX - 100 && b.x < camX + this.world.view.w + 100
        && b.y + b.h > camY - 100 && b.y < camY + this.world.view.h + 100) {
        const lx = b.x + 4;
        const ly = b.y + 14;
        const txt = it.label;
        const tw = ctx.measureText(txt).width;
        ctx.fillStyle = "rgba(8,10,16,0.72)";
        ctx.fillRect(lx - 3, ly - 12, tw + 8, 18);
        ctx.fillStyle = color;
        ctx.fillText(txt, lx, ly + 2);
      }
    }
    ctx.restore();
  }
}
