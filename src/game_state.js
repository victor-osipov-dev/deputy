// GameState — порт scripts/game_state.gd (Godot). Вся игровая логика; UI только показывает данные.
// Системы: время, экономика, карта/локации, NPC, диалоги, информация,
// повестка, обещания, агитация, события, выборы, сейвы (localStorage).

const DAY_START_MIN = 8 * 60;
const DAY_END_MIN = 14 * 60;
const MAX_DAY = 7;
const START_MONEY = 3500;
const SAVE_KEY = "deputy_save_v1";

// localStorage может отсутствовать (Node/тесты) — мягкий фолбэк в память.
const ls = (() => {
  try {
    if (typeof localStorage === "undefined") throw new Error("no ls");
    return { get: (k) => localStorage.getItem(k), set: (k, v) => localStorage.setItem(k, v), del: (k) => localStorage.removeItem(k) };
  } catch {
    const mem = new Map();
    return { get: (k) => (mem.has(k) ? mem.get(k) : null), set: (k, v) => mem.set(k, v), del: (k) => mem.delete(k) };
  }
})();

export class GameState {
  constructor(D) {
    this.D = D; // все данные из json
    // Сигналы (аналог Godot-сигналов): список колбеков.
    this.onState = [];      // state_changed
    this.onDayStarted = []; // day_started(day)
    this.onGameEnded = [];  // game_ended(win)

    // обучение
    this.TUTORIAL = [
      { id: "mila", title: "Поговори с Милой в офисе", hint: "Подойди к Миле и нажми E. Задай вопрос — разговор стоит ~20 мин. Так работают все диалоги в игре." },
      { id: "anna", title: "Съезди в школу и расспроси Анну", hint: "📱 → Карта → Школа → «Поехать» (20 мин, 20€). Внутри подойди к Анне и нажми E. Люди дают информацию с прогнозом — что станет важным." },
      { id: "plan", title: "Выбери план недели", hint: "📱 → 🧭 План. Карточки планов — это стратегии: выбери одну, и HUD покажет следующий шаг и маршрут по дням." },
      { id: "journal", title: "Открой блокнот", hint: "📱 → 📓 Блокнот. Там вся собранная информация, прогнозы, повестка дня и поддержка групп." },
      { id: "promise", title: "Дай первое обещание", hint: "В разговоре выбери вариант с «пообещать» — цена, время и дедлайн видны сразу. Помни: обещание живёт до выборов." },
      { id: "print", title: "Напечатай 100 листовок в офисе", hint: "В офисе подойди к принтеру и нажми E (30 мин, 150€). Листовки напоминают горожанам о твоих обещаниях." },
      { id: "give", title: "Раздай листовки в район", hint: "Подойди к человеку и выбери «Вручить листовку» (сильнее) или опусти листовки в ящик (быстрее, слабее). Время или охват — выбирай." },
      { id: "fulfill", title: "Выполни обещание", hint: "📱 → Обещания → «✅ Выполнить»: это тратит деньги и время. Начни с дешёвых (освещение 400€, лекарства 700€). Проекты со значком ⚠ требуют поддержки Кольцова из мэрии." },
      { id: "sleep", title: "Загляни в газету и ложись спать", hint: "📰 Газета в офисе намекает на завтрашнюю повестку. Подойди к кровати и нажми E, чтобы закончить день: утром — новости, события и напоминания. До выборов 7 дней!" },
    ];

    this.GROUP_NAMES = new Map([
      ["parents", "Родители"], ["teachers", "Учителя"], ["pupils", "Ученики"],
      ["drivers", "Водители"], ["residents", "Жители"], ["residents_outskirts", "Окраина"],
      ["families", "Семьи"], ["children", "Дети"], ["pensioners", "Пенсионеры"],
      ["doctors", "Врачи"],
    ]);

    this.sj = (sep, parts) => parts.map((x) => String(x)).join(sep);
    this.stateChanged = () => { for (const f of this.onState) f(); };

    this.resetRun();
  }

  // ---------- helpers ----------

  timeStr() {
    return `${String(Math.floor(this.minutes / 60)).padStart(2, "0")}:${String(this.minutes % 60).padStart(2, "0")}`;
  }

  dayName() {
    const names = ["", "ПОНЕДЕЛЬНИК", "ВТОРНИК", "СРЕДА", "ЧЕТВЕРГ", "ПЯТНИЦА", "СУББОТА", "ВОСКРЕСЕНЬЕ"];
    return names[Math.min(Math.max(this.day, 1), 7)];
  }

  minutesLeft() { return DAY_END_MIN - this.minutes; }

  topicName(tid) {
    for (const t of this.D.topics?.topics ?? []) if (t.id === tid) return String(t.name);
    return tid;
  }

  topicIcon(tid) {
    for (const t of this.D.topics?.topics ?? []) if (t.id === tid) return String(t.icon ?? "•");
    return "•";
  }

  agendaStage(v) {
    if (v < 20) return "фон";
    if (v < 35) return "зарождается";
    if (v < 50) return "известна";
    if (v < 65) return "растёт";
    if (v < 80) return "публична";
    return "СРОЧНО";
  }

  locationName(lid) {
    for (const l of this.D.locations?.locations ?? []) if (l.id === lid) return String(l.name);
    return lid;
  }

  npcById(nid) {
    for (const n of this.D.npcs?.npcs ?? []) if (n.id === nid) return n;
    return {};
  }

  infoById(iid) {
    for (const i of this.D.infos?.infos ?? []) if (i.id === iid) return i;
    return {};
  }

  templateById(tid) {
    for (const t of this.D.promises?.templates ?? []) if (t.id === tid) return t;
    return {};
  }

  dialogueById(did) {
    for (const d of this.D.dialogues?.dialogues ?? []) if (d.id === did) return d;
    return {};
  }

  travelCost(fromId, toId) {
    if (fromId === toId) return [0, 0];
    const m = this.D.travel?.travel ?? {};
    if (m[fromId] && m[fromId][toId]) return m[fromId][toId];
    return [25, 25];
  }

  activePromises() {
    return this.promises.filter((p) => p.status === "promised" || p.status === "progress");
  }

  npcAvailable(n) {
    const h = Math.floor(this.minutes / 60);
    return h >= (n.from ?? 8) && h < (n.to ?? 20);
  }

  availableNpcsAt(loc) {
    return (this.D.npcs?.npcs ?? []).filter((n) => String(n.location) === loc);
  }

  // ---------- обучение ----------

  tutCurrent() {
    if (this.tut.done || this.tut.skipped) return {};
    const s = this.tut.step;
    if (s < 0 || s >= this.TUTORIAL.length) return {};
    return this.TUTORIAL[s];
  }

  tutStepDone(sid) {
    switch (sid) {
      case "mila": return this.talkedTo.includes("assistant");
      case "anna": return this.talkedTo.includes("teacher_anna");
      case "plan": return !!this.planIntroSeen;
      case "journal": return !!this.tut.journal;
      case "promise": return this.promises.length > 0;
      case "print": return this.printedTotal >= 100;
      case "give": return this.distributedTotal >= 100;
      case "fulfill": return this.promises.some((p) => p.status === "completed");
      case "sleep": return this.day > 1;
    }
    return false;
  }

  checkTutorial() {
    if (this.tut.done || this.tut.skipped) return;
    let s = this.tut.step;
    let advanced = false;
    while (s < this.TUTORIAL.length && this.tutStepDone(String(this.TUTORIAL[s].id))) {
      s += 1;
      advanced = true;
    }
    if (advanced) {
      this.tut.step = s;
      if (s >= this.TUTORIAL.length) this.tut.done = true;
      this.stateChanged();
    }
  }

  noteUi(which) {
    if (which === "journal" && !this.tut.journal) {
      this.tut.journal = true;
      this.checkTutorial();
    }
  }

  skipTutorial() {
    this.tut.skipped = true;
    this.stateChanged();
  }

  unskipTutorial() {
    this.tut.skipped = false;
    this.checkTutorial();
    this.stateChanged();
  }

  // ---------- новый мир: открытия, слухи, цель ----------

  isUnlocked(mid) { return !!this.unlocked[mid]; }

  unlockMechanic(mid) {
    if (this.unlocked[mid]) return false;
    this.unlocked[mid] = true;
    this.lastUnlocks.push(mid);
    this.stateChanged();
    return true;
  }

  drainUnlocks() {
    const out = [];
    for (const mid of this.lastUnlocks) out.push(this.mechToast(String(mid)));
    this.lastUnlocks = [];
    return out;
  }

  npcWhere(npcId) {
    // Где NPC сейчас: {loc, cx?, cy??} или {} (его нет).
    const n = this.npcById(npcId);
    const h = Math.floor(this.minutes / 60);
    const posts = n.posts ?? [];
    if (posts.length === 0) {
      if (this.npcAvailable(n)) return { loc: String(n.location ?? "district") };
      return {};
    }
    for (const post of posts) {
      if (this.day < (post.day_min ?? 1)) continue;
      if (h >= (post.from ?? 8) && h < (post.to ?? 20)) return post;
    }
    return {};
  }

  mechToast(mid) {
    switch (mid) {
      case "talking": return "💬 Новое: разговоры! Подойди к человеку и нажми E (или кнопку).";
      case "promises": return "📝 Новое: обещания! Слова людям теперь записываются (📱 → Обещания).";
      case "notebook": return "📓 Новое: блокнот! Слухи и факты собираются в 📱 → Блокнот.";
      case "printing": return "🖨 Новое: печать! В офисе заработал принтер.";
      case "campaigning": return "📨 Новое: агитация! Раздавай листовки людям и клади в ящики.";
      case "agenda_view": return "📊 Новое: обзор повестки! В блокноте видно, о чём гудит город.";
      case "budget": return "💰 Новое: бюджет! Большие траты — только через совет и депутатов.";
      case "politicians": return "🤝 Новое: переговоры! Депутатов встречают в мэрии.";
      case "newspaper": return "📰 Новое: газета! Утренний выпуск лежит в офисе на столе.";
    }
    return "";
  }

  seenHint(key) {
    if (this.hintsSeen.includes(key)) return false;
    this.hintsSeen.push(key);
    return true;
  }

  enterMap(mapId) {
    const notes = [];
    this.currentLocation = mapId;
    if (!this.visited.includes(mapId)) this.visited.push(mapId);
    if (mapId === "city_hall") {
      this.unlockMechanic("politicians");
    }
    this.stateChanged();
    return notes;
  }

  // Дробное игровое время (ходьба). Возвращает текст перехода ночи или "".
  tickTime(amount) {
    if (this.gameOver) return "";
    this.timeBank += amount;
    const whole = Math.floor(this.timeBank);
    if (whole < 1) return "";
    this.timeBank -= whole;
    this.minutes += whole;
    this.stateChanged();
    if (this.minutes >= DAY_END_MIN) return this.endDay();
    this.checkTutorial();
    return "";
  }

  // ----- слухи и подтверждения -----

  gainInfo(iid, npcId) {
    const out = [];
    const inf = this.infoById(iid);
    if (!inf.id && !inf.text) return out;
    const sid = String(iid);
    const topic = String(inf.topic ?? "");
    const plansBefore = new Set(this.availableStrategies().map((p) => String(p.id)));
    if (!this.infoCollected.includes(sid)) {
      this.infoCollected.push(sid);
      this.infoSource[sid] = npcId;
      this.infoDay[sid] = this.day;
      if (Number(inf.reliability ?? 0.8) >= 1.0) {
        this.infoState[sid] = "confirmed";
        out.push("📎 Точно известно: " + String(inf.text ?? sid));
      } else {
        this.infoState[sid] = "rumor";
        const n = this.npcById(npcId);
        out.push(`👂 Слух от ${n.name ?? "?"}: ${inf.text ?? sid} (стоит проверить)`);
      }
      out.push("🔮 " + String(inf.hint ?? ""));
      this.confirmTopic(topic, npcId);
      if (this.infoCollected.length >= 2) {
        if (this.unlockMechanic("notebook")) out.push(this.mechToast("notebook"));
      }
      for (const plan of this.availableStrategies()) {
        if (plansBefore.has(String(plan.id))) continue;
        this.strategyNews.push(String(plan.id));
        out.push(`🧭 Новая стратегия: «${plan.title}». Выбери её в 📱 → План — она задаст цель.`);
      }
    } else {
      out.push("(уже записано)");
    }
    return out;
  }

  confirmTopic(topic, byNpc) {
    // Второй независимый источник по теме (или газета) подтверждает слухи.
    const sources = {};
    for (const iid of this.infoCollected) {
      const inf = this.infoById(String(iid));
      if (String(inf.topic ?? "") === topic) sources[String(this.infoSource[iid] ?? "?")] = true;
    }
    if (Object.keys(sources).length >= 2 || byNpc === "paper") {
      for (const iid of this.infoCollected) {
        const inf2 = this.infoById(String(iid));
        if (String(inf2.topic ?? "") === topic && String(this.infoState[iid] ?? "rumor") === "rumor") {
          this.infoState[iid] = "confirmed";
        }
      }
    }
  }

  confirmInfos(ids) {
    const out = [];
    for (const x of ids) {
      const sid = String(x);
      if (this.infoCollected.includes(sid) && String(this.infoState[sid] ?? "rumor") === "rumor") {
        this.infoState[sid] = "confirmed";
        out.push("✅ Подтверждено: " + String(this.infoById(sid).text ?? ""));
      }
    }
    return out;
  }

  // Диалог ПОКАЗАН (опции увидены, выбор ещё не сделан).
  // Узнанные возможности пообещать сразу падают в телефон — уходить можно спокойно.
  noteDialogueShown(dlg) {
    const notes = [];
    let anyPromise = false;
    for (const opt of dlg.options ?? []) {
      for (const pid of opt.unlock_promises ?? []) {
        anyPromise = true;
        const ps = String(pid);
        if (!this.unlockedPromises.includes(ps)) {
          this.unlockedPromises.push(ps);
          notes.push(`📝 Узнал: можно пообещать «${this.templateById(ps).title ?? ps}»`);
        }
      }
      if (opt.creates_promise) {
        anyPromise = true;
        const cs = String(opt.creates_promise);
        if (!this.unlockedPromises.includes(cs)) {
          this.unlockedPromises.push(cs);
          notes.push(`📝 Узнал: можно пообещать «${this.templateById(cs).title ?? cs}»`);
        }
      }
    }
    if (anyPromise) this.unlockMechanic("promises");
    if (notes.length > 0) this.stateChanged();
    return notes;
  }

  sourceWords(relVal) {
    if (relVal >= 0.95) return "очевидец";
    if (relVal >= 0.8) return "надёжный человек";
    return "слышал от других";
  }

  journalNotebook() {
    const lines = ["📓 БЛОКНОТ"];
    for (const t of this.D.topics?.topics ?? []) {
      const tid = String(t.id);
      lines.push(`${t.icon ?? "•"} ${t.name ?? tid}`);
      const items = [];
      for (const iid of this.infoCollected) {
        const inf = this.infoById(String(iid));
        if (String(inf.topic ?? "") === tid) items.push(String(iid));
      }
      if (items.length === 0) lines.push("? Нужно проверить");
      for (const iid of items) {
        const inf = this.infoById(iid);
        const n = this.npcById(String(this.infoSource[iid] ?? "?"));
        const band = this.sourceWords(Number(inf.reliability ?? 0.8));
        if (String(this.infoState[iid] ?? "rumor") === "rumor") {
          lines.push(`? Слух: ${inf.text ?? ""} (${n.name ?? "?"}, ${band})`);
        } else {
          lines.push(`❗ ${inf.text ?? ""} (${n.name ?? "?"})`);
        }
        lines.push("  🔮 " + String(inf.hint ?? ""));
      }
    }
    if (this.isUnlocked("agenda_view")) {
      lines.push("📊 О чём гудит город:");
      for (const t of this.D.topics?.topics ?? []) {
        const tid = String(t.id);
        lines.push(`• ${t.icon ?? ""} ${t.name ?? tid} — ${this.agendaWord(this.agenda.get(tid) ?? 0)}`);
      }
    } else {
      lines.push("(обзор повестки откроется позже)");
    }
    const met = [];
    for (const nid of this.talkedTo) {
      const n = this.npcById(String(nid));
      if (n.id) met.push(`${n.emoji ?? ""} ${n.name ?? ""}`);
    }
    if (met.length > 0) lines.push("🤝 Знакомые: " + this.sj(", ", met));
    return this.sj("\n", lines);
  }

  // Блокнот в виде данных для карточек телефона (без потери текста).
  notebookTopics() {
    const predicted = this.predictedTopics();
    const out = [];
    for (const t of this.D.topics?.topics ?? []) {
      const tid = String(t.id);
      const items = [];
      for (const iid of this.infoCollected) {
        const inf = this.infoById(String(iid));
        if (String(inf.topic ?? "") !== tid) continue;
        const n = this.npcById(String(this.infoSource[iid] ?? "?"));
        items.push({
          id: String(iid),
          text: String(inf.text ?? ""),
          hint: String(inf.hint ?? ""),
          state: String(this.infoState[iid] ?? "rumor"),
          reliability: Number(inf.reliability ?? 0.8),
          sourceName: String(n.name ?? "?"),
          sourceEmoji: String(n.emoji ?? "👤"),
          sourceWord: this.sourceWords(Number(inf.reliability ?? 0.8)),
          day: this.infoDay[iid] ?? null,
        });
      }
      items.sort((a, b) => {
        if (a.state !== b.state) return a.state === "confirmed" ? -1 : 1;
        return (a.day ?? 99) - (b.day ?? 99);
      });
      const agenda = Number(this.agenda.get(tid) ?? 0);
      out.push({
        id: tid,
        name: String(t.name ?? tid),
        icon: String(t.icon ?? "•"),
        desc: String(t.desc ?? ""),
        decisive: Number(t.decisive_day ?? 4),
        agenda,
        stage: this.agendaWord(agenda),
        predicted: predicted.includes(tid),
        items,
      });
    }
    return out;
  }

  agendaWord(v) {
    if (v < 20) return "тихо";
    if (v < 35) return "поговаривают";
    if (v < 50) return "обсуждают";
    if (v < 65) return "гудит";
    if (v < 80) return "все только о нём!";
    return "КРИЗИС";
  }

  decisiveDay(topic) {
    for (const t of this.D.topics?.topics ?? []) {
      if (String(t.id ?? "") === topic) return t.decisive_day ?? 4;
    }
    return 4;
  }

  topicHome(topic) {
    for (const t of this.D.topics?.topics ?? []) {
      if (String(t.id ?? "") === topic) return String(t.home ?? "city");
    }
    return "city";
  }

  predictedTopics() {
    // Темы, где подтверждённая инфа добыта раньше решающего дня.
    const out = [];
    for (const t of this.D.topics?.topics ?? []) {
      const tid = String(t.id);
      const dd = t.decisive_day ?? 4;
      for (const iid of this.infoCollected) {
        const inf = this.infoById(String(iid));
        if (String(inf.topic ?? "") === tid && String(this.infoState[iid] ?? "") === "confirmed" && (this.infoDay[iid] ?? 99) < dd) {
          if (!out.includes(tid)) out.push(tid);
        }
      }
    }
    return out;
  }

  reminderFor(npcId) {
    // Старое активное обещание по темам этого NPC (для живого напоминания).
    const n = this.npcById(npcId);
    const topics = [];
    for (const iid of n.knowledge ?? []) {
      const inf = this.infoById(String(iid));
      if (inf.text !== undefined || inf.topic !== undefined) topics.push(String(inf.topic ?? ""));
    }
    let best = null;
    for (const p of this.promises) {
      if ((p.status === "promised" || p.status === "progress") && (p.created_day ?? this.day) < this.day && topics.includes(String(p.topic ?? ""))) {
        if (!best || (p.created_day ?? 0) < (best.created_day ?? 99)) best = p;
      }
    }
    return best ?? {};
  }

  relGate(opt, npcId) {
    // Пуста, если опцию можно выбрать; иначе причина блокировки.
    if (opt.needs_rel !== undefined) {
      const need = Number(opt.needs_rel);
      const has = this.rel.get(npcId) ?? 0;
      if (has < need) return `нужно доверие ${need}, сейчас ${has}`;
    }
    return "";
  }

  // ---------- стратегии ----------

  strategyPlans() {
    return this.D.strategies?.strategies ?? [];
  }

  strategyById(id) {
    const sid = String(id ?? "");
    return this.strategyPlans().find((s) => String(s.id) === sid) ?? {};
  }

  availableStrategies() {
    const out = [];
    for (const plan of this.strategyPlans()) {
      if ((plan.unlock ?? []).some((iid) => this.infoCollected.includes(String(iid)))) out.push(plan);
    }
    return out;
  }

  selectedStrategy() {
    return this.strategyById(this.strategy);
  }

  promiseByTemplate(tid) {
    const list = this.promises.filter((p) => String(p.template ?? "") === String(tid));
    return list.find((p) => p.status === "promised" || p.status === "progress")
      ?? list.find((p) => p.status === "completed")
      ?? list.find((p) => p.status === "broken")
      ?? null;
  }

  // Старые сохранения могли накопить несколько «выполненных» копий одного
  // обещания. Такое обещание одноразовое: лишние копии не должны попадать
  // в поддержку и итоги выборов.
  dedupeCompletedPromises() {
    const seen = new Set();
    const before = this.promises.length;
    this.promises = this.promises.filter((p) => {
      if (p.status !== "completed") return true;
      const tid = String(p.template ?? "");
      if (!tid) return true;
      if (seen.has(tid)) return false;
      seen.add(tid);
      return true;
    });
    return before - this.promises.length;
  }

  selectStrategy(id) {
    const plan = this.strategyById(id);
    if (!plan.id && !plan.title) return "Нет такого плана.";
    if (!this.availableStrategies().some((p) => String(p.id) === String(plan.id))) return "Этот план ещё не открыт.";
    this.strategy = String(plan.id);
    this.planIntroSeen = true;
    const next = this.strategyNextStep(plan);
    this.checkTutorial();
    this.stateChanged();
    return `🧭 План выбран: «${plan.title}» → цель: «${next?.title ?? "план выполнен"}».`;
  }

  markStrategyNewsSeen() {
    this.strategyNews = [];
  }

  hasStrategyNews() {
    return (this.strategyNews ?? []).length > 0;
  }

  needsPlanChoice() {
    return !this.strategy && this.availableStrategies().length > 0;
  }

  strategyStepDone(step) {
    if (!step) return false;
    if (step.promise) {
      return this.promises.some((p) => String(p.template ?? "") === String(step.promise) && String(p.status ?? "") === "completed");
    }
    if (step.activity) {
      const day = Array.isArray(step.day) ? Number(step.day[0] ?? this.day) : this.day;
      return Number(this.activityUsedDay?.[String(step.activity)] ?? -1) === day;
    }
    if (step.info) return this.infoCollected.includes(String(step.info));
    if (step.flag) return !!this.flags[String(step.flag)];
    if (step.printed) return this.printedTotal >= Number(step.printed);
    if (step.distributed) return this.distributedTotal >= Number(step.distributed);
    return false;
  }

  strategySteps(plan = this.selectedStrategy()) {
    const out = [];
    (plan.steps ?? []).forEach((step, i) => {
      const p = step.promise ? this.promiseByTemplate(step.promise) : null;
      const state = String(p?.status ?? "");
      const active = state === "promised" || state === "progress";
      const unlocked = step.promise ? this.unlockedPromises.includes(String(step.promise)) : false;
      const done = this.strategyStepDone(step);
      const dayEnd = Array.isArray(step.day) ? Number(step.day[1] ?? step.day[0] ?? 0) : 0;
      out.push({
        ...step,
        index: i,
        done,
        late: !done && dayEnd > 0 && this.day > dayEnd,
        promiseState: state,
        active,
        unlocked,
        blocked: active ? this.promiseBlockReason(p) : "",
      });
    });
    return out;
  }

  strategyNextStep(plan = this.selectedStrategy()) {
    const steps = this.strategySteps(plan);
    const usable = (step) => !step.done && !step.late && !(step.active && step.blocked);
    const inWindow = (step) => {
      if (!Array.isArray(step.day)) return true;
      const a = Number(step.day[0] ?? 1);
      const b = Number(step.day[1] ?? a);
      return this.day >= a && this.day <= b;
    };
    // Сначала шаг, чьё окно идёт сегодня: иначе будущий шаг перекрывал бы
    // сегодняшние события плана (круглый стол, дебаты, финальный обход).
    const today = steps.find((step) => usable(step) && inWindow(step));
    if (today) return today;
    return steps.find(usable) ?? null;
  }

  npcMarker(nid) {
    const n = this.npcById(nid);
    const where = this.npcWhere(nid);
    const loc = String(where.loc ?? n.location ?? "city");
    const label = `${n.emoji ?? "👤"} ${String(n.name ?? "").toUpperCase()}`;
    if (loc === "city" || loc === "district") {
      const dd = this.D.city_layout?.district ?? this.D.city?.district ?? [1664, 1504, 1536, 688];
      const spots = this.D.city_layout?.npc_spots ?? this.D.city?.npc_spots ?? {};
      const sv = spots[nid];
      const x = sv ? sv[0] : (where.cx ?? (loc === "district" ? dd[0] + dd[2] / 2 : 1328));
      const y = sv ? sv[1] : (where.cy ?? (loc === "district" ? dd[1] + dd[3] / 2 : 1264));
      return { map: "city", x, y, label };
    }
    const conf = (this.D.interiors_layout?.[loc]) ?? this.D.interiors?.[loc] ?? {};
    const spot = conf.npc_spots?.[nid] ?? [550, 400];
    return { map: loc, x: spot[0], y: spot[1], label };
  }

  strategyStepTarget(step) {
    if (!step) return null;
    if (step.npc) return this.npcMarker(String(step.npc));
    if (step.activity) {
      const a = this.activityById(String(step.activity));
      if (!a) return null;
      const loc = String(a.loc ?? "city");
      const label = `${a.icon ?? "📌"} ${a.title ?? ""}`.trim();
      if (loc === "city" || loc === "district") return { map: "city", x: 1328, y: 1330, label };
      return { map: loc, x: 550, y: 320, label };
    }
    if (step.printed) {
      const conf = (this.D.interiors_layout?.office) ?? this.D.interiors?.office ?? {};
      const p = (conf.props ?? []).find((x) => String(x.kind) === "printer") ?? { x: 810, y: 200 };
      return { map: "office", x: p.x, y: p.y, label: "🖨 ПРИНТЕР" };
    }
    if (step.distributed) {
      const boxes = this.D.city_layout?.dropboxes ?? this.D.city?.dropboxes ?? [[1740, 1760]];
      const d = boxes[boxes.length - 1] ?? [1740, 1760];
      return { map: "city", x: d[0], y: d[1], label: "📨 РАЗДАТЬ" };
    }
    return null;
  }

  strategyStepHint(step) {
    if (!step) return "";
    const parts = [String(step.detail ?? step.title ?? "")];
    if (step.promise) {
      const p = this.promiseByTemplate(step.promise);
      if (p && (p.status === "promised" || p.status === "progress")) {
        const left = p.deadline - this.day;
        parts.push(`Взято, дедлайн ${left <= 0 ? "сегодня" : `через ${left} дн`}.`);
        const block = this.promiseBlockReason(p);
        if (block) parts.push(`⛔ ${block}.`);
      } else if (p && p.status === "broken") {
        parts.push("Обещание сорвано — можно дать заново, если ещё есть время.");
      } else if (!this.unlockedPromises.includes(String(step.promise))) {
        parts.push("Сначала поговори с нужным человеком.");
      } else {
        parts.push("Обещание можно дать рядом с нужным человеком.");
      }
    }
    if (step.npc) {
      const where = this.npcWhere(step.npc);
      if (!where.loc) {
        const n = this.npcById(step.npc);
        parts.push(`Сейчас ${n.name ?? "его"} нет на месте (обычно ${this.locationName(String(n.location ?? ""))}, ${n.from ?? 8}:00–${n.to ?? 20}:00).`);
      }
    }
    const target = this.strategyStepTarget(step);
    if (target?.map && !["city", "district"].includes(String(target.map)) && String(target.map) !== this.currentLocation) {
      parts.push(`📱 → Карта → ${this.locationName(String(target.map))}.`);
    }
    return parts.join(" ");
  }

  strategyHudHint(step) {
    if (!step) return "";
    const first = String(step.detail ?? step.title ?? "").split(". ")[0].trim();
    let hint = first.endsWith(".") ? first : `${first}.`;
    if (step.npc && !this.npcWhere(String(step.npc)).loc) {
      const n = this.npcById(String(step.npc));
      hint += ` Сейчас ${n.name ?? "его"} нет на месте — обычно ${n.from ?? 8}:00–${n.to ?? 20}:00.`;
    }
    if (step.promise) {
      const p = this.promiseByTemplate(step.promise);
      if (p && (p.status === "promised" || p.status === "progress")) {
        const block = this.promiseBlockReason(p);
        if (block) hint += ` ⛔ ${block}.`;
      }
    }
    const target = this.strategyStepTarget(step);
    if (target?.map && !["city", "district"].includes(String(target.map)) && String(target.map) !== this.currentLocation) {
      hint += ` 📱 → Карта → ${this.locationName(String(target.map))}.`;
    }
    return hint;
  }

  strategyObjective() {
    const plan = this.selectedStrategy();
    if (!plan.id && !plan.title) return null;
    const next = this.strategyNextStep(plan);
    if (!next) {
      const extra = this.activePromises().filter((p) => !this.promiseBlockReason(p));
      if (extra.length) {
        const p = extra.slice().sort((a, b) => Number(a.deadline ?? 9) - Number(b.deadline ?? 9))[0];
        return {
          id: `plan:${plan.id}:extra`,
          title: `Выполни: «${p.title}»`,
          hint: `Новое обещание после решения дня. Открой 📱 → Обещания и выполни до дня ${p.deadline}.`,
          marker: { ui: "phone" },
        };
      }
      const conf = (this.D.interiors_layout?.office) ?? this.D.interiors?.office ?? {};
      const bed = (conf.props ?? []).find((x) => String(x.kind) === "bed") ?? { x: 220, y: 540 };
      return {
        id: `plan:${plan.id}:done`,
        title: `План «${plan.title}» выполнен`,
        hint: "Проверь дедлайны, раздай остатки и иди спать до выборов.",
        marker: { map: "office", x: bed.x, y: bed.y, label: "🛏 ВЫБОРЫ", plan: true },
      };
    }
    const marker = this.strategyStepTarget(next);
    if (marker) marker.plan = true;
    return {
      id: `plan:${plan.id}:${next.id}`,
      title: `${next.icon ?? "➤"} ${next.title}`,
      hint: this.strategyHudHint(next),
      marker,
    };
  }

  currentObjective() {
    if (this.strategy) {
      const plan = this.strategyObjective();
      if (plan) return plan;
    }
    if (!this.visited.includes("office")) {
      return { id: "office", title: "Найди свой офис", hint: "Иди к зданию с вывеской ОФИС и зайди в дверь." };
    }
    if (!this.talkedTo.includes("assistant")) {
      return { id: "talk", title: "Поговори с Милой в офисе", hint: "Подойди к Миле и нажми E — она объяснит, что происходит в городе." };
    }
    if (this.infoCollected.length === 0) {
      return { id: "info", title: "Узнай, что происходит", hint: "Расспрашивай людей о городе." };
    }
    if (!this.strategy && this.availableStrategies().length > 0) {
      return {
        id: "plan",
        title: "Выбери план недели",
        hint: "📱 → План: на чём сосредоточиться. План подскажет, к кому идти и что успеть.",
        marker: { ui: "phone", label: "🧭 ПЛАН" },
      };
    }
    if (this.promises.length === 0) {
      if (this.unlockedPromises.length === 0) {
        const b = (this.D.city?.buildings ?? []).find((x) => String(x.id) === "school");
        const d = b?.door ?? [2048, 420];
        return {
          id: "promise",
          title: "Найди, кому нужна помощь",
          hint: "Зайди в школу или больницу и поговори с человеком — обещание появится в разговоре.",
          marker: { map: "city", x: d[0], y: d[1] + 45, label: "🏫 ШКОЛА" },
        };
      }
      return {
        id: "promise",
        title: "Дай обещание",
        hint: "📱 → Обещания → «Можно взять»: выбери обещание по карману.",
        marker: { ui: "phone", label: "📝 ОБЕЩАНИЯ" },
      };
    }
    if (this.leaflets <= 0) {
      return {
        id: "print",
        title: "Напечатай листовки",
        hint: this.isUnlocked("printing")
          ? "Принтер уже работает: офис → «🖨 Печатать» (30 мин, 150€)."
          : "Сначала дай первое обещание — тогда принтер включится.",
      };
    }
    let spread = false;
    for (const p of this.promises) if ((p.memory ?? 50) > 50) spread = true;
    if (!spread) {
      return { id: "give", title: "Раздай листовки", hint: "Подходи к людям или клади в ящики. У своих тем — сильнее эффект." };
    }
    let done = false;
    for (const p of this.promises) if (p.status === "completed") done = true;
    if (!done) {
      return { id: "fulfill", title: "Выполни обещание", hint: "Нужны деньги и время. Начни с дешёвого." };
    }
    if (this.day <= 1) {
      return { id: "sleep", title: "Дождись утра", hint: "Поспи на диване в офисе." };
    }
    return { id: "day", ...this.dayAdvice() };
  }

  // Куда ведёт текущая цель: точка на карте или кнопка в интерфейсе.
  objectiveMarker() {
    const objective = this.currentObjective();
    if (objective?.marker) return objective.marker;
    const id = objective.id;
    if (!id) return null;
    const interiors = this.D.interiors ?? {};
    const layouts = this.D.interiors_layout ?? {};
    const conf = (loc) => layouts[loc] ?? interiors[loc] ?? {};
    const npcAt = (loc, nid) => conf(loc).npc_spots?.[nid];
    const propAt = (loc, kind) => (conf(loc).props ?? []).find((p) => String(p.kind) === kind);
    switch (id) {
      case "office": {
        const b = (this.D.city?.buildings ?? []).find((x) => String(x.id) === "office");
        const d = b?.door ?? [290, 800];
        return { map: "city", x: d[0], y: d[1] + 45, label: "🏢 ОФИС" };
      }
      case "talk":
      case "info": {
        const p = npcAt("office", "assistant") ?? [550, 380];
        return { map: "office", x: p[0], y: p[1], label: "💬 МИЛА" };
      }
      case "promise":
      case "fulfill":
        return { ui: "phone", label: "📱 Обещания" };
      case "print": {
        const p = propAt("office", "printer") ?? { x: 810, y: 200 };
        return { map: "office", x: p.x, y: p.y, label: "🖨 ПРИНТЕР" };
      }
      case "give": {
        const d = ((this.D.city_layout ?? {}).dropboxes ?? (this.D.city ?? {}).dropboxes ?? [])[0] ?? [2100, 950];
        return { map: "city", x: d[0], y: d[1], label: "📮 РАЙОН" };
      }
      case "sleep": {
        const p = propAt("office", "bed") ?? { x: 220, y: 540 };
        return { map: "office", x: p.x, y: p.y, label: "🛏 ПОСПАТЬ" };
      }
      default:
        return null;
    }
  }

  dayAdvice() {
    switch (this.day) {
      case 2: return { title: "Проверь слухи", hint: "Больница и школа — спроси врачей и учителей." };
      case 3: return { title: "Родители волнуются", hint: "Загляни в школу и почитай стенд." };
      case 4: return { title: "Город гудит", hint: "Школа и транспорт на устах. Решай, за что браться." };
      case 5: return { title: "День заседания", hint: "Мэрия делит бюджет. Нужен голос Кольцова." };
      case 6: return { title: "Битва за пустырь", hint: "Парк или парковка — выбери сторону." };
      default: return { title: "Выборы завтра", hint: "Выполни начатое. Люди всё помнят." };
    }
  }

  pickupPaper() {
    const p = this.todayPaper();
    if (!p.headline && !p.body) return "Газет нет.";
    this.paperSeen = true;
    this.unlockMechanic("newspaper");
    this.confirmTopic(String(p.topic ?? ""), "paper");
    this.stateChanged();
    return `📰 «${p.headline ?? ""}»\n${p.body ?? ""}`;
  }

  paperUnread() {
    return !this.paperSeen || (this.paperRead.last_day ?? 0) !== this.day;
  }

  infosOfDay(d) {
    return this.infoCollected.filter((iid) => (this.infoDay[String(iid)] ?? 0) === d);
  }

  promisesOfDay(d) {
    return this.promises.filter((p) => (p.created_day ?? 0) === d);
  }

  eventsOfDay(d) {
    return (this.D.events?.events ?? []).filter((e) => (e.day ?? 0) === d);
  }

  markPaperRead() {
    this.paperRead.last_day = this.day;
  }

  // ---------- время ----------

  // Продвинуть время. Возвращает текст предупреждения или "".
  advanceTime(cost) {
    if (this.gameOver) return "";
    this.minutes += cost;
    this.stateChanged();
    if (this.minutes >= DAY_END_MIN) return this.endDay();
    this.checkTutorial();
    return "";
  }

  endDay() {
    // итоги вечера + переход
    const endedDay = this.day;
    const feedback = this.dayFeedback(endedDay);
    const summary = this.eveningSummary();
    if (this.day >= MAX_DAY) {
      this.runElection();
      this.justSlept = true;
      this.lastNight = summary;
      this.lastDayFeedback = feedback;
      return summary;
    }
    this.day += 1;
    this.minutes = DAY_START_MIN;
    this.applyDayEvents(this.day);
    this.expirePromises(endedDay);
    // растворение внимания
    for (const k of Array.from(this.agenda.keys())) {
      this.agenda.set(k, Math.max(5, (this.agenda.get(k) ?? 0) - 3));
    }
    // открытия по дням
    this.morningNotes = [];
    if (this.day >= 3 && this.unlockMechanic("printing")) this.morningNotes.push(this.mechToast("printing"));
    if (this.day >= 4 && this.unlockMechanic("agenda_view")) this.morningNotes.push(this.mechToast("agenda_view"));
    if (this.day >= 5 && this.unlockMechanic("budget")) this.morningNotes.push(this.mechToast("budget"));
    for (const f of this.onDayStarted) f(this.day);
    this.dayStart = this.daySnapshot();
    this.stateChanged();
    this.checkTutorial();
    this.justSlept = true;
    this.lastNight = summary;
    this.lastDayFeedback = feedback;
    return summary;
  }

  eveningSummary() {
    const lines = [`🌙 Вечер дня ${this.day}.`];
    lines.push("Повестка: " + this.agendaLine());
    const urgent = [];
    for (const p of this.activePromises()) {
      const left = p.deadline - this.day;
      if (left <= 1) urgent.push(`«${p.title}» (дедлайн: день ${p.deadline})`);
    }
    if (urgent.length > 0) lines.push("⚠ К дедлайну близко:\n• " + this.sj("\n• ", urgent));
    else lines.push("Обещания под контролем.");
    return this.sj("\n", lines);
  }

  // Снимок показателей на начало дня: по нему считается вечерний фидбэк.
  daySnapshot() {
    return {
      printed: this.printedTotal,
      distributed: this.distributedTotal,
      money: this.money,
      leaflets: this.leaflets,
      support: [...this.support.entries()],
      agenda: [...this.agenda.entries()],
    };
  }

  avgSupportOf(entries) {
    let sum = 0;
    let n = 0;
    for (const [, v] of entries) { sum += Number(v) || 0; n += 1; }
    return n ? sum / n : 0;
  }

  // Что получилось и что нет за закончившийся день. Вызывать до перехода на новый день.
  dayFeedback(day = this.day) {
    const ds = this.dayStart ?? {};
    const good = [];
    const bad = [];

    const completed = this.promises.filter((p) => String(p.status) === "completed" && Number(p.completed_day) === day);
    const learned = this.infosOfDay(day);
    const made = this.promisesOfDay(day);
    const printed = Math.max(0, this.printedTotal - Number(ds.printed ?? this.printedTotal));
    const gave = Math.max(0, this.distributedTotal - Number(ds.distributed ?? this.distributedTotal));
    const startSupport = new Map(ds.support ?? []);
    const supportDelta = Math.round((this.avgSupportOf(this.support) - this.avgSupportOf(startSupport)) * 10) / 10;

    for (const p of completed) {
      const groups = (p.audience ?? []).map((g) => this.GROUP_NAMES.get(String(g)) ?? String(g));
      good.push({
        icon: "✅",
        title: `Выполнено: «${p.title}»`,
        detail: groups.length ? `Поддержка выросла: ${this.sj(", ", groups)}.` : "Обещание закрыто.",
      });
    }
    if (learned.length) {
      good.push({
        icon: "📓",
        title: `Узнал ${learned.length} ${learned.length === 1 ? "факт" : learned.length < 5 ? "факта" : "фактов"}`,
        detail: "Эти сведения пригодятся в разговорах и прогнозах.",
      });
    }
    if (printed > 0) {
      good.push({ icon: "🖨", title: `Напечатал ${printed} листовок`, detail: "Кампания обеспечена материалом." });
    }
    if (gave > 0) {
      good.push({ icon: "📨", title: `Раздал ${gave} листовок`, detail: "Город вспоминает твои обещания." });
    }
    if (made.length) {
      good.push({
        icon: "📝",
        title: `Взял ${made.length} ${made.length === 1 ? "обещание" : made.length < 5 ? "обещания" : "обещаний"}`,
        detail: "Теперь главное — успеть к дедлайнам.",
      });
    }
    if (supportDelta >= 1) {
      good.push({ icon: "⭐", title: `Поддержка выросла на +${supportDelta}%`, detail: "Жители заметили дела, а не слова." });
    }
    const plan = this.selectedStrategy();
    if (plan.id) {
      const steps = this.strategySteps(plan);
      if (steps.length > 0 && steps.every((s) => s.done)) {
        good.push({ icon: "🧭", title: "План дня выполнен", detail: `«${plan.title}» закрыт полностью.` });
      }
    }

    const dueToday = this.activePromises().filter((p) => Number(p.deadline) <= day);
    for (const p of dueToday) {
      bad.push({
        icon: "❌",
        title: `Не успел: «${p.title}»`,
        detail: `Дедлайн был день ${p.deadline}. Обещание сорвётся, поддержка упадёт.`,
      });
    }
    const dueTomorrow = this.activePromises().filter((p) => Number(p.deadline) === day + 1);
    for (const p of dueTomorrow) {
      bad.push({ icon: "⏳", title: `Завтра дедлайн: «${p.title}»`, detail: "Остался один день — начни с него утром." });
    }
    if (this.paperUnread()) {
      bad.push({ icon: "📰", title: "Газета не прочитана", detail: "Пропустил подсказку о завтрашней повестке." });
    }
    if (gave === 0 && this.leaflets > 0 && this.isUnlocked("campaigning")) {
      bad.push({ icon: "📄", title: `Листовки не розданы: ${this.leaflets} шт.`, detail: "Напомни о себе — иначе материалы лежат зря." });
    }
    if (supportDelta <= -1) {
      bad.push({ icon: "📉", title: `Поддержка упала на ${supportDelta}%`, detail: "Провалы и бездействие запоминаются." });
    }
    const nextPlanStep = plan.id ? this.strategyNextStep(plan) : null;
    const nextPlanToday = !!nextPlanStep && (!Array.isArray(nextPlanStep.day)
      || (this.day >= Number(nextPlanStep.day[0] ?? 1) && this.day <= Number(nextPlanStep.day[1] ?? nextPlanStep.day[0] ?? 1)));
    if (nextPlanToday && this.minutesLeft() >= 60) {
      const hours = Math.floor(this.minutesLeft() / 60);
      bad.push({ icon: "🕗", title: `День закончился рано: осталось ${hours} ч`, detail: "На сегодня в плане ещё есть дело — можно было успеть." });
    }
    for (const [tid, v] of [...this.agenda.entries()].filter(([, val]) => Number(val) >= 70).sort((a, b) => Number(b[1]) - Number(a[1])).slice(0, 2)) {
      bad.push({
        icon: "🔥",
        title: `${this.topicIcon(tid)} ${this.topicName(tid)}: ${Math.round(v)}%`,
        detail: "Проблема обостряется — о ней говорят в городе.",
      });
    }
    const next = plan.id ? this.strategyNextStep(plan) : null;
    if (next?.late) {
      bad.push({ icon: "🧭", title: "План отстаёт", detail: `Просрочен шаг: ${next.title ?? "следующий"}.` });
    }

    const verdict = completed.length > 0 || (good.length >= 2 && bad.length === 0)
      ? { tone: "good", icon: "🌟", title: "Сильный день" }
      : bad.length > good.length
        ? { tone: "bad", icon: "🌧", title: "Тяжёлый день" }
        : { tone: "warn", icon: "🌤", title: "Ровный день" };

    return {
      day,
      verdict,
      good: good.slice(0, 8),
      bad: bad.slice(0, 7),
      stats: {
        learned: learned.length,
        made: made.length,
        completed: completed.length,
        printed,
        gave,
        supportDelta,
      },
    };
  }

  agendaLine() {
    const parts = [];
    for (const [tid, v] of this.agenda) {
      parts.push(`${this.topicIcon(tid)} ${this.topicName(tid)} ${v} (${this.agendaStage(v)})`);
    }
    return this.sj(" | ", parts);
  }

  applyDayEvents(forDay) {
    for (const e of this.D.events?.events ?? []) {
      if ((e.day ?? 0) === forDay) {
        const t = String(e.topic ?? "");
        if (this.agenda.has(t)) {
          this.agenda.set(t, Math.min(100, (this.agenda.get(t) ?? 0) + (e.delta ?? 10)));
        }
      }
    }
    // Утренняя дилемма: одно решение в день, связанное с событием повестки.
    const dilemma = (this.D.dilemmas?.dilemmas ?? []).find((d) =>
      Number(d.day) === forDay && !this.dilemmasSeen.includes(String(d.id)));
    if (dilemma) this.pendingDilemma = dilemma;
    // дороги после дня 5 дорожают
    if (forDay >= 6) {
      // цена обрабатывается в fulfill (наценка)
    }
  }

  dilemmaById(id) {
    return (this.D.dilemmas?.dilemmas ?? []).find((d) => String(d.id) === String(id)) ?? null;
  }

  dilemmaOption(d, optionId) {
    return (d?.options ?? []).find((o) => String(o.id) === String(optionId)) ?? null;
  }

  dilemmaAvailable(opt) {
    if (!opt) return false;
    const cost = Number(opt.money ?? 0);
    return this.money + cost >= 0;
  }

  resolveDilemma(optionId) {
    const d = this.pendingDilemma;
    if (!d) return "Сейчас нет решения, которое нужно принять.";
    const opt = this.dilemmaOption(d, optionId);
    if (!opt) return "Нет такого варианта.";
    if (!this.dilemmaAvailable(opt)) {
      return `Не хватает денег: нужно ${Math.abs(Number(opt.money ?? 0))}€, есть ${this.money}€.`;
    }
    const changes = [];
    const moneyDelta = Number(opt.money ?? 0);
    if (moneyDelta !== 0) {
      this.money += moneyDelta;
      changes.push(`${moneyDelta > 0 ? "+" : ""}${moneyDelta}€`);
    }
    for (const [gid, delta] of Object.entries(opt.support ?? {})) {
      const key = String(gid);
      if (!this.support.has(key)) continue;
      const before = this.support.get(key) ?? 30;
      const after = Math.max(0, Math.min(100, before + Number(delta)));
      this.support.set(key, after);
      if (after !== before) {
        const name = this.GROUP_NAMES.get(key) ?? key;
        changes.push(`${name} ${after - before > 0 ? "+" : ""}${after - before}%`);
      }
    }
    for (const [tid, delta] of Object.entries(opt.agenda ?? {})) {
      const key = String(tid);
      if (!this.agenda.has(key)) continue;
      const before = this.agenda.get(key) ?? 15;
      this.agenda.set(key, Math.max(5, Math.min(100, before + Number(delta))));
    }
    if (opt.creates_promise) {
      const before = this.promises.length;
      const msg = this.makePromiseSilent(String(opt.creates_promise));
      if (this.promises.length > before) {
        const p = this.promises[this.promises.length - 1];
        changes.push(`📝 «${p.title}» до дня ${p.deadline} · ${p.cost ?? 0}€`);
        if (Number(p.cost ?? 0) > this.money) {
          changes.push(`⚠ Не хватит ${Number(p.cost ?? 0) - this.money}€ — обещание может сорваться`);
        }
      } else if (msg) {
        changes.push(`📝 ${msg}`);
      }
    }
    this.dilemmasSeen.push(String(d.id));
    this.lastDilemma = {
      day: this.day,
      title: String(d.title ?? ""),
      option: String(opt.text ?? ""),
      result: String(opt.result ?? ""),
      changes,
    };
    this.pendingDilemma = null;
    this.morningNotes.push(`⚖ ${d.title}: ${opt.text}`);
    this.stateChanged();
    return `${opt.result}${changes.length ? `\n\n${changes.join(" · ")}` : ""}`;
  }

  expirePromises(forDay = this.day) {
    for (const p of this.promises) {
      if ((p.status === "promised" || p.status === "progress") && this.day > p.deadline) {
        p.status = "broken";
        p.broken_day = forDay;
        for (const g of p.audience ?? []) {
          const gs = String(g);
          if (this.support.has(gs)) this.support.set(gs, Math.max(0, (this.support.get(gs) ?? 0) - 8));
        }
      }
    }
  }

  // ---------- действия ----------

  travelTo(locId) {
    if (this.gameOver) return "Игра окончена.";
    if (locId === this.currentLocation) return "Ты уже здесь.";
    const c = this.travelCost(this.currentLocation, locId);
    const dur = c[0];
    const price = c[1];
    if (this.money < price) return `Не хватает денег на поездку (${price}€).`;
    this.money -= price;
    this.currentLocation = locId;
    const warn = this.advanceTime(dur);
    let msg = `${this.locIcon(locId)} ${this.locationName(locId)}. Поездка ${dur} мин, ${price}€.`;
    if (warn !== "") msg += "\n\n" + warn;
    return msg;
  }

  locIcon(lid) {
    for (const l of this.D.locations?.locations ?? []) {
      if (l.id === lid) return String(l.icon ?? "📍");
    }
    return "📍";
  }

  applyDialogue(npcId, dlg, opt) {
    if (this.gameOver) return "Игра окончена.";
    const cost = dlg.time_cost ?? 20;
    const out = [];
    const n = this.npcById(npcId);
    out.push(`💬 ${n.name ?? "?"} (${n.profession ?? ""}), −${cost} мин.`);
    for (const iid of opt.give_info ?? []) out.push(...this.gainInfo(String(iid), npcId));
    for (const cid of opt.confirms ?? []) out.push(...this.confirmInfos([String(cid)]));
    for (const pid of opt.unlock_promises ?? []) {
      const ps = String(pid);
      if (!this.unlockedPromises.includes(ps)) {
        this.unlockedPromises.push(ps);
        const t = this.templateById(ps);
        out.push(`📝 Доступно обещание: «${t.title ?? ps}»`);
      }
      if (this.unlockMechanic("promises")) out.push(this.mechToast("promises"));
    }
    if (opt.creates_promise) {
      const cp = this.makePromiseSilent(String(opt.creates_promise));
      if (cp !== "") out.push(cp);
      if (this.unlockMechanic("promises")) out.push(this.mechToast("promises"));
    }
    if (opt.set_flag) {
      this.flags[String(opt.set_flag)] = true;
      out.push("🤝 Флаг: " + String(opt.set_flag));
    }
    const dr = opt.rel ?? 0;
    const pr = this.rel.get(npcId);
    if (dr !== 0 && pr !== undefined) this.rel.set(npcId, pr + dr);
    if (!this.talkedTo.includes(npcId)) this.talkedTo.push(npcId);
    if (this.unlockMechanic("talking")) out.push(this.mechToast("talking"));
    out.push("");
    out.push(String(opt.result ?? ""));
    const warn = this.advanceTime(cost);
    if (warn !== "") out.push("\n" + warn);
    return this.sj("\n", out);
  }

  makePromise(tid) {
    if (this.gameOver) return "Игра окончена.";
    const t = this.templateById(tid);
    if (!t.id && !t.title) return "Нет такого обещания.";
    const existing = this.promiseByTemplate(tid);
    if (existing) {
      if (existing.status === "completed") return "Это обещание уже выполнено — повторно его не дают.";
      if (existing.status !== "broken") return "Это обещание уже активно. Старые обещания не исчезают!";
    }
    if (this.activePromises().length >= 8) return "Слишком много активных обещаний (8). Выполни старые!";
    this.uid += 1;
    this.promises.push({
      uid: `pr${this.uid}`,
      template: tid,
      title: String(t.title),
      topic: String(t.topic),
      audience: [...(t.audience ?? [])],
      cost: t.cost ?? 0,
      ftime: t.time_cost ?? 0,
      deadline: (t.deadline ?? 0) > 7 ? this.day + 6 : (t.deadline ?? 0),
      needs_kol: !!t.needs_kol,
      status: "promised",
      created_day: this.day,
      memory: 50,
      visibility: 20,
    });
    // Печать нужна для кампании и должна быть доступна сразу после первого обещания.
    this.unlockMechanic("printing");
    const warn = this.advanceTime(15);
    const back = this.promises[this.promises.length - 1];
    let msg = `📝 Обещание дано: «${t.title}» (день ${this.day}, дедлайн день ${back.deadline}). Подумай: сможешь ли выполнить?`;
    if (warn !== "") msg += "\n\n" + warn;
    return msg;
  }

  // Обещание прямо из диалога: без лишней траты времени (разговор уже оплачен).
  makePromiseSilent(tid) {
    if (this.gameOver) return "";
    const t = this.templateById(tid);
    if (!t.id && !t.title) return "";
    const existing = this.promiseByTemplate(tid);
    if (existing) {
      if (existing.status === "completed") return "(это обещание уже выполнено)";
      if (existing.status !== "broken") return "(это обещание уже дано)";
    }
    if (this.activePromises().length >= 8) return "(слишком много обещаний — сначала выполни старые)";
    this.uid += 1;
    this.promises.push({
      uid: `pr${this.uid}`,
      template: tid,
      title: String(t.title),
      topic: String(t.topic),
      audience: [...(t.audience ?? [])],
      cost: t.cost ?? 0,
      ftime: t.time_cost ?? 0,
      deadline: (t.deadline ?? 0) > 7 ? this.day + 6 : (t.deadline ?? 0),
      needs_kol: !!t.needs_kol,
      status: "promised",
      created_day: this.day,
      memory: 50,
      visibility: 20,
    });
    this.stateChanged();
    this.unlockMechanic("printing");
    return `✅ Новое обещание: «${t.title}»`;
  }

  promiseCost(p) {
    let cost = p.cost ?? 0;
    if (p.template === "p_roads" && this.day >= 6) cost += 300; // смета сгорела
    return cost;
  }

  // Пустая строка — обещание можно выполнить. Иначе причина, по которой нельзя.
  promiseBlockReason(p) {
    if (!(p.status === "promised" || p.status === "progress")) return "Обещание уже закрыто.";
    if (p.needs_kol && !this.flags.kol_support) return "Нужна поддержка Кольцова в мэрии";
    const cost = this.promiseCost(p);
    if (this.money < cost) return `Не хватает €${cost - this.money}`;
    if (this.minutesLeft() < (p.ftime ?? 0)) return `Не хватает времени (${p.ftime ?? 0} мин)`;
    return "";
  }

  fulfillPromise(uid) {
    if (this.gameOver) return "Игра окончена.";
    for (const p of this.promises) {
      if (p.uid !== uid) continue;
      if (!(p.status === "promised" || p.status === "progress")) return `Обещание уже закрыто (${p.status}).`;
      if (p.needs_kol && !this.flags.kol_support) {
        return "Нужна поддержка Кольцова! Договорись с ним в мэрии (день 1–5), иначе проект не пройдёт совет.";
      }
      let cost = p.cost ?? 0;
      if (p.template === "p_roads" && this.day >= 6) cost += 300; // смета сгорела
      if (this.money < cost) return `Не хватает денег: нужно ${cost}€, есть ${this.money}€.`;
      if (this.minutesLeft() < (p.ftime ?? 0)) return "Не хватает времени сегодня. Приходи завтра.";
      this.money -= cost;
      p.status = "completed";
      p.completed_day = this.day;
      const boost = 8;
      for (const g of p.audience ?? []) {
        const gs = String(g);
        if (this.support.has(gs)) this.support.set(gs, Math.min(100, (this.support.get(gs) ?? 0) + boost));
      }
      const t = String(p.topic ?? "");
      if (this.agenda.has(t)) this.agenda.set(t, Math.max(5, (this.agenda.get(t) ?? 0) - 12)); // проблема решена — приоритет падает
      const warn = this.advanceTime(p.ftime ?? 0);
      const groups = (p.audience ?? []).map((g) => this.GROUP_NAMES.get(String(g)) ?? String(g));
      let msg = `✅ Выполнено: «${p.title}» (−${cost}€, −${p.ftime} мин). Поддержка ${this.sj(", ", groups)} выросла!`;
      if (warn !== "") msg += "\n\n" + warn;
      return msg;
    }
    return "Обещание не найдено.";
  }

  printLeaflets() {
    if (this.gameOver) return "Игра окончена.";
    const tc = this.D.travel?.costs?.print_100 ?? [30, 150];
    const dur = tc[0];
    const price = tc[1];
    if (this.money < price) return `Нужно ${price}€, а есть ${this.money}€.`;
    if (this.minutesLeft() < dur) return "Не хватает времени сегодня.";
    this.money -= price;
    this.leaflets += 100;
    this.printedTotal += 100;
    this.unlockMechanic("campaigning"); // тост покажет мир через drainUnlocks
    const warn = this.advanceTime(dur);
    let msg = `🖨 Напечатано 100 листовок (−${price}€, −${dur} мин). Всего: ${this.leaflets}.`;
    if (warn !== "") msg += "\n\n" + warn;
    return msg;
  }

  leafletTargets() {
    const rank = (p) => (p.status === "completed" ? 1 : 0);
    return this.promises
      .filter((p) => ["promised", "progress", "completed"].includes(String(p.status ?? "")))
      .sort((a, c) => rank(a) - rank(c) || Number(a.deadline ?? 0) - Number(c.deadline ?? 0));
  }

  leafletModeInfo(mode) {
    if (String(mode) === "mass") {
      return {
        id: "mass", title: "Массовый разброс", icon: "📮", amount: 20, time: 4,
        memory: 2, memoryHome: 3, visibility: 2.4, visibilityHome: 4, support: 0.2, supportHome: 0.4,
      };
    }
    return {
      id: "hand", title: "Вручить лично", icon: "🤝", amount: 10, time: 6,
      memory: 2.5, memoryHome: 3.5, visibility: 3, visibilityHome: 4.5, support: 0.3, supportHome: 0.6,
    };
  }

  canHandTo(npcId) {
    const id = String(npcId ?? "");
    return !id || Number(this.handUsedDay?.[id] ?? -1) !== this.day;
  }

  canUseBox(boxId) {
    const id = String(boxId ?? "");
    return !id || Number(this.boxUsedDay?.[id] ?? -1) !== this.day;
  }

  leafletEffect(mode, p) {
    const info = this.leafletModeInfo(mode);
    const home = this.topicHome(String(p.topic ?? "")) === this.currentLocation;
    const active = p.status === "promised" || p.status === "progress";
    return {
      home,
      active,
      memory: home ? info.memoryHome : info.memory,
      visibility: active ? (home ? info.visibilityHome : info.visibility) : 0,
      support: active ? (home ? info.supportHome : info.support) : 0,
    };
  }

  leafletPreview(mode) {
    const info = this.leafletModeInfo(mode);
    const targets = this.leafletTargets().map((p) => {
      const effect = this.leafletEffect(mode, p);
      const memory = Number(p.memory ?? 50);
      const visibility = Number(p.visibility ?? 20);
      const memoryAfter = Math.min(100, memory + effect.memory);
      const visibilityAfter = Math.min(100, visibility + effect.visibility);
      return {
        uid: p.uid,
        template: p.template,
        title: String(p.title ?? "Обещание"),
        topic: String(p.topic ?? ""),
        status: String(p.status ?? ""),
        audience: [...(p.audience ?? [])],
        deadline: Number(p.deadline ?? 0),
        memory,
        memoryAfter,
        memoryGain: memoryAfter - memory,
        visibility,
        visibilityAfter,
        visibilityGain: visibilityAfter - visibility,
        supportGain: effect.support,
        home: effect.home,
        active: effect.active,
      };
    });
    return {
      mode: info,
      targets,
      leaflets: this.leaflets,
      location: this.currentLocation,
      homeHit: targets.some((t) => t.home),
    };
  }

  distribute(mode, opts = {}) {
    this.lastDistribution = null;
    if (this.gameOver) return "Игра окончена.";
    const preview = this.leafletPreview(mode);
    if (preview.targets.length === 0) return "Сначала дай хоть одно обещание — разносить нечего.";
    const activeCount = preview.targets.filter((t) => t.active).length;
    const info = preview.mode;
    const npcId = String(opts.npcId ?? "");
    const boxId = String(opts.boxId ?? "");
    if (info.id === "hand" && !this.canHandTo(npcId)) {
      return "Сегодня этому человеку ты уже вручал листовки. Приходи завтра.";
    }
    if (info.id === "mass" && !this.canUseBox(boxId)) {
      return "В этот ящик ты уже кидал листовки сегодня. Найди другой.";
    }
    if (this.leaflets < info.amount) {
      return `Нужно ${info.amount} листовок, а у тебя ${this.leaflets}. Напечатай в офисе.`;
    }
    if (this.minutesLeft() < info.time) return `Нужно ${info.time} мин, а осталось ${this.minutesLeft()}.`;

    this.leaflets = Math.max(0, this.leaflets - info.amount);
    this.distributedTotal += info.amount;
    for (const t of preview.targets) {
      const p = this.promises.find((x) => String(x.uid) === String(t.uid));
      if (!p) continue;
      p.memory = t.memoryAfter;
      if (!t.active) continue;
      p.visibility = t.visibilityAfter;
      for (const g of p.audience ?? []) {
        const gs = String(g);
        if (this.support.has(gs)) this.support.set(gs, Math.min(100, (this.support.get(gs) ?? 0) + t.supportGain));
      }
    }
    if (info.id === "hand" && npcId) this.handUsedDay[npcId] = this.day;
    if (info.id === "mass" && boxId) this.boxUsedDay[boxId] = this.day;
    const warn = this.advanceTime(info.time);
    const verb = info.id === "hand"
      ? `📨 Вручил ${info.amount} листовок (−${info.amount} шт, −${info.time} мин). Высокая запоминаемость! Обещания помнят лучше.`
      : `📦 Разложил ${info.amount} листовок в ящик (−${info.amount} шт, −${info.time} мин). Охват большой, но запоминают слабо.`;
    let msg = activeCount === 0
      ? (info.id === "hand"
        ? `📨 Напомнил о выполненном (−${info.amount} шт, −${info.time} мин). Память о делах выросла.`
        : `📦 Напомнил о выполненном (−${info.amount} шт, −${info.time} мин). Память о делах выросла.`)
      : verb;
    if (preview.homeHit) msg += " Своя территория — эффект сильнее!";
    if (warn !== "") msg += "\n\n" + warn;
    this.lastDistribution = { ...preview, message: msg };
    return msg;
  }

  // ----- городские дела: заполняют день между обещаниями -----

  activitiesForDay() {
    return this.D.activities?.activities ?? [];
  }

  activityById(id) {
    return this.activitiesForDay().find((a) => String(a.id) === String(id)) ?? null;
  }

  activityUsedToday(a) {
    return Number(this.activityUsedDay?.[String(a?.id ?? "")] ?? -1) === this.day;
  }

  // Доступно ли дело сейчас: место, часы, деньги, время, повтор за день.
  activityAvailable(a, loc = this.currentLocation) {
    if (!a) return { ok: false, reason: "Дело не найдено." };
    if (this.gameOver) return { ok: false, reason: "Игра окончена." };
    if (this.activityUsedToday(a)) return { ok: false, reason: "Сегодня уже сделано." };
    const dmin = Number(a.day_min ?? 1);
    const dmax = Number(a.day_max ?? 7);
    if (this.day < dmin || this.day > dmax) {
      return { ok: false, reason: dmin === dmax ? `Доступно в день ${dmin}.` : `Доступно в дни ${dmin}–${dmax}.` };
    }
    const from = Number(a.from ?? 0);
    const to = Number(a.to ?? 24);
    const hour = this.minutes / 60;
    if (hour < from) return { ok: false, reason: `Доступно с ${from}:00.` };
    if (hour >= to) return { ok: false, reason: `Уже поздно — до ${to}:00.` };
    if (String(loc) !== String(a.loc)) {
      const place = String(a.loc) === "city" ? "Улицы центра" : this.locationName(String(a.loc));
      return { ok: false, reason: `Нужно быть: ${place}.` };
    }
    const cost = Number(a.money ?? 0);
    if (this.money < cost) return { ok: false, reason: `Нужно ${cost}€, а есть ${this.money}€.` };
    const dur = Number(a.time ?? 0);
    if (this.minutesLeft() < dur) return { ok: false, reason: `Нужно ${dur} мин, а осталось ${this.minutesLeft()}.` };
    return { ok: true, reason: "" };
  }

  // Список дел с готовностью — для телефона и подсказок.
  activitiesAt(loc = this.currentLocation) {
    return this.activitiesForDay().map((a) => ({
      activity: a,
      available: this.activityAvailable(a, loc).ok,
      reason: this.activityAvailable(a, loc).reason,
      usedToday: this.activityUsedToday(a),
    }));
  }

  availableActivities(loc = this.currentLocation) {
    return this.activitiesAt(loc).filter((x) => x.available).map((x) => x.activity);
  }

  addSupport(group, amount) {
    const g = String(group);
    if (!this.support.has(g)) return 0;
    const before = Number(this.support.get(g) ?? 0);
    const after = Math.max(0, Math.min(100, before + Number(amount ?? 0)));
    this.support.set(g, after);
    return Math.round(after - before);
  }

  doActivity(id) {
    if (this.gameOver) return "Игра окончена.";
    const a = this.activityById(id);
    const av = this.activityAvailable(a);
    if (!av.ok) return av.reason;
    const cost = Number(a.money ?? 0);
    const dur = Number(a.time ?? 0);
    this.money -= cost;
    this.activityUsedDay[String(a.id)] = this.day;

    const gained = [];
    for (const [group, amount] of Object.entries(a.support ?? {})) {
      const d = this.addSupport(group, Number(amount));
      if (d !== 0) gained.push(`${this.GROUP_NAMES.get(String(group)) ?? String(group)} ${d > 0 ? "+" : ""}${d}`);
    }
    let touched = 0;
    const mem = Number(a.memory ?? 0);
    const vis = Number(a.visibility ?? 0);
    if (mem || vis) {
      for (const p of this.activePromises()) {
        if (mem) p.memory = Math.min(100, Number(p.memory ?? 50) + mem);
        if (vis) p.visibility = Math.min(100, Number(p.visibility ?? 20) + vis);
        touched += 1;
      }
    }

    const warn = this.advanceTime(dur);
    this.lastActivity = {
      id: String(a.id), title: String(a.title ?? ""), day: this.day,
      gained, memory: touched ? mem : 0,
    };
    let msg = `${a.icon ?? "🌆"} ${a.title} (−${dur} мин${cost ? `, −${cost}€` : ""}).`;
    if (gained.length) msg += ` Поддержка: ${this.sj(", ", gained)}.`;
    if (mem && touched) msg += ` Память об обещаниях +${mem}.`;
    if (warn !== "") msg += "\n\n" + warn;
    return msg;
  }

  studyNotes() {
    if (this.gameOver) return "Игра окончена.";
    const warn = this.advanceTime(10);
    let msg = "📓 Заметки изучены (−10 мин).\n" + this.journalText();
    if (warn !== "") msg += "\n\n" + warn;
    return msg;
  }

  journalText() {
    if (this.infoCollected.length === 0) {
      return "Пока пусто. Поговори с жителями, специалистами, журналистом.";
    }
    const lines = [];
    for (const iid of this.infoCollected) {
      const inf = this.infoById(String(iid));
      if (!inf.text && !inf.topic) continue;
      lines.push(`• [${this.topicName(String(inf.topic ?? ""))}] ${inf.text ?? ""} (надёжность ${Math.round(Number(inf.reliability ?? 0.8) * 100)}%)\n  🔮 ${inf.hint ?? ""}`);
    }
    return this.sj("\n", lines);
  }

  todayPaper() {
    for (const p of this.D.newspaper?.papers ?? []) {
      if ((p.day ?? 0) === this.day) {
        // Город помнит вчерашние дела: газета дописывает их к утренней заметке.
        const paper = { ...p };
        const done = this.promises.filter((x) => String(x.status) === "completed");
        const broken = this.promises.filter((x) => String(x.status) === "broken");
        if (this.day >= 2) {
          const y = done.filter((x) => Number(x.completed_day) === this.day - 1).map((x) => `«${x.title}»`);
          if (y.length) paper.body = `${paper.body ?? ""} Вчера депутат закрыл: ${y.join(", ")}.`;
          const b = broken.filter((x) => Number(x.broken_day) === this.day - 1).map((x) => `«${x.title}»`);
          if (b.length) paper.body = `${paper.body ?? ""} Не сдержал слово: ${b.join(", ")}.`;
        }
        if (this.day === 7 && (done.length || broken.length)) {
          paper.body = `${paper.body ?? ""} Итог недели: выполнено ${done.length}, провалено ${broken.length}.`;
        }
        return paper;
      }
    }
    return {};
  }

  morningBrief() {
    const p = this.todayPaper();
    const lines = [`☀️ ${this.dayName()}, день ${this.day}/7. Время ${this.timeStr()}, бюджет ${this.money}€.`];
    if (p.headline || p.body) lines.push(`📰 «${p.headline ?? ""}»\n${p.body ?? ""}`);
    lines.push("📊 " + this.agendaLine());
    const rem = [];
    for (const pr of this.activePromises()) rem.push(`«${pr.title}» до дня ${pr.deadline} [${pr.status}]`);
    if (rem.length === 0) lines.push("Активных обещаний нет.");
    else lines.push("Активные обещания: " + this.sj("; ", rem));
    return this.sj("\n", lines);
  }

  locationFlavor(lid) {
    for (const l of this.D.locations?.locations ?? []) {
      if (l.id === lid) {
        const fb = l.flavor_by_day ?? {};
        if (fb[String(this.day)]) return String(fb[String(this.day)]);
        return String(l.desc ?? "");
      }
    }
    return "";
  }

  // ---------- выборы ----------

  templateImportance(tid) {
    const t = this.templateById(tid);
    return t.importance ?? 1;
  }

  // Прогноз «если бы выборы были сегодня» — для игрока, без изменения состояния.
  campaignForecast() {
    let points = 0;
    let completed = 0;
    let broken = 0;
    let active = 0;
    for (const p of this.promises) {
      const imp = this.templateImportance(String(p.template ?? ""));
      if (String(p.status ?? "") === "completed") {
        points += imp * (1 + Number(p.memory ?? 50) / 100);
        completed += 1;
      } else {
        points -= imp * 1.5;
        if (Number(p.visibility ?? 20) >= 50) points -= imp * Number(p.visibility ?? 20) / 100;
        if (String(p.status ?? "") === "broken") broken += 1;
        else active += 1;
      }
    }
    const pred = this.predictedTopics();
    points += pred.length * 1.5;
    let sum = 0;
    for (const v of this.support.values()) sum += Number(v) || 0;
    const avg = this.support.size ? Math.round(sum / this.support.size) : 0;
    points += avg / 20;
    if (this.flags.kol_support) points += 1;
    const risk = broken + active;
    const win = points >= 11 && risk <= 2;
    const progress = Math.max(0, Math.min(100, Math.round(points / 11 * 100)));
    const tone = win ? "good" : points >= 8 && risk <= 2 ? "warn" : points >= 5 ? "warn" : "bad";
    const title = win
      ? "Победа на сегодня"
      : points >= 8 && risk <= 2
        ? "На грани"
        : points >= 5
          ? "Набираешь ход"
          : "Пока позади";
    const hint = win
      ? "Если бы выборы были сегодня, ты бы победил. Не набери больше двух провалов."
      : risk > 2
        ? `Слишком много незакрытых обещаний: ${risk}. Люди простят не всё.`
        : "Закрывай обещания и напоминай о них листовками — рейтинг кампании растёт.";
    return { points, progress, win, tone, title, hint, completed, broken, active, risk, avgSupport: avg };
  }

  runElection() {
    this.gameOver = true;
    this.dedupeCompletedPromises();
    let completed = 0;
    let broken = 0;
    for (const p of this.promises) {
      if (p.status === "completed") completed += 1;
      else if (p.status === "broken") broken += 1;
      else {
        p.status = "broken"; // невыполненное к выборам = нарушено
        broken += 1;
      }
    }
    // решённые темы: есть выполненное обещание
    const resolved = [];
    for (const t of this.D.topics?.topics ?? []) {
      const tid = String(t.id);
      for (const p of this.promises) {
        if (String(p.topic ?? "") === tid && String(p.status ?? "") === "completed") {
          if (!resolved.includes(tid)) resolved.push(tid);
        }
      }
    }
    // скрытая оценка качества кампании (игроку не показывается)
    let points = 0.0;
    for (const p of this.promises) {
      const imp = this.templateImportance(String(p.template ?? ""));
      if (String(p.status ?? "") === "completed") {
        points += imp * (1.0 + (p.memory ?? 50) / 100.0);
      } else {
        points -= imp * 1.5;
        if ((p.visibility ?? 20) >= 50) points -= imp * (p.visibility ?? 20) / 100.0; // позор разрекламированного провала
      }
    }
    const pred = this.predictedTopics();
    points += pred.length * 1.5;
    let avgSup = 0;
    if (this.support.size > 0) {
      let s = 0;
      for (const v of this.support.values()) s += v;
      avgSup = Math.trunc(s / this.support.size);
    }
    points += avgSup / 20.0;
    if (this.flags.kol_support) points += 1.0;
    const win = points >= 11.0 && broken <= 2 && completed >= 1;
    const supportCopy = new Map(this.support);
    const promisesCopy = this.promises.map((p) => ({ ...p }));
    this.election = {
      completed, broken,
      avg_support: avgSup, win,
      resolved, predicted: pred,
      support: supportCopy, promises: promisesCopy,
    };
    for (const f of this.onGameEnded) f(win);
    this.stateChanged();
  }

  electionText() {
    const e = this.election;
    if (!e || !Object.keys(e).length) return "Выборы ещё не прошли.";
    const lines = ["🗳 ВЫБОРЫ. Неделя закончена."];
    lines.push(`Ты обещал: ${this.promises.length} | Выполнил: ${e.completed ?? 0} | Провалил: ${e.broken ?? 0}`);
    lines.push("");
    const res = e.resolved ?? [];
    if (res.length === 0) lines.push("Решённых проблем нет.");
    else {
      lines.push("Проблемы, которые решил:");
      for (const tid of res) lines.push(`✓ ${this.topicIcon(String(tid))} ${this.topicName(String(tid))}`);
    }
    const missed = [];
    for (const t of this.D.topics?.topics ?? []) {
      const tid = String(t.id);
      if (!res.includes(tid) && ((this.agenda.get(tid) ?? 0) >= 50 || this.hasBrokenTopic(tid))) missed.push(tid);
    }
    if (missed.length > 0) {
      lines.push("Проблемы, которые упустил:");
      for (const tid of missed) lines.push(`✗ ${this.topicIcon(String(tid))} ${this.topicName(String(tid))}`);
    }
    const pred = e.predicted ?? [];
    if (pred.length > 0) {
      const pn = pred.map((tid) => this.topicName(String(tid)));
      lines.push("Ты заранее разгадал: " + this.sj(", ", pn) + ". Город это ценит.");
    }
    lines.push("");
    lines.push("Жители помнят твои обещания.");
    lines.push("");
    if (e.win) {
      lines.push("🎉 ПОБЕДА! Ты переизбран. Тебя помнят по делам, а не по словам.");
    } else {
      lines.push("💔 ПОРАЖЕНИЕ. Городу нужны были дела.");
      if ((e.completed ?? 0) < 3) lines.push("Совет: два дешёвых обещания — не кампания. Решай значимые проблемы и доводи до конца.");
      if ((e.broken ?? 0) > 2) lines.push("Совет: не давай обещаний, которые не потянешь. Люди помнят каждый провал.");
      if (pred.length === 0) lines.push("Совет: слушай людей раньше — кто предсказал повестку, тот успел первым.");
    }
    return this.sj("\n", lines);
  }

  hasBrokenTopic(tid) {
    return this.promises.some((p) => String(p.topic ?? "") === tid && String(p.status ?? "") === "broken");
  }

  // ---------- сейвы ----------

  saveGame() {
    const data = {
      day: this.day, minutes: this.minutes, money: this.money, leaflets: this.leaflets,
      current_location: this.currentLocation, info: this.infoCollected,
      unlocked: this.unlockedPromises, promises: this.promises,
      agenda: [...this.agenda.entries()], support: [...this.support.entries()], rel: [...this.rel.entries()],
      flags: this.flags, paper_read: this.paperRead,
      uid: this.uid, game_over: this.gameOver, election: { ...this.election, support: this.election?.support ? [...this.election.support.entries()] : [] },
      talked: this.talkedTo, printed: this.printedTotal, gave: this.distributedTotal,
      hand_used: this.handUsedDay, box_used: this.boxUsedDay,
      activity_used: this.activityUsedDay,
      tut: this.tut, mechs: this.unlocked,
      info_state: this.infoState, info_source: this.infoSource, info_day: this.infoDay,
      strategy: this.strategy, strategy_news: this.strategyNews, plan_intro: this.planIntroSeen,
      visited: this.visited, hints: this.hintsSeen, paper_seen: this.paperSeen,
      day_start: this.dayStart,
      dilemmas_seen: this.dilemmasSeen, pending_dilemma: this.pendingDilemma?.id ?? "",
    };
    try {
      ls.set(SAVE_KEY, JSON.stringify(data));
      return `💾 Сохранено (день ${this.day}, ${this.timeStr()}).`;
    } catch {
      return "Не смог сохранить.";
    }
  }

  loadGame() {
    const txt = ls.get(SAVE_KEY);
    if (txt === null) return "Сохранения нет.";
    let data;
    try {
      data = JSON.parse(txt);
    } catch {
      return "Сохранение битое.";
    }
    this.day = data.day ?? 1;
    this.minutes = Math.min(Number(data.minutes ?? DAY_START_MIN), DAY_END_MIN - 1);
    this.money = data.money ?? START_MONEY;
    this.leaflets = data.leaflets ?? 0;
    this.currentLocation = String(data.current_location ?? "office");
    this.infoCollected = data.info ?? [];
    this.unlockedPromises = data.unlocked ?? [];
    this.promises = data.promises ?? [];
    this.dedupeCompletedPromises();
    this.handUsedDay = data.hand_used ?? {};
    this.boxUsedDay = data.box_used ?? {};
    this.activityUsedDay = data.activity_used ?? {};
    this.lastActivity = null;
    this.agenda = new Map(data.agenda ?? []);
    this.support = new Map(data.support ?? []);
    this.rel = new Map(data.rel ?? []);
    this.flags = data.flags ?? {};
    this.paperRead = data.paper_read ?? {};
    this.uid = data.uid ?? 0;
    this.gameOver = !!data.game_over;
    this.election = { ...(data.election ?? {}), support: new Map(data.election?.support ?? []) };
    this.talkedTo = data.talked ?? [];
    this.printedTotal = data.printed ?? 0;
    this.distributedTotal = data.gave ?? 0;
    const lt = data.tut ?? { step: 0, done: false, skipped: false, journal: false };
    this.tut = { step: lt.step ?? 0, done: !!lt.done, skipped: !!lt.skipped, journal: !!lt.journal };
    const lu = { talking: false, promises: false, notebook: false, printing: false, campaigning: false, agenda_view: false, budget: false, politicians: false, newspaper: false };
    const su = data.mechs ?? {};
    for (const k of Object.keys(lu)) lu[k] = !!su[k];
    // Старые сохранения: механики, которые уже должны быть открыты по дню.
    if (this.promises.length > 0 || this.printedTotal > 0 || this.leaflets > 0) lu.printing = true;
    if (this.day >= 4) lu.agenda_view = true;
    if (this.day >= 5) lu.budget = true;
    this.unlocked = lu;
    this.infoState = data.info_state ?? {};
    this.infoSource = data.info_source ?? {};
    this.infoDay = data.info_day ?? {};
    this.strategy = String(data.strategy ?? "");
    this.strategyNews = Array.isArray(data.strategy_news) ? data.strategy_news.map(String) : [];
    this.planIntroSeen = !!data.plan_intro;
    this.visited = data.visited ?? [];
    this.hintsSeen = data.hints ?? [];
    this.paperSeen = !!data.paper_seen;
    this.dilemmasSeen = Array.isArray(data.dilemmas_seen) ? data.dilemmas_seen.map(String) : [];
    this.pendingDilemma = this.dilemmaById(data.pending_dilemma);
    this.lastDilemma = null;
    this.dayStart = data.day_start ?? this.daySnapshot();
    this.lastDayFeedback = null;
    this.lastDistribution = null;
    this.stateChanged();
    if (this.gameOver) for (const f of this.onGameEnded) f(!!this.election.win);
    return `📂 Загружено (день ${this.day}, ${this.timeStr()}).`;
  }

  hasSave() {
    return ls.get(SAVE_KEY) !== null;
  }

  resetRun() {
    this.day = 1;
    this.minutes = DAY_START_MIN;
    this.money = START_MONEY;
    this.leaflets = 0;
    this.currentLocation = "office";
    this.infoCollected = [];
    this.unlockedPromises = []; // всё открывается только через разговоры
    this.promises = [];
    this.flags = {};
    this.paperRead = {};
    this.gameOver = false;
    this.election = {};
    this.uid = 0;
    this.agenda = new Map();
    for (const t of this.D.topics?.topics ?? []) this.agenda.set(t.id, t.base ?? 15);
    this.support = new Map();
    for (const g of this.GROUP_NAMES.keys()) this.support.set(g, 30);
    this.rel = new Map();
    for (const n of this.D.npcs?.npcs ?? []) this.rel.set(n.id, 0);
    this.talkedTo = [];
    this.printedTotal = 0;
    this.distributedTotal = 0;
    this.handUsedDay = {};
    this.boxUsedDay = {};
    this.activityUsedDay = {};
    this.lastActivity = null;
    this.tut = { step: 0, done: false, skipped: false, journal: false };
    this.unlocked = { talking: false, promises: false, notebook: false, printing: false, campaigning: false, agenda_view: false, budget: false, politicians: false, newspaper: false };
    this.infoState = {};
    this.infoSource = {};
    this.infoDay = {};
    this.strategy = "";
    this.strategyNews = [];
    this.planIntroSeen = false;
    this.visited = [];
    this.hintsSeen = [];
    this.paperSeen = false;
    this.dilemmasSeen = [];
    this.pendingDilemma = null;
    this.lastDilemma = null;
    this.morningNotes = [];
    this.timeBank = 0.0;
    this.lastUnlocks = [];
    this.lastDistribution = null;
    this.justSlept = false;
    this.lastNight = "";
    this.lastDayFeedback = null;
    this.dayStart = this.daySnapshot();
    this.spawnOverride = null;
    this.stateChanged();
  }
}
