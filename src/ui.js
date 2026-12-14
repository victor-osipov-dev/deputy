// UI — порт scripts/world/world_ui.gd (Godot CanvasLayer) на DOM-оверлей.
// HUD, подсказки, телефон, диалоги, ночь, выборы, меню, тосты.

import { SIDEWALK } from "./city_plan.js";
import { Sfx } from "./audio.js";

export class UI {
  constructor(game, world) {
    this.game = game;
    this.world = world; // может быть null до сборки мира
    this.sfx = new Sfx();
    this.hudState = null;
    this.warnDay = 0;
    this.warn120 = false;
    this.warn60 = false;
    this.dlgNpc = "";
    this.dlgData = {};
    this.phoneTab = "map";
    this.notesFilter = "all";
    this.notesTopic = "all";
    this.promisesView = "active";
    this.mapSelected = "";
    this.leafletKind = "preview";
    this.leafletMode = "hand";
    this.leafletTarget = {};
    this.modals = {}; // name -> {dim, panel, body, ...}

    game.onState.push(() => this.refreshHud());
    game.onGameEnded.push(() => this.showElection());
  }

  $id(id) { return document.getElementById(id); }

  init() {
    const unlockAudio = () => { this.sfx.unlock(); };
    window.addEventListener("pointerdown", unlockAudio, { once: true });
    window.addEventListener("keydown", unlockAudio, { once: true });
    document.addEventListener("pointerdown", (e) => {
      const b = e.target?.closest?.("button");
      if (b && !b.disabled) this.sfx.play("ui");
    }, true);
    this.$id("btn-phone").addEventListener("click", () => this.togglePhone());
    this.$id("btn-menu").addEventListener("click", () => this.toggleMenu());
    const prompt = this.$id("prompt");
    prompt.addEventListener("click", () => {
      const t = this.world?.target;
      if (t) this.world.doInteract(t);
    });
    this.refreshHud();
    this.buildDialog();
    this.buildPhone();
    this.buildLeaflets();
    this.buildSleep();
    this.buildNight();
    this.buildElection();
    this.buildMenu();
    this.buildConfirm();
    this.buildDilemma();
    this.buildStart();
    this.buildHelp();
  }

  blocksWorld() {
    return Object.values(this.modals).some((m) => m.dim.style.display !== "none");
  }

  // ---------- база (modal_shell) ----------

  modal(name, width, buildContent) {
    const dim = document.createElement("div");
    dim.className = "dim";
    dim.dataset.modal = name;
    dim.style.display = "none";
    const panel = document.createElement("div");
    panel.className = "panel";
    panel.style.width = `${Math.min(width, window.innerWidth * 0.94)}px`;
    dim.appendChild(panel);
    this.$id("modal-root").appendChild(dim);
    const m = { dim, panel, box: panel, body: null };
    this.modals[name] = m;
    buildContent(m);
    return m;
  }

  label(parent, text, size = 18, cls = "") {
    const d = document.createElement("div");
    d.textContent = text;
    d.style.fontSize = `${size}px`;
    d.style.textShadow = "2px 2px 0 rgba(0,0,0,.9)";
    if (cls) d.className = cls;
    parent.appendChild(d);
    return d;
  }

  button(parent, text, onclick, cls = "btn") {
    const b = document.createElement("button");
    b.className = cls;
    b.textContent = text;
    if (onclick) b.addEventListener("click", onclick);
    parent.appendChild(b);
    return b;
  }

  body(m, fontSize = 18) {
    const body = document.createElement("div");
    body.className = "body";
    body.style.fontSize = `${fontSize}px`;
    m.box.appendChild(body);
    m.body = body;
    return body;
  }

  // ---------- HUD ----------

  refreshHud() {
    const g = this.game;
    const left = Math.max(0, g.minutesLeft());
    const h = Math.floor(left / 60);
    const m = left % 60;
    const dayMain = this.$id("hud-day-main");
    if (dayMain) dayMain.textContent = `День ${g.day}/7 • ${g.timeStr()}`;
    const timeEl = this.$id("hud-timeleft");
    if (timeEl) {
      timeEl.textContent = left <= 0 ? "• конец дня" : `• ${h} ч${m ? ` ${m} мин` : ""}`;
      timeEl.className = left <= 120 ? "warn" : left <= 240 ? "mid" : "";
      timeEl.title = `До конца дня: ${h} ч ${m} мин`;
    }

    const moneyVal = this.$id("hud-money-val");
    if (moneyVal) moneyVal.textContent = `€${g.money}`;
    const leafVal = this.$id("hud-leaflets");
    if (leafVal) leafVal.textContent = String(g.leaflets);

    const raw = this.avgSupportRaw();
    const avg = Math.round(raw);
    const supEl = this.$id("hud-support");
    if (supEl) {
      supEl.textContent = `⭐${avg}%`;
      supEl.classList.remove("low", "mid", "ok", "high");
      supEl.classList.add(this.supportCls(avg));
      supEl.title = `Средняя поддержка групп: ${avg}%`;
    }

    const prev = this.hudState;
    if (prev && prev.day === g.day) {
      const dSup = raw - prev.support;
      if (Math.abs(dSup) >= 0.05) {
        this.bump(supEl);
        if (Math.abs(dSup) >= 0.5) {
          this.floatFrom(supEl, `⭐ ${dSup > 0 ? "+" : ""}${dSup.toFixed(1)}%`, dSup > 0 ? "good" : "bad");
        }
      }
      const dMoney = g.money - prev.money;
      if (dMoney !== 0 && moneyVal) {
        this.floatFrom(moneyVal, `${dMoney > 0 ? "+" : ""}${dMoney}€`, "gold");
      }
      const dLeaf = g.leaflets - prev.leaflets;
      if (dLeaf !== 0 && leafVal) {
        this.floatFrom(leafVal, `${dLeaf > 0 ? "+" : ""}${dLeaf} 📄`, "gold");
      }
    }
    this.hudState = { day: g.day, support: raw, money: g.money, leaflets: g.leaflets };

    if (this.warnDay !== g.day) {
      this.warnDay = g.day;
      this.warn120 = false;
      this.warn60 = false;
    }
    if (!g.gameOver && left > 0) {
      if (left <= 60 && !this.warn60) {
        this.warn60 = true;
        this.toast("⏳ Последний час дня. Закончи начатое или иди спать.");
        this.sfx.play("tick");
      } else if (left <= 120 && !this.warn120) {
        this.warn120 = true;
        this.toast("⏳ До конца дня 2 часа. Проверь дедлайны.");
      }
    }

    this.refreshObjective();
  }

  avgSupportRaw() {
    const v = [...this.game.support.values()];
    if (!v.length) return 0;
    return v.reduce((a, b) => a + b, 0) / v.length;
  }

  bump(el) {
    if (!el) return;
    el.classList.remove("bump");
    void el.offsetWidth;
    el.classList.add("bump");
  }

  floatFrom(el, text, kind = "gold") {
    if (!el) return;
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height + 4;
    const d = document.createElement("div");
    d.className = `fx-float ${kind}`;
    d.textContent = text;
    d.style.left = `${x}px`;
    d.style.top = `${y}px`;
    this.$id("fx-layer")?.appendChild(d);
    setTimeout(() => d.remove(), 1400);
  }

  flash(kind = "good") {
    const layer = this.$id("fx-layer");
    if (!layer) return;
    const d = document.createElement("div");
    d.className = `fx-flash ${kind}`;
    layer.appendChild(d);
    setTimeout(() => d.remove(), 520);
  }

  refreshObjective() {
    const o = this.game.currentObjective();
    const el = this.$id("hud-obj");
    const wrap = this.$id("hud-obj-wrap");
    const hint = this.$id("hud-obj-hint");
    el.textContent = `➤ ${o.title ?? ""}`;
    el.title = o.hint ?? "";
    if (hint) {
      hint.textContent = o.hint ?? "";
      hint.classList.toggle("hidden", !o.hint);
    }
    if (wrap) {
      wrap.classList.toggle("obj-focus", !this.game.tut.done && !this.game.tut.skipped);
      if (this.lastObjId !== o.id) {
        this.lastObjId = o.id;
        wrap.classList.remove("obj-pop");
        void wrap.offsetWidth; // перезапуск анимации
        wrap.classList.add("obj-pop");
      }
    }
    const m = this.game.objectiveMarker?.();
    const phone = this.$id("btn-phone");
    if (phone) phone.classList.toggle("btn-focus", m?.ui === "phone");
  }

  // ---------- тосты ----------

  clearToasts() {
    const box = this.$id("toasts");
    if (box) box.innerHTML = "";
  }

  toast(text) {
    const s = String(text ?? "");
    if (s.startsWith("🖨")) this.sfx.play("print");
    else if (s.startsWith("🌆")) { this.sfx.play("success"); this.flash("good"); }
    else if (s.startsWith("📨") || s.startsWith("📦") || s.startsWith("📰")) this.sfx.play("paper");
    else if (s.startsWith("✅") || s.startsWith("🎉")) { this.sfx.play("success"); this.flash("good"); }
    else if (s.startsWith("🔓") || s.startsWith("📝")) this.sfx.play("promise");
    else if (/⛔|Не хватает|Не удалось|Не смог|нельзя|Провал/i.test(s)) { this.sfx.play("error"); this.flash("bad"); }
    const box = this.$id("toasts");
    while (box.children.length >= 3) box.firstChild.remove();
    const d = document.createElement("div");
    d.className = "toast";
    d.textContent = text;
    box.appendChild(d);
    setTimeout(() => d.remove(), 4300);
  }

  drainUnlocksToasts() {
    for (const t of this.game.drainUnlocks()) this.toast(t);
    this.refreshObjective();
  }

  // ---------- подсказка ----------

  setPrompt(text) {
    const p = this.$id("prompt");
    if (!text) {
      p.classList.add("hidden");
      return;
    }
    p.textContent = `E — ${text}`;
    p.classList.remove("hidden");
  }

  // ---------- диалог ----------

  buildDialog() {
    this.modal("dialog", 640, (m) => {
      m.title = this.label(m.box, "Диалог", 22);
      m.remind = this.label(m.box, "", 17, "lbl-amber");
      m.bodyEl = this.body(m, 19);
      m.opts = document.createElement("div");
      m.opts.className = "buttons";
      m.box.appendChild(m.opts);
      this.button(m.box, "Уйти", () => { m.dim.style.display = "none"; });
    });
  }

  openDialog(npcId) {
    const n = this.game.npcById(npcId);
    if (!n.id) return;
    const dlg = this.game.dialogueById(String(n.dialogue ?? ""));
    if (!dlg.id && !dlg.npc_text) {
      this.toast("Не о чем говорить.");
      return;
    }
    this.dlgNpc = npcId;
    this.dlgData = dlg;
    this.dlgUsed = new Set();
    const m = this.modals.dialog;
    m.title.textContent = `${n.emoji ?? ""} ${n.name ?? ""} — ${n.profession ?? ""}`;
    const rem = this.game.reminderFor(npcId);
    if (!rem || !rem.title) {
      m.remind.style.display = "none";
    } else {
      m.remind.style.display = "";
      m.remind.textContent = `«Вы же обещали: ${rem.title}. Когда сделаете?»`;
    }
    m.bodyEl.textContent = `${dlg.npc_text ?? ""}\n(~${dlg.time_cost ?? 20} мин)`;
    for (const nt of this.game.noteDialogueShown(dlg)) this.toast(nt);
    this.drainUnlocksToasts();
    this.fillOptions();
    m.dim.style.display = "";
  }

  fillOptions() {
    const m = this.modals.dialog;
    m.opts.innerHTML = "";
    const promiseMeta = (tid) => {
      const t = this.game.templateById(String(tid));
      if (!t || !t.cost) return "";
      return `${t.cost}€, ${t.time_cost ?? 0} мин, до дня ${t.deadline ?? 7}`;
    };
    for (const [idx, opt] of (this.dlgData.options ?? []).entries()) {
      const lock = this.game.relGate(opt, this.dlgNpc);
      const text = String(opt.text ?? "...");
      const pid = String(opt.creates_promise ?? "");
      const existing = pid ? this.game.promiseByTemplate(pid) : null;
      const closed = existing && existing.status !== "broken";
      const used = this.dlgUsed?.has(idx);
      const b = document.createElement("button");
      b.className = "btn";
      if (closed) {
        const mark = existing.status === "completed" ? "✅" : "📝";
        b.textContent = `${mark} ${text} — уже ${existing.status === "completed" ? "выполнено" : "дано"}`;
        b.disabled = true;
      } else if (used) {
        b.textContent = `✓ ${text}`;
        b.disabled = true;
      } else if (lock !== "") {
        b.textContent = `🔒 ${text} (${lock})`;
        b.disabled = true;
      } else {
        let label = text;
        if (pid) {
          const meta = promiseMeta(pid);
          if (meta) label += ` — ${meta}`;
        } else if ((opt.unlock_promises ?? []).length > 0) {
          const titles = (opt.unlock_promises ?? [])
            .map((tid) => this.game.templateById(String(tid)))
            .filter((t) => t && t.title)
            .map((t) => `«${t.title}»`);
          if (titles.length) label += ` — 📝 ${titles.join(", ")}`;
        }
        b.textContent = label;
        if (pid) b.title = String(this.game.templateById(pid).desc ?? "");
        b.addEventListener("click", () => this.onDlgChoice(opt, idx));
      }
      m.opts.appendChild(b);
    }
    if (this.canHand()) {
      this.button(m.opts, "📨 Вручить листовку лично", () => this.onHand());
    }
  }

  canHand() {
    const hasPromises = this.game.promises.some((p) => ["promised", "progress", "completed"].includes(p.status));
    return this.game.isUnlocked("campaigning") && this.game.leaflets >= 10
      && hasPromises && this.game.minutesLeft() >= 6
      && this.game.canHandTo(this.dlgNpc);
  }

  onHand() {
    const npcId = this.dlgNpc;
    this.modals.dialog.dim.style.display = "none";
    this.showLeaflets("confirm", "hand", { npcId });
  }

  onDlgChoice(opt, idx) {
    const m = this.modals.dialog;
    if (String(opt.creates_promise ?? "")) this.sfx.play("promise");
    else if ((opt.give_info ?? []).length > 0) this.sfx.play("info");
    if (idx !== undefined && this.dlgUsed) this.dlgUsed.add(idx);
    const res = this.game.applyDialogue(this.dlgNpc, this.dlgData, opt);
    m.opts.innerHTML = "";
    m.bodyEl.textContent = res;
    const slept = this.game.justSlept || this.game.gameOver;
    this.drainUnlocksToasts();
    this.refreshObjective();
    this.world._afterAction("");
    // Разговор продолжается: остальные вопросы остаются на экране.
    if (!slept) this.fillOptions();
  }

  // ---------- телефон ----------

  el(tag, cls = "", text) {
    const d = document.createElement(tag);
    if (cls) d.className = cls;
    if (text !== undefined && text !== null) d.textContent = String(text);
    return d;
  }

  chip(parent, text, cls = "", title = "") {
    const d = this.el("span", `ph-chip${cls ? ` ${cls}` : ""}`, text);
    if (title) d.title = title;
    parent.appendChild(d);
    return d;
  }

  chipButton(parent, text, active, onclick, title = "") {
    const d = this.el("button", `ph-chip ph-chip-btn${active ? " is-active" : ""}`, text);
    d.type = "button";
    d.setAttribute("aria-pressed", active ? "true" : "false");
    if (title) d.title = title;
    d.addEventListener("click", onclick);
    parent.appendChild(d);
    return d;
  }

  section(parent, title, right = "") {
    const row = this.el("div", "ph-section-title");
    row.appendChild(this.el("span", "", title));
    if (right) row.appendChild(this.el("span", "ph-muted", right));
    parent.appendChild(row);
    return row;
  }

  supportCls(v) {
    return v < 30 ? "low" : v < 50 ? "mid" : v < 70 ? "ok" : "high";
  }

  avgSupport() {
    return Math.round(this.avgSupportRaw());
  }

  groupMeta(key) {
    const map = {
      parents: ["Родители", "👨‍👩‍👧"], teachers: ["Учителя", "👩‍🏫"], pupils: ["Ученики", "🎒"],
      drivers: ["Водители", "🚌"], residents: ["Жители", "🏠"], residents_outskirts: ["Окраина", "🏘"],
      families: ["Семьи", "👪"], children: ["Дети", "🧒"], pensioners: ["Пенсионеры", "🧓"],
      doctors: ["Врачи", "🩺"],
    };
    const [name, icon] = map[key] ?? [this.game.GROUP_NAMES.get(key) ?? key, "•"];
    return { key, name, icon };
  }

  topicMeta(tid) {
    const id = String(tid);
    const t = (this.game.D.topics?.topics ?? []).find((x) => String(x.id) === id) ?? {};
    return {
      id, name: String(t.name ?? id), icon: String(t.icon ?? "•"),
      desc: String(t.desc ?? ""), decisive: Number(t.decisive_day ?? 4),
    };
  }

  meter(parent, label, value, opts = {}) {
    const row = this.el("div", "ph-meter-row");
    const lab = this.el("div", "ph-meter-label");
    if (opts.icon) lab.appendChild(this.el("span", "ph-meter-icon", opts.icon));
    lab.appendChild(this.el("span", "", label));
    const track = this.el("div", "ph-meter");
    const fill = this.el("div", `ph-meter-fill ${this.supportCls(value)}`);
    fill.style.width = `${Math.max(0, Math.min(100, Number(value) || 0))}%`;
    track.appendChild(fill);
    const val = this.el("div", "ph-meter-val", opts.text ?? `${Math.round(Number(value) || 0)}%`);
    row.append(lab, track, val);
    parent.appendChild(row);
    return row;
  }

  forecastCard(parent, fc, titleText = "Прогноз выборов") {
    const card = this.el("div", `ph-card ph-forecast ${fc.tone}`);
    const head = this.el("div", "ph-card-head");
    head.appendChild(this.el("span", "ph-loc-icon", "🗳"));
    head.appendChild(this.el("b", "", titleText));
    this.chip(head, fc.title, fc.tone === "good" ? "ok" : fc.tone === "bad" ? "bad" : "warn");
    card.appendChild(head);
    this.meter(card, "Кампания", fc.progress, { icon: "📈", text: `${fc.progress}%` });
    card.appendChild(this.el("div", "ph-desc", fc.hint));
    const chips = this.el("div", "ph-chips");
    this.chip(chips, `✅ выполнено: ${fc.completed}`, fc.completed ? "ok" : "");
    this.chip(chips, `⚠ риск: ${fc.risk}`, fc.risk > 2 ? "bad" : fc.risk ? "warn" : "ok");
    this.chip(chips, `⭐ поддержка: ${fc.avgSupport}%`, "");
    card.appendChild(chips);
    parent.appendChild(card);
    return card;
  }

  daysWord(n) {
    if (n < 0) return "просрочено";
    if (n === 0) return "сегодня";
    if (n === 1) return "1 день";
    if (n < 5) return `${n} дня`;
    return `${n} дней`;
  }

  num(v) {
    const n = Number(v) || 0;
    return Number.isInteger(n) ? String(n) : n.toFixed(1);
  }

  dayRangeText(range) {
    if (!Array.isArray(range) || range.length === 0) return "";
    const a = Number(range[0]);
    const b = Number(range[1] ?? range[0]);
    if (!a) return "";
    if (!b || a === b) return `день ${a}`;
    return `дни ${a}–${b}`;
  }

  buildPhone() {
    this.modal("phone", 780, (m) => {
      const head = this.el("div", "ph-head");
      m.title = this.label(head, "📱 Телефон депутата", 22);
      m.status = this.el("div", "ph-status");
      head.appendChild(m.status);
      m.box.appendChild(head);

      m.tabs = this.el("div", "ph-tabs");
      m.box.appendChild(m.tabs);

      m.bodyEl = this.body(m, 17);
      m.bodyEl.classList.add("ph-body");
      m.opts = m.bodyEl;

      const foot = this.el("div", "ph-foot");
      this.button(foot, "Закрыть", () => { m.dim.style.display = "none"; });
      m.box.appendChild(foot);
    });
  }

  togglePhone(forceTab = false) {
    const m = this.modals.phone;
    if (m.dim.style.display !== "none") {
      m.dim.style.display = "none";
      return;
    }
    if (!forceTab && this.game.hasStrategyNews() && this.game.availableStrategies().length) this.phoneTab = "plan";
    this.drawPhone(true);
    m.dim.style.display = "";
  }

  phoneTabs() {
    const g = this.game;
    return [
      { id: "map", label: "🗺 Карта", locked: false },
      { id: "deeds", label: "🌆 Дела", locked: false, badge: g.availableActivities().length },
      { id: "plan", label: "🧭 План", locked: false, dot: g.hasStrategyNews() || g.needsPlanChoice() },
      { id: "notes", label: "📓 Блокнот", locked: !g.isUnlocked("notebook"), badge: g.isUnlocked("notebook") ? g.infoCollected.length : 0 },
      { id: "promises", label: "📝 Обещания", locked: !g.isUnlocked("promises"), badge: g.isUnlocked("promises") ? g.activePromises().length : 0 },
      { id: "summary", label: "📊 Сводка", locked: false },
      { id: "paper", label: "📰 Газета", locked: !g.isUnlocked("newspaper"), dot: g.isUnlocked("newspaper") && g.paperUnread() },
    ];
  }

  drawPhone(resetScroll = true) {
    const m = this.modals.phone;
    if (this.phoneTab === "plan") this.game.markStrategyNewsSeen();
    const tabs = this.phoneTabs();
    const valid = tabs.some((t) => t.id === this.phoneTab && !t.locked);
    if (!valid) this.phoneTab = "map";
    const scroll = m.bodyEl.scrollTop;

    m.status.innerHTML = "";
    m.tabs.innerHTML = "";
    m.bodyEl.innerHTML = "";

    this.phoneStatus(m.status);
    for (const t of tabs) {
      const b = this.button(m.tabs, t.label, () => this.onPhoneTab(t.id), "ph-tab");
      b.disabled = !!t.locked;
      b.classList.toggle("is-active", t.id === this.phoneTab);
      b.setAttribute("aria-pressed", t.id === this.phoneTab ? "true" : "false");
      if (t.locked) b.title = "Откроется по ходу игры";
      if (t.badge && t.badge > 0) b.appendChild(this.el("span", "ph-count", t.badge));
      if (t.dot) b.appendChild(this.el("span", "ph-dot"));
    }

    if (this.phoneTab === "map") this.phoneMap();
    else if (this.phoneTab === "deeds") this.phoneDeeds();
    else if (this.phoneTab === "plan") this.phonePlan();
    else if (this.phoneTab === "notes") this.phoneNotes();
    else if (this.phoneTab === "promises") this.phonePromises();
    else if (this.phoneTab === "summary") this.phoneSummary();
    else if (this.phoneTab === "paper") this.phonePaper();

    m.bodyEl.scrollTop = resetScroll ? 0 : scroll;
  }

  onPhoneTab(t) {
    this.phoneTab = t;
    this.drawPhone(true);
  }

  phoneStatus(parent) {
    const g = this.game;
    const avg = this.avgSupport();
    this.chip(parent, `День ${g.day}/7`, "gold", "До выборов осталось дней: " + Math.max(0, 7 - g.day));
    this.chip(parent, g.timeStr());
    this.chip(parent, `€${g.money}`, "", "Деньги");
    this.chip(parent, `📄 ${g.leaflets}`, "", "Листовки");
    this.chip(parent, `⭐ ${avg}%`, this.supportCls(avg), "Средняя поддержка групп");
    const left = Math.max(0, 7 - g.day);
    this.chip(parent, left ? `🗳 ${left} дн.` : "🗳 выборы", left <= 1 ? "bad" : "warn");
    const track = this.el("div", "ph-daytrack");
    for (let d = 1; d <= 7; d += 1) {
      const seg = this.el("span", "ph-dayseg" + (d < g.day ? " past" : d === g.day ? " now" : ""));
      seg.title = d === 7 ? "День выборов" : `День ${d}`;
      track.appendChild(seg);
    }
    parent.appendChild(track);
  }

  phoneMap() {
    const b = this.modals.phone.bodyEl;
    const g = this.game;
    const L = this.world?.layout ?? g.D.city_layout ?? g.D.city ?? {};
    const grid = this.el("div", "ph-mapgrid");
    const mapCol = this.el("div", "ph-mapcol");
    mapCol.appendChild(this.buildMiniMap(L));
    const legend = this.el("div", "ph-legend");
    this.legend(legend, "#3fbf8f", "парк");
    this.legend(legend, "#9aa0b0", "тротуар");
    this.legend(legend, "#3a3f52", "дорога");
    this.legend(legend, "#b89a6a", "площадь");
    this.legend(legend, "#c9c0a2", "здание");
    const planStep = g.strategyNextStep?.();
    const planTarget = planStep ? g.strategyStepTarget?.(planStep) : null;
    if (planTarget?.map === "city") this.legend(legend, "#ffd54a", "цель плана");
    mapCol.appendChild(legend);
    if (g.currentLocation === "city") this.chip(mapCol, "📍 Ты на улицах", "gold");
    const bus = this.el("div", "ph-muted");
    bus.textContent = "🚌 Автобус: Центр ↔ Район · 8 мин · 5€";
    mapCol.appendChild(bus);
    grid.appendChild(mapCol);

    const list = this.el("div", "ph-listcol");
    if (g.currentLocation !== "city") {
      const out = this.button(list, "🚶 Выйти на улицы · 5 мин", () => this.travelToLocation("city"), "ph-chip ph-chip-btn ph-wide");
      out.style.margin = "0 0 8px";
    }
    for (const l of g.D.locations?.locations ?? []) {
      const id = String(l.id);
      const npcs = this.npcsAt(id);
      const current = g.currentLocation === id;
      const card = this.el("div", "ph-card ph-loc" + (current ? " current" : "") + (this.mapSelected === id ? " sel" : ""));
      card.dataset.loc = id;
      const head = this.el("div", "ph-card-head");
      head.appendChild(this.el("span", "ph-loc-icon", l.icon ?? "📍"));
      head.appendChild(this.el("b", "", l.name ?? id));
      if (g.visited.includes(id)) this.chip(head, "✓ был", "ok");
      if (current) this.chip(head, "📍 ты здесь", "gold");
      card.appendChild(head);
      card.appendChild(this.el("div", "ph-desc", l.desc ?? ""));
      if (npcs.length) {
        const row = this.el("div", "ph-chips");
        for (const n of npcs) this.npcChip(row, n);
        card.appendChild(row);
      } else {
        card.appendChild(this.el("div", "ph-muted", "Сейчас никого."));
      }
      if (!current) {
        const [mins, price] = g.travelCost(g.currentLocation, id);
        const ride = this.button(card, `🚕 Поехать · ${mins} мин · ${price}€`, (e) => {
          e.stopPropagation();
          this.travelToLocation(id);
        }, "ph-chip ph-chip-btn");
        ride.style.marginTop = "6px";
      }
      card.addEventListener("click", () => this.selectMapLoc(id));
      list.appendChild(card);
    }

    const street = this.npcsAt("city");
    if (street.length) {
      const card = this.el("div", "ph-card ph-loc" + (this.mapSelected === "city" ? " sel" : ""));
      card.dataset.loc = "city";
      const head = this.el("div", "ph-card-head");
      head.appendChild(this.el("span", "ph-loc-icon", "🌆"));
      head.appendChild(this.el("b", "", "Улицы центра"));
      if (g.currentLocation === "city") this.chip(head, "📍 ты здесь", "gold");
      card.appendChild(head);
      card.appendChild(this.el("div", "ph-desc", "Прохожие, остановки и переходы. Здесь можно встретить тех, кто сейчас не в здании."));
      const row = this.el("div", "ph-chips");
      for (const n of street) this.npcChip(row, n);
      card.appendChild(row);
      card.addEventListener("click", () => this.selectMapLoc("city"));
      list.appendChild(card);
    }
    grid.appendChild(list);
    b.appendChild(grid);
  }

  phoneDeeds() {
    const b = this.modals.phone.bodyEl;
    const g = this.game;
    const place = g.currentLocation === "city" ? "Улицы центра" : g.locationName(g.currentLocation);
    const head = this.el("div", "ph-section-title");
    head.appendChild(this.el("span", "", "🌆 Городские дела"));
    head.appendChild(this.el("span", "ph-muted", `${g.timeStr()} · ${place}`));
    b.appendChild(head);

    const note = this.el("div", "ph-muted");
    note.textContent = "Дела занимают время, но дают поддержку и память о обещаниях. Каждое — раз в день.";
    b.appendChild(note);

    const rows = g.activitiesAt().slice().sort((x, y) => {
      const ax = x.activity;
      const ay = y.activity;
      return Number(x.usedToday) - Number(y.usedToday)
        || Number(!x.available) - Number(!y.available)
        || Number(ax.from ?? 0) - Number(ay.from ?? 0);
    });
    for (const row of rows) {
      const a = row.activity;
      const card = this.el("div", "ph-card" + (row.available ? " ph-now" : ""));
      const h = this.el("div", "ph-card-head");
      h.appendChild(this.el("span", "ph-loc-icon", a.icon ?? "🌆"));
      h.appendChild(this.el("b", "", String(a.title ?? "Дело")));
      if (row.available) this.chip(h, "доступно", "ok");
      else if (row.usedToday) this.chip(h, "сделано", "ok");
      else if (a.day_min || a.day_max) this.chip(h, `день ${a.day_min ?? 1}${Number(a.day_max ?? 7) !== Number(a.day_min ?? 1) ? `–${a.day_max}` : ""}`, "warn");
      else this.chip(h, `${a.from}:00–${a.to}:00`, "warn");
      card.appendChild(h);
      card.appendChild(this.el("div", "ph-desc", String(a.desc ?? "")));
      const meta = this.el("div", "ph-chips");
      this.chip(meta, `⏱ ${a.time} мин`);
      this.chip(meta, Number(a.money ?? 0) > 0 ? `💶 ${a.money}€` : "💶 бесплатно");
      for (const [grp, val] of Object.entries(a.support ?? {})) {
        this.chip(meta, `+${val} ${g.GROUP_NAMES.get(String(grp)) ?? grp}`, "person");
      }
      if (Number(a.memory ?? 0) > 0) this.chip(meta, `🧠 память +${a.memory}`, "gold");
      card.appendChild(meta);
      if (!row.available && row.reason) card.appendChild(this.el("div", "ph-muted", String(row.reason)));
      if (row.available) {
        const btn = this.button(card, `▶ ${a.title}`, () => this.startActivity(String(a.id)), "ph-chip ph-chip-btn");
        btn.style.marginTop = "8px";
      }
      b.appendChild(card);
    }
  }

  travelToLocation(loc) {
    const g = this.game;
    const from = g.currentLocation;
    const to = String(loc);
    if (to === from) return;
    const [mins, price] = to === "city" ? [5, 0] : g.travelCost(from, to);
    if (g.money < price) { this.toast(`🚕 Нужно ${price}€ на дорогу.`); return; }
    if (g.minutesLeft() <= mins + 5) { this.toast("🚕 До конца дня уже не доехать."); return; }
    g.money -= price;
    this.modals.phone.dim.style.display = "none";
    const mapTo = to === "district" ? "city" : to;
    const spawn = to === "city" ? { x: 460, y: 930 } : to === "district" ? { x: 2010, y: 1000 } : { x: 550, y: 540 };
    this.world.gotoMap(mapTo, spawn);
    const warn = g.advanceTime(mins);
    const place = to === "city" ? "Улицы центра" : to === "district" ? "Жилой район" : g.locationName(to);
    this.toast(`🚕 ${place}: −${mins} мин${price ? `, −${price}€` : ""}.`);
    this.world._afterAction(warn);
  }

  startActivity(id) {
    const g = this.game;
    const msg = g.doActivity(String(id));
    this.toast(msg);
    const close = g.justSlept || g.gameOver;
    this.world._afterAction("");
    if (close) this.modals.phone.dim.style.display = "none";
    else this.drawPhone(false);
  }

  // Подсказка при входе в место, где есть доступное дело.
  activityArrivalHint() {
    const g = this.game;
    const acts = g.availableActivities();
    if (!acts.length) return;
    if (!g.seenHint(`act:${g.currentLocation}:${g.day}`)) return;
    this.toast(`🌆 Есть дело: ${acts[0].title}. Открой 📱 → Дела.`);
  }

  // Подсказка про свежую газету в офисе: один раз за день.
  paperArrivalHint() {
    const g = this.game;
    if (g.currentLocation !== "office" || !g.paperUnread()) return;
    if (!g.seenHint(`paper:${g.day}`)) return;
    this.toast("📰 На столе свежая газета — загляни перед сном.");
  }

  planSection(num, title, right = "") {
    const row = this.el("div", "ph-plan-sec");
    row.appendChild(this.el("span", "ph-plan-num", String(num)));
    row.appendChild(this.el("span", "ph-plan-sec-title", title));
    if (right) row.appendChild(this.el("span", "ph-muted", right));
    return row;
  }

  giverFor(tid, preferredNpc = "") {
    const givers = this.giversFor(String(tid));
    if (preferredNpc) {
      const pick = givers.find((x) => String(x.npc.id) === String(preferredNpc));
      if (pick) return pick;
      const n = this.game.npcById(String(preferredNpc));
      if (n.id) {
        const where = this.game.npcWhere(String(preferredNpc));
        const loc = String(where.loc ?? "");
        const place = loc === "district" ? "Жилой район" : loc === "city" ? "Улицы центра" : this.game.locationName(loc);
        return {
          npc: n,
          available: !!where.loc,
          place: where.loc ? place : "обычно: " + this.game.locationName(String(n.location ?? "")),
        };
      }
    }
    return givers.find((x) => x.available) ?? givers[0] ?? null;
  }

  promiseGiver(tid) {
    const givers = this.giversFor(String(tid));
    return givers.find((x) => x.available && this.nearNpc(x.npc.id))
      ?? givers.find((x) => x.available)
      ?? givers[0]
      ?? null;
  }

  nearNpc(npcId, radius = 200) {
    const where = this.game.npcWhere(String(npcId));
    if (!where.loc) return false;
    const marker = this.game.npcMarker(String(npcId));
    if (!marker || marker.map !== this.world?.mapId) return false;
    const p = this.world?.player;
    if (!p) return false;
    return Math.hypot(p.x - marker.x, p.y - marker.y) <= radius;
  }

  openGiverMap(tid, preferredNpc = "") {
    const giver = this.giverFor(tid, preferredNpc);
    if (!giver) {
      this.toast("Сначала поговори с нужным человеком.");
      return;
    }
    const where = this.game.npcWhere(giver.npc.id);
    const loc = String(where.loc ?? giver.npc.location ?? "city");
    const place = loc === "city" ? "Улицы центра" : this.game.locationName(loc);
    this.mapSelected = loc;
    this.phoneTab = "map";
    this.drawPhone(true);
    requestAnimationFrame(() => {
      const card = this.modals.phone.bodyEl.querySelector(`[data-loc="${loc}"]`);
      card?.scrollIntoView({ block: "center" });
    });
    this.toast(`📍 ${giver.npc.name}: ${where.loc ? place : giver.place}. Подойди, чтобы дать обещание.`);
  }

  onTakePromise(tid, preferredNpc = "") {
    const giver = this.giverFor(tid, preferredNpc);
    if (!giver) {
      this.toast("Сначала поговори с нужным человеком.");
      return;
    }
    if (!this.nearNpc(giver.npc.id)) {
      this.openGiverMap(tid, preferredNpc);
      return;
    }
    this.toast(this.game.makePromise(String(tid)));
    this.drainUnlocksToasts();
    const closePhone = this.game.justSlept || this.game.gameOver;
    if (closePhone) this.modals.phone.dim.style.display = "none";
    this.world._afterAction("");
    if (!closePhone) this.drawPhone(false);
  }

  phonePlan() {
    const b = this.modals.phone.bodyEl;
    const g = this.game;
    const plans = g.availableStrategies();

    if (!plans.length) {
      const empty = this.el("div", "ph-empty");
      empty.appendChild(this.el("div", "ph-empty-icons", "🧭  🎯  🗺"));
      empty.appendChild(this.el("div", "", "Стратегии появятся после первых сведений."));
      b.appendChild(empty);
      return;
    }

    const selected = g.selectedStrategy();
    const hasPlan = !!selected.id;
    const steps = hasPlan ? g.strategySteps(selected) : [];
    const done = steps.filter((s) => s.done).length;
    const next = hasPlan ? g.strategyNextStep(selected) : null;

    const strategyHead = this.planSection(1, "Стратегии");
    strategyHead.id = "ph-strategy-head";
    b.appendChild(strategyHead);
    const strategyBox = this.el("div", "ph-plan-block");
    const picks = this.el("div", "ph-plan-picks");
    for (const p of plans) {
      const active = String(p.id) === String(selected.id);
      const btn = this.el("button", "ph-plan-pick" + (active ? " is-active" : ""));
      btn.type = "button";
      btn.setAttribute("aria-pressed", active ? "true" : "false");
      btn.title = active ? "Текущий план" : `Выбрать план «${p.title}»`;
      btn.appendChild(this.el("span", "ph-pick-radio", active ? "✓" : ""));
      const main = this.el("span", "ph-pick-main");
      main.appendChild(this.el("b", "", `${p.icon ?? "🧭"} ${p.title}`));
      main.appendChild(this.el("span", "", p.short ?? p.subtitle ?? ""));
      btn.appendChild(main);
      btn.appendChild(this.el("span", "ph-pick-state", active ? "выбран" : plans.length === 1 ? "начать" : "выбрать"));
      btn.addEventListener("click", () => {
        if (active) return;
        this.toast(g.selectStrategy(p.id));
        this.planJustChosen = true;
        this.drawPhone(true);
        requestAnimationFrame(() => {
          this.modals.phone.bodyEl.querySelector("#ph-tasks-head")?.scrollIntoView({ block: "start" });
        });
      });
      picks.appendChild(btn);
    }
    strategyBox.appendChild(picks);
    if (plans.length === 1) {
      const locked = this.el("div", "ph-plan-pick is-locked");
      locked.appendChild(this.el("span", "ph-pick-radio", "🔒"));
      const main = this.el("span", "ph-pick-main");
      main.appendChild(this.el("b", "", "Другие планы"));
      main.appendChild(this.el("span", "", "откроются позже · пока выбора нет"));
      locked.appendChild(main);
      locked.appendChild(this.el("span", "ph-pick-state", "позже"));
      strategyBox.appendChild(locked);
    }
    if (hasPlan) {
      const basisList = Array.isArray(selected.basis)
        ? selected.basis
        : Object.entries(selected.basis ?? {})
          .filter(([iid]) => g.infoCollected.includes(String(iid)))
          .map(([, text]) => text);
      if (basisList.length) {
        const basis = this.el("div", "ph-chips");
        for (const x of basisList) this.chip(basis, "🧠 " + x, "", "Из собранных сведений");
        strategyBox.appendChild(basis);
      }
    }
    b.appendChild(strategyBox);

    if (!hasPlan) {
      b.appendChild(this.planSection(2, "Задачи плана", "пока закрыто"));
      const locked = this.el("div", "ph-plan-locked");
      locked.textContent = plans.length === 1
        ? "Нажми «Начать» — покажу задачу и маршрут."
        : "Сначала выбери стратегию — покажу, что делать.";
      b.appendChild(locked);
      return;
    }

    const tasksHead = this.planSection(2, "Задачи плана", `${done} из ${steps.length}`);
    tasksHead.id = "ph-tasks-head";
    tasksHead.insertBefore(this.el("span", "ph-chip gold", `${selected.icon ?? "🧭"} ${selected.title}`), tasksHead.lastChild);
    if (plans.length > 1) {
      const change = this.el("button", "ph-chip ph-chip-btn", "🔄 сменить");
      change.type = "button";
      change.title = "Вернуться к выбору плана";
      change.addEventListener("click", () => {
        this.modals.phone.bodyEl.querySelector("#ph-strategy-head")?.scrollIntoView({ block: "start" });
      });
      tasksHead.insertBefore(change, tasksHead.lastChild);
    }
    b.appendChild(tasksHead);
    const tasks = this.el("div", "ph-plan-block ph-tasks");
    if (this.planJustChosen) {
      tasks.classList.add("ph-reveal");
      this.planJustChosen = false;
    }
    const track = this.el("div", "ph-meter");
    const fill = this.el("div", "ph-meter-fill gold");
    fill.style.width = `${steps.length ? Math.round((done / steps.length) * 100) : 0}%`;
    track.appendChild(fill);
    tasks.appendChild(track);

    if (next) {
      const card = this.el("div", "ph-card ph-now");
      const nowHead = this.el("div", "ph-card-head");
      nowHead.appendChild(this.el("span", "ph-loc-icon", next.icon ?? "➤"));
      nowHead.appendChild(this.el("b", "", "Сейчас: " + (next.title ?? "")));
      this.chip(nowHead, this.dayRangeText(next.day), "gold");
      if (next.late) this.chip(nowHead, "⚠ позже плана", "warn");
      card.appendChild(nowHead);
      card.appendChild(this.el("div", "ph-desc", g.strategyStepHint(next)));

      const giver = next.promise ? this.giverFor(String(next.promise), String(next.npc ?? "")) : null;
      const near = giver ? this.nearNpc(giver.npc.id) : false;
      const meta = this.el("div", "ph-chips");
      const p = next.promise ? g.promiseByTemplate(next.promise) : null;
      if (next.promise) {
        const t = g.templateById(String(next.promise));
        if (p) {
          if (p.status === "completed") this.chip(meta, "✅ выполнено", "ok");
          else if (p.status === "broken") {
            this.chip(meta, "❌ сорвано", "bad");
            if (giver) this.chip(meta, near ? `📍 рядом: ${giver.npc.name}` : `📍 ${giver.npc.name}: ${giver.place}`, near ? "ok" : "warn");
          } else {
            this.chip(meta, `💶 ${g.promiseCost(p)}€`);
            this.chip(meta, `⏱ ${p.ftime ?? 0} мин`);
            this.chip(meta, `⏳ до дня ${p.deadline}`, p.deadline - g.day <= 1 ? "bad" : "warn");
            if (next.blocked) this.chip(meta, "⛔ " + next.blocked, "bad");
          }
        } else if (next.unlocked) {
          this.chip(meta, "📝 можно взять", "gold");
          this.chip(meta, `💶 ${t.cost ?? 0}€`);
          this.chip(meta, `⏱ ${t.time_cost ?? 0} мин`);
          if (giver) this.chip(meta, near ? `📍 рядом: ${giver.npc.name}` : `📍 ${giver.npc.name}: ${giver.place}`, near ? "ok" : "warn");
        } else {
          this.chip(meta, "🔒 сначала разговор", "warn");
          if (giver) this.chip(meta, `📍 ${giver.npc.name}: ${giver.place}`, "warn");
        }
      }
      if (next.printed) {
        this.chip(meta, `🖨 ${next.printed} листовок`);
        this.chip(meta, `📄 у тебя ${g.leaflets}`);
      }
      if (next.distributed) {
        this.chip(meta, `📨 ${next.distributed} листовок`);
        this.chip(meta, `📄 у тебя ${g.leaflets}`, g.leaflets < 10 ? "warn" : "");
      }
      if (next.activity) {
        const a = g.activityById(String(next.activity));
        if (a) {
          this.chip(meta, `⏱ ${a.time} мин`);
          this.chip(meta, `📍 ${String(a.loc) === "city" ? "Улицы центра" : g.locationName(String(a.loc))}`);
          if (g.activityUsedToday(a)) this.chip(meta, "✅ сделано", "ok");
        }
      }
      if (next.info) this.chip(meta, "📓 подтвердить факт");
      if (next.flag) this.chip(meta, "🤝 нужна поддержка");
      if (meta.children.length) card.appendChild(meta);

      const actions = this.el("div", "ph-chips");
      if (next.promise && (!p && next.unlocked || p && p.status === "broken")) {
        const take = this.el("button", "ph-seg-btn is-active", p && p.status === "broken" ? "📝 Дать заново" : "📝 Дать обещание");
        take.type = "button";
        take.addEventListener("click", () => this.onTakePromise(String(next.promise), String(next.npc ?? "")));
        actions.appendChild(take);
      } else if (next.promise && p && (p.status === "promised" || p.status === "progress")) {
        const doIt = this.el("button", "ph-seg-btn is-active", "✅ Выполнить");
        doIt.type = "button";
        doIt.disabled = !!next.blocked;
        if (next.blocked) doIt.title = next.blocked;
        doIt.addEventListener("click", () => this.onFulfill(String(p.uid)));
        actions.appendChild(doIt);
      }
      if (next.distributed) {
        const mapBtn = this.el("button", "ph-seg-btn", "📨 Открыть карту");
        mapBtn.type = "button";
        mapBtn.addEventListener("click", () => this.onPhoneTab("map"));
        actions.appendChild(mapBtn);
      }
      const go = this.el("button", "ph-seg-btn", "📍 Закрыть и идти");
      go.type = "button";
      go.addEventListener("click", () => { this.modals.phone.dim.style.display = "none"; });
      actions.appendChild(go);
      card.appendChild(actions);
      tasks.appendChild(card);
    } else {
      const doneCard = this.el("div", "ph-card ph-now");
      doneCard.appendChild(this.el("div", "ph-paper-h", "✅ План выполнен"));
      doneCard.appendChild(this.el("div", "ph-desc", "Проверь дедлайны и иди спать до выборов."));
      tasks.appendChild(doneCard);
    }
    b.appendChild(tasks);

    b.appendChild(this.planSection(3, "Маршрут по дням"));
    const routeBox = this.el("div", "ph-plan-block");
    const timeline = this.el("div", "ph-timeline");
    for (const s of steps) {
      const current = next && s.index === next.index;
      const row = this.el("div", `ph-step ${s.done ? "done" : current ? "current" : "todo"}`);
      row.appendChild(this.el("div", "ph-step-marker", s.done ? "✓" : current ? "▶" : String(s.index + 1)));
      const body = this.el("div", "ph-step-body");
      const line = this.el("div", "ph-step-head");
      line.appendChild(this.el("b", "", `${s.icon ?? "•"} ${s.title ?? ""}`));
      this.chip(line, this.dayRangeText(s.day) + (s.late ? " ⚠" : ""), current ? "gold" : s.late ? "warn" : "");
      body.appendChild(line);

      const meta = this.el("div", "ph-chips");
      if (s.promise) {
        const t = g.templateById(String(s.promise));
        const p = g.promiseByTemplate(s.promise);
        if (t.title) {
          this.chip(meta, `💶 ${t.cost ?? 0}€`);
          this.chip(meta, `⏱ ${t.time_cost ?? 0} мин`);
        }
        if (p && p.status === "completed") this.chip(meta, "✅ выполнено", "ok");
        else if (p && p.status === "broken") this.chip(meta, "❌ сорвано", "bad");
        else if (p) this.chip(meta, "📝 взято", "gold");
        else if (s.unlocked) this.chip(meta, "📝 можно взять", "");
        else this.chip(meta, "🔒 разговор", "warn");
      }
      if (s.printed) this.chip(meta, "🖨 100 листовок");
      if (s.distributed) this.chip(meta, "📨 раздать 100");
      if (s.info) this.chip(meta, "📓 подтвердить");
      if (s.flag) this.chip(meta, "🤝 поддержка");
      if (meta.children.length) body.appendChild(meta);

      row.appendChild(body);
      timeline.appendChild(row);
    }
    routeBox.appendChild(timeline);
    b.appendChild(routeBox);
  }

  legend(parent, color, text) {
    const s = this.el("span", "ph-leg");
    const i = this.el("i");
    i.style.background = color;
    s.append(i, this.el("span", "", text));
    parent.appendChild(s);
  }

  selectMapLoc(id) {
    this.mapSelected = this.mapSelected === id ? "" : id;
    this.drawPhone(false);
    const card = this.modals.phone.bodyEl.querySelector(`[data-loc="${id}"]`);
    card?.scrollIntoView({ block: "nearest" });
  }

  npcsAt(loc) {
    const out = [];
    for (const n of this.game.D.npcs?.npcs ?? []) {
      const where = this.game.npcWhere(String(n.id));
      if (String(where.loc ?? "") === String(loc)) out.push(n);
    }
    return out;
  }

  npcChip(parent, n) {
    const rel = Number(this.game.rel.get(String(n.id)) ?? 0);
    const gives = (n.promises ?? []).length > 0;
    const text = `${n.emoji ?? "👤"} ${n.name ?? "?"}${rel > 0 ? ` · 🤝${rel}` : ""}${gives ? " · 📝" : ""}`;
    const where = this.game.npcWhere(String(n.id));
    const place = where.loc ? "сейчас здесь" : "обычно: " + this.game.locationName(String(n.location ?? ""));
    return this.chip(parent, text, "person", `${n.profession ?? ""} · ${place}`);
  }

  buildMiniMap(L) {
    const NS = "http://www.w3.org/2000/svg";
    const W = (L.size ?? [3200, 2240])[0];
    const H = (L.size ?? [3200, 2240])[1];
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    svg.setAttribute("class", "ph-map");
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", "Мини-карта города");
    const rect = (x, y, w, h, cls) => {
      const r = document.createElementNS(NS, "rect");
      r.setAttribute("x", x); r.setAttribute("y", y);
      r.setAttribute("width", w); r.setAttribute("height", h);
      r.setAttribute("class", cls);
      svg.appendChild(r);
    };
    rect(0, 0, W, H, "map-base");
    const pk = L.park ?? [0, 0, 0, 0];
    rect(pk[0], pk[1], pk[2], pk[3], "map-green");
    for (const l of L.lawns ?? []) rect(l[0], l[1], l[2], l[3], "map-green");
    for (const p of L.paths ?? []) rect(p[0], p[1], p[2], p[3], "map-path");
    const pl = L.plaza ?? [0, 0, 0, 0];
    rect(pl[0], pl[1], pl[2], pl[3], "map-plaza");
    for (const r of L.roads ?? []) rect(r[0] - SIDEWALK, r[1] - SIDEWALK, r[2] + SIDEWALK * 2, r[3] + SIDEWALK * 2, "map-sidewalk");
    for (const r of L.roads ?? []) rect(r[0], r[1], r[2], r[3], "map-road");
    for (const h of L.houses ?? []) rect(h[0], h[1], h[2], h[3], "map-house");
    for (const b of L.buildings ?? []) rect(b.x, b.y, b.w, b.h, "map-building");

    const cityMeta = new Map((this.game.D.city?.buildings ?? []).map((b) => [String(b.id), b]));
    const markers = [];
    for (const b of L.buildings ?? []) {
      const meta = cityMeta.get(String(b.id)) ?? {};
      markers.push({ id: String(b.id), x: b.x + b.w / 2, y: b.y + b.h / 2, icon: meta.icon ?? "🏢", name: meta.name ?? String(b.id) });
    }
    const dd = L.district ?? [1664, 1504, 1536, 688];
    markers.push({ id: "district", x: dd[0] + dd[2] / 2, y: dd[1] + dd[3] / 2, icon: "🏠", name: "Жилой район" });
    markers.push({ id: "park", x: pk[0] + pk[2] / 2, y: pk[1] + pk[3] / 2, icon: "🌳", name: "Парк" });
    markers.push({ id: "plaza", x: pl[0] + pl[2] / 2, y: pl[1] + pl[3] / 2, icon: "⛲", name: "Площадь" });

    const current = String(this.game.currentLocation ?? "");
    for (const mk of markers) {
      const group = document.createElementNS(NS, "g");
      group.setAttribute("class", "map-marker" + (this.mapSelected === mk.id ? " sel" : "") + (current === mk.id ? " current" : ""));
      group.setAttribute("tabindex", "0");
      group.setAttribute("role", "button");
      group.setAttribute("aria-label", mk.name);
      const c = document.createElementNS(NS, "circle");
      c.setAttribute("cx", mk.x); c.setAttribute("cy", mk.y); c.setAttribute("r", 120);
      const t = document.createElementNS(NS, "text");
      t.setAttribute("x", mk.x); t.setAttribute("y", mk.y);
      t.setAttribute("text-anchor", "middle"); t.setAttribute("font-size", 140);
      t.textContent = mk.icon;
      const title = document.createElementNS(NS, "title");
      title.textContent = mk.name;
      group.append(c, t, title);
      const pick = () => this.selectMapLoc(mk.id);
      group.addEventListener("click", pick);
      group.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(); }
      });
      svg.appendChild(group);
    }

    const planStep = this.game.strategyNextStep?.();
    const target = planStep ? this.game.strategyStepTarget?.(planStep) : null;
    if (target && target.map === "city") {
      const group = document.createElementNS(NS, "g");
      group.setAttribute("class", "map-plan-target");
      const ring = document.createElementNS(NS, "circle");
      ring.setAttribute("cx", target.x); ring.setAttribute("cy", target.y); ring.setAttribute("r", 150);
      const dot = document.createElementNS(NS, "text");
      dot.setAttribute("x", target.x); dot.setAttribute("y", target.y);
      dot.setAttribute("text-anchor", "middle"); dot.setAttribute("font-size", 150);
      dot.textContent = "🎯";
      const title = document.createElementNS(NS, "title");
      title.textContent = "Цель плана: " + String(target.label ?? "");
      group.append(ring, dot, title);
      svg.appendChild(group);
    }

    if (this.world?.mode === "city" && ["city", "district"].includes(current)) {
      const px = Math.max(0, Math.min(W, this.world.player?.x ?? W / 2));
      const py = Math.max(0, Math.min(H, this.world.player?.y ?? H / 2));
      const ring = document.createElementNS(NS, "circle");
      ring.setAttribute("cx", px); ring.setAttribute("cy", py); ring.setAttribute("r", 120);
      ring.setAttribute("class", "map-player-ring");
      const dot = document.createElementNS(NS, "circle");
      dot.setAttribute("cx", px); dot.setAttribute("cy", py); dot.setAttribute("r", 46);
      dot.setAttribute("class", "map-player");
      const title = document.createElementNS(NS, "title");
      title.textContent = "Ты здесь";
      const group = document.createElementNS(NS, "g");
      group.append(ring, dot, title);
      svg.appendChild(group);
    }
    return svg;
  }

  phoneNotes() {
    const b = this.modals.phone.bodyEl;
    const g = this.game;
    g.noteUi("journal");
    const topics = g.notebookTopics();
    const counts = { all: 0, rumor: 0, confirmed: 0 };
    for (const t of topics) for (const it of t.items) { counts.all += 1; counts[it.state] = (counts[it.state] ?? 0) + 1; }

    const seg = this.el("div", "ph-seg");
    for (const [id, text] of [["all", `Все (${counts.all})`], ["rumor", `Слухи (${counts.rumor})`], ["confirmed", `Подтверждено (${counts.confirmed})`]]) {
      const btn = this.el("button", "ph-seg-btn" + (this.notesFilter === id ? " is-active" : ""), text);
      btn.type = "button";
      btn.setAttribute("aria-pressed", this.notesFilter === id ? "true" : "false");
      btn.addEventListener("click", () => { this.notesFilter = id; this.drawPhone(false); });
      seg.appendChild(btn);
    }
    b.appendChild(seg);

    const topicsBar = this.el("div", "ph-chips");
    this.chipButton(topicsBar, "Все темы", this.notesTopic === "all", () => { this.notesTopic = "all"; this.drawPhone(false); });
    for (const t of topics) {
      const n = t.items.filter((it) => this.notesFilter === "all" || it.state === this.notesFilter).length;
      this.chipButton(topicsBar, `${t.icon} ${t.name}${n ? ` · ${n}` : ""}`, this.notesTopic === t.id, () => { this.notesTopic = t.id; this.drawPhone(false); }, t.desc);
    }
    b.appendChild(topicsBar);

    const legend = this.el("div", "ph-legend");
    this.legend(legend, "#62b56a", "подтверждено");
    this.legend(legend, "#e0a23a", "слух — проверь");
    this.legend(legend, "#8a8aa0", "неизвестно");
    b.appendChild(legend);

    let shown = 0;
    for (const t of topics) {
      if (this.notesTopic !== "all" && this.notesTopic !== t.id) continue;
      const items = t.items.filter((it) => this.notesFilter === "all" || it.state === this.notesFilter);
      if (this.notesFilter !== "all" && items.length === 0) continue;
      shown += 1;
      const card = this.el("div", "ph-card");
      const head = this.el("div", "ph-card-head");
      head.appendChild(this.el("span", "ph-loc-icon", t.icon));
      head.appendChild(this.el("b", "", t.name));
      if (t.predicted) this.chip(head, "🔮 прогноз", "gold", "Подтверждено раньше решающего дня — тема станет важной.");
      if (g.isUnlocked("agenda_view")) this.chip(head, `📊 ${t.stage}`, this.supportCls(t.agenda), "Повестка: " + t.stage);
      head.appendChild(this.el("span", "ph-muted", `решающий день ${t.decisive}`));
      card.appendChild(head);
      if (t.desc) card.appendChild(this.el("div", "ph-desc", t.desc));
      if (g.isUnlocked("agenda_view")) this.meter(card, "Повестка", t.agenda, { text: `${Math.round(t.agenda)}%` });
      if (items.length === 0) {
        card.appendChild(this.el("div", "ph-muted", this.notesFilter === "all" ? "Пока пусто — нужно проверить." : "Нет записей с таким статусом."));
      }
      for (const it of items) {
        const note = this.el("div", `ph-note ${it.state}`);
        const top = this.el("div", "ph-note-top");
        this.chip(top, it.state === "confirmed" ? "✓ Подтверждено" : "? Слух", it.state === "confirmed" ? "ok" : "warn");
        top.appendChild(this.el("span", "ph-muted", `${it.sourceEmoji} ${it.sourceName} · ${it.sourceWord}${it.day ? ` · день ${it.day}` : ""}`));
        note.appendChild(top);
        note.appendChild(this.el("div", "ph-note-text", it.text));
        if (it.hint) {
          const hint = this.el("div", "ph-hint");
          hint.textContent = "🔮 " + it.hint;
          note.appendChild(hint);
        }
        card.appendChild(note);
      }
      b.appendChild(card);
    }
    if (shown === 0) {
      const empty = this.el("div", "ph-empty");
      empty.textContent = "Под этот фильтр ничего не подходит.";
      const reset = this.el("button", "ph-seg-btn", "Сбросить фильтры");
      reset.type = "button";
      reset.addEventListener("click", () => { this.notesFilter = "all"; this.notesTopic = "all"; this.drawPhone(false); });
      empty.appendChild(reset);
      b.appendChild(empty);
    }

    const met = g.talkedTo.map((id) => g.npcById(String(id))).filter((n) => n.id);
    if (met.length) {
      this.section(b, "🤝 Знакомые", "доверие растёт в разговорах");
      const row = this.el("div", "ph-chips");
      for (const n of met) {
        const rel = Number(g.rel.get(String(n.id)) ?? 0);
        const where = g.npcWhere(String(n.id));
        const place = where.loc ? (["city", "district"].includes(where.loc) ? "на улицах" : g.locationName(where.loc)) : "не на месте";
        this.chip(row, `${n.emoji ?? "👤"} ${n.name ?? "?"} · 🤝${rel}`, rel > 0 ? "ok" : "", `${n.profession ?? ""} · доверие ${rel} · ${place}`);
      }
      b.appendChild(row);
    }
  }

  availablePromises() {
    const out = [];
    for (const tid of this.game.unlockedPromises) {
      const t = this.game.templateById(String(tid));
      if (!t.title) continue;
      const dup = this.game.promises.some((p) => String(p.template ?? "") === String(tid)
        && ["promised", "progress", "completed"].includes(String(p.status ?? "")));
      if (dup) continue;
      out.push(t);
    }
    return out;
  }

  giversFor(tid) {
    const out = [];
    for (const n of this.game.D.npcs?.npcs ?? []) {
      if (!(n.promises ?? []).includes(tid)) continue;
      const dlg = this.game.dialogueById(String(n.dialogue ?? ""));
      const canGive = (dlg.options ?? []).some((o) => (o.unlock_promises ?? []).map(String).includes(String(tid))
        || String(o.creates_promise ?? "") === String(tid));
      if (!canGive) continue;
      const where = this.game.npcWhere(String(n.id));
      const loc = String(where.loc ?? "");
      const place = loc === "district" ? "Жилой район" : loc === "city" ? "Улицы центра" : this.game.locationName(loc);
      out.push({
        npc: n,
        available: !!where.loc,
        place: where.loc ? place : "обычно: " + this.game.locationName(String(n.location ?? "")),
      });
    }
    return out;
  }

  phonePromises() {
    const b = this.modals.phone.bodyEl;
    const g = this.game;
    const act = g.activePromises().slice().sort((a, c) => a.deadline - c.deadline);
    const avail = this.availablePromises();

    if (g.isUnlocked("budget")) this.chip(b, `💰 Бюджет: €${g.money}`, "", "Крупные траты — через совет");

    const seg = this.el("div", "ph-seg");
    for (const [id, text] of [["active", `Активные (${act.length})`], ["available", `Можно взять (${avail.length})`]]) {
      const btn = this.el("button", "ph-seg-btn" + (this.promisesView === id ? " is-active" : ""), text);
      btn.type = "button";
      btn.setAttribute("aria-pressed", this.promisesView === id ? "true" : "false");
      btn.addEventListener("click", () => { this.promisesView = id; this.drawPhone(false); });
      seg.appendChild(btn);
    }
    b.appendChild(seg);

    if (this.promisesView === "active") {
      if (act.length === 0) {
        b.appendChild(this.el("div", "ph-empty", "Активных обещаний нет. Дай обещание в разговоре — оно появится здесь с дедлайном и ценой."));
      }
      for (const p of act) {
        const meta = this.topicMeta(p.topic);
        const card = this.el("div", "ph-card");
        const head = this.el("div", "ph-card-head");
        head.appendChild(this.el("span", "ph-loc-icon", meta.icon));
        head.appendChild(this.el("b", "", p.title ?? "Обещание"));
        this.chip(head, `${meta.icon} ${meta.name}`, "", "Тема");
        const left = p.deadline - g.day;
        this.chip(head, `⏳ ${this.daysWord(left)}`, left <= 1 ? "bad" : left <= 3 ? "warn" : "");
        if (p.needs_kol) this.chip(head, "⚠ Кольцов", g.flags.kol_support ? "ok" : "warn", g.flags.kol_support ? "Поддержка есть" : "Нужна поддержка Кольцова");
        card.appendChild(head);

        const cost = g.promiseCost(p);
        const metaRow = this.el("div", "ph-chips");
        this.chip(metaRow, `💶 ${cost}€`);
        this.chip(metaRow, `⏱ ${p.ftime ?? 0} мин`);
        this.chip(metaRow, `👥 ${(p.audience ?? []).length} групп`, "", (p.audience ?? []).map((x) => this.groupMeta(String(x)).name).join(", "));
        card.appendChild(metaRow);

        const meters = this.el("div", "ph-meters");
        this.meter(meters, "Память", Number(p.memory ?? 50), { text: `${Math.round(Number(p.memory ?? 50))}%` });
        this.meter(meters, "Заметность", Number(p.visibility ?? 20), { text: `${Math.round(Number(p.visibility ?? 20))}%` });
        card.appendChild(meters);

        const reason = g.promiseBlockReason(p);
        if (reason) card.appendChild(this.el("div", "ph-block", "⛔ " + reason));
        const btn = this.button(card, `✅ Выполнить · €${cost} · ${p.ftime ?? 0} мин`, () => this.onFulfill(String(p.uid)), "ph-action");
        btn.disabled = !!reason;
        if (reason) btn.title = reason;
        b.appendChild(card);
      }

      const done = g.promises.filter((p) => p.status === "completed");
      const broken = g.promises.filter((p) => p.status === "broken");
      if (done.length || broken.length) {
        this.section(b, "Итоги", "");
        const row = this.el("div", "ph-chips");
        for (const p of done) this.chip(row, `✅ ${p.title}`, "ok");
        for (const p of broken) this.chip(row, `❌ ${p.title}`, "bad");
        b.appendChild(row);
      }
      return;
    }

    if (avail.length === 0) {
      b.appendChild(this.el("div", "ph-empty", "Новых обещаний нет — говори с людьми. Доступные варианты появляются после разговоров."));
      return;
    }
    for (const t of avail) {
      const meta = this.topicMeta(t.topic);
      const card = this.el("div", "ph-card");
      const head = this.el("div", "ph-card-head");
      head.appendChild(this.el("span", "ph-loc-icon", meta.icon));
      head.appendChild(this.el("b", "", t.title ?? "Обещание"));
      this.chip(head, `${meta.icon} ${meta.name}`, "", "Тема");
      if (t.needs_kol) this.chip(head, "⚠ Кольцов", "warn", "Понадобится поддержка Кольцова");
      card.appendChild(head);
      const info = this.el("div", "ph-chips");
      this.chip(info, `💶 ${t.cost ?? 0}€`);
      this.chip(info, `⏱ ${t.time_cost ?? 0} мин`);
      this.chip(info, `⏳ до дня ${t.deadline ?? 7}`);
      card.appendChild(info);
      if (t.desc) card.appendChild(this.el("div", "ph-desc", t.desc));
      const givers = this.giversFor(String(t.id));
      if (givers.length) {
        const row = this.el("div", "ph-chips");
        for (const x of givers) {
          this.chip(row, `${x.npc.emoji ?? "👤"} ${x.npc.name ?? "?"} · ${x.place}`, x.available ? "ok" : "", `${x.npc.profession ?? ""} · ${x.place}`);
        }
        card.appendChild(row);
      }
      const giver = this.promiseGiver(String(t.id));
      const near = giver ? this.nearNpc(giver.npc.id) : false;
      const take = this.button(card, near ? "📝 Дать обещание" : "📍 Где дать обещание", () => this.onTakePromise(String(t.id)), "ph-action");
      if (!near) take.title = "Телефон покажет, куда подойти";
      b.appendChild(card);
    }
  }

  onFulfill(uid) {
    this.toast(this.game.fulfillPromise(uid));
    this.drainUnlocksToasts();
    const closePhone = this.game.justSlept || this.game.gameOver;
    if (closePhone) this.modals.phone.dim.style.display = "none";
    this.world._afterAction("");
    if (!closePhone) this.drawPhone(false);
  }

  phoneSummary() {
    const b = this.modals.phone.bodyEl;
    const g = this.game;
    const avg = this.avgSupport();
    const act = g.activePromises();
    const done = g.promises.filter((p) => p.status === "completed").length;
    const pred = g.predictedTopics();

    const stats = this.el("div", "ph-stats");
    const stat = (k, v) => {
      const c = this.el("div", "ph-stat");
      c.appendChild(this.el("div", "k", k));
      c.appendChild(this.el("div", "v", v));
      stats.appendChild(c);
    };
    stat("Средняя поддержка", `${avg}%`);
    stat("Обещания", `${act.length} акт. · ${done} ✅`);
    stat("До выборов", `${Math.max(0, 7 - g.day)} дн.`);
    b.appendChild(stats);

    this.section(b, "🗳 Прогноз выборов", "если бы сегодня");
    this.forecastCard(b, g.campaignForecast());

    this.section(b, "📨 Агитация", `${g.leaflets} листовок`);
    const leaf = this.el("div", "ph-card");
    const leafHead = this.el("div", "ph-card-head");
    leafHead.appendChild(this.el("span", "ph-loc-icon", "📨"));
    leafHead.appendChild(this.el("b", "", "Листовки"));
    this.chip(leafHead, `📄 ${g.leaflets}`, g.leaflets >= 10 ? "ok" : "warn", "Листовок у тебя");
    leaf.appendChild(leafHead);
    leaf.appendChild(this.el("div", "ph-desc", "Общие листовки напоминают обо всех твоих обещаниях. В руки — 10, в ящик — 20."));
    const leafBtn = this.button(leaf, "📊 Как влияют листовки", () => {
      this.modals.phone.dim.style.display = "none";
      this.showLeaflets("preview", "hand");
    }, "ph-seg-btn ph-wide");
    if (g.leaflets < 10) leafBtn.title = "Для раздачи нужно хотя бы 10 листовок";
    b.appendChild(leaf);

    this.section(b, "👥 Поддержка групп", `средняя ${avg}%`);
    const support = [...g.support.entries()]
      .map(([k, v]) => ({ ...this.groupMeta(k), value: v }))
      .sort((a, c) => c.value - a.value);
    for (const r of support) this.meter(b, r.name, r.value, { icon: r.icon });

    this.section(b, "📊 Повестка", g.isUnlocked("agenda_view") ? "о чём гудит город" : "закрыто");
    if (g.isUnlocked("agenda_view")) {
      const topics = [...g.agenda.entries()]
        .map(([tid, v]) => ({ ...this.topicMeta(tid), value: v, stage: g.agendaWord(v), stageShort: g.agendaStage(v), predicted: pred.includes(String(tid)) }))
        .sort((a, c) => c.value - a.value);
      for (const t of topics) {
        const row = this.el("div", "ph-topicrow");
        this.meter(row, `${t.icon} ${t.name}`, t.value, { text: `${Math.round(t.value)}%` });
        this.chip(row, t.stageShort, this.supportCls(t.value), `Повестка: ${t.stage} · решающий день ${t.decisive}`);
        if (t.predicted) this.chip(row, "🔮", "gold", "Ты заранее разгадал тему");
        b.appendChild(row);
      }
    } else {
      b.appendChild(this.el("div", "ph-empty", "Обзор повестки откроется позже (день 4). Пока собирай слухи и подтверждай их в блокноте."));
    }

    this.section(b, "🔮 Прогноз", "");
    if (pred.length) {
      const row = this.el("div", "ph-chips");
      for (const tid of pred) {
        const m = this.topicMeta(tid);
        this.chip(row, `${m.icon} ${m.name} · день ${m.decisive}`, "gold", "Тема станет важной — успей раньше");
      }
      b.appendChild(row);
    } else {
      b.appendChild(this.el("div", "ph-muted", "Подтверждённых прогнозов пока нет. Слух становится прогнозом после подтверждения вторым источником."));
    }

    this.section(b, "⏳ Ближайшие дедлайны", "");
    if (act.length) {
      const sorted = act.slice().sort((a, c) => a.deadline - c.deadline);
      for (const p of sorted) {
        const m = this.topicMeta(p.topic);
        const row = this.el("div", "ph-deadline");
        row.appendChild(this.el("span", "ph-deadline-name", `${m.icon} ${p.title}`));
        const left = p.deadline - g.day;
        this.chip(row, this.daysWord(left), left <= 1 ? "bad" : left <= 3 ? "warn" : "");
        b.appendChild(row);
      }
      const more = this.el("button", "ph-seg-btn ph-wide", "📝 Открыть обещания");
      more.type = "button";
      more.addEventListener("click", () => this.onPhoneTab("promises"));
      b.appendChild(more);
    } else {
      b.appendChild(this.el("div", "ph-muted", "Нет активных обещаний."));
    }

    const met = g.talkedTo.map((id) => g.npcById(String(id))).filter((n) => n.id);
    if (met.length) {
      this.section(b, "🤝 Люди", "доверие");
      const row = this.el("div", "ph-chips");
      for (const n of met) {
        const rel = Number(g.rel.get(String(n.id)) ?? 0);
        this.chip(row, `${n.emoji ?? "👤"} ${n.name ?? "?"} · 🤝${rel}`, rel > 0 ? "ok" : "", `${n.profession ?? ""} · доверие ${rel}`);
      }
      b.appendChild(row);
    }
  }

  phonePaper() {
    const b = this.modals.phone.bodyEl;
    const p = this.game.todayPaper();
    if (!p.headline && !p.body) {
      b.appendChild(this.el("div", "ph-empty", "Сегодня выпуска нет. Загляни завтра."));
      return;
    }
    const card = this.el("div", "ph-card");
    const head = this.el("div", "ph-card-head");
    head.appendChild(this.el("span", "ph-loc-icon", "📰"));
    head.appendChild(this.el("b", "", "Городской вестник"));
    this.chip(head, `день ${p.day ?? this.game.day}`, "");
    if (!this.game.paperUnread()) this.chip(head, "✓ прочитано", "ok");
    card.appendChild(head);
    card.appendChild(this.el("div", "ph-paper-h", p.headline ?? ""));
    for (const para of String(p.body ?? "").split("\n")) {
      if (para.trim()) card.appendChild(this.el("p", "ph-paper-p", para));
    }
    b.appendChild(card);
    this.game.markPaperRead();
  }

  openPaper(text) {
    this.phoneTab = "paper";
    this.drawPhone(true);
    this.modals.phone.dim.style.display = "";
    this.toast(text.split("\n")[0]);
  }

  // ---------- листовки ----------

  buildLeaflets() {
    this.modal("leaflets", 760, (m) => {
      m.title = this.label(m.box, "", 24);
      m.bodyEl = this.body(m, 17);
      m.bodyEl.classList.add("ph-body");
      const foot = this.el("div", "ph-foot");
      this.button(foot, "Понятно", () => { m.dim.style.display = "none"; });
      m.box.appendChild(foot);
    });
  }

  showLeaflets(kind = "preview", mode = "hand", opts = {}) {
    this.leafletKind = kind;
    this.leafletMode = mode === "mass" ? "mass" : "hand";
    this.leafletTarget = { ...(opts ?? {}) };
    if (kind === "print") this.sfx.play("print");
    this.drawLeaflets();
    this.modals.leaflets.dim.style.display = "";
  }

  drawLeaflets() {
    const m = this.modals.leaflets;
    const g = this.game;
    const b = m.bodyEl;
    b.innerHTML = "";
    const result = this.leafletKind === "result" ? g.lastDistribution : null;
    const mode = String(result?.mode?.id ?? this.leafletMode);
    const data = result ?? g.leafletPreview(mode);
    const info = g.leafletModeInfo(mode);
    const targets = data.targets ?? [];
    m.title.textContent = result
      ? "📨 Итог агитации"
      : this.leafletKind === "print" ? "🖨 Листовки напечатаны" : "📨 Листовки";
    b.scrollTop = 0;

    const top = this.el("div", "ph-chips");
    this.chip(top, `📄 ${g.leaflets}`, "", "Листовок у тебя");
    this.chip(top, `📍 ${g.locationName(g.currentLocation)}`, "");
    if (this.leafletKind === "print") this.chip(top, "+100 листовок", "ok");
    if (result) {
      this.chip(top, `−${info.amount} листовок`, "gold");
      this.chip(top, `${info.icon} ${info.title}`, "gold");
    }
    b.appendChild(top);
    if (result?.message) b.appendChild(this.el("div", "ph-desc", result.message.split("\n")[0]));

    const topics = new Map();
    for (const t of targets) {
      const meta = this.topicMeta(t.topic);
      if (!topics.has(meta.id)) topics.set(meta.id, { ...meta, count: 0 });
      topics.get(meta.id).count += 1;
    }
    this.section(b, "🎯 О чём листовки", targets.length ? `${targets.length} обещаний` : "пока нечего раздавать");
    if (!targets.length) {
      b.appendChild(this.el("div", "ph-empty", "Сначала дай обещание — листовки должны о чём-то напоминать."));
    } else {
      const card = this.el("div", "ph-card");
      card.appendChild(this.el("div", "ph-desc", "Листовки общие: они напоминают сразу обо всех твоих обещаниях."));
      const row = this.el("div", "ph-chips");
      for (const t of topics.values()) {
        this.chip(row, `${t.icon} ${t.name}${t.count > 1 ? ` · ${t.count}` : ""}`, "gold", "Тема листовок");
      }
      card.appendChild(row);
      b.appendChild(card);
    }

    this.section(b, "📨 Как раздавать", result ? "" : "за один раз");
    const modes = this.el("div", "ph-leaf-modes");
    for (const id of ["hand", "mass"]) {
      const mi = g.leafletModeInfo(id);
      const active = id === mode;
      const lockedHere = this.leafletKind === "confirm" && !active;
      const card = this.el("div", `ph-card ph-leaf-mode${active ? " current" : ""}${lockedHere ? " is-disabled" : ""}`);
      const head = this.el("div", "ph-card-head");
      head.appendChild(this.el("span", "ph-loc-icon", mi.icon));
      head.appendChild(this.el("b", "", mi.title));
      if (active) this.chip(head, "выбран", "gold");
      card.appendChild(head);
      const meta = this.el("div", "ph-chips");
      this.chip(meta, `⏱ ${mi.time} мин`);
      this.chip(meta, `📄 ${mi.amount} листовок`);
      card.appendChild(meta);
      const stats = this.el("div", "ph-chips");
      this.chip(stats, `🧠 +${this.num(mi.memory)}…${this.num(mi.memoryHome)}%`, "", "Память: обычная…своя территория");
      this.chip(stats, `👁 +${this.num(mi.visibility)}…${this.num(mi.visibilityHome)}%`, "", "Заметность: обычная…своя территория");
      this.chip(stats, `⭐ +${this.num(mi.support)}…${this.num(mi.supportHome)}%`, "", "Поддержка групп: обычная…своя территория");
      card.appendChild(stats);
      card.appendChild(this.el("div", "ph-desc", id === "hand"
        ? `${mi.amount} листовок в одни руки. Этому человеку — раз в день; зато эффект сильнее.`
        : `${mi.amount} листовок в один ящик. Каждый ящик — раз в день; обходи несколько адресов.`));
      if (this.leafletKind !== "result" && this.leafletKind !== "confirm") {
        card.addEventListener("click", () => {
          this.leafletMode = id;
          this.drawLeaflets();
        });
      }
      modes.appendChild(card);
    }
    b.appendChild(modes);

    this.section(b, result ? "✅ Что изменилось" : "📊 Что получат обещания", `${info.icon} ${info.title}`);
    if (!targets.length) {
      b.appendChild(this.el("div", "ph-empty", "Нет активных или выполненных обещаний."));
    }
    for (const t of targets) {
      const meta = this.topicMeta(t.topic);
      const active = t.status === "promised" || t.status === "progress";
      const card = this.el("div", "ph-card ph-leaf-target");
      const head = this.el("div", "ph-card-head");
      head.appendChild(this.el("span", "ph-loc-icon", meta.icon));
      head.appendChild(this.el("b", "", t.title));
      this.chip(head, `${meta.icon} ${meta.name}`, "", "Тема");
      this.chip(head, active ? "⏳ активно" : "✅ выполнено", active ? "gold" : "ok");
      if (t.home) this.chip(head, "🏠 своя тема", "gold", "Здесь эффект сильнее");
      card.appendChild(head);
      const meters = this.el("div", "ph-meters");
      this.meter(meters, "Память", t.memoryAfter, {
        icon: "🧠", text: `${this.num(t.memory)}→${this.num(t.memoryAfter)}%`,
      });
      if (active) {
        this.meter(meters, "Заметность", t.visibilityAfter, {
          icon: "👁", text: `${this.num(t.visibility)}→${this.num(t.visibilityAfter)}%`,
        });
      }
      card.appendChild(meters);
      if (active) {
        const groups = (t.audience ?? [])
          .map((gid) => this.groupMeta(String(gid)))
          .filter((gm) => g.support.has(gm.key));
        const row = this.el("div", "ph-chips");
        if (groups.length && t.supportGain > 0) {
          this.chip(row, `⭐ +${this.num(t.supportGain)}%`, "gold", "Прирост поддержки каждой группы");
          for (const gm of groups) this.chip(row, `${gm.icon} ${gm.name}`, "", gm.name);
        } else {
          this.chip(row, "⭐ поддержка не меняется", "warn");
        }
        card.appendChild(row);
      } else {
        card.appendChild(this.el("div", "ph-muted", "Выполненное обещание: листовки только освежают память. Заметность и поддержка не растут."));
      }
      b.appendChild(card);
    }

    if (this.leafletKind === "confirm") {
      const targetId = mode === "hand" ? String(this.leafletTarget?.npcId ?? "") : String(this.leafletTarget?.boxId ?? "");
      const used = !!targetId && (mode === "hand" ? !g.canHandTo(targetId) : !g.canUseBox(targetId));
      const lack = g.leaflets < info.amount
        ? `Нужно ${info.amount} листовок — сначала напечатай в офисе.`
        : g.minutesLeft() < info.time ? `Не хватает времени: нужно ${info.time} мин.` : "";
      if (used) b.appendChild(this.el("div", "ph-block", mode === "hand"
        ? "⛔ Этому человеку ты уже вручал листовки сегодня. Приходи завтра."
        : "⛔ В этот ящик ты уже кидал листовки сегодня. Найди другой."));
      else if (lack) b.appendChild(this.el("div", "ph-block", "⛔ " + lack));
      const btn = this.button(b, `${info.icon} ${info.title} · −${info.amount} листовок · ${info.time} мин`, () => this.onConfirmLeaflets(), "ph-seg-btn is-active ph-wide");
      btn.disabled = !!lack || used || targets.length === 0;
    } else if (this.leafletKind === "result") {
      b.appendChild(this.el("div", "ph-muted", "Изменения уже применены."));
    } else {
      b.appendChild(this.el("div", "ph-muted", this.leafletKind === "print"
        ? "Листовки напечатаны. Выбери способ раздачи — эффект показан выше."
        : "Это прогноз. Выбери способ раздачи, чтобы увидеть точные изменения."));
    }
  }

  onConfirmLeaflets() {
    const g = this.game;
    const mode = this.leafletMode;
    const msg = g.distribute(mode, {
      npcId: this.leafletTarget?.npcId ?? "",
      boxId: this.leafletTarget?.boxId ?? "",
    });
    const dist = g.lastDistribution;
    this.drainUnlocksToasts();
    if (!dist) {
      this.toast(msg);
      this.drawLeaflets();
      return;
    }
    const slept = g.justSlept || g.gameOver;
    this.world._afterAction("");
    if (slept) {
      this.modals.leaflets.dim.style.display = "none";
      return;
    }
    this.leafletKind = "result";
    this.leafletMode = mode;
    this.sfx.play("paper");
    this.drawLeaflets();
  }

  // ---------- ночь / выборы / меню ----------

  buildSleep() {
    this.modal("sleep", 560, (m) => {
      m.title = this.label(m.box, "🛏 Лечь спать?", 24);
      m.bodyEl = this.body(m, 17);
      m.bodyEl.classList.add("ph-body");
      const foot = this.el("div", "ph-foot ph-sleep-foot");
      this.button(foot, "Ещё поработать", () => { m.dim.style.display = "none"; }, "ph-seg-btn");
      this.button(foot, "🛏 Лечь спать", () => {
        m.dim.style.display = "none";
        this.world._afterAction(this.game.endDay());
      }, "ph-seg-btn is-active");
      m.box.appendChild(foot);
    });
  }

  askSleep() {
    if (this.game.gameOver) return;
    const m = this.modals.sleep;
    const g = this.game;
    const b = m.bodyEl;
    b.innerHTML = "";

    const left = Math.max(0, g.minutesLeft());
    const hours = Math.floor(left / 60);
    const mins = left % 60;
    const chips = this.el("div", "ph-chips");
    this.chip(chips, `📅 день ${g.day}/7`);
    this.chip(chips, `🕗 ${g.timeStr()}`);
    this.chip(chips, left > 0 ? `осталось ${hours} ч ${mins} мин` : "день уже закончился", left > 0 ? "warn" : "");
    b.appendChild(chips);

    b.appendChild(this.el("div", "ph-desc", g.day >= 7
      ? "После этой ночи — выборы. День закончится, и город подведёт итог твоей недели."
      : "День закончится, время перейдёт на утро. Всё, что не успел, останется на завтра или сорвётся."));

    const urgent = g.activePromises().filter((p) => Number(p.deadline) <= g.day + 1);
    if (urgent.length) {
      this.section(b, "⚠ Успеть до дедлайна", `${urgent.length}`);
      const card = this.el("div", "ph-card ph-sleep-warn");
      for (const p of urgent) {
        const row = this.el("div", "ph-sleep-row");
        row.appendChild(this.el("span", "", "⏳"));
        row.appendChild(this.el("span", "", `«${p.title}» — до дня ${p.deadline}`));
        card.appendChild(row);
      }
      b.appendChild(card);
    }
    if (g.paperUnread()) {
      b.appendChild(this.el("div", "ph-sleep-note", "📰 Газета ещё не прочитана — там подсказка о завтрашней повестке."));
    }
    if (g.leaflets > 0) {
      b.appendChild(this.el("div", "ph-sleep-note", `📄 У тебя осталось ${g.leaflets} листовок.`));
    }
    const plan = g.selectedStrategy();
    const next = plan.id ? g.strategyNextStep(plan) : null;
    if (next) {
      b.appendChild(this.el("div", "ph-sleep-note", `🧭 Следующий шаг плана: ${next.title ?? ""} (${this.dayRangeText(next.day)}).`));
    }
    m.dim.style.display = "";
  }

  buildNight() {
    this.modal("night", 660, (m) => {
      m.title = this.label(m.box, "", 24);
      m.bodyEl = this.body(m, 17);
      m.bodyEl.classList.add("ph-body");
      this.button(m.box, "☀ Проснуться в офисе", () => {
        m.dim.style.display = "none";
        this.world.wakeHome();
        this.maybeShowDilemma();
      });
    });
  }

  showNight(_summary) {
    const m = this.modals.night;
    this.sfx.play("day");
    m.title.textContent = this.game.day > 1 ? `ДЕНЬ ${Math.min(this.game.day - 1, 7)} ЗАКОНЧЕН` : "НОЧЬ";
    const b = m.bodyEl;
    b.innerHTML = "";
    const day = Math.min(this.game.day - 1, 7);
    const learned = this.game.infosOfDay(day);
    const made = this.game.promisesOfDay(day);
    const tom = this.game.eventsOfDay(this.game.day);
    const notes = this.game.morningNotes.slice();
    this.game.morningNotes = [];

    const chips = this.el("div", "ph-chips");
    this.chip(chips, `📚 узнано: ${learned.length}`, learned.length ? "ok" : "");
    this.chip(chips, `📝 обещаний: ${made.length}`, made.length ? "gold" : "");
    this.chip(chips, `📅 событий: ${tom.length}`, tom.length ? "warn" : "");
    const fc = this.game.campaignForecast();
    this.chip(chips, `🗳 кампания ${fc.progress}%`, fc.tone === "good" ? "ok" : fc.tone === "bad" ? "bad" : "warn", fc.title);
    b.appendChild(chips);

    const fb = this.game.lastDayFeedback;
    if (fb && Number(fb.day) === Number(day)) this.renderDayFeedback(b, fb);

    if (learned.length) {
      this.section(b, "📚 Что ты узнал", "");
      for (const iid of learned) {
        const inf = this.game.infoById(iid);
        if (!inf.text) continue;
        const t = this.topicMeta(inf.topic);
        const n = this.game.npcById(String(this.game.infoSource[iid] ?? ""));
        const card = this.el("div", "ph-card");
        const head = this.el("div", "ph-card-head");
        head.appendChild(this.el("span", "ph-loc-icon", t.icon));
        this.chip(head, t.name, "", "Тема");
        if (n.name) this.chip(head, `👤 ${n.name}`, "");
        card.appendChild(head);
        card.appendChild(this.el("div", "ph-note-text", inf.text));
        b.appendChild(card);
      }
    }

    if (made.length) {
      this.section(b, "📝 Что ты обещал", "");
      for (const p of made) {
        const t = this.topicMeta(p.topic);
        const card = this.el("div", "ph-card");
        const head = this.el("div", "ph-card-head");
        head.appendChild(this.el("span", "ph-loc-icon", t.icon));
        head.appendChild(this.el("b", "", p.title ?? "Обещание"));
        this.chip(head, `⏳ до дня ${p.deadline}`, "");
        this.chip(head, `💶 ${p.cost ?? 0}€`, "");
        card.appendChild(head);
        b.appendChild(card);
      }
    }

    if (tom.length) {
      this.section(b, "📅 Что будет завтра", "");
      for (const e of tom) {
        const t = this.topicMeta(e.topic);
        const card = this.el("div", "ph-card");
        const head = this.el("div", "ph-card-head");
        head.appendChild(this.el("span", "ph-loc-icon", t.icon));
        head.appendChild(this.el("b", "", e.title ?? "Событие"));
        this.chip(head, `${t.icon} ${t.name}`, "", "Тема");
        card.appendChild(head);
        if (e.desc) card.appendChild(this.el("div", "ph-desc", e.desc));
        b.appendChild(card);
      }
    }

    const plan = this.game.selectedStrategy();
    if (plan.id) {
      const steps = this.game.strategySteps(plan);
      const done = steps.filter((s) => s.done).length;
      const next = this.game.strategyNextStep(plan);
      this.section(b, "🧭 План", `${done} из ${steps.length}`);
      const card = this.el("div", "ph-card");
      const head = this.el("div", "ph-card-head");
      head.appendChild(this.el("span", "ph-loc-icon", plan.icon ?? "🧭"));
      head.appendChild(this.el("b", "", plan.title ?? "План"));
      this.chip(head, `${done}/${steps.length}`, done === steps.length ? "ok" : "gold");
      if (next?.late) this.chip(head, "⚠ позже плана", "warn");
      card.appendChild(head);
      if (next) {
        card.appendChild(this.el("div", "ph-desc", `Следующий шаг: ${next.title ?? ""} (${this.dayRangeText(next.day)}).`));
        card.appendChild(this.el("div", "ph-muted", this.game.strategyHudHint(next)));
      } else {
        card.appendChild(this.el("div", "ph-desc", "План выполнен — проверь дедлайны и иди на выборы."));
      }
      b.appendChild(card);
    }

    this.section(b, "🗳 Прогноз выборов", "если бы сегодня");
    this.forecastCard(b, this.game.campaignForecast());

    if (notes.length) {
      this.section(b, "🔓 Новое", "");
      for (const note of notes) {
        const card = this.el("div", "ph-card");
        card.appendChild(this.el("div", "ph-note-text", note));
        b.appendChild(card);
      }
    }

    if (!learned.length && !made.length && !tom.length && !notes.length) {
      b.appendChild(this.el("div", "ph-empty", "Спокойная ночь. Ничего не произошло."));
    }
    const hint = this.el("div", "ph-muted");
    hint.textContent = "Люди запоминают обещания. Проверь дедлайны в телефоне.";
    b.appendChild(hint);
    m.dim.style.display = "";
  }

  buildDilemma() {
    this.modal("dilemma", 640, (m) => {
      m.title = this.label(m.box, "", 24);
      m.bodyEl = this.body(m, 17);
      m.bodyEl.classList.add("ph-body");
    });
  }

  maybeShowDilemma() {
    const d = this.game.pendingDilemma;
    if (!d) return false;
    this.showDilemma(d);
    return true;
  }

  dilemmaEffects(opt) {
    const row = this.el("div", "ph-chips");
    const money = Number(opt.money ?? 0);
    if (money !== 0) this.chip(row, `${money > 0 ? "+" : ""}${money}€`, money < 0 ? "bad" : "ok", "Деньги");
    for (const [gid, delta] of Object.entries(opt.support ?? {})) {
      const n = Number(delta);
      if (!n) continue;
      const gm = this.groupMeta(String(gid));
      this.chip(row, `${gm.icon} ${gm.name} ${n > 0 ? "+" : ""}${n}%`, n > 0 ? "ok" : "bad");
    }
    for (const [tid, delta] of Object.entries(opt.agenda ?? {})) {
      const n = Number(delta);
      if (!n) continue;
      const t = this.topicMeta(String(tid));
      this.chip(row, `${t.icon} ${t.name} ${n > 0 ? "+" : ""}${n}`, n > 0 ? "gold" : "warn", "Повестка");
    }
    if (opt.creates_promise) {
      const t = this.game.templateById(String(opt.creates_promise));
      if (t.title) {
        const cost = Number(t.cost ?? 0);
        const after = this.game.money + money;
        const enough = after >= cost;
        this.chip(
          row,
          `📝 ${t.title} · ${cost}€ · до дня ${t.deadline ?? 7}`,
          enough ? "gold" : "bad",
          enough ? "Появится новое обещание с дедлайном" : `Не хватит ${cost - after}€ — обещание может сорваться`,
        );
      }
    }
    return row;
  }

  showDilemma(d) {
    const m = this.modals.dilemma;
    m.title.textContent = `⚖ ${String(d.title ?? "Решение дня")}`;
    const b = m.bodyEl;
    b.innerHTML = "";
    const t = this.topicMeta(String(d.topic ?? ""));
    const top = this.el("div", "ph-chips");
    this.chip(top, `📅 день ${this.game.day}/7`, "gold");
    this.chip(top, `${t.icon} ${t.name}`, "");
    this.chip(top, `€${this.game.money}`, "", "Деньги");
    b.appendChild(top);
    b.appendChild(this.el("div", "ph-desc", String(d.desc ?? "")));
    this.section(b, "Что выберешь?", "решение повлияет на поддержку групп");
    for (const opt of d.options ?? []) {
      const can = this.game.dilemmaAvailable(opt);
      const card = this.el("button", "ph-card ph-dilemma-opt");
      card.type = "button";
      card.disabled = !can;
      card.appendChild(this.el("div", "ph-dilemma-title", String(opt.text ?? "Вариант")));
      card.appendChild(this.dilemmaEffects(opt));
      if (!can) card.appendChild(this.el("div", "ph-block", `⛔ Не хватает денег: нужно ${Math.abs(Number(opt.money ?? 0))}€`));
      card.addEventListener("click", () => {
        const msg = this.game.resolveDilemma(String(opt.id));
        if (!this.game.pendingDilemma && this.game.lastDilemma?.option === String(opt.text ?? "")) {
          this.showDilemmaResult();
        } else {
          this.toast(msg);
        }
      });
      b.appendChild(card);
    }
    m.dim.style.display = "";
  }

  showDilemmaResult() {
    const m = this.modals.dilemma;
    const r = this.game.lastDilemma;
    if (!r) {
      m.dim.style.display = "none";
      return;
    }
    m.title.textContent = "⚖ Решение принято";
    const b = m.bodyEl;
    b.innerHTML = "";
    b.appendChild(this.el("div", "ph-desc", String(r.result ?? "")));
    const row = this.el("div", "ph-chips");
    for (const c of r.changes ?? []) this.chip(row, c, String(c).includes("-") ? "bad" : "ok");
    b.appendChild(row);
    b.appendChild(this.el("div", "ph-muted", "Поддержка групп и повестка уже изменились. Это повлияет на выборы."));
    this.button(b, "Продолжить день", () => { m.dim.style.display = "none"; }, "ph-seg-btn is-active ph-wide");
    m.dim.style.display = "";
  }

  renderDayFeedback(parent, fb) {
    const tone = fb.verdict?.tone ?? "warn";
    const box = this.el("div", `ph-day-feedback ${tone}`);
    const head = this.el("div", "ph-day-head");
    head.appendChild(this.el("span", "ph-day-emoji", fb.verdict?.icon ?? "🌤"));
    const title = this.el("div", "ph-day-title");
    title.appendChild(this.el("b", "", fb.verdict?.title ?? "Итоги дня"));
    title.appendChild(this.el("div", "ph-muted", `День ${fb.day}: что получилось, а что нет`));
    head.appendChild(title);
    box.appendChild(head);

    const stats = this.el("div", "ph-chips");
    const st = fb.stats ?? {};
    this.chip(stats, `✅ выполнено: ${st.completed ?? 0}`, st.completed ? "ok" : "");
    this.chip(stats, `📓 узнано: ${st.learned ?? 0}`, st.learned ? "ok" : "");
    this.chip(stats, `📝 новых обещаний: ${st.made ?? 0}`, "");
    if (st.printed) this.chip(stats, `🖨 напечатано: ${st.printed}`, "ok");
    if (st.gave) this.chip(stats, `📨 роздано: ${st.gave}`, "ok");
    if (st.supportDelta) {
      this.chip(stats, `⭐ поддержка: ${st.supportDelta > 0 ? "+" : ""}${st.supportDelta}%`,
        st.supportDelta > 0 ? "ok" : "warn");
    }
    box.appendChild(stats);

    const grid = this.el("div", "ph-feedback");
    const col = (heading, items, cls, empty) => {
      const c = this.el("div", `ph-fb-col ${cls}`);
      c.appendChild(this.el("div", "ph-fb-title", heading));
      if (!items.length) c.appendChild(this.el("div", "ph-muted", empty));
      for (const it of items) {
        const row = this.el("div", "ph-fb-item");
        row.appendChild(this.el("span", "ph-fb-icon", it.icon ?? "•"));
        const txt = this.el("div", "ph-fb-text");
        txt.appendChild(this.el("b", "", it.title ?? ""));
        if (it.detail) txt.appendChild(this.el("div", "ph-muted", it.detail));
        row.appendChild(txt);
        c.appendChild(row);
      }
      grid.appendChild(c);
    };
    col("✅ Получилось", fb.good ?? [], "good", "Без заметных успехов.");
    col("⚠ Не получилось", fb.bad ?? [], "bad", "Провалов нет.");
    box.appendChild(grid);
    parent.appendChild(box);
  }

  buildElection() {
    this.modal("election", 680, (m) => {
      this.label(m.box, "🗳 Выборы", 24);
      m.bodyEl = this.body(m, 17);
      m.bodyEl.classList.add("ph-body");
      this.button(m.box, "🔄 Начать заново", () => {
        m.dim.style.display = "none";
        this.game.resetRun();
        this.world.gotoMap("city", { x: 460, y: 930 });
      });
    });
  }

  showElection() {
    const m = this.modals.election;
    const e = this.game.election ?? {};
    if (!e || !Object.keys(e).length) {
      m.bodyEl.textContent = "Выборы ещё не прошли.";
      m.dim.style.display = "";
      return;
    }
    this.sfx.play(e.win ? "win" : "lose");
    const b = m.bodyEl;
    b.innerHTML = "";

    const hero = this.el("div", "ph-card" + (e.win ? " current" : ""));
    hero.appendChild(this.el("div", "ph-paper-h", e.win ? "🎉 ПОБЕДА!" : "💔 ПОРАЖЕНИЕ"));
    hero.appendChild(this.el("div", "ph-muted", e.win
      ? "Ты переизбран. Тебя помнят по делам, а не по словам."
      : "Городу нужны были дела."));
    const stats = this.el("div", "ph-stats");
    const stat = (k, v, cls = "") => {
      const c = this.el("div", "ph-stat");
      c.appendChild(this.el("div", "k", k));
      c.appendChild(this.el("div", `v ${cls}`.trim(), v));
      stats.appendChild(c);
    };
    stat("Обещаний", this.game.promises.length);
    stat("Выполнено", e.completed ?? 0, "ph-good");
    stat("Провалено", e.broken ?? 0, (e.broken ?? 0) > 0 ? "ph-bad" : "");
    hero.appendChild(stats);
    b.appendChild(hero);

    const res = e.resolved ?? [];
    this.section(b, "✅ Решённые проблемы", `${res.length}`);
    if (res.length) {
      const row = this.el("div", "ph-chips");
      for (const tid of res) {
        const t = this.topicMeta(tid);
        this.chip(row, `${t.icon} ${t.name}`, "ok");
      }
      b.appendChild(row);
    } else {
      b.appendChild(this.el("div", "ph-muted", "Решённых проблем нет."));
    }

    const missed = [];
    for (const t of this.game.D.topics?.topics ?? []) {
      const tid = String(t.id);
      if (!res.includes(tid) && ((this.game.agenda.get(tid) ?? 0) >= 50 || this.game.hasBrokenTopic(tid))) missed.push(tid);
    }
    this.section(b, "❌ Упущенные проблемы", `${missed.length}`);
    if (missed.length) {
      const row = this.el("div", "ph-chips");
      for (const tid of missed) {
        const t = this.topicMeta(tid);
        this.chip(row, `${t.icon} ${t.name}`, "bad");
      }
      b.appendChild(row);
    } else {
      b.appendChild(this.el("div", "ph-muted", "Ничего важного не упущено."));
    }

    const pred = e.predicted ?? [];
    this.section(b, "🔮 Ты заранее разгадал", `${pred.length}`);
    if (pred.length) {
      const row = this.el("div", "ph-chips");
      for (const tid of pred) {
        const t = this.topicMeta(tid);
        this.chip(row, `${t.icon} ${t.name}`, "gold", "Город это ценит");
      }
      b.appendChild(row);
    } else {
      b.appendChild(this.el("div", "ph-muted", "Прогнозов не было — ты шёл вслед за повесткой."));
    }

    this.section(b, "👥 Поддержка групп", `средняя ${e.avg_support ?? this.avgSupport()}%`);
    const support = e.support instanceof Map ? [...e.support.entries()] : Object.entries(e.support ?? {});
    for (const [k, v] of support.slice().sort((a, c) => c[1] - a[1])) {
      const meta = this.groupMeta(String(k));
      this.meter(b, meta.name, Number(v), { icon: meta.icon });
    }

    if (!e.win) {
      const tips = [];
      if ((e.completed ?? 0) < 3) tips.push("Два дешёвых обещания — не кампания. Решай значимые проблемы и доводи до конца.");
      if ((e.broken ?? 0) > 2) tips.push("Не давай обещаний, которые не потянешь. Люди помнят каждый провал.");
      if (pred.length === 0) tips.push("Слушай людей раньше — кто предсказал повестку, тот успел первым.");
      if (tips.length) {
        this.section(b, "💡 Советы", "");
        for (const tip of tips) {
          const card = this.el("div", "ph-card");
          card.appendChild(this.el("div", "ph-note-text", tip));
          b.appendChild(card);
        }
      }
    }

    const hint = this.el("div", "ph-muted");
    hint.textContent = "Жители помнят твои обещания.";
    b.appendChild(hint);
    m.dim.style.display = "";
  }

  buildMenu() {
    this.modal("menu", 460, (m) => {
      this.label(m.box, "Меню", 22);
      this.button(m.box, "❓ Как играть", () => {
        m.dim.style.display = "none";
        this.showHelp();
      });
      this.menuSoundBtn = this.button(m.box, this.soundLabel(), () => {
        this.sfx.toggle();
        this.menuSoundBtn.textContent = this.soundLabel();
      });
      this.button(m.box, "💾 Сохранить", () => { this.toast(this.game.saveGame()); });
      this.button(m.box, "📂 Загрузить", () => {
        m.dim.style.display = "none";
        this.askConfirm({
          title: "📂 Загрузить сохранение?",
          text: "Текущая партия без сохранения будет потеряна.",
          ok: "Загрузить",
          onOk: () => {
            const msg = this.game.loadGame();
            this.world.gameOverRelaunch();
            this.toast(msg);
            this.maybeShowDilemma();
          },
        });
      });
      this.button(m.box, "🔄 Заново", () => {
        m.dim.style.display = "none";
        this.askConfirm({
          title: "🔄 Начать заново?",
          text: "Неделя и весь прогресс будут сброшены. Сохранение останется, его можно загрузить.",
          ok: "Начать заново",
          onOk: () => {
            this.game.resetRun();
            this.world.gotoMap("city", { x: 460, y: 930 });
            this.toast("🔄 Новая неделя. Найди свой офис.");
          },
        });
      });
      this.button(m.box, "Закрыть", () => { m.dim.style.display = "none"; });
    });
  }

  soundLabel() {
    return this.sfx.muted ? "🔇 Звук: выкл" : "🔊 Звук: вкл";
  }

  buildConfirm() {
    this.modal("confirm", 500, (m) => {
      m.title = this.label(m.box, "", 24);
      m.bodyEl = this.body(m, 17);
      m.bodyEl.classList.add("ph-body");
      const foot = this.el("div", "ph-foot ph-sleep-foot");
      this.button(foot, "Отмена", () => {
        m.dim.style.display = "none";
        this.confirmCb = null;
      }, "ph-seg-btn");
      this.button(foot, "ОК", () => {
        m.dim.style.display = "none";
        const cb = this.confirmCb;
        this.confirmCb = null;
        if (cb) cb();
      }, "ph-seg-btn is-active");
      m.box.appendChild(foot);
    });
  }

  askConfirm({ title, text, ok = "ОК", onOk }) {
    const m = this.modals.confirm;
    m.title.textContent = title ?? "Подтвердить?";
    m.bodyEl.textContent = text ?? "";
    const btns = m.box.querySelectorAll(".ph-sleep-foot .ph-seg-btn");
    if (btns[1]) btns[1].textContent = ok;
    this.confirmCb = onOk;
    m.dim.style.display = "";
  }

  buildStart() {
    this.modal("start", 640, (m) => {
      const hero = this.el("div", "start-hero");
      hero.appendChild(this.el("div", "start-kicker", "ГОРОДСКИЕ ВЫБОРЫ"));
      hero.appendChild(this.el("div", "start-title", "7 ДНЕЙ ДО ВЫБОРОВ"));
      hero.appendChild(this.el("div", "start-sub", "Ты — депутат маленького города. У тебя 3500€, семь дней и обещания, которые люди запомнят."));
      m.box.appendChild(hero);

      const loop = this.el("div", "start-loop");
      for (const [icon, label] of [["💬", "Говори"], ["📝", "Обещай"], ["✅", "Выполняй"], ["🗳", "Побеждай"]]) {
        const c = this.el("div", "start-loop-item");
        c.appendChild(this.el("span", "start-loop-icon", icon));
        c.appendChild(this.el("span", "", label));
        loop.appendChild(c);
      }
      m.box.appendChild(loop);

      m.box.appendChild(this.el("div", "start-note", "Люди помнят не слова, а дела. Проваленное обещание бьёт по поддержке; выполненное — работает на тебя до выборов."));

      const foot = this.el("div", "start-actions");
      this.button(foot, "▶ Начать неделю", () => {
        m.dim.style.display = "none";
        this.sfx.play("day");
        this.toast(window.matchMedia("(pointer: coarse)").matches
          ? "Тяни левый круг — идти. Подходи к людям и нажимай кнопку."
          : "WASD — идти, E — говорить. Найди свой офис.");
      }, "btn start-primary");
      if (this.game.hasSave()) {
        this.button(foot, "📂 Загрузить сохранение", () => {
          const msg = this.game.loadGame();
          m.dim.style.display = "none";
          this.world.gameOverRelaunch();
          this.toast(msg);
        }, "btn");
      }
      this.button(foot, "❓ Как играть", () => this.showHelp(), "btn");
      m.box.appendChild(foot);
    });
  }

  showStart() {
    this.modals.start.dim.style.display = "";
  }

  buildHelp() {
    this.modal("help", 620, (m) => {      m.title = this.label(m.box, "❓ Как играть", 24);
      m.bodyEl = this.body(m, 17);
      m.bodyEl.classList.add("ph-body");
      const b = m.bodyEl;

      this.section(b, "🎮 Управление", "");
      const keys = this.el("div", "ph-card");
      for (const [k, v] of [
        ["WASD / стрелки", "ходить по городу и помещениям"],
        ["E / Space", "зайти, поговорить, взаимодействовать"],
        ["Q / Tab", "телефон: карта, дела, план, обещания, сводка"],
        ["Esc", "меню, сохранение и звук"],
      ]) {
        const row = this.el("div", "ph-keyrow");
        row.appendChild(this.el("b", "ph-key", k));
        row.appendChild(this.el("span", "", v));
        keys.appendChild(row);
      }
      b.appendChild(keys);

      this.section(b, "🔁 Цикл недели", "");
      const loop = this.el("div", "ph-card");
      loop.appendChild(this.el("div", "ph-desc", "Говори с людьми → узнавай проблемы → давай обещания → выполняй их или напоминай листовками → ложись спать. Через 7 дней — выборы."));
      loop.appendChild(this.el("div", "ph-muted", "Обещание — это дедлайн и цена. Провал бьёт по поддержке. Выполненное обещание больше не повторяется."));
      b.appendChild(loop);

      this.section(b, "🎯 Что важно", "");
      const tips = this.el("div", "ph-card");
      for (const t of [
        "План на HUD — не приказ, а маршрут. Его можно менять в 📱 → План.",
        "📱 → Карта: выбери место и нажми «Поехать» — быстрее, чем идти пешком, но стоит время и деньги.",
        "Листовки усиливают память о твоих темах. В руки — сильнее, в ящик — быстрее.",
        "Прогноз выборов в 📊 Сводке показывает, как кампания выглядит сегодня.",
        "День идёт с 08:00 до 18:00. Осталось время — открой 📱 → 🌆 Дела: приём граждан, обход больницы, радио и встречи дают поддержку.",
        "Перед сном проверь дедлайны: ночью просроченные обещания срываются.",
      ]) tips.appendChild(this.el("div", "ph-help-row", `• ${t}`));
      b.appendChild(tips);

      this.button(m.box, "Понятно", () => { m.dim.style.display = "none"; });
    });
  }

  showHelp() {
    this.modals.help.dim.style.display = "";
  }

  toggleMenu() {
    const m = this.modals.menu;
    m.dim.style.display = m.dim.style.display === "none" ? "" : "none";
  }
}
