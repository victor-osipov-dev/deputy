// World — порт scripts/world/{world_base,city,interior,player,npc}.gd.
// Мир рисуется каждый кадр в 2D-контекст Babylon DynamicTexture (режим city/interior).

import * as Tex from "./tex.js";
import {
  buildLayout, groundPlan, markingPlan, propPlan,
  FACADE, DOOR_TILE, FACADE_H, TILE, TREE_SPRITE,
  BENCH_TILE, FOUNTAIN_SPRITE, LAMP_TILE, MAILBOX_TILE, BUS_SIGN_TILE,
  ROOF_COLORS,
} from "./city_plan.js";

const PX = Tex.PX;

// ---------- константы city.gd ----------
// (старые константы Modern City больше не используются для города)

// ---------- константы interior.gd ----------

// ---------- world_base.gd ----------
const WALK_MIN_PER_SEC = 1.0 / 0.8; // 1 игровая минута = 0.8 реальной секунды
const IDLE_MIN_PER_SEC = 0.05;
const IDLE_LIMIT = 30.0;
const SPEED = 230.0; // player.gd
const SENSOR_R = 95.0;

export class World {
  constructor(game, ui, canvas) {
    this.game = game;
    this.ui = ui;
    this.canvas = canvas; // HTML canvas (Babylon)
    this.mode = "city"; // city | interior
    this.conf = {};
    this.city = {};
    this.mapId = "city";

    this.player = { x: 460, y: 930, r: 14, vx: 0, vy: 0, stepPhase: 0, frozen: false };
    this.joy = { x: 0, y: 0, active: false };

    this.solids = [];         // {x,y,w,h}
    this.interact = [];       // {x,y,r,kind,...}
    this.ylist = [];          // [{y, draw(ctx)}] сортируется по y
    this.worldLabels = [];    // подписи поверх мира (не перекрываются персонажами)
    this.groundFns = [];      // земляной слой
    this.labelsCity = [];     // подписи рисуются в ysort-проходе
    this.districtRect = null; // {x,y,w,h}
    this.park = null;

    this.cam = { x: 460, y: 930 };
    this.still = 0;
    this.idleWarned = false;
    this.target = null;
    this.rngState = 12345; // _rng.seed = 12345 (для деревьев)
    this.keys = new Set();
    this._npcHour = -1;

    this.view = { w: 1280, h: 720 };
    this.layout = null;      // раскладка города (редактируется редактором)
    this.editorActive = false;
    this.editor = null;      // Editor (src/editor.js)

    // Рендер в 2D-контекст Babylon DynamicTexture создаётся в main.js и передаётся вызовом render(ctx).
  }

  attachInput() {
    // Порт input-маппинга project.godot:
    // A/←, D/→, W/↑, S/↓; E/Space — interact; Tab/Q — phone; Esc — menu.
    const MAP = {
      KeyA: "move_left", ArrowLeft: "move_left",
      KeyD: "move_right", ArrowRight: "move_right",
      KeyW: "move_up", ArrowUp: "move_up",
      KeyS: "move_down", ArrowDown: "move_down",
    };
    window.addEventListener("keydown", (e) => {
      if (e.repeat) return;
      if (this.ui.blocksWorld()) {
        if (e.code === "Escape") {
          const menu = this.ui.modals?.menu;
          if (menu && menu.dim.style.display !== "none") this.ui.toggleMenu();
        }
        return;
      }
      const m = MAP[e.code];
      if (m) {
        // В редакторе стрелки двигают выбранный объект, а не панораму камеры.
        if (this.editorActive && e.code.startsWith("Arrow")) { e.preventDefault(); return; }
        this.keys.add(m);
        if (this.editorActive) e.preventDefault();
        return;
      }
      if (this.editorActive) return; // в редакторе клавиши — редактору
      if (e.code === "KeyE" || e.code === "Space") {
        this.doInteract(this.target);
        e.preventDefault();
      } else if (e.code === "Tab" || e.code === "KeyQ") {
        this.ui.togglePhone();
        e.preventDefault();
      } else if (e.code === "Escape") {
        this.ui.toggleMenu();
        e.preventDefault();
      }
    });
    window.addEventListener("keyup", (e) => {
      const m = MAP[e.code];
      if (m) this.keys.delete(m);
    });
    window.addEventListener("blur", () => this.keys.clear());
  }

  viewW() { return this.canvas.clientWidth || 1280; }
  viewH() { return this.canvas.clientHeight || 720; }

  // отладочный прями ГПСЧ (детерминизм как _rng при seed 12345 не требуется точно,
  // главное — стабильность внутри карты)
  rand() {
    this.rngState = (this.rngState * 1103515245 + 12345) & 0x7fffffff;
    return this.rngState / 0x7fffffff;
  }

  // ================= сборка карт =================

  // Раскладка города: всё, что можно двигать в редакторе, живёт здесь.
  // Замысел — data/city.json; раскладка — его редактируемая копия.
  defaultLayout() {
    return buildLayout(this.city);
  }

  buildCity(layout) {
    this.mode = "city";
    this.mapId = "city";
    this.ui?.clearToasts?.();
    this.city = this.game.D.city ?? {};
    const W = (this.city.size ?? [3200, 2240])[0];
    const H = (this.city.size ?? [3200, 2240])[1];
    this.worldSize = { w: W, h: H };
    this.solids = [];
    this.interact = [];
    this.ylist = [];
    this.worldLabels = [];
    this.groundFns = [];
    this.buildingRects = [];
    this.roadRects = [];
    this.rngState = 12345;
    this.layout = layout ?? this.layout ?? this.game.D.city_layout ?? this.defaultLayout();
    this.layout = this.migrateLayout(this.layout);
    const L = this.layout;

    // Слои: земля → разметка → объекты. Всё считается из одной раскладки.
    this.plan = {
      ground: groundPlan(L),
      markings: markingPlan(L),
      props: propPlan(L, this.city),
    };
    for (const g of this.plan.ground) {
      this.groundFns.push((ctx) => {
        Tex.urbanTiled(ctx, g.tile, g.x, g.y, g.w, g.h);
        if (g.tint) {
          ctx.fillStyle = g.tint;
          ctx.fillRect(g.x, g.y, g.w, g.h);
        }
      });
    }
    for (const m of this.plan.markings) {
      this.groundFns.push((ctx) => { ctx.fillStyle = m.color; ctx.fillRect(m.x, m.y, m.w, m.h); });
    }
    this._walls(W, H);

    const pl = L.plaza;
    this._label("⛲ ПЛОЩАДЬ", pl[0] + 24, pl[1] + pl[3] - 36, 20);
    this.districtRect = { x: L.district[0], y: L.district[1], w: L.district[2], h: L.district[3] };
    const pk = L.park;
    this._label("🌳 " + String(this.city.park?.name ?? "Парк"), pk[0] + 24, pk[1] + pk[3] - 36, 20);

    for (const p of this.plan.props) this._cityProp(p);

    this._spawnNpcsCity();
    this._spawnAmbient();

    this.placePlayer(this.defaultSpawnCity());
    const notes = this.game.enterMap("city");
    for (const n of notes) this.ui.toast(n);
    this.ui.drainUnlocksToasts();
    this.ui.activityArrivalHint();
    this.game.spawnOverride = null;
  }

  // Совместимость со старыми сохранёнными раскладками (миграция НА МЕСТЕ,
  // нельзя пересоздавать массивы: редактор держит ссылки на них при перетаскивании).
  migrateLayout(L) {
    if (!L) return L;
    for (const k of ["roads", "buildings", "houses", "trees", "benches", "lamps", "cars", "dropboxes", "bus_stops", "paths", "lawns", "ambient"]) {
      if (!Array.isArray(L[k])) L[k] = [];
    }
    if (!L.npc_spots || typeof L.npc_spots !== "object") L.npc_spots = {};
    if (!Array.isArray(L.size)) L.size = (this.city.size ?? [3200, 2240]).slice();
    if (!Array.isArray(L.plaza)) L.plaza = [1184, 1120, 288, 288];
    if (!Array.isArray(L.park)) L.park = [832, 160, 576, 384];
    if (!Array.isArray(L.district)) L.district = [1664, 1560, 1536, 616];
    // фонари раньше были рядами [x, y, n, step] → разворачиваем в отдельные фонари.
    const hasRows = L.lamps.some((l) => Array.isArray(l) && l.length >= 4);
    if (hasRows) {
      const lamps = [];
      for (const l of L.lamps) {
        if (!Array.isArray(l)) continue;
        if (l.length >= 4) {
          const [x, y, n, step] = l;
          for (let i = 0; i < n; i += 1) lamps.push([x + i * step, y]);
        } else if (l.length >= 2) {
          lamps.push([l[0], l[1]]);
        }
      }
      L.lamps = lamps;
    }
    return L;
  }

  // Пересобрать город (после правок редактора), сохранив камеру/игрока.
  rebuildCity() {
    const cam = { ...this.cam };
    const p = { x: this.player.x, y: this.player.y };
    this.buildCity(this.layout);
    this.cam = cam;
    this.player.x = p.x;
    this.player.y = p.y;
  }

  // Список редактируемых объектов: {kind, label, get(), set(x,y), bounds()}.
  editorItems() {
    if (this.mode !== "city") return this.interiorEditorItems();
    const L = this.layout;
    if (!L) return [];
    const out = [];
    const drop = (arr, obj) => () => { const i = arr.indexOf(obj); if (i >= 0) arr.splice(i, 1); };
    const rectItem = (kind, label, arr, list) => {
      // arr: [x, y, ...] — двигаем первые два числа
      out.push({
        kind, label, ref: arr, remove: drop(list, arr),
        get: () => [arr[0], arr[1]],
        set: (x, y) => { arr[0] = x; arr[1] = y; },
        bounds: () => ({ x: arr[0] - 40, y: arr[1] - 60, w: 80, h: 90 }),
      });
    };
    for (const b of L.buildings) {
      const meta = (this.city.buildings ?? []).find((x) => String(x.id) === String(b.id)) ?? {};
      out.push({
        kind: "building",
        label: `${meta.icon ?? "🏢"} ${meta.name ?? b.id}`,
        ref: b, remove: drop(L.buildings, b),
        get: () => [b.x, b.y],
        set: (x, y) => {
          const dx = x - b.x, dy = y - b.y;
          b.x = x; b.y = y;
          b.door[0] += dx; b.door[1] += dy;
        },
        bounds: () => ({ x: b.x, y: b.y, w: b.w, h: b.h }),
      });
    }
    (L.houses ?? []).forEach((h, i) => rectItem("house", `🏠 Дом ${i + 1}`, h, L.houses));
    (L.trees ?? []).forEach((t, i) => rectItem("tree", `🌳 Дерево ${i + 1}`, t, L.trees));
    (L.benches ?? []).forEach((b, i) => rectItem("bench", `🪑 Скамья ${i + 1}`, b, L.benches));
    (L.dropboxes ?? []).forEach((d, i) => rectItem("dropbox", `📮 Ящик ${i + 1}`, d, L.dropboxes));
    (L.cars ?? []).forEach((c, i) => rectItem("car", `🚗 Машина ${i + 1}`, c, L.cars));
    (L.lamps ?? []).forEach((l, i) => {
      out.push({
        kind: "lamp",
        label: `💡 Фонарь ${i + 1}`,
        ref: l, remove: drop(L.lamps, l),
        get: () => [l[0], l[1]],
        set: (x, y) => { l[0] = x; l[1] = y; },
        bounds: () => ({ x: l[0] - 40, y: l[1] - 100, w: 80, h: 100 }),
      });
    });
    if (L.fountain) {
      out.push({
        kind: "fountain", label: "⛲ Фонтан", ref: L.fountain,
        remove: () => { L.fountain = null; },
        get: () => [L.fountain[0], L.fountain[1]],
        set: (x, y) => { L.fountain[0] = x; L.fountain[1] = y; },
        bounds: () => ({ x: L.fountain[0] - 48, y: L.fountain[1] - 48, w: 96, h: 96 }),
      });
    }
    out.push({
      kind: "plaza", label: "⛲ Площадь", ref: L.plaza,
      get: () => [L.plaza[0], L.plaza[1]],
      set: (x, y) => { L.plaza[0] = x; L.plaza[1] = y; },
      bounds: () => ({ x: L.plaza[0], y: L.plaza[1], w: L.plaza[2], h: L.plaza[3] }),
    });
    out.push({
      kind: "park", label: "🌳 Пустырь (парк)", ref: L.park,
      get: () => [L.park[0], L.park[1]],
      set: (x, y) => { L.park[0] = x; L.park[1] = y; },
      bounds: () => ({ x: L.park[0], y: L.park[1], w: L.park[2], h: L.park[3] }),
    });
    out.push({
      kind: "district", label: "🏘 Жилой район", ref: L.district,
      get: () => [L.district[0], L.district[1]],
      set: (x, y) => { L.district[0] = x; L.district[1] = y; },
      bounds: () => ({ x: L.district[0], y: L.district[1], w: L.district[2], h: L.district[3] }),
    });
    L.roads.forEach((r, i) => {
      out.push({
        kind: "road", label: `🛣 Дорога ${i + 1}`,
        ref: r, remove: drop(L.roads, r),
        get: () => [r[0], r[1]],
        set: (x, y) => { r[0] = x; r[1] = y; },
        bounds: () => ({ x: r[0], y: r[1], w: r[2], h: r[3] }),
      });
    });
    for (const s of L.bus_stops) {
      const meta = (this.city.bus_stops ?? []).find((x) => String(x.id) === String(s.id)) ?? {};
      out.push({
        kind: "bus_stop",
        label: `🚌 ${meta.label ?? s.id}`,
        ref: s, remove: drop(L.bus_stops, s),
        get: () => [s.x, s.y],
        set: (x, y) => { s.x = x; s.y = y; },
        bounds: () => ({ x: s.x - 50, y: s.y - 60, w: 100, h: 90 }),
      });
    }
    for (const nid of Object.keys(L.npc_spots ?? {})) {
      const nm = this.game.npcById(nid);
      out.push({
        kind: "npc_spot",
        label: `🧍 ${nm.name ?? nid}`,
        ref: L.npc_spots[nid],
        remove: () => { delete L.npc_spots[nid]; },
        get: () => L.npc_spots[nid],
        set: (x, y) => { L.npc_spots[nid] = [x, y]; },
        bounds: () => ({ x: L.npc_spots[nid][0] - 40, y: L.npc_spots[nid][1] - 60, w: 80, h: 90 }),
      });
    }
    return out;
  }

  // Объекты помещения: мебель, пропсы (включая выход) и точки NPC.
  interiorEditorItems() {
    const c = this.conf;
    if (!c) return [];
    const out = [];
    const drop = (arr, obj) => () => { const i = arr.indexOf(obj); if (i >= 0) arr.splice(i, 1); };
    const ICON = { printer: "🖨", paper: "📰", bed: "🛏", info_board: "📌", exit: "🚪", flavor: "❔" };
    for (const o of c.obstacles ?? []) {
      out.push({
        kind: "furniture", label: `🪑 ${o.label ?? "Мебель"}`,
        ref: o, remove: drop(c.obstacles, o),
        get: () => [o.x, o.y],
        set: (x, y) => { o.x = x; o.y = y; },
        getLayer: () => this._layerOf(o),
        setLayer: (v) => { o.layer = this._layerOf({ layer: v }); },
        bounds: () => ({ x: o.x, y: o.y, w: o.w, h: o.h }),
      });
    }
    for (const p of c.props ?? []) {
      out.push({
        kind: "prop", label: `${ICON[String(p.kind ?? "")] ?? "📦"} ${p.label ?? p.kind ?? "Объект"}`,
        ref: p, remove: drop(c.props, p),
        get: () => [p.x, p.y],
        set: (x, y) => { p.x = x; p.y = y; },
        getLayer: () => this._layerOf(p),
        setLayer: (v) => { p.layer = this._layerOf({ layer: v }); },
        bounds: () => ({ x: p.x - 45, y: p.y - 55, w: 90, h: 90 }),
      });
    }
    for (const nid of Object.keys(c.npc_spots ?? {})) {
      const nm = this.game.npcById(nid);
      out.push({
        kind: "npc_spot", label: `🧍 ${nm.name ?? nid}`,
        ref: c.npc_spots[nid],
        remove: () => { delete c.npc_spots[nid]; },
        get: () => c.npc_spots[nid],
        set: (x, y) => { c.npc_spots[nid] = [x, y]; },
        bounds: () => ({ x: c.npc_spots[nid][0] - 40, y: c.npc_spots[nid][1] - 60, w: 80, h: 90 }),
      });
    }
    return out;
  }

  // Создание объекта в центре текущего вида; возвращает ссылку на новые данные.
  addEditorItem(spec, x, y) {
    if (this.mode === "city") return this.addCityEditorItem(spec, x, y);
    return this.addInteriorEditorItem(spec, x, y);
  }

  addCityEditorItem(spec, x, y) {
    const L = this.layout;
    if (!L) return null;
    switch (spec) {
      case "house": L.houses.push([x, y, 224, 160]); return L.houses[L.houses.length - 1];
      case "tree": L.trees.push([x, y, 0]); return L.trees[L.trees.length - 1];
      case "bench": L.benches.push([x, y]); return L.benches[L.benches.length - 1];
      case "lamp": L.lamps.push([x, y]); return L.lamps[L.lamps.length - 1];
      case "car": L.cars.push([x, y, 0, "v", "down"]); return L.cars[L.cars.length - 1];
      case "dropbox": L.dropboxes.push([x, y]); return L.dropboxes[L.dropboxes.length - 1];
      case "road": L.roads.push([x, y, 160, 160]); return L.roads[L.roads.length - 1];
      case "bus_stop": {
        const s = { id: `bus_${Date.now()}`, x, y };
        L.bus_stops.push(s);
        return s;
      }
      default:
        if (!String(spec).startsWith("npc:")) return null;
        const nid = spec.slice(4);
        L.npc_spots[nid] = [x, y];
        return L.npc_spots[nid];
    }
  }

  addInteriorEditorItem(spec, x, y) {
    const c = this.conf;
    if (!c) return null;
    if (spec === "furniture") {
      const o = { x, y, w: 160, h: 80, label: "Стол", layer: 0 };
      (c.obstacles ?? (c.obstacles = [])).push(o);
      return o;
    }
    if (String(spec).startsWith("prop:")) {
      const kind = spec.slice(5);
      const LABEL = { printer: "Принтер", paper: "Газета", bed: "Кровать", info_board: "Стенд", flavor: "Декорация", exit: "Выход" };
      const p = { id: `${kind}_${Date.now()}`, kind, x, y, label: LABEL[kind] ?? kind, layer: 0 };
      if (kind === "info_board") p.topic = "school";
      if (kind === "flavor") p.text = "Осмотри объект";
      (c.props ?? (c.props = [])).push(p);
      return p;
    }
    if (String(spec).startsWith("npc:")) {
      const nid = spec.slice(4);
      (c.npc_spots ?? (c.npc_spots = {}))[nid] = [x, y];
      return c.npc_spots[nid];
    }
    return null;
  }

  defaultSpawnCity() {
    const s = this.city.spawn ?? [460, 930];
    return { x: s[0], y: s[1] };
  }

  buildInterior(loc) {
    this.mode = "interior";
    this.mapId = loc;
    this.ui.clearToasts?.();
    // Рабочая копия интерьера лежит в D.interiors_layout: туда пишет редактор,
    // а D.interiors остаётся исходником для кнопки «Сброс».
    const layouts = this.game.D.interiors_layout ?? (this.game.D.interiors_layout = {});
    if (!layouts[loc]) {
      const source = (this.game.D.interiors ?? {})[loc];
      const base = source?.name ? source : { name: loc, size: [1100, 700], obstacles: [], npc_spots: {}, props: [] };
      layouts[loc] = JSON.parse(JSON.stringify(base));
    }
    this.conf = layouts[loc];
    const sz = this.conf.size ?? [1100, 700];
    this.worldSize = { w: sz[0], h: sz[1] };
    this.solids = [];
    this.interact = [];
    this.ylist = [];
    this.worldLabels = [];
    this.groundFns = [];
    this.buildingRects = [];
    this.districtRect = null;

    this.groundFns.push((ctx) => Tex.interiorFloor(ctx, loc, 0, 0, sz[0], sz[1]));
    this.groundFns.push((ctx) => Tex.interiorRug(ctx, loc, sz[0], sz[1]));
    this._wallsInterior(sz[0], sz[1], loc);
    this._label(String(this.conf.name ?? loc), 10, 48, 20);
    for (const o of this.conf.obstacles ?? []) this._furniture(o);
    for (const p of this.conf.props ?? []) this._prop(p);
    this._spawnNpcsInterior();

    const sp = this.spawnOverrideInterior(loc) ?? { x: 550, y: 540 };
    this.placePlayer(sp);
    const notes = this.game.enterMap(loc);
    for (const n of notes) this.ui.toast(n);
    this.ui.drainUnlocksToasts();
    this.ui.activityArrivalHint();
  }

  rebuildInterior() {
    const cam = { ...this.cam };
    const p = { x: this.player.x, y: this.player.y };
    this.buildInterior(this.mapId);
    this.cam = cam;
    this.player.x = p.x;
    this.player.y = p.y;
  }

  // Редактор пересобирает ту карту, которая открыта сейчас.
  rebuildCurrent() {
    if (this.mode === "city") this.rebuildCity();
    else this.rebuildInterior();
  }

  spawnOverrideInterior(loc) {
    const so = this.game.spawnOverride;
    if (so && so.map === loc) return so.pos;
    return null;
  }

  placePlayer(sp) {
    let so = this.game.spawnOverride;
    if (so && so.map === this.mapId) {
      this.player.x = so.pos.x;
      this.player.y = so.pos.y;
    } else {
      this.player.x = sp.x;
      this.player.y = sp.y;
    }
    this.game.spawnOverride = null;
    this.cam.x = this.player.x;
    this.cam.y = this.player.y;
    this._depenetrate();
  }

  // Выталкивание из коллизий после телепорта (аналог depenetration Godot).
  _depenetrate() {
    const p = this.player;
    const r = p.r;
    for (let iter = 0; iter < 4; iter += 1) {
      let moved = false;
      for (const s of this.solids) {
        const cx = Math.max(s.x, Math.min(p.x, s.x + s.w));
        const cy = Math.max(s.y, Math.min(p.y, s.y + s.h));
        const dx = p.x - cx, dy = p.y - cy;
        const d2 = dx * dx + dy * dy;
        if (d2 >= r * r) continue;
        if (d2 > 1e-9) {
          const d = Math.sqrt(d2);
          const push = (r - d) / d;
          p.x += dx * push;
          p.y += dy * push;
        } else {
          // центр внутри прямоугольника — выталкиваем к ближайшему ребру
          const left = p.x - s.x, right = s.x + s.w - p.x;
          const top = p.y - s.y, bottom = s.y + s.h - p.y;
          const m = Math.min(left, right, top, bottom);
          if (m === top) p.y = s.y - r;
          else if (m === bottom) p.y = s.y + s.h + r;
          else if (m === left) p.x = s.x - r;
          else p.x = s.x + s.w + r;
        }
        moved = true;
      }
      if (!moved) break;
    }
    this.cam.x = p.x;
    this.cam.y = p.y;
  }

  // ---------- элементы города ----------

  _walls(w, h) {
    this._solid(-40, -40, w + 80, 40);
    this._solid(-40, h, w + 80, 40);
    this._solid(-40, 0, 40, h);
    this._solid(w, 0, 40, h);
  }

  _wallsInterior(w, h, loc = "office") {
    const rects = [
      ["top", -40, -40, w + 80, 40], ["bottom", -40, h, w + 80, 40],
      ["left", -40, 0, 40, h], ["right", w, 0, 40, h],
    ];
    for (const r of rects) {
      this.groundFns.push((ctx) => Tex.interiorWall(ctx, loc, r[0], r[1], r[2], r[3], r[4]));
      this._solid(r[1], r[2], r[3], r[4]);
    }
  }

  _solid(x, y, w, h) {
    this.solids.push({ x, y, w, h });
  }

  _label(text, x, y, size) {
    this.ylist.push({ y, draw: (ctx) => {
      ctx.font = `${size}px system-ui, sans-serif`;
      ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";
      ctx.fillStyle = "rgba(0,0,0,0.85)";
      ctx.fillText(text, x + 2, y + size + 2);
      ctx.fillStyle = "rgba(255,255,255,0.9)";
      ctx.fillText(text, x, y + size);
    } });
  }

  // ---------- рисование города (Kenney RPG Urban Kit) ----------

  _roof(ctx, x, y, w, h) {
    if (h <= 0 || w <= 0) return;
    Tex.urbanTiled(ctx, TILE.roof, x, y, w, h);
    ctx.save();
    ctx.strokeStyle = ROOF_COLORS.roofBorder;
    ctx.lineWidth = 6;
    ctx.strokeRect(x + 3, y + 3, Math.max(0, w - 6), Math.max(0, h - 6));
    ctx.strokeStyle = ROOF_COLORS.roofInner;
    ctx.lineWidth = 2;
    ctx.strokeRect(x + 6, y + 6, Math.max(0, w - 12), Math.max(0, h - 12));
    if (w >= 320 && h >= 128) {
      const vw = 56, vh = 40;
      const vx = x + w - vw - 24, vy = y + 24;
      ctx.fillStyle = ROOF_COLORS.roofHatch;
      ctx.fillRect(vx, vy, vw, vh);
      ctx.fillStyle = ROOF_COLORS.roofHatchTop;
      ctx.fillRect(vx + 4, vy + 4, vw - 8, 8);
    }
    ctx.restore();
  }

  _cityProp(p) {
    switch (p.kind) {
      case "building": return this._building(p);
      case "house": return this._house(p);
      case "tree": return this._tree(p);
      case "bench": return this._bench(p);
      case "lamp": return this._lamp(p);
      case "car": return this._car(p);
      case "bus_stop": return this._busStop(p);
      case "dropbox": return this._dropbox(p);
      case "fountain": return this._fountain(p);
      default: return undefined;
    }
  }

  _building(b) {
    const r = { x: b.x, y: b.y, w: b.w, h: b.h };
    this.buildingRects.push(r);
    const style = FACADE[b.style] ?? FACADE.red;
    const bottom = r.y + r.h;
    const facadeY = bottom - FACADE_H;
    const door = b.door ?? [r.x + r.w / 2, bottom];
    this.ylist.push({ y: bottom, draw: (ctx) => {
      this._roof(ctx, r.x, r.y, r.w, bottom - r.y - FACADE_H);
      Tex.urbanNineSlice(ctx, style, r.x, facadeY, r.w, FACADE_H);
      ctx.fillStyle = "#b9b69a";
      ctx.fillRect(door[0] - 38, bottom - 6, 76, 8);
      Tex.urbanDraw(ctx, DOOR_TILE[b.id] ?? DOOR_TILE.office, door[0] - 16, bottom - 32, 32);
    } });
    this._solid(r.x, r.y, r.w, r.h);
    this._label(`${b.icon ?? ""} ${b.sign ?? ""}`.trim(), r.x + 16, r.y - 34, 20);
    this.interact.push({
      x: door[0], y: bottom + 18, r: 62, kind: "door",
      loc: b.id, label: `Войти: ${b.name ?? b.id}`,
    });
  }

  _house(h) {
    const r = { x: h.x, y: h.y, w: h.w, h: h.h };
    this.buildingRects.push(r);
    const style = FACADE[h.style] ?? FACADE.orange;
    const bottom = r.y + r.h;
    const facadeY = bottom - FACADE_H;
    const door = h.door ?? [r.x + r.w / 2, bottom];
    this.ylist.push({ y: bottom, draw: (ctx) => {
      this._roof(ctx, r.x, r.y, r.w, bottom - r.y - FACADE_H);
      Tex.urbanNineSlice(ctx, style, r.x, facadeY, r.w, FACADE_H);
      ctx.fillStyle = "#b9b69a";
      ctx.fillRect(door[0] - 32, bottom - 6, 64, 8);
      Tex.urbanDraw(ctx, DOOR_TILE.house, door[0] - 16, bottom - 32, 32);
    } });
    this._solid(r.x, r.y, r.w, r.h);
  }

  _tree(t) {
    const rows = t.sprite ?? TREE_SPRITE.green;
    const h = rows.length * PX;
    const w = (rows[0]?.length ?? 1) * PX;
    this.ylist.push({ y: t.y, draw: (ctx) => Tex.urbanMosaic(ctx, rows, t.x - w / 2, t.y - h, PX) });
    this._solid(t.x - 6, t.y - 10, 12, 10);
  }

  _car(c) {
    const rows = c.sprite;
    if (!rows) return;
    const w = (rows[0]?.length ?? 1) * PX;
    const h = rows.length * PX;
    this.ylist.push({
      y: c.y + h / 2,
      draw: (ctx) => Tex.urbanMosaic(ctx, rows, c.x - w / 2, c.y - h / 2, PX),
    });
    this._solid(c.x - w / 2 + 6, c.y - h / 2 + 12, w - 12, h - 24);
  }

  _bench(b) {
    const size = PX * 1.5;
    this.ylist.push({ y: b.y, draw: (ctx) => Tex.urbanDraw(ctx, BENCH_TILE, b.x - size / 2, b.y - size, size) });
    this._solid(b.x - 24, b.y - 10, 48, 10);
  }

  _lamp(l) {
    const size = PX * 1.5;
    this.ylist.push({ y: l.y, draw: (ctx) => Tex.urbanDraw(ctx, LAMP_TILE, l.x - size / 2, l.y - size, size) });
  }

  _busStop(s) {
    const size = PX * 1.5;
    this.ylist.push({ y: s.y, draw: (ctx) => Tex.urbanDraw(ctx, BUS_SIGN_TILE, s.x - size / 2, s.y - size, size) });
    let other = { x: s.x, y: s.y };
    for (const o of this.layout?.bus_stops ?? []) {
      if (String(o.id) !== String(s.id)) other = o;
    }
    this.interact.push({
      x: s.x, y: s.y, r: 62, kind: "bus",
      to_pos: { x: other.x ?? s.x, y: (other.y ?? s.y) + 12 },
    });
    this._label("🚌 " + String(s.label ?? "Остановка"), s.x - 70, s.y + 20, 16);
  }

  _dropbox(d) {
    const box = `${Math.round(d.x)},${Math.round(d.y)}`;
    this.ylist.push({ y: d.y, draw: (ctx) => Tex.urbanDraw(ctx, MAILBOX_TILE, d.x - 16, d.y - 32, 32) });
    this.interact.push({ x: d.x, y: d.y, r: 55, kind: "mailbox", box });
    this._label("Ящик", d.x - 24, d.y + 8, 16);
  }

  _fountain(f) {
    const w = FOUNTAIN_SPRITE[0].length * PX;
    const h = FOUNTAIN_SPRITE.length * PX;
    this.ylist.push({ y: f.y + h / 2, draw: (ctx) => Tex.urbanMosaic(ctx, FOUNTAIN_SPRITE, f.x - w / 2, f.y - h / 2, PX) });
    this._solid(f.x - w / 2 + 8, f.y - h / 2 + 8, w - 16, h - 16);
    this.interact.push({ x: f.x, y: f.y + h / 2 + 18, r: 60, kind: "flavor", label: "Фонтан", text: "Вода шумит. Город живёт." });
  }

  _furniture(o) {
    const r = { x: o.x, y: o.y, w: o.w, h: o.h };
    const label = String(o.label ?? "");
    this.ylist.push({
      y: r.y + r.h, layer: this._layerOf(o),
      box: { x: r.x, y: r.y, w: r.w, h: r.h },
      draw: (ctx) => Tex.furnitureScene(ctx, label, r.x, r.y, r.w, r.h),
    });
    this._solid(r.x, r.y, r.w, r.h);
  }

  _prop(p) {
    const pos = p;
    const kind = String(p.kind ?? "flavor");
    // Стенд объявлений в данных называется info_board, а взаимодействие — board.
    const meta = { x: pos.x, y: pos.y, r: 60, kind: kind === "info_board" ? "board" : kind };
    if (kind === "flavor") { meta.label = String(p.label ?? ""); meta.text = String(p.text ?? "..."); }
    if (kind === "exit") meta.out = this._doorOut();
    this.interact.push(meta);
    const sprite = Tex.propSprite(p);
    const sw = sprite.width;
    const sh = sprite.height;
    this.ylist.push({ y: pos.y, layer: this._layerOf(p), box: { x: pos.x - sw / 2, y: pos.y - sh, w: sw, h: sh }, draw: (ctx) => {
      ctx.save();
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(sprite, Math.round(pos.x - sw / 2), Math.round(pos.y - sh));
      ctx.restore();
    } });
    const lbl = String(p.label ?? "");
    if (lbl) this.worldLabels.push((ctx) => {
      ctx.save();
      ctx.font = "16px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "alphabetic";
      ctx.fillStyle = "rgba(0,0,0,0.85)";
      ctx.fillText(lbl, pos.x + 1, pos.y + 23);
      ctx.fillStyle = "rgba(255,255,255,0.95)";
      ctx.fillText(lbl, pos.x, pos.y + 22);
      ctx.restore();
    });
  }

  // Слой объекта: больше — ближе к зрителю. Внутри одного слоя работает y-sort.
  _layerOf(o) {
    const n = Math.round(Number(o?.layer ?? 0));
    return Number.isFinite(n) ? Math.max(-50, Math.min(50, n)) : 0;
  }

  // Порядок отрисовки. Слой поднимает объект над теми, с кем он пересекается,
  // но не над персонажами: игрок и NPC сортируются по своим Y и остаются
  // впереди, если стоят ниже предмета.
  _sortYList(list) {
    const objs = list.filter((it) => it.layer !== undefined && it.box);
    if (objs.length === 0) return [...list].sort((a, b) => a.y - b.y);
    const EPS = 0.001;
    const key = new Map();
    for (const it of objs) if (it.layer === 0) key.set(it, it.y);

    const hit = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x
      && a.y < b.y + b.h && a.y + a.h > b.y;

    // Положительные слои: поднимаем над пересекаемыми объектами нижних слоёв.
    const above = objs.filter((it) => it.layer > 0)
      .sort((a, b) => a.layer - b.layer || a.y - b.y);
    for (const it of above) {
      let k = it.y;
      for (const other of objs) {
        if (other === it || other.layer < 0 || other.layer >= it.layer) continue;
        if (!hit(it.box, other.box)) continue;
        k = Math.max(k, (key.get(other) ?? other.y) + EPS);
      }
      key.set(it, k);
    }

    // Отрицательные слои: опускаем под пересекаемые объекты верхних слоёв.
    const below = objs.filter((it) => it.layer < 0)
      .sort((a, b) => b.layer - a.layer || a.y - b.y);
    for (const it of below) {
      let k = it.y;
      for (const other of objs) {
        if (other === it || other.layer <= it.layer) continue;
        if (!hit(it.box, other.box)) continue;
        k = Math.min(k, (key.get(other) ?? other.y) - EPS);
      }
      key.set(it, k);
    }

    return [...list].sort((a, b) => (key.get(a) ?? a.y) - (key.get(b) ?? b.y) || a.y - b.y);
  }

  _doorOut() {
    for (const b of (this.game.D.city ?? {}).buildings ?? []) {
      if (String(b.id) === this.mapId) {
        const d = b.door ?? [400, 400];
        return { x: d[0], y: d[1] + 60 };
      }
    }
    return { x: 400, y: 400 };
  }

  _spawnNpcsCity() {
    const spots = this.layout?.npc_spots ?? this.city.npc_spots ?? {};
    for (const n of this.game.D.npcs?.npcs ?? []) {
      const post = this.game.npcWhere(String(n.id));
      if (!post.loc) continue;
      if (!(["city", "district"].includes(String(post.loc)))) continue;
      const sv = spots[String(n.id)];
      // Точка из раскладки важнее старой жёсткой координаты поста.
      const px = sv ? sv[0] : (post.cx ?? 100);
      const py = sv ? sv[1] : (post.cy ?? 100);
      this._addNpc(String(n.id), px, py);
    }
  }

  _spawnAmbient() {
    for (const rule of this.layout?.ambient ?? this.city.ambient ?? []) {
      if (this.game.day < (rule.day_min ?? 1)) continue;
      if (rule.day_max && this.game.day > rule.day_max) continue;
      const count = rule.count ?? 1;
      for (let i = 0; i < count; i += 1) {
        const px = rule.x + (i % 3) * 55 - 55;
        const py = rule.y + Math.floor(i / 3) * 50;
        this._addAmbient(String(rule.emoji ?? "🧍"), String(rule.line ?? "..."), px, py);
      }
    }
  }

  _spawnNpcsInterior() {
    const spots = this.conf.npc_spots ?? {};
    for (const n of this.game.D.npcs?.npcs ?? []) {
      const post = this.game.npcWhere(String(n.id));
      if (!post.loc) continue;
      if (String(post.loc) !== this.mapId) continue;
      const s = spots[String(n.id)] ?? [550, 350];
      this._addNpc(String(n.id), s[0], s[1]);
    }
  }

  // Человек в мире: имя, зона взаимодействия (npc.gd).
  _addNpc(npcId, x, y) {
    const n = this.game.npcById(npcId);
    const tex = Tex.personTex(Tex.personIndex(npcId));
    const tag = String(n.name ?? "?");
    this.ylist.push({ y, draw: (ctx) => {
      this._drawPerson(ctx, tex, x, y - 34, 3.0);
      this._drawText(ctx, tag, x - 45, y - 84, 45, 90, 15, "center", "rgba(255,255,255,1)");
    } });
    this.interact.push({ x, y, r: 70, kind: "npc", npc: npcId, tag });
  }

  _addAmbient(emoji, line, x, y) {
    void emoji;
    const idx = Math.abs(this._hashStr(line)) % 6;
    const tex = Tex.ambientChar(idx);
    this.ylist.push({ y, draw: (ctx) => {
      this._drawPerson(ctx, tex, x, y - 32, 3.0);
      this._drawText(ctx, line, x - 115, y - 74, 230, 230, 16, "center", "rgba(255,242,204,1)");
    } });
  }

  _hashStr(s) {
    // аналог line.hash() Godot (не обязателен 1:1 — только детерминизм)
    let h = 0;
    for (let i = 0; i < s.length; i += 1) {
      h = (h * 31 + s.charCodeAt(i)) & 0x7fffffff;
    }
    return h;
  }

  _drawPerson(ctx, texCv, cx, cy, scale) {
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    const w = 16 * scale, h = 24 * scale;
    ctx.drawImage(texCv, cx - w / 2, cy - h / 2, w, h);
    ctx.restore();
  }

  _drawText(ctx, text, x, y, width, minw, size, align, color) {
    void width; void minw;
    ctx.font = `${size}px system-ui, sans-serif`;
    ctx.textAlign = align;
    ctx.fillStyle = "rgba(0,0,0,0.88)";
    ctx.fillText(text, x + 1, y + size + 1);
    ctx.fillStyle = color;
    ctx.fillText(text, x, y + size);
  }

  // ================= логика (world_base) =================

  _checkZone() {
    if (!this.districtRect) return;
    const p = this.player;
    const inDistrict = p.x >= this.districtRect.x && p.x <= this.districtRect.x + this.districtRect.w
      && p.y >= this.districtRect.y && p.y <= this.districtRect.y + this.districtRect.h;
    const z = inDistrict ? "district" : "city";
    if (z !== this.game.currentLocation && (this.game.currentLocation === "city" || this.game.currentLocation === "district")) {
      this.game.currentLocation = z;
    }
  }

  // Продвижение времени при ходьбе/бездействии; при переходе ночи показать экран.
  _processTime(dt) {
    if (this.ui.blocksWorld()) {
      this.still = 0;
      return;
    }
    if (this.playerMoving()) {
      this.still = 0;
      this.idleWarned = false;
      const note = this.game.tickTime(dt * WALK_MIN_PER_SEC);
      this._afterAction(note);
      this._checkZone();
    } else {
      this.still += dt;
      let rate = IDLE_MIN_PER_SEC;
      if (this.still >= IDLE_LIMIT) {
        rate = 0.5;
        if (!this.idleWarned) {
          this.idleWarned = true;
          this.ui.toast("Прошло время… Стоять — тоже выбор.");
        }
      }
      const note2 = this.game.tickTime(dt * rate);
      this._afterAction(note2);
    }
  }

  _afterAction(note) {
    this.ui.drainUnlocksToasts();
    if (this.game.gameOver) {
      this.ui.showElection();
      return;
    }
    if (this.game.justSlept) {
      this.game.justSlept = false;
      this.ui.showNight(this.game.lastNight);
    } else if (note !== "") {
      // Обычный текст действия (раздача листовок, поездка и т.п.)
      // не должен открывать экран ночи — ночь показывается только по justSlept.
      this.ui.toast(note);
    }
  }

  playerMoving() {
    const p = this.player;
    return p.vx * p.vx + p.vy * p.vy > 400; // velocity.length() > 20
  }

  // Физика игрока: WASD + джойстик, столкновения с AABB (move_and_slide упрощённый).
  _physics(dt) {
    const p = this.player;
    if (p.frozen || this.ui.blocksWorld()) {
      p.vx = 0; p.vy = 0;
      return;
    }
    let dx = 0, dy = 0;
    const k = this.keys;
    if (k.has("move_left")) dx -= 1;
    if (k.has("move_right")) dx += 1;
    if (k.has("move_up")) dy -= 1;
    if (k.has("move_down")) dy += 1;
    if (Math.hypot(dx, dy) < 0.1 && (Math.abs(this.joy.x) + Math.abs(this.joy.y)) > 0.1) {
      dx = this.joy.x; dy = this.joy.y;
      const len = Math.hypot(dx, dy);
      if (len > 1) { dx /= len; dy /= len; }
    }
    p.vx = dx * SPEED;
    p.vy = dy * SPEED;
    const stepX = p.vx * dt;
    const stepY = p.vy * dt;
    p.x = this._slide(p.x + stepX, p.y, true);
    p.y = this._slide(p.x, p.y + stepY, false);
    // лёгкое покачивание при ходьбе
    if (this.playerMoving()) {
      p.stepPhase += dt * 10.0;
      p.bounce = Math.abs(Math.sin(p.stepPhase)) * -4.0;
    } else {
      p.bounce = 0;
    }
  }

  // Раздельное скольжение: двигаем по одной оси, при столкновении — останавливаем.
  _slide(nx, ny, isXAxis) {
    const p = this.player;
    const r = p.r;
    for (const s of this.solids) {
      // расширенный AABB circle vs rect
      const cx = Math.max(s.x, Math.min(nx, s.x + s.w));
      const cy = Math.max(s.y, Math.min(ny, s.y + s.h));
      const ddx = nx - cx, ddy = ny - cy;
      if (ddx * ddx + ddy * ddy < r * r) {
        if (isXAxis) return p.x;
        return p.y;
      }
    }
    return isXAxis ? nx : ny;
  }

  // ================= взаимодействие =================

  findTarget() {
    if (this.ui.blocksWorld()) { this.target = null; return null; }
    let best = null;
    let bestD = Infinity;
    const p = this.player;
    for (const a of this.interact) {
      const d = Math.hypot(a.x - p.x, a.y - p.y);
      if (d < a.r + SENSOR_R && d < bestD) { bestD = d; best = a; }
    }
    this.target = best;
    return best;
  }

  promptFor(a) {
    switch (a.kind) {
      case "npc": {
        const n = this.game.npcById(String(a.npc));
        return `💬 Поговорить: ${n.name ?? "?"}`;
      }
      case "door": return `🚪 ${String(a.label ?? "?").startsWith("Войти:") ? String(a.label) : `Войти: ${a.label ?? "?"}`}`;
      case "exit": return "🚪 Выйти в город";
      case "printer": return this.game.isUnlocked("printing") ? "🖨 Печатать листовки (30 мин, 150€)" : "🖨 Принтер (нужно первое обещание)";
      case "paper": return this.game.paperUnread() ? "📰 Взять газету (новое!)" : "📰 Газета";
      case "bed": return "🛏 Спать до утра";
      case "board": return "📌 Стенд объявлений";
      case "flavor": return `❔ ${a.label ?? "Осмотреть"}`;
      case "bus": return "🚌 Автобус: 8 мин, 5€";
      case "mailbox": return this.game.canUseBox(a.box)
        ? "📮 Опустить 20 листовок (4 мин)"
        : "📮 В этот ящик уже кидал сегодня";
    }
    return "E";
  }

  boardText() {
    for (const p of this.conf?.props ?? []) {
      if (String(p.kind ?? "") === "info_board") {
        const topic = String(p.topic ?? "school");
        if (this.game.isUnlocked("agenda_view")) {
          return `Стенд: ${this.game.topicName(topic)} — ${this.game.agendaWord(this.game.agenda.get(topic) ?? 0)}`;
        }
        return `Стенд: объявления, жалобы. Кажется, людей волнует ${this.game.topicName(topic)}.`;
      }
    }
    return "Стенд объявлений.";
  }

  doInteract(a) {
    if (!a || this.ui.blocksWorld()) return;
    this.ui.sfx?.play("ui");
    switch (a.kind) {
      case "npc": {
        if (this.game.unlockMechanic("talking")) this.ui.toast(this.game.mechToast("talking"));
        if (this.game.seenHint("talk")) this.ui.toast("Выбирай реплики — слова имеют цену и последствия.");
        this.ui.openDialog(String(a.npc));
        break;
      }
      case "door":
        this.gotoMap(String(a.loc), { x: 550, y: 540 });
        break;
      case "exit":
        this.gotoMap("city", a.out ?? { x: 400, y: 400 });
        break;
      case "printer": {
        if (!this.game.isUnlocked("printing")) { this.ui.toast("Принтер включится, когда ты дашь первое обещание."); return; }
        if (this.game.leafletTargets().length === 0) { this.ui.toast("Листовки не о чем: сначала дай обещание."); return; }
        const before = this.game.leaflets;
        const msg = this.game.printLeaflets();
        const ok = this.game.leaflets > before;
        const slept = this.game.justSlept || this.game.gameOver;
        this._afterAction("");
        if (ok && !slept) this.ui.showLeaflets("print", "hand");
        else if (!ok) this.ui.toast(msg);
        break;
      }
      case "paper":
        this.game.markPaperRead();
        this.ui.openPaper(this.game.pickupPaper());
        this._afterAction("");
        break;
      case "bed":
        this.ui.askSleep();
        break;
      case "board":
        this.ui.toast(this.boardText());
        break;
      case "flavor":
        this.ui.toast(String(a.text ?? "..."));
        break;
      case "bus":
        this._rideBus(a);
        break;
      case "mailbox":
        if (!this.game.isUnlocked("campaigning")) { this.ui.toast("Сначала напечатай листовки в офисе."); return; }
        if (!this.game.canUseBox(a.box)) { this.ui.toast("В этот ящик ты уже кидал листовки сегодня. Найди другой."); return; }
        this.ui.showLeaflets("confirm", "mass", { boxId: a.box });
        break;
    }
  }

  _rideBus(a) {
    if (this.game.money < 5) { this.ui.toast("Нужно 5€ на билет."); return; }
    this.game.money -= 5;
    const to = a.to_pos ?? { x: this.player.x, y: this.player.y };
    this.player.x = to.x; this.player.y = to.y;
    this._depenetrate();
    this.still = 0;
    this.ui.toast("🚌 Автобус (−5€, −8 мин).");
    this._afterAction(this.game.tickTime(8.0));
  }

  gotoMap(next, spawn) {
    // Фиксируем назначение ДО смены сцены: интерьер строится по currentLocation.
    this.game.currentLocation = next;
    if (!this.game.visited.includes(next)) this.game.visited.push(next);
    this.game.spawnOverride = { map: next, pos: spawn };
    if (next === "city") this.buildCity();
    else this.buildInterior(next);
  }

  wakeHome() {
    if (this.mapId === "office") {
      this.player.x = 220; this.player.y = 480;
      this._depenetrate();
    } else {
      this.gotoMap("office", { x: 220, y: 480 });
    }
  }

  // NPC появляются и уходят по часам. Карта строится один раз, поэтому без
  // пересборки Зоя не появлялась в 10:00, даже если игрок ждал на районе.
  // Пересобираем только когда меняется состав доступных людей (не каждый час).
  refreshNpcsByHour() {
    if (this.editorActive || this.game.gameOver || this.ui.blocksWorld()) return;
    const hour = Math.floor(this.game.minutes / 60);
    if (hour === this._npcHour) return;
    this._npcHour = hour;
    const want = new Set();
    for (const n of this.game.D.npcs?.npcs ?? []) {
      const where = this.game.npcWhere(String(n.id));
      if (!where.loc) continue;
      const loc = String(where.loc);
      if (this.mode === "city" ? ["city", "district"].includes(loc) : loc === this.mapId) {
        want.add(String(n.id));
      }
    }
    const have = new Set((this.interact ?? []).filter((a) => a.kind === "npc").map((a) => String(a.npc)));
    if (want.size === have.size && [...want].every((id) => have.has(id))) return;
    if (this.mode === "city") this.rebuildCity();
    else this.rebuildInterior();
  }

  // После loadGame: пересобрать карту по currentLocation (аналог show_city в старом UI).
  gameOverRelaunch() {
    const loc = this.game.currentLocation;
    if (loc === "city" || loc === "district") this.buildCity();
    else this.buildInterior(loc);
  }

  update(dt) {
    this.view.w = this.viewW();
    this.view.h = this.viewH();
    if (this.editorActive) {
      // Редактор: игрок заморожен, WASD — панорама камеры, время стоит.
      let dx = 0, dy = 0;
      if (this.keys.has("move_left")) dx -= 1;
      if (this.keys.has("move_right")) dx += 1;
      if (this.keys.has("move_up")) dy -= 1;
      if (this.keys.has("move_down")) dy += 1;
      this.cam.x += dx * 900 * dt;
      this.cam.y += dy * 900 * dt;
      this.ui.setPrompt("");
      return;
    }
    this._physics(dt);
    this._processTime(dt);
    this.refreshNpcsByHour();
    this.findTarget();
    const t = this.target;
    if (t) this.ui.setPrompt(this.promptFor(t));
    else this.ui.setPrompt("");
    // камера плавно следует за игроком (position_smoothing_speed 6)
    const k = 1 - Math.exp(-6 * dt);
    this.cam.x += (this.player.x - this.cam.x) * k;
    this.cam.y += (this.player.y - this.cam.y) * k;
  }

  // ================= отрисовка =================

  render(ctx) {
    const vw = this.view.w, vh = this.view.h;
    // фон как RenderingServer.set_default_clear_color(0.05,0.07,0.05) — в экранных координатах
    ctx.fillStyle = "rgb(13,18,13)";
    ctx.fillRect(0, 0, vw, vh);
    ctx.imageSmoothingEnabled = false;
    let camX = Math.round(this.cam.x - vw / 2);
    let camY = Math.round(this.cam.y - vh / 2);
    // В помещениях комната целиком помещается в кадр: центрируем её, чтобы
    // мебель и пропсы были видны сразу, а не прятались за краем экрана.
    if (this.mode === "interior" && !this.editorActive) {
      const w = this.worldSize.w;
      const h = this.worldSize.h;
      if (w <= vw) camX = Math.round((w - vw) / 2);
      else camX = Math.round(Math.min(Math.max(camX, -40), w + 40 - vw));
      if (h <= vh) camY = Math.round((h - vh) / 2);
      else camY = Math.round(Math.min(Math.max(camY, -40), h + 40 - vh));
    }
    ctx.save();
    ctx.translate(-camX, -camY);

    // земляной слой
    for (const fn of this.groundFns) fn(ctx);

    // y-sort: персонажи/здания/пропсы
    const p = this.player;
    // игрок (без тени)
    this.ylist.push({ y: p.y, draw: (c) => {
      const tex = Tex.personTex(0);
      this._drawPerson(c, tex, p.x, p.y - 34 + (p.bounce ?? 0), 3.0);
    } });

    // Маркер текущей цели: во время обучения — всегда, после — для выбранного плана.
    let temp = 1;
    const marker = this.game.objectiveMarker?.();
    const showMarker = !!marker && (marker.plan || (!this.game.tut.done && !this.game.tut.skipped));
    if (!this.editorActive && marker && marker.map === this.mapId && showMarker) {
      temp += 1;
      this.ylist.push({ y: marker.y, draw: (c) => {
        const t = performance.now();
        const glow = 0.55 + 0.35 * Math.sin(t / 260);
        const bob = Math.sin(t / 220) * 5;
        c.save();
        c.strokeStyle = `rgba(255,220,90,${glow})`;
        c.lineWidth = 3;
        c.beginPath();
        c.ellipse(marker.x, marker.y + 6, 30, 12, 0, 0, Math.PI * 2);
        c.stroke();
        const ay = marker.y - 100 + bob;
        c.fillStyle = "rgba(8,10,14,0.85)";
        c.beginPath();
        c.moveTo(marker.x - 17, ay - 18);
        c.lineTo(marker.x + 17, ay - 18);
        c.lineTo(marker.x + 17, ay + 5);
        c.lineTo(marker.x, ay + 20);
        c.lineTo(marker.x - 17, ay + 5);
        c.closePath();
        c.fill();
        c.strokeStyle = `rgba(255,220,90,${0.7 + glow * 0.3})`;
        c.lineWidth = 2;
        c.stroke();
        c.fillStyle = "#ffe08a";
        c.font = "bold 16px system-ui, sans-serif";
        c.textAlign = "center";
        c.fillText(String(marker.label ?? "ЦЕЛЬ"), marker.x, ay - 2);
        c.restore();
      } });
    }

    const sorted = this._sortYList(this.ylist);
    for (const it of sorted) it.draw(ctx);
    for (const fn of this.worldLabels) fn(ctx);
    for (let i = 0; i < temp; i += 1) this.ylist.pop(); // временные элементы: игрок и маркер

    // тинт времени (world_base._update_tint)
    if (!this.editorActive) {
      const h = this.game.minutes / 60;
      let c2 = null;
      if (h < 10.0) c2 = "rgba(255,242,217,0.06)";
      else if (h >= 16.0 && h < 18.0) c2 = "rgba(255,204,140,0.10)";
      else if (h >= 18.0) c2 = "rgba(217,153,191,0.16)";
      if (c2) {
        ctx.fillStyle = c2;
        ctx.fillRect(camX, camY, vw, vh);
      }
    }
    ctx.restore();

    // оверлей редактора (подписи объектов, выделение)
    if (this.editorActive && this.editor) this.editor.drawOverlay(ctx, camX, camY);
  }
}
