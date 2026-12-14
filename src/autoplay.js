// Autoplay — «физический» бот для плейтеста.
//
// Он не подменяет правила и не считает партию в вакууме: бот ходит по настоящему
// миру (коллизии, двери, время), открывает реальные диалоги, печатает листовки,
// раскладывает их в ящики, выполняет обещания через телефон и ложится спать.
// Нужен, чтобы находить скучные и непонятные места: где бот застревает, где
// тратит полдня на дорогу, где у него заканчиваются осмысленные действия.
//
// Запуск: ?bot=1&plan=quick&speed=4&style=focused
// Отчёт: window.__botReport (JSON), window.__botDone === true.
// В консоль пишется строка BOT_REPORT:{...} для headless-раннера.

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

const KEY_BY_DIR = {
  left: "KeyA", right: "KeyD", up: "KeyW", down: "KeyS",
};

class NavGrid {
  constructor(world) {
    this.mapId = world.mapId;
    this.w = world.worldSize?.w ?? 3200;
    this.h = world.worldSize?.h ?? 2240;
    this.cell = 20;
    this.cols = Math.max(1, Math.ceil(this.w / this.cell));
    this.rows = Math.max(1, Math.ceil(this.h / this.cell));
    this.radius = (world.player?.r ?? 14) + 2.5;
    this.solids = (world.solids ?? []).map((s) => ({ x: s.x, y: s.y, w: s.w, h: s.h }));
    this.free = new Uint8Array(this.cols * this.rows);
    for (let cy = 0; cy < this.rows; cy += 1) {
      for (let cx = 0; cx < this.cols; cx += 1) {
        this.free[cy * this.cols + cx] = this.worldFree(this.centerX(cx), this.centerY(cy)) ? 1 : 0;
      }
    }
  }

  centerX(cx) { return (cx + 0.5) * this.cell; }
  centerY(cy) { return (cy + 0.5) * this.cell; }

  worldFree(x, y, pad = 0) {
    const r = this.radius + pad;
    for (const s of this.solids) {
      const nx = Math.max(s.x, Math.min(x, s.x + s.w));
      const ny = Math.max(s.y, Math.min(y, s.y + s.h));
      const dx = x - nx;
      const dy = y - ny;
      if (dx * dx + dy * dy < r * r) return false;
    }
    return x >= 0 && y >= 0 && x <= this.w && y <= this.h;
  }

  cellOf(x, y) {
    return {
      cx: Math.max(0, Math.min(this.cols - 1, Math.floor(x / this.cell))),
      cy: Math.max(0, Math.min(this.rows - 1, Math.floor(y / this.cell))),
    };
  }

  isFree(cx, cy) {
    if (cx < 0 || cy < 0 || cx >= this.cols || cy >= this.rows) return false;
    return this.free[cy * this.cols + cx] === 1;
  }

  nearestFree(x, y, maxRadius = 220) {
    const c = this.cellOf(x, y);
    if (this.isFree(c.cx, c.cy)) return { x: this.centerX(c.cx), y: this.centerY(c.cy), cx: c.cx, cy: c.cy };
    const maxRing = Math.ceil(maxRadius / this.cell);
    let best = null;
    let bestD = Infinity;
    for (let ring = 1; ring <= maxRing; ring += 1) {
      for (let dy = -ring; dy <= ring; dy += 1) {
        for (let dx = -ring; dx <= ring; dx += 1) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
          const cx = c.cx + dx;
          const cy = c.cy + dy;
          if (!this.isFree(cx, cy)) continue;
          const d = Math.hypot(this.centerX(cx) - x, this.centerY(cy) - y);
          if (d < bestD) { bestD = d; best = { x: this.centerX(cx), y: this.centerY(cy), cx, cy }; }
        }
      }
      if (best) return best;
    }
    return null;
  }

  lineFree(a, b, pad = 0) {
    const d = Math.hypot(b.x - a.x, b.y - a.y);
    const steps = Math.max(1, Math.ceil(d / 9));
    for (let i = 0; i <= steps; i += 1) {
      const t = i / steps;
      if (!this.worldFree(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, pad)) return false;
    }
    return true;
  }

  path(x0, y0, x1, y1) {
    const start = this.nearestFree(x0, y0, 120);
    const goal = this.nearestFree(x1, y1, 240);
    if (!start || !goal) return [];
    if (this.lineFree({ x: x0, y: y0 }, { x: goal.x, y: goal.y }, 8)) {
      return [{ x: goal.x, y: goal.y }];
    }
    const n = this.cols * this.rows;
    const gScore = new Float64Array(n).fill(Infinity);
    const fScore = new Float64Array(n).fill(Infinity);
    const came = new Int32Array(n).fill(-1);
    const closed = new Uint8Array(n);
    const startId = start.cy * this.cols + start.cx;
    const goalId = goal.cy * this.cols + goal.cx;
    const heap = [];
    const push = (id, f) => {
      heap.push({ id, f });
      let i = heap.length - 1;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (heap[p].f <= heap[i].f) break;
        [heap[p], heap[i]] = [heap[i], heap[p]];
        i = p;
      }
    };
    const pop = () => {
      const top = heap[0];
      const last = heap.pop();
      if (heap.length && last) {
        heap[0] = last;
        let i = 0;
        for (;;) {
          const l = i * 2 + 1;
          const r = l + 1;
          let m = i;
          if (l < heap.length && heap[l].f < heap[m].f) m = l;
          if (r < heap.length && heap[r].f < heap[m].f) m = r;
          if (m === i) break;
          [heap[m], heap[i]] = [heap[i], heap[m]];
          i = m;
        }
      }
      return top;
    };
    const h = (id) => {
      const cx = id % this.cols;
      const cy = Math.floor(id / this.cols);
      const dx = Math.abs(cx - goal.cx);
      const dy = Math.abs(cy - goal.cy);
      return (dx + dy) + (Math.SQRT2 - 2) * Math.min(dx, dy);
    };
    gScore[startId] = 0;
    fScore[startId] = h(startId);
    push(startId, fScore[startId]);
    const dirs = [
      [-1, 0, 1], [1, 0, 1], [0, -1, 1], [0, 1, 1],
      [-1, -1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [1, 1, Math.SQRT2],
    ];
    let guard = 0;
    while (heap.length && guard < 70000) {
      guard += 1;
      const cur = pop();
      if (!cur) break;
      if (closed[cur.id]) continue;
      closed[cur.id] = 1;
      if (cur.id === goalId) break;
      const cx = cur.id % this.cols;
      const cy = Math.floor(cur.id / this.cols);
      for (const [dx, dy, cost] of dirs) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (!this.isFree(nx, ny)) continue;
        if (dx !== 0 && dy !== 0) {
          if (!this.isFree(cx + dx, cy) || !this.isFree(cx, cy + dy)) continue;
        }
        const nid = ny * this.cols + nx;
        if (closed[nid]) continue;
        const ng = gScore[cur.id] + cost;
        if (ng >= gScore[nid]) continue;
        came[nid] = cur.id;
        gScore[nid] = ng;
        fScore[nid] = ng + h(nid);
        push(nid, fScore[nid]);
      }
    }
    if (came[goalId] === -1 && startId !== goalId) return [];
    const ids = [];
    let id = goalId;
    while (id !== -1 && id !== startId) {
      ids.push(id);
      id = came[id];
    }
    ids.push(startId);
    ids.reverse();
    const pts = ids.map((i) => ({
      x: this.centerX(i % this.cols),
      y: this.centerY(Math.floor(i / this.cols)),
    }));
    // Сглаживание: идём к самому дальнему видимому узлу.
    const out = [];
    let i = 0;
    while (i < pts.length - 1) {
      let j = pts.length - 1;
      while (j > i + 1 && !this.lineFree(pts[i], pts[j], 8)) j -= 1;
      out.push(pts[j]);
      i = j;
    }
    if (out.length === 0) out.push(pts[pts.length - 1]);
    return out;
  }
}

export class Autoplay {
  constructor(game, world, ui, opts = {}) {
    this.game = game;
    this.world = world;
    this.ui = ui;
    this.qs = opts.qs ?? new URLSearchParams(location.search);
    this.cfg = {
      plan: this.qs.get("plan") ?? "quick",
      style: this.qs.get("style") ?? "focused",
      speed: Math.max(1, Math.min(4, Number(this.qs.get("speed") ?? 1) || 1)),
      maxRealMs: Number(this.qs.get("maxmin") ?? 18) * 60000,
      maxPromises: 4,
    };
    this.gridCache = null;
    this.held = new Set();
    this.stopped = false;
    this.finished = false;
    this.started = false;
    this.lastIntegratedDay = 0;
    this.pendingTalk = null;
    this.talkToday = new Map();
    this.failedSteps = new Map();
    this.noTaskSince = 0;
    this.dayRecords = new Map();
    this.lastSnapshot = null;
    this.report = {
      meta: {
        plan: this.cfg.plan,
        style: this.cfg.style,
        speed: this.cfg.speed,
        startedAt: new Date().toISOString(),
        url: location.href,
      },
      result: null,
      days: [],
      actions: [],
      anomalies: [],
      totals: {
        steps: 0, actions: 0, dialogs: 0, promisesTaken: 0, promisesDone: 0,
        prints: 0, distributions: 0, sleeps: 0, distance: 0, activities: 0,
        walkGameMinutes: 0, idleSeconds: 0, navFails: 0, stuck: 0,
      },
    };
    this.el = null;
    this.makeHud();
    game.onDayStarted.push((day) => this.onDayStarted(day));
  }

  // ---------- отчёт и HUD ----------

  now() {
    return { day: this.game.day, minutes: this.game.minutes, time: this.game.timeStr() };
  }

  anomaly(kind, detail, extra = {}) {
    const n = this.now();
    this.report.anomalies.push({ kind, detail, ...n, ...extra });
    if (this.report.anomalies.length > 400) this.report.anomalies.shift();
  }

  action(kind, detail, extra = {}) {
    const n = this.now();
    this.report.totals.steps += 1;
    this.report.totals.actions += 1;
    this.report.actions.push({ kind, detail, ...n, ...extra });
    if (this.report.actions.length > 1200) this.report.actions.shift();
    this.status(`${kind}: ${detail}`);
  }

  status(text) {
    this.lastStatus = text;
    if (!this.el) return;
    const g = this.game;
    this.el.textContent = `🤖 ${this.cfg.plan}/${this.cfg.style} · день ${g.day}/7 ${g.timeStr()} · ${text}`;
  }

  makeHud() {
    const d = document.createElement("div");
    d.id = "bot-status";
    d.textContent = "🤖 бот просыпается…";
    document.body.appendChild(d);
    this.el = d;
  }

  onDayStarted(day) {
    this.integrateDay(day);
  }

  integrateDay(nextDay) {
    const prev = this.lastIntegratedDay;
    if (prev === nextDay) return;
    const rec = {
      day: prev || nextDay,
      endedDay: prev,
      startedAt: this.report.days.length ? null : new Date().toISOString(),
      supportStart: this.lastSnapshot?.support ?? null,
      supportEnd: this.avgSupport(),
      actions: 0,
      distance: 0,
      walkGameMinutes: 0,
    };
    if (prev) this.report.days.push(rec);
    this.lastIntegratedDay = nextDay;
    this.lastSnapshot = {
      day: nextDay,
      support: this.avgSupport(),
      money: this.game.money,
      promises: this.game.promises.length,
      leaflets: this.game.leaflets,
    };
  }

  avgSupport() {
    const v = [...this.game.support.values()];
    return v.length ? Math.round(v.reduce((a, b) => a + Number(b), 0) / v.length) : 0;
  }

  // ---------- ввод ----------

  setDir(dx, dy) {
    const want = new Set();
    if (dx < -0.25) want.add(KEY_BY_DIR.left);
    if (dx > 0.25) want.add(KEY_BY_DIR.right);
    if (dy < -0.25) want.add(KEY_BY_DIR.up);
    if (dy > 0.25) want.add(KEY_BY_DIR.down);
    for (const code of [...this.held]) {
      if (!want.has(code)) {
        this.dispatchKey("keyup", code);
        this.held.delete(code);
      }
    }
    for (const code of want) {
      if (!this.held.has(code)) {
        this.dispatchKey("keydown", code);
        this.held.add(code);
      }
    }
  }

  releaseKeys() {
    for (const code of [...this.held]) this.dispatchKey("keyup", code);
    this.held.clear();
  }

  dispatchKey(type, code) {
    const key = code === "KeyA" ? "a" : code === "KeyD" ? "d" : code === "KeyE" ? "e"
      : code === "KeyQ" ? "q" : code === "KeyW" ? "w" : code === "KeyS" ? "s" : code;
    window.dispatchEvent(new KeyboardEvent(type, { code, key, bubbles: true }));
  }

  async pressE() {
    this.dispatchKey("keydown", "KeyE");
    await sleep(30);
    this.dispatchKey("keyup", "KeyE");
    await sleep(130);
  }

  // ---------- навигация ----------

  grid() {
    const mapId = this.world.mapId;
    if (!this.gridCache || this.gridCache.mapId !== mapId) {
      this.gridCache = new NavGrid(this.world);
    }
    return this.gridCache;
  }

  modalEntry() {
    const order = ["dialog", "night", "dilemma", "election", "sleep", "leaflets", "phone", "confirm", "start", "menu", "help"];
    const found = [];
    for (const [name, m] of Object.entries(this.ui.modals ?? {})) {
      if (!m?.dim || m.dim.style.display === "none") continue;
      const idx = order.indexOf(name);
      found.push({ name, m, rank: idx < 0 ? 99 : idx });
    }
    found.sort((a, b) => a.rank - b.rank);
    return found[0] ?? null;
  }

  hasModal() {
    return !!this.modalEntry();
  }

  async waitFor(fn, timeout = 1500, step = 50) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      if (this.stopped || this.finished) return false;
      if (fn()) return true;
      await sleep(step);
    }
    return false;
  }

  async moveToPoint(tx, ty, range = 12, mapId = null) {
    const startMap = mapId ?? this.world.mapId;
    this.grid();
    const p = this.world.player;
    let best = dist(p, { x: tx, y: ty });
    let lastProgress = Date.now();
    const t0 = Date.now();
    let lastMinutes = this.game.minutes;
    this._stuckTries = 0;
    while (!this.stopped && !this.finished) {
      if (this.world.mapId !== startMap) { this.releaseKeys(); return false; }
      if (this.hasModal() || this.game.gameOver) { this.releaseKeys(); return false; }
      const pl = this.world.player;
      const dx = tx - pl.x;
      const dy = ty - pl.y;
      const d = Math.hypot(dx, dy);
      if (d <= range) break;
      if (Date.now() - t0 > 14000) {
        this.releaseKeys();
        this.report.totals.stuck += 1;
        this.anomaly("stuck", `не дошёл до ${Math.round(tx)},${Math.round(ty)} за 14 с (осталось ${Math.round(d)} px)`);
        return false;
      }
      if (d < best - 1.5) {
        best = d;
        lastProgress = Date.now();
        this._stuckTries = 0;
      } else if (Date.now() - lastProgress > 1200) {
        // Зацепились за угол: короткий шаг в сторону, затем снова к цели.
        const tries = this._stuckTries ?? 0;
        const grid = this.grid();
        let sidestepped = false;
        if (tries < 3) {
          const ang = Math.atan2(dy, dx) + (tries % 2 === 0 ? Math.PI / 2 : -Math.PI / 2);
          const sx = pl.x + Math.cos(ang) * 34;
          const sy = pl.y + Math.sin(ang) * 34;
          if (grid.worldFree(sx, sy, 2)) {
            this._stuckTries = tries + 1;
            this.setDir(Math.cos(ang), Math.sin(ang));
            await sleep(300);
            this.releaseKeys();
            lastProgress = Date.now();
            best = dist(this.world.player, { x: tx, y: ty });
            sidestepped = true;
          }
        }
        if (!sidestepped) {
          this.releaseKeys();
          this._stuckTries = 0;
          this.report.totals.stuck += 1;
          this.anomaly("stuck", `застрял на ${Math.round(pl.x)},${Math.round(pl.y)} → ${Math.round(tx)},${Math.round(ty)}`);
          return false;
        }
        continue;
      }
      this.setDir(dx, dy);
      await sleep(25);
      const nowMin = this.game.minutes;
      this.report.totals.walkGameMinutes += Math.max(0, nowMin - lastMinutes);
      lastMinutes = nowMin;
    }
    this.releaseKeys();
    const pl = this.world.player;
    this.report.totals.distance += Math.hypot(pl.x - (this._lastX ?? pl.x), pl.y - (this._lastY ?? pl.y));
    this._lastX = pl.x;
    this._lastY = pl.y;
    return dist(pl, { x: tx, y: ty }) <= range + 24;
  }

  async navigatePoint(tx, ty, opts = {}) {
    const mapId = this.world.mapId;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      await this.escapeOverlap();
      const ok = await this.navigateOnce(tx, ty, opts);
      if (ok) return true;
      if (this.hasModal() || this.game.gameOver || this.world.mapId !== mapId) return false;
      // Застряли на краю дерева/машины: выталкиваемся, пробуем обойти и заново.
      await this.escapeOverlap();
      await this.nudgeAround(tx, ty);
      await sleep(120);
    }
    return false;
  }

  async nudgeAround(tx, ty) {
    const grid = this.grid();
    const p = this.world.player;
    const dirs = [[0, -1], [0, 1], [-1, 0], [1, 0], [-1, -1], [1, -1], [-1, 1], [1, 1]];
    const toward = Math.atan2(ty - p.y, tx - p.x);
    for (const [dx, dy] of dirs) {
      const len = Math.hypot(dx, dy);
      const ux = dx / len;
      const uy = dy / len;
      const ntx = p.x + ux * 34;
      const nty = p.y + uy * 34;
      if (!grid.worldFree(ntx, nty, 4)) continue;
      // Не уходим против направления цели.
      const dot = ux * Math.cos(toward) + uy * Math.sin(toward);
      if (dot < -0.6) continue;
      await this.moveToPoint(ntx, nty, 6);
      return true;
    }
    return false;
  }

  async escapeOverlap() {
    const grid = this.grid();
    const p = this.world.player;
    const r = (p.r ?? 14) + 2;
    let vx = 0;
    let vy = 0;
    for (const s of this.world.solids ?? []) {
      const nx = Math.max(s.x, Math.min(p.x, s.x + s.w));
      const ny = Math.max(s.y, Math.min(p.y, s.y + s.h));
      const dx = p.x - nx;
      const dy = p.y - ny;
      const d2 = dx * dx + dy * dy;
      if (d2 >= r * r) continue;
      if (d2 > 0.01) {
        const d = Math.sqrt(d2);
        vx += dx / d;
        vy += dy / d;
      } else {
        vx += 1;
      }
    }
    if (Math.hypot(vx, vy) < 0.01) return false;
    const len = Math.hypot(vx, vy);
    const ux = vx / len;
    const uy = vy / len;
    let tx = p.x + ux * 42;
    let ty = p.y + uy * 42;
    if (!grid.worldFree(tx, ty)) {
      tx = p.x + ux * 22;
      ty = p.y + uy * 22;
    }
    this.anomaly("escape", `выталкиваюсь из препятствия на ${Math.round(p.x)},${Math.round(p.y)}`);
    await this.moveToPoint(tx, ty, 6);
    return true;
  }

  async navigateOnce(tx, ty, opts = {}) {
    const range = opts.range ?? 18;
    const mapId = this.world.mapId;
    const g = this.grid();
    const goal = g.nearestFree(tx, ty, opts.maxRadius ?? 240);
    if (!goal) {
      this.report.totals.navFails += 1;
      this.anomaly("nav_fail", `нет проходимой точки рядом с ${Math.round(tx)},${Math.round(ty)} на ${mapId}`);
      return false;
    }
    const p = this.world.player;
    const path = g.path(p.x, p.y, goal.x, goal.y);
    if (!path.length) {
      this.report.totals.navFails += 1;
      this.anomaly("nav_fail", `нет пути ${Math.round(p.x)},${Math.round(p.y)} → ${Math.round(goal.x)},${Math.round(goal.y)} (${mapId})`);
      return false;
    }
    this._lastX = p.x;
    this._lastY = p.y;
    const wayRange = Math.min(range, 10);
    for (const pt of path) {
      const ok = await this.moveToPoint(pt.x, pt.y, wayRange, mapId);
      if (!ok) return false;
    }
    // Если GPS-путь закончился чуть раньше цели — добираем напрямую.
    if (this.game.timeStr) {
      const pl = this.world.player;
      if (dist(pl, { x: tx, y: ty }) > (opts.range ?? 18) + 10 && g.lineFree(pl, { x: tx, y: ty }, 4)) {
        return await this.moveToPoint(tx, ty, opts.range ?? 18, mapId);
      }
    }
    const pl = this.world.player;
    return dist(pl, { x: tx, y: ty }) <= (opts.range ?? 18) + 30;
  }

  interactOf(kind, pred = null) {
    return (this.world.interact ?? []).find((a) => a.kind === kind && (!pred || pred(a))) ?? null;
  }

  async ensureMap(loc) {
    if (this.world.mapId === loc) return true;
    if (loc === "city" || loc === "district") {
      if (this.world.mapId !== "city") return await this.useExit();
      return true;
    }
    if (this.world.mapId !== "city") {
      const out = await this.useExit();
      if (!out) return false;
    }
    const door = this.interactOf("door", (a) => String(a.loc) === String(loc));
    if (!door) {
      this.anomaly("nav_fail", `не нашёл дверь в ${loc}`);
      return false;
    }
    if (!await this.useInteract(door, (t) => t.kind === "door" && String(t.loc) === String(loc), 28)) return false;
    const ok = await this.waitFor(() => this.world.mapId === loc || this.hasModal(), 2600, 60);
    if (this.hasModal()) return false;
    if (!ok || this.world.mapId !== loc) {
      this.anomaly("nav_fail", `дверь ${loc} не открылась`);
      return false;
    }
    this.gridCache = null;
    await sleep(180);
    return true;
  }

  async useExit() {
    const exit = this.interactOf("exit");
    if (!exit) {
      this.anomaly("nav_fail", `нет выхода из ${this.world.mapId}`);
      return false;
    }
    if (!await this.useInteract(exit, (t) => t.kind === "exit", 34)) return false;
    const ok = await this.waitFor(() => this.world.mapId === "city" || this.hasModal(), 2600, 60);
    if (this.hasModal()) return false;
    this.gridCache = null;
    return ok && this.world.mapId === "city";
  }

  async useInteract(obj, matcher = null, range = 30) {
    if (!obj) return false;
    if (!await this.navigatePoint(obj.x, obj.y, { range })) return false;
    this.world.findTarget();
    const target = this.world.target;
    if (target === obj || (matcher && target && matcher(target))) {
      await this.pressE();
      return true;
    }
    // Если рядом оказался другой объект (ящик/фонарь), нажимать E вслепую
    // нельзя: откроется не то окно. Взаимодействуем с нужным объектом напрямую.
    if (dist(this.world.player, obj) <= (obj.r ?? 60) + 95) {
      this.world.doInteract(obj);
      this.anomaly("interact_fallback", `target не совпал для ${obj.kind}; взаимодействую напрямую`);
      return true;
    }
    this.anomaly("interact_fail", `не дотянулся до ${obj.kind}`);
    return false;
  }

  async ensureNpc(npcId) {
    const where = this.game.npcWhere(npcId);
    if (!where.loc) {
      this.anomaly("npc_off", `${npcId} сейчас не на месте (${this.game.timeStr()})`);
      return null;
    }
    const map = ["city", "district"].includes(String(where.loc)) ? "city" : String(where.loc);
    if (!await this.ensureMap(map)) return null;
    let npc = this.interactOf("npc", (a) => String(a.npc) === String(npcId));
    if (!npc) {
      // NPC мог сменить пост после пересборки — идём по маркеру.
      const marker = this.game.npcMarker(npcId);
      if (!marker || marker.map !== map) return null;
      if (!await this.navigatePoint(marker.x, marker.y, { range: 60 })) return null;
      npc = this.interactOf("npc", (a) => String(a.npc) === String(npcId));
      if (!npc) {
        this.anomaly("npc_missing", `${npcId} нет в ${map}`);
        return null;
      }
    }
    if (!await this.navigatePoint(npc.x, npc.y, { range: 38 })) return null;
    return npc;
  }

  // ---------- диалоги ----------

  canAffordPromise(tid) {
    const t = this.game.templateById(String(tid));
    if (!t || !t.cost) return false;
    const activeCost = this.game.activePromises()
      .reduce((sum, p) => sum + Number(this.game.promiseCost(p) ?? p.cost ?? 0), 0);
    return this.game.money >= activeCost + Number(t.cost) + 220;
  }

  desiredPlanPromises() {
    const set = new Set();
    const plan = this.game.strategyById(this.cfg.plan);
    for (const s of plan?.steps ?? []) if (s.promise) set.add(String(s.promise));
    return set;
  }

  optionScore(opt, goal = {}) {
    let score = 0;
    const infos = [...(opt.give_info ?? []), ...(opt.confirms ?? [])].map(String);
    const newInfos = infos.filter((i) => !this.game.infoCollected.includes(i));
    const goalPromises = this.desiredPlanPromises();

    if (goal.kind === "flag" && String(opt.set_flag ?? "") === String(goal.flag)) score += 1200;
    if (goal.promise) {
      if (String(opt.creates_promise ?? "") === String(goal.promise)) score += 1200;
      if ((opt.unlock_promises ?? []).map(String).includes(String(goal.promise))) score += 900;
      if (goal.info && infos.includes(String(goal.info))) score += 400;
    }
    if (goal.info && infos.includes(String(goal.info))) score += 1000;
    if (goal.infos?.length) {
      const hit = infos.filter((i) => goal.infos.includes(i)).length;
      score += hit * 500;
    }
    if (infos.length && newInfos.length) score += 90 + newInfos.length * 25;

    const cp = String(opt.creates_promise ?? "");
    if (cp) {
      const planned = goalPromises.has(cp) || String(goal.promise ?? "") === cp;
      if (planned && this.canAffordPromise(cp)) score += 140;
      else if (planned) score -= 700;
      else if (this.cfg.style === "completionist" && this.canAffordPromise(cp)) score += 60;
      else score -= 260;
    }
    if ((opt.unlock_promises ?? []).length) {
      const wanted = (opt.unlock_promises ?? []).map(String).some((tid) => goalPromises.has(tid) || String(goal.promise ?? "") === tid);
      score += wanted ? 120 : 25;
    }
    if (opt.set_flag) {
      if (String(opt.set_flag) === "kol_support" && !this.game.flags.kol_support) score += 160;
      else score -= 120;
    }
    const rel = Number(opt.rel ?? 0);
    if (rel > 0) score += Math.min(40, rel * 8);
    const key = `${this.game.day}:${this.ui.dlgNpc}:${String(opt.text ?? "")}`;
    if (this.talkToday.get(key)) score -= 200;
    return score;
  }

  async chooseDialogOption(goal = {}) {
    const m = this.ui.modals.dialog;
    if (!m || m.dim.style.display === "none") return null;
    const opts = this.ui.dlgData?.options ?? [];
    const buttons = [...(m.opts?.children ?? [])];
    let best = null;
    let bestScore = 0;
    for (let i = 0; i < opts.length; i += 1) {
      const b = buttons[i];
      if (!b || b.disabled) continue;
      const score = this.optionScore(opts[i], goal);
      if (score > bestScore) { bestScore = score; best = { i, opt: opts[i], button: b, score }; }
    }
    if (!best) return null;
    const before = {
      infos: this.game.infoCollected.length,
      promises: this.game.promises.length,
      money: this.game.money,
    };
    this.talkToday.set(`${this.game.day}:${this.ui.dlgNpc}:${String(best.opt.text ?? "")}`, true);
    best.button.click();
    await sleep(220);
    const gained = {
      infos: this.game.infoCollected.length - before.infos,
      promises: this.game.promises.length - before.promises,
      money: this.game.money - before.money,
    };
    this.report.totals.dialogs += 1;
    if (gained.promises > 0) this.report.totals.promisesTaken += gained.promises;
    this.action("dialog", `${this.ui.dlgNpc}: «${String(best.opt.text ?? "")}»`, {
      score: best.score, ...gained,
    });
    return { ...best, gained };
  }

  async closeDialog() {
    const m = this.ui.modals.dialog;
    if (!m || m.dim.style.display === "none") return;
    const btns = [...m.box.querySelectorAll("button")];
    const leave = btns.find((b) => (b.textContent ?? "").includes("Уйти"));
    if (leave) leave.click();
    else m.dim.style.display = "none";
    await sleep(120);
  }

  async talkTo(npcId, goal = {}) {
    const npc = await this.ensureNpc(npcId);
    if (!npc) return false;
    const before = this.game.talkedTo.includes(npcId);
    await this.useInteract(npc, (t) => t.kind === "npc" && String(t.npc) === String(npcId), 38);
    const opened = await this.waitFor(() => this.modalEntry()?.name === "dialog", 1600);
    if (!opened) {
      this.anomaly("dialog_fail", `диалог с ${npcId} не открылся`);
      return false;
    }
    const chosen = await this.chooseDialogOption(goal);
    if (!chosen) {
      this.anomaly("dialog_empty", `у ${npcId} не нашлось полезной реплики (цель ${goal.kind ?? "any"})`);
      await this.closeDialog();
      return false;
    }
    await this.closeDialog();
    if (!before) this.action("meet", npcId);
    return true;
  }

  // ---------- телефон ----------

  async openPhone(tab, view = null) {
    const m = this.ui.modals.phone;
    if (!m) return false;
    if (m.dim.style.display === "none") m.dim.style.display = "";
    this.ui.phoneTab = tab;
    if (view) this.ui.promisesView = view;
    this.ui.drawPhone(true);
    await sleep(100);
    return true;
  }

  async closePhone() {
    const m = this.ui.modals.phone;
    if (!m || m.dim.style.display === "none") return;
    const btn = [...m.box.querySelectorAll("button")].find((b) => (b.textContent ?? "").trim() === "Закрыть");
    if (btn) btn.click();
    else m.dim.style.display = "none";
    await sleep(100);
  }

  findPhoneCard(text) {
    const m = this.ui.modals.phone;
    if (!m) return null;
    const body = m.body ?? m.bodyEl;
    if (!body) return null;
    return [...body.querySelectorAll(".ph-card")].find((c) => (c.textContent ?? "").includes(text)) ?? null;
  }

  async fulfillViaPhone(p) {
    if (!p) return false;
    const reason = this.game.promiseBlockReason(p);
    if (reason) {
      this.anomaly("promise_blocked", `«${p.title}»: ${reason}`);
      return false;
    }
    await this.openPhone("promises", "active");
    const card = this.findPhoneCard(String(p.title ?? ""));
    if (!card) {
      await this.closePhone();
      this.anomaly("phone_fail", `не нашёл карточку «${p.title}» в телефоне`);
      return false;
    }
    const btn = [...card.querySelectorAll("button")].find((b) => (b.textContent ?? "").includes("Выполнить") && !b.disabled);
    if (!btn) {
      await this.closePhone();
      this.anomaly("phone_fail", `кнопка выполнения «${p.title}» недоступна`);
      return false;
    }
    const before = { money: this.game.money, done: this.game.promises.filter((x) => x.status === "completed").length };
    btn.click();
    await sleep(260);
    await this.closePhone();
    const after = { money: this.game.money, done: this.game.promises.filter((x) => x.status === "completed").length };
    if (after.done > before.done) {
      this.report.totals.promisesDone += 1;
      this.action("fulfill", `«${p.title}»`, { money: after.money - before.money });
      return true;
    }
    this.anomaly("fulfill_fail", `«${p.title}» не выполнилось`);
    return false;
  }

  async takePromiseViaPhone(tid, npcId) {
    if (!this.canAffordPromise(tid)) {
      this.anomaly("promise_skip", `не беру ${tid}: не хватает бюджета`);
      return false;
    }
    if (!await this.ensureNpc(npcId)) return false;
    const t = this.game.templateById(String(tid));
    await this.openPhone("promises", "available");
    const card = this.findPhoneCard(String(t.title ?? tid));
    if (!card) {
      await this.closePhone();
      this.anomaly("phone_fail", `не нашёл «${t.title}» среди доступных`);
      return false;
    }
    const btn = [...card.querySelectorAll("button")].find((b) => (b.textContent ?? "").includes("Дать обещание") && !b.disabled);
    if (!btn) {
      await this.closePhone();
      this.anomaly("phone_fail", `рядом с ${npcId} нельзя взять «${t.title}»`);
      return false;
    }
    const before = this.game.promises.length;
    btn.click();
    await sleep(260);
    await this.closePhone();
    if (this.game.promises.length > before) {
      this.report.totals.promisesTaken += 1;
      this.action("promise", `«${t.title}» у ${npcId}`);
      return true;
    }
    return false;
  }

  // ---------- действия в мире ----------

  async printOnce() {
    const g = this.game;
    if (!g.isUnlocked("printing") || g.leafletTargets().length === 0) return false;
    if (this.printAttemptDay !== g.day) {
      this.printAttemptDay = g.day;
      this.printAttempts = 0;
    }
    if (this.printAttempts >= 2) return false;
    this.printAttempts += 1;
    if (g.money < 150 || g.minutesLeft() < 45) {
      this.anomaly("print_blocked", `печать: деньги ${g.money}€, осталось ${g.minutesLeft()} мин`);
      return false;
    }
    if (!await this.ensureMap("office")) return false;
    const printer = this.interactOf("printer");
    if (!printer) return false;
    const before = g.printedTotal;
    await this.useInteract(printer, (t) => t.kind === "printer", 36);
    const opened = await this.waitFor(() => this.modalEntry()?.name === "leaflets" || this.hasModal(), 1000);
    if (opened) {
      const m = this.modalEntry();
      if (m?.name === "leaflets") await this.closeLeaflets(m.m, false);
      else await this.handleModal(m);
    }
    if (g.printedTotal > before) {
      this.report.totals.prints += 1;
      this.action("print", `+${g.printedTotal - before} листовок`);
      return true;
    }
    // Один повторный клик: иногда E перехватывает соседний объект у принтера.
    if (!this.hasModal()) {
      this.world.doInteract(printer);
      await this.waitFor(() => this.hasModal(), 900);
      const m2 = this.modalEntry();
      if (m2?.name === "leaflets") await this.closeLeaflets(m2.m, false);
      else if (m2) await this.handleModal(m2);
    }
    if (g.printedTotal > before) {
      this.report.totals.prints += 1;
      this.action("print", `+${g.printedTotal - before} листовок`);
      return true;
    }
    this.anomaly("print_fail", "принтер не сработал");
    return false;
  }

  async closeLeaflets(m, allowConfirm) {
    if (!m || m.dim.style.display === "none") return false;
    if (allowConfirm) {
      const confirm = [...m.box.querySelectorAll("button")].find((b) =>
        b.classList.contains("ph-wide") && !b.disabled && (b.textContent ?? "").match(/📮|📨|Опустить|Вручить/));
      if (confirm) {
        const before = this.game.distributedTotal;
        confirm.click();
        await sleep(320);
        const after = this.game.distributedTotal;
        this.report.totals.distributions += 1;
        this.action("leaflets", `раздал ${after - before} листовок`);
      }
    }
    const done = [...m.box.querySelectorAll("button")].find((b) => (b.textContent ?? "").trim() === "Понятно");
    if (done) done.click();
    else m.dim.style.display = "none";
    await sleep(160);
    return true;
  }

  async distributeOnce() {
    const g = this.game;
    if (!g.isUnlocked("campaigning") || g.leaflets < 20 || g.minutesLeft() < 20) return false;
    if (this.boxesDoneDay === g.day) return false;
    if (this.world.mapId !== "city") {
      if (!await this.useExit()) return false;
    }
    const boxes = (this.world.interact ?? [])
      .filter((a) => a.kind === "mailbox" && g.canUseBox(a.box));
    if (!boxes.length) {
      this.boxesDoneDay = g.day;
      this.anomaly("boxes_done", "все ящики на сегодня использованы");
      return false;
    }
    boxes.sort((a, b) => dist(this.world.player, a) - dist(this.world.player, b));
    const box = boxes[0];
    const before = g.distributedTotal;
    await this.useInteract(box, (t) => t.kind === "mailbox" && t.box === box.box, 32);
    const opened = await this.waitFor(() => this.modalEntry()?.name === "leaflets" || this.hasModal(), 1200);
    if (!opened) {
      this.anomaly("leaflets_fail", "ящик не открыл окно листовок");
      return false;
    }
    const m = this.modalEntry();
    if (m?.name === "leaflets") await this.closeLeaflets(m.m, true);
    else await this.handleModal(m);
    if (g.distributedTotal > before) {
      this.report.totals.distributions += 1;
      this.action("distribute", `ящик ${box.box}: +${g.distributedTotal - before}`, { box: box.box });
      return true;
    }
    return false;
  }

  async sleepNow(reason = "") {
    if (this.game.gameOver) return false;
    const startDay = this.game.day;
    const endedOnTheWay = () => {
      if (this.game.day === startDay) return false;
      // День закончился сам, пока бот шёл к кровати: это уже сон.
      const rec = this.dayRecords.get(startDay) ?? {};
      rec.minutesLeftAtSleep = 0;
      rec.sleepReason = `${reason} (день закончился в пути)`;
      this.report.totals.sleeps += 1;
      this.action("sleep", `день ${startDay} закончился по дороге к кровати`);
      return true;
    };
    if (!await this.ensureMap("office")) return endedOnTheWay();
    const bed = this.interactOf("bed");
    if (!bed) {
      this.anomaly("sleep_fail", "в офисе нет кровати");
      return false;
    }
    const left = this.game.minutesLeft();
    if (!await this.useInteract(bed, (t) => t.kind === "bed", 34)) return endedOnTheWay();
    const opened = await this.waitFor(() => this.modalEntry()?.name === "sleep" || this.hasModal(), 1200);
    if (!opened) {
      if (endedOnTheWay()) return true;
      this.anomaly("sleep_fail", "кровать не открыла подтверждение");
      return false;
    }
    const entry = this.modalEntry();
    if (entry?.name !== "sleep") { await this.handleModal(entry); return endedOnTheWay(); }
    const m = entry.m;
    const rec = this.dayRecords.get(this.game.day) ?? {};
    rec.minutesLeftAtSleep = left;
    rec.sleepReason = reason;
    rec.supportAtSleep = this.avgSupport();
    this.dayRecords.set(this.game.day, rec);
    this.report.totals.sleeps += 1;
    this.action("sleep", `день ${this.game.day}, осталось ${left} мин (${reason || "нет задач"})`);
    const plan = this.game.selectedStrategy();
    const nextStep = plan.id ? this.game.strategyNextStep(plan) : null;
    const nextToday = !!nextStep && (!Array.isArray(nextStep.day)
      || (this.game.day >= Number(nextStep.day[0] ?? 1) && this.game.day <= Number(nextStep.day[1] ?? nextStep.day[0] ?? 1)));
    if (nextToday && left > 60) {
      this.anomaly("early_sleep", `день ${this.game.day}: лёг спать за ${left} мин до конца, хотя на сегодня ещё есть шаг плана`, { minutesLeft: left });
    }
    const btn = [...m.box.querySelectorAll("button")].find((b) => (b.textContent ?? "").includes("Лечь спать"));
    if (btn) btn.click();
    else m.dim.style.display = "none";
    await sleep(350);
    return true;
  }

  async readPaperIfUseful() {
    const g = this.game;
    if (!g.paperUnread() || g.minutesLeft() < 45) return false;
    if (!await this.ensureMap("office")) return false;
    const paper = this.interactOf("paper");
    if (!paper) return false;
    await this.useInteract(paper, (t) => t.kind === "paper", 34);
    const opened = await this.waitFor(() => this.hasModal(), 1000);
    if (opened) {
      const m = this.modalEntry();
      if (m?.name === "phone") {
        await this.closePhone();
      } else {
        await this.handleModal(m);
      }
    }
    this.action("paper", "прочитал газету");
    this.paperReadDay = g.day;
    return true;
  }

  // ---------- модальные окна ----------

  async handleModal(entry) {
    if (!entry) return;
    const { name, m } = entry;
    if (name === "dialog") {
      const chosen = await this.chooseDialogOption({ kind: "any" });
      if (!chosen) await this.closeDialog();
      else await this.closeDialog();
      return;
    }
    if (name === "night") {
      const fb = this.game.lastDayFeedback;
      const ended = fb?.day ?? Math.max(1, this.game.day - 1);
      const rec = this.dayRecords.get(ended) ?? {};
      rec.endedDay = ended;
      rec.feedback = fb ? {
        verdict: fb.verdict?.title ?? "",
        good: (fb.good ?? []).length,
        bad: (fb.bad ?? []).length,
      } : null;
      rec.supportEnd = this.avgSupport();
      if (rec.minutesLeftAtSleep === undefined) {
        // День закончился сам (время вышло во время дела) — это тоже сон.
        rec.minutesLeftAtSleep = 0;
        rec.sleepReason = rec.sleepReason || "день закончился по времени";
        this.report.totals.sleeps += 1;
      }
      this.dayRecords.set(ended, rec);
      this.action("night", `итог дня ${ended}: ${fb?.verdict?.title ?? "?"} (+${(fb?.good ?? []).length} / −${(fb?.bad ?? []).length})`);
      const btn = [...m.box.querySelectorAll("button")].find((b) => (b.textContent ?? "").includes("Проснуться"));
      if (btn) btn.click();
      else m.dim.style.display = "none";
      await sleep(350);
      return;
    }
    if (name === "dilemma") {
      const d = this.game.pendingDilemma;
      if (!d) {
        const cont = [...m.box.querySelectorAll("button")].find((b) => (b.textContent ?? "").includes("Продолжить"));
        if (cont) cont.click();
        else m.dim.style.display = "none";
        await sleep(150);
        return;
      }
      const opts = [...(d.options ?? [])].filter((o) => this.game.dilemmaAvailable(o));
      const score = (o) => {
        let s = 0;
        for (const v of Object.values(o.support ?? {})) s += Number(v) * 2;
        for (const v of Object.values(o.agenda ?? {})) s += Number(v) * 0.2;
        s += Number(o.money ?? 0) / 100; // штраф за траты
        return s;
      };
      const pick = opts.sort((a, b) => score(b) - score(a))[0] ?? d.options?.[0];
      if (!pick) {
        this.anomaly("dilemma_fail", "нет доступных вариантов");
        m.dim.style.display = "none";
        return;
      }
      const idx = (d.options ?? []).findIndex((o) => o === pick);
      const cards = [...m.box.querySelectorAll(".ph-dilemma-opt")];
      const before = this.avgSupport();
      if (cards[idx]) cards[idx].click();
      await sleep(260);
      if (this.game.lastDilemma?.option === String(pick.text ?? "")) {
        this.action("dilemma", `«${d.title}» → «${pick.text}»`, {
          support: this.avgSupport() - before,
        });
        const cont = [...m.box.querySelectorAll("button")].find((b) => (b.textContent ?? "").includes("Продолжить"));
        if (cont) cont.click();
        else m.dim.style.display = "none";
        await sleep(200);
      } else {
        this.anomaly("dilemma_fail", `вариант «${pick.text}» не применился`);
        m.dim.style.display = "none";
      }
      return;
    }
    if (name === "election") {
      this.captureElection();
      this.finish("election");
      return;
    }
    if (name === "sleep") {
      const btn = [...m.box.querySelectorAll("button")].find((b) => (b.textContent ?? "").includes("Лечь спать"));
      if (btn) btn.click();
      else m.dim.style.display = "none";
      await sleep(300);
      return;
    }
    if (name === "leaflets") {
      await this.closeLeaflets(m, true);
      return;
    }
    if (name === "phone") {
      await this.closePhone();
      return;
    }
    if (name === "start") {
      const btn = [...m.box.querySelectorAll("button")].find((b) => (b.textContent ?? "").includes("Начать неделю"));
      if (btn) btn.click();
      else m.dim.style.display = "none";
      await sleep(350);
      return;
    }
    if (name === "menu") {
      const btn = [...m.box.querySelectorAll("button")].find((b) => (b.textContent ?? "").trim() === "Закрыть");
      if (btn) btn.click();
      else m.dim.style.display = "none";
      await sleep(150);
      return;
    }
    if (name === "help") {
      const btn = [...m.box.querySelectorAll("button")].find((b) => (b.textContent ?? "").includes("Понятно"));
      if (btn) btn.click();
      else m.dim.style.display = "none";
      await sleep(150);
      return;
    }
    if (name === "confirm") {
      const btns = [...m.box.querySelectorAll(".ph-sleep-foot button")];
      if (btns[1]) btns[1].click();
      else m.dim.style.display = "none";
      await sleep(150);
      return;
    }
    m.dim.style.display = "none";
    await sleep(100);
  }

  // ---------- выбор задач ----------

  pickPlan() {
    const avail = this.game.availableStrategies();
    if (!avail.length) return null;
    const wanted = avail.find((p) => String(p.id) === this.cfg.plan);
    return wanted ?? avail[0];
  }

  missingPlanInfos(plan) {
    return (plan?.unlock ?? []).map(String).filter((iid) => !this.game.infoCollected.includes(iid));
  }

  infoGiver(infoId) {
    const source = (this.game.D.infos?.infos ?? []).find((x) => String(x.id) === String(infoId))?.source;
    if (!source) return null;
    const where = this.game.npcWhere(String(source));
    return where.loc ? String(source) : null;
  }

  async bootstrap() {
    const g = this.game;
    if (!g.visited.includes("office") || !g.talkedTo.includes("assistant")) {
      if (await this.talkTo("assistant", { kind: "any" })) return true;
      this.anomaly("bootstrap_fail", "не удалось поговорить с Милой");
      return false;
    }
    const plan = this.game.strategyById(this.cfg.plan);
    const missing = this.missingPlanInfos(plan);
    for (const iid of missing) {
      const npc = this.infoGiver(iid);
      if (!npc) continue;
      if (await this.talkTo(npc, { kind: "info", info: iid, infos: missing })) return true;
    }
    // Если нужного NPC нет — берём любого, у кого есть новая информация.
    for (const npc of ["doctor_elena", "patient_granny", "activist", "teacher_anna", "principal", "official", "journalist", "driver_sergey", "builder", "deputy_kol"]) {
      const where = this.game.npcWhere(npc);
      if (!where.loc) continue;
      if (await this.talkTo(npc, { kind: "any", infos: missing })) return true;
    }
    this.anomaly("bootstrap_fail", "не нашёл, у кого спросить о повестке");
    return false;
  }

  stepStarted(step) {
    if (!step || !Array.isArray(step.day)) return true;
    return this.game.day >= Number(step.day[0] ?? 1);
  }

  async executeStep(step) {
    const g = this.game;
    if (!step) return false;
    if (!this.stepStarted(step)) return false;
    const key = `${g.day}:${step.id}`;
    if ((this.failedSteps.get(key) ?? 0) >= 2) return false;
    const fail = (why) => {
      this.failedSteps.set(key, (this.failedSteps.get(key) ?? 0) + 1);
      if (why) this.anomaly("step_fail", `${step.id}: ${why}`);
      return false;
    };

    if (step.promise) {
      const p = g.promiseByTemplate(step.promise);
      if (p && ["promised", "progress"].includes(String(p.status ?? ""))) {
        if (g.promiseBlockReason(p)) {
          if (p.needs_kol && !g.flags.kol_support) {
            if (await this.talkTo("deputy_kol", { kind: "flag", flag: "kol_support" })) return true;
          }
          return fail(`обещание заблокировано: ${g.promiseBlockReason(p)}`);
        }
        return await this.fulfillViaPhone(p);
      }
      if (p && p.status === "completed") return false;
      if (!p && g.unlockedPromises.includes(String(step.promise))) {
        const npc = String(step.npc ?? "");
        if (!npc) return fail("нет NPC у обещания");
        if (await this.takePromiseViaPhone(String(step.promise), npc)) return true;
        return fail("не удалось взять обещание");
      }
      if (!step.npc) return fail("нет NPC для разговора");
      if (!g.npcWhere(String(step.npc)).loc) return fail(`NPC ${step.npc} вне смены`);
      if (await this.talkTo(String(step.npc), { kind: "promise", promise: String(step.promise) })) return true;
      return fail("разговор не дал обещания");
    }

    if (step.info) {
      if (!step.npc) return fail("нет NPC для сведения");
      if (!g.npcWhere(String(step.npc)).loc) return fail(`NPC ${step.npc} вне смены`);
      if (await this.talkTo(String(step.npc), { kind: "info", info: String(step.info) })) return true;
      return fail("сведение не получено");
    }

    if (step.flag) {
      if (!step.npc) return fail("нет NPC для флага");
      if (await this.talkTo(String(step.npc), { kind: "flag", flag: String(step.flag) })) return true;
      return fail("флаг не получен");
    }

    if (step.activity) {
      const a = g.activityById(String(step.activity));
      if (!a || !a.id) return fail("нет дела для шага плана");
      if (g.activityUsedToday(a)) return false;
      const loc = String(a.loc === "district" ? "city" : a.loc);
      if (g.currentLocation !== loc && !(await this.ensureMap(loc))) return fail(`не доехал до ${loc}`);
      const msg = g.doActivity(String(a.id));
      if (/Нужно быть|Уже поздно|Доступно с|Доступно в день|уже сделано|Не хватает|окончена/i.test(msg)) return fail(msg);
      this.report.totals.activities += 1;
      this.action("activity", `${a.icon ?? "🌆"} ${a.title}`, { message: msg, plan: true });
      this.ui.drainUnlocksToasts?.();
      this.world._afterAction?.("");
      return true;
    }

    if (step.printed) {
      if (g.printedTotal >= Number(step.printed)) return false;
      if (await this.printOnce()) return true;
      return fail("печать не удалась");
    }

    if (step.distributed) {
      if (g.distributedTotal >= Number(step.distributed)) return false;
      if (g.leaflets < 20) {
        if (g.money >= 150 && g.minutesLeft() >= 60 && await this.printOnce()) return true;
        return fail("нет листовок для раздачи");
      }
      if (await this.distributeOnce()) return true;
      return fail("раздача не удалась");
    }

    return false;
  }

  scanOtherSteps(plan, skipId = "") {
    const steps = this.game.strategySteps(plan);
    for (const step of steps) {
      if (step.done || step.late || step.id === skipId) continue;
      if (!this.stepStarted(step)) continue;
      if (step.npc && !this.game.npcWhere(String(step.npc)).loc) continue;
      if (step.promise) {
        const p = this.game.promiseByTemplate(String(step.promise));
        if (p && ["promised", "progress"].includes(String(p.status ?? ""))) {
          if (this.game.promiseBlockReason(p)) continue;
        } else if (!p && !this.game.unlockedPromises.includes(String(step.promise))) {
          // К обещанию ещё нужно прийти через разговор; это ок.
        }
      }
      return step;
    }
    return null;
  }

  async completionistTask() {
    if (this.cfg.style !== "completionist") return false;
    const g = this.game;
    const avail = this.ui.availablePromises?.() ?? [];
    const reserved = g.activePromises().reduce((s, p) => s + Number(g.promiseCost(p) ?? 0), 0);
    for (const t of avail) {
      if (!this.canAffordPromise(t.id)) continue;
      if (g.money - Number(t.cost ?? 0) < reserved) continue;
      const giver = this.ui.giverFor?.(String(t.id)) ?? null;
      const npcId = giver?.npc?.id;
      if (!npcId || !g.npcWhere(String(npcId)).loc) continue;
      if (await this.takePromiseViaPhone(String(t.id), String(npcId))) return true;
      // Если обещание ещё не открыто — идём к тому, кто его даёт.
      if (await this.talkTo(String(npcId), { kind: "promise", promise: String(t.id) })) return true;
    }
    return false;
  }

  async waitForNpc(npcId) {
    const g = this.game;
    const n = g.npcById(npcId);
    const h = Math.floor(g.minutes / 60);
    const posts = (n.posts?.length ? n.posts : [{ loc: n.location, from: n.from ?? 8, to: n.to ?? 20 }])
      .filter((p) => g.day >= (p.day_min ?? 1) && (p.from ?? 8) > h && (p.to ?? 20) > h)
      .sort((a, b) => (a.from ?? 8) - (b.from ?? 8));
    const next = posts[0];
    if (!next) return false;
    const loc = ["city", "district"].includes(String(next.loc)) ? "city" : String(next.loc);
    if (!await this.ensureMap(loc)) return false;
    const deadline = Number(next.from ?? 8) * 60;
    this.action("wait", `${n.name ?? npcId}: жду до ${next.from}:00`);
    const started = Date.now();
    let dir = 1;
    while (!this.finished && !this.stopped && g.minutes < deadline) {
      if (Date.now() - started > 80000) {
        this.anomaly("wait_timeout", `не дождался ${npcId} до ${next.from}:00`);
        return false;
      }
      const modal = this.modalEntry();
      if (modal) {
        await this.handleModal(modal);
        if (this.world.mapId !== loc) return false;
        continue;
      }
      if (g.gameOver) return false;
      // Ходим небольшими шагами: время в игре идёт, пока игрок двигается.
      const p = this.world.player;
      const grid = this.grid();
      const tx = p.x + dir * 38;
      const ty = p.y;
      if (grid.worldFree(tx, ty)) {
        await this.moveToPoint(tx, ty, 8);
        dir *= -1;
      } else {
        await sleep(240);
      }
      if (g.npcWhere(npcId).loc) break;
    }
    return !!g.npcWhere(npcId).loc;
  }

  // Городские дела: заполняют день, когда план на сегодня уже закрыт,
  // а следующий шаг ждёт смены NPC.
  async doActivityTask() {
    const g = this.game;
    const hour = g.minutes / 60;
    const busy = g.activePromises().length > 0;
    const travelFor = (a) => {
      if (String(a.loc) === String(g.currentLocation)) return 0;
      const loc = String(a.loc);
      const map = loc === "district" ? "city" : loc;
      return map === this.world.mapId ? 10 : 45;
    };
    const list = g.activitiesForDay()
      .filter((a) => !g.activityUsedToday(a))
      .filter((a) => g.activityAvailable(a, String(a.loc)).ok)
      .filter((a) => g.money >= Number(a.money ?? 0))
      .filter((a) => Number(a.money ?? 0) === 0 || (!busy && g.money >= Number(a.money) + 800))
      .filter((a) => hour >= Number(a.from ?? 0) && hour < Number(a.to ?? 24))
      // Не выбираем дело, чьё окно закроется, пока бот будет добираться.
      .filter((a) => g.minutes + travelFor(a) + 5 < Number(a.to ?? 24) * 60)
      .filter((a) => g.minutesLeft() >= Number(a.time ?? 0) + travelFor(a) + 5);
    if (!list.length) return false;

    const here = list.find((a) => String(a.loc) === String(g.currentLocation));
    const pick = here ?? list.slice().sort((a, b) => Number(a.to ?? 24) - Number(b.to ?? 24))[0] ?? null;
    if (!pick) return false;

    const loc = String(pick.loc);
    if (loc !== String(g.currentLocation) && !(await this.ensureMap(loc))) return false;
    const msg = g.doActivity(String(pick.id));
    if (/Нужно быть|Уже поздно|Доступно с|уже сделано|Не хватает|окончена/i.test(msg)) {
      this.anomaly("activity_fail", `${pick.id}: ${msg}`);
      return false;
    }
    this.report.totals.activities += 1;
    this.action("activity", `${pick.icon ?? "🌆"} ${pick.title}`, { message: msg });
    this.ui.drainUnlocksToasts?.();
    this.world._afterAction?.("");
    return true;
  }

  async decideAndAct() {
    const g = this.game;
    if (this.noTaskSince) return false;

    if (!g.strategy) {
      const plan = this.pickPlan();
      if (plan) {
        const msg = g.selectStrategy(String(plan.id));
        if (!String(msg).startsWith("Нет")) {
          this.action("plan", `выбран «${plan.title}»`);
          return true;
        }
      }
      if (await this.bootstrap()) return true;
      this.anomaly("no_task", "план ещё закрыт, и нет доступного разговора");
      return false;
    }

    const plan = g.selectedStrategy();
    const next = g.strategyNextStep(plan);
    if (next) {
      if (next.npc && !g.npcWhere(String(next.npc)).loc) {
        const altFirst = this.scanOtherSteps(plan, next.id);
        if (altFirst && await this.executeStep(altFirst)) return true;
        if (await this.doActivityTask()) return true;
        if (await this.waitForNpc(String(next.npc))) return true;
      }
      const ok = await this.executeStep(next);
      if (ok) return true;
      const alt = this.scanOtherSteps(plan, next.id);
      if (alt) {
        const okAlt = await this.executeStep(alt);
        if (okAlt) return true;
      }
    }

    // Домашние дела: закрыть всё выполнимое, напечатать/раздать.
    const active = g.activePromises();
    const fulfill = active
      .slice()
      .sort((a, b) => Number(a.deadline ?? 9) - Number(b.deadline ?? 9))
      .find((p) => !g.promiseBlockReason(p));
    if (fulfill && await this.fulfillViaPhone(fulfill)) return true;

    // Агитация имеет смысл, пока есть активные обещания: листовки напоминают
    // о том, что ещё можно выполнить. Деньги на сами обещания не тратим.
    const activeCost = active.reduce((s, p) => s + Number(g.promiseCost(p) ?? 0), 0);
    if (active.length > 0 && g.isUnlocked("printing") && g.leaflets < 20 && g.money - 150 >= activeCost && g.minutesLeft() >= 60) {
      if (await this.printOnce()) return true;
    }
    if (active.length > 0 && g.isUnlocked("campaigning") && g.leaflets >= 20 && g.minutesLeft() >= 25) {
      if (await this.distributeOnce()) return true;
    }
    if (await this.doActivityTask()) return true;
    if (g.paperUnread() && this.paperReadDay !== g.day && g.minutesLeft() >= 60 && this.world.mapId === "office") {
      if (await this.readPaperIfUseful()) return true;
    }
    if (await this.completionistTask()) return true;

    return false;
  }

  // ---------- главный цикл ----------

  captureElection() {
    const e = this.game.election ?? {};
    const forecast = this.game.campaignForecast?.() ?? {};
    this.report.result = {
      win: !!e.win,
      day: this.game.day,
      completed: e.completed ?? 0,
      broken: e.broken ?? 0,
      avgSupport: e.avg_support ?? this.avgSupport(),
      predicted: e.predicted ?? [],
      forecast,
      promises: this.game.promises.map((p) => ({
        title: p.title, status: p.status, deadline: p.deadline, cost: p.cost,
      })),
      money: this.game.money,
      leaflets: this.game.leaflets,
    };
    this.action("election", e.win ? "ПОБЕДА" : "ПОРАЖЕНИЕ", {
      completed: e.completed ?? 0, broken: e.broken ?? 0,
    });
  }

  finish(reason = "election") {
    if (this.reported) return;
    this.reported = true;
    this.finished = true;
    this.releaseKeys();
    this.report.meta.finishedAt = new Date().toISOString();
    this.report.meta.reason = reason;
    this.report.result = this.report.result ?? {
      win: false,
      day: this.game.day,
      completed: this.game.promises.filter((p) => p.status === "completed").length,
      broken: this.game.promises.filter((p) => p.status === "broken").length,
      avgSupport: this.avgSupport(),
      unfinished: true,
    };
    this.report.totals.realSeconds = Math.round((Date.now() - this.startedMs) / 100) / 10;
    this.report.days = [...this.dayRecords.entries()].map(([day, rec]) => {
      const fb = rec.feedback ?? {};
      return {
        day,
        sleepReason: rec.sleepReason ?? "",
        minutesLeftAtSleep: rec.minutesLeftAtSleep ?? null,
        verdict: fb.verdict ?? "",
        goods: fb.good ?? 0,
        bads: fb.bad ?? 0,
        supportAtSleep: rec.supportAtSleep ?? null,
      };
    });
    // Компактная сводка для быстрого чтения.
    const anomaliesByKind = {};
    for (const a of this.report.anomalies) anomaliesByKind[a.kind] = (anomaliesByKind[a.kind] ?? 0) + 1;
    this.report.totals.anomaliesByKind = anomaliesByKind;
    this.report.totals.walkGameMinutes = Math.round(this.report.totals.walkGameMinutes);
    this.report.totals.distance = Math.round(this.report.totals.distance);
    this.status(this.report.result.win ? "ПОБЕДА — отчёт готов" : "ПОРАЖЕНИЕ — отчёт готов");
    window.__botReport = this.report;
    window.__botDone = true;
    window.__botFinished = true;
    console.log("BOT_REPORT:" + JSON.stringify(this.report));
  }

  async start() {
    if (this.started) return;
    this.started = true;
    this.startedMs = Date.now();
    window.__bot = this;
    window.__botDone = false;
    window.__botStatus = "running";
    this.world.timeScale = this.cfg.speed;
    this.status("старт");
    await sleep(400);
    let guardTicks = 0;
    while (!this.finished && !this.stopped) {
      if (Date.now() - this.startedMs > this.cfg.maxRealMs) {
        this.anomaly("timeout", "бот не успел за отведённое время");
        this.finish("timeout");
        break;
      }
      const modal = this.modalEntry();
      if (modal) {
        await this.handleModal(modal);
        guardTicks = 0;
        continue;
      }
      if (this.game.gameOver) {
        this.captureElection();
        this.finish("game_over");
        break;
      }
      const acted = await this.decideAndAct();
      if (acted) {
        this.noTaskSince = 0;
        guardTicks = 0;
        this.status(this.lastStatus ?? "работаю");
        continue;
      }
      // Если осмысленных действий нет — сначала даём шанс появиться событию,
      // затем фиксируем «скуку» и идём спать.
      if (!this.noTaskSince) this.noTaskSince = Date.now();
      const idle = Date.now() - this.noTaskSince;
      if (idle > 2500) {
        this.anomaly("no_task", `нет осмысленного действия ${Math.round(idle / 1000)} с`, {
          money: this.game.money, leaflets: this.game.leaflets,
          active: this.game.activePromises().length,
        });
        this.report.totals.idleSeconds += Math.round(idle / 1000);
        const slept = await this.sleepNow("нет задач");
        if (!slept) {
          if (this.sleepFailDay !== this.game.day) {
            this.sleepFailDay = this.game.day;
            this.sleepFails = 0;
          }
          this.sleepFails += 1;
          this.anomaly("sleep_fail", `не смог дойти до кровати (попытка ${this.sleepFails})`);
          if (this.sleepFails >= 3 || this.hasModal()) {
            this.finish("stuck");
            break;
          }
          await this.escapeOverlap();
          this.noTaskSince = 0;
          await sleep(400);
          continue;
        }
        this.noTaskSince = 0;
        guardTicks = 0;
        continue;
      }
      guardTicks += 1;
      await sleep(120);
      if (guardTicks > 80) {
        this.anomaly("loop", "слишком долго нет действий — завершаю");
        this.finish("loop");
        break;
      }
    }
    if (!this.reported) this.finish(this.stopped ? "stopped" : "loop");
  }

  stop() {
    this.stopped = true;
    this.releaseKeys();
  }
}
