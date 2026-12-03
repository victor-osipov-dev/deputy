// Единый источник геометрии города.
// data/city.json (замысел) → buildLayout() (раскладка, её правит редактор) →
// groundPlan() / markingPlan() / propPlan() (слои для отрисовки в игре и в превью).
// Модуль чистый: без DOM, чтобы его можно было запускать в Node для PNG-превью.

export const TILE = {
  grass: 5,
  pavement: 117, // тротуар с лёгкой фактурой
  path: 86,      // бежевые плиты дорожек
  plaza: 89,     // брусчатка площади
  roof: 86,      // бежевая черепица крыш
  asphalt: 440,  // чистый асфальт (без нанесённой разметки)
};

// Блоки фасадов Kenney RPG Urban Kit. Ширина/высота кратны 32 px.
export const FACADE = {
  red: { tl: 16, t: 17, tr: 22, l: 43, c: 44, r: 49, bl: 70, b: 71, br: 76 },
  orange: { tl: 124, t: 125, tr: 130, l: 151, c: 152, r: 157, bl: 178, b: 179, br: 184 },
};

export const DOOR_TILE = {
  office: 257,
  school: 337,
  city_hall: 336,
  hospital: 285,
  news: 283,
  house: 310,
};

export const TREE_SPRITE = {
  green: [[232], [259]],
  orange: [[313], [340]],
  bush: [[238]],
};

export const BENCH_TILE = 271;
export const LAMP_TILE = 162;
export const MAILBOX_TILE = 305;
export const BUS_SIGN_TILE = 168;

// Машины Kenney нарисованы только в вертикальной ориентации («сверху-сзади»).
// Поворачивать их на 90°/180° нельзя: спрайт выглядит перевёрнутым. Поэтому
// все машины едут по центральной улице вниз — так стёкла и колёса смотрят верно.
export const CAR_SPRITE = {
  yellow: [[393, 394], [420, 421]],
  red: [[447, 448], [474, 475]],
  green: [[399], [426]],
};

// Фонтан: рамка из воды + струя в центре.
export const FOUNTAIN_SPRITE = [
  [170, 171, 172],
  [197, 198, 199],
  [224, 225, 226],
];

export const FACADE_H = 96; // три ряда тайлов: окна, пояс, двери
export const SIDEWALK = 48;

// Приглушённый оттенок газона для «фона города». Парки и газоны рисуются
// поверх без тонировки — так зелёные зоны читаются как ухоженные.
export const GRASS_TINT = "rgba(24, 48, 32, 0.20)";

const COLORS = {
  line: "#dedcf0",
  crosswalk: "#e9e7f6",
  roofBorder: "#9a97c4",
  roofInner: "#c3c0e2",
  roofHatch: "#7f7ca3",
  roofHatchTop: "#a7a4c8",
};

export function buildLayout(city = {}) {
  const size = (city.size ?? [3200, 2240]).slice();
  const pk = city.park ?? {};
  const dd = city.district ?? {};
  const buildings = (city.buildings ?? []).map((b) => ({
    id: String(b.id),
    x: b.x,
    y: b.y,
    w: b.w,
    h: b.h,
    door: (b.door ?? [b.x + b.w / 2, b.y + b.h]).slice(),
  }));
  return {
    size,
    roads: (city.roads ?? []).map((r) => r.slice()),
    plaza: (city.plaza ?? [1184, 1120, 288, 288]).slice(),
    park: [pk.x ?? 832, pk.y ?? 160, pk.w ?? 576, pk.h ?? 384],
    district: [dd.x ?? 1664, dd.y ?? 1560, dd.w ?? 1536, dd.h ?? 616],
    buildings,
    houses: (city.houses ?? []).map((h) => h.slice()),
    trees: (city.trees ?? []).map((t) => t.slice()),
    benches: (city.benches ?? []).map((b) => b.slice()),
    lamps: (city.lamps ?? []).map((l) => l.slice()),
    cars: (city.cars ?? []).map((c) => c.slice()),
    dropboxes: (city.dropboxes ?? []).map((d) => d.slice()),
    bus_stops: (city.bus_stops ?? []).map((s) => ({ id: String(s.id), x: s.x, y: s.y })),
    paths: (city.paths ?? []).map((p) => p.slice()),
    lawns: (city.lawns ?? []).map((l) => l.slice()),
    fountain: (city.fountain ?? null)?.slice?.() ?? null,
    npc_spots: { ...(city.npc_spots ?? {}) },
    ambient: (city.ambient ?? []).map((a) => ({ ...a })),
  };
}

function overlap(a, b, pad = 0) {
  return a.x + a.w > b.x - pad && a.x < b.x + b.w + pad
    && a.y + a.h > b.y - pad && a.y < b.y + b.h + pad;
}

export function groundPlan(layout) {
  const out = [];
  const [W, H] = layout.size ?? [3200, 2240];
  // Город — это кварталы зелени с асфальтовыми улицами и тротуарами по краям.
  out.push({ tile: TILE.grass, x: 0, y: 0, w: W, h: H, tint: GRASS_TINT });
  const pk = layout.park;
  out.push({ tile: TILE.grass, x: pk[0], y: pk[1], w: pk[2], h: pk[3] });
  for (const l of layout.lawns ?? []) {
    if (l[2] > 0 && l[3] > 0) out.push({ tile: TILE.grass, x: l[0], y: l[1], w: l[2], h: l[3] });
  }
  for (const p of layout.paths ?? []) {
    if (p[2] > 0 && p[3] > 0) out.push({ tile: TILE.path, x: p[0], y: p[1], w: p[2], h: p[3] });
  }
  const pl = layout.plaza;
  out.push({ tile: TILE.plaza, x: pl[0], y: pl[1], w: pl[2], h: pl[3] });
  // Тротуары — расширение дорог в обе стороны. Рисуются поверх газонов и дорожек.
  for (const r of layout.roads ?? []) {
    out.push({
      tile: TILE.pavement,
      x: r[0] - SIDEWALK, y: r[1] - SIDEWALK,
      w: r[2] + SIDEWALK * 2, h: r[3] + SIDEWALK * 2,
    });
  }
  for (const r of layout.roads ?? []) {
    out.push({ tile: TILE.asphalt, x: r[0], y: r[1], w: r[2], h: r[3] });
  }
  return out;
}

// Разметка: осевые штрихи + зебры на перекрёстках. Рисуется поверх асфальта.
export function markingPlan(layout) {
  const out = [];
  const roads = layout.roads ?? [];
  for (const r of roads) {
    const [x, y, w, h] = r;
    const horiz = w >= h;
    const others = roads.filter((o) => o !== r);
    if (horiz) {
      const cy = y + h / 2 - 2;
      for (let dx = x + 24; dx + 40 <= x + w - 24; dx += 72) {
        const dash = { x: dx, y: cy, w: 40, h: 4 };
        if (others.some((o) => overlap(dash, { x: o[0], y: o[1], w: o[2], h: o[3] }))) continue;
        out.push({ ...dash, color: COLORS.line });
      }
    } else {
      const cx = x + w / 2 - 2;
      for (let dy = y + 24; dy + 40 <= y + h - 24; dy += 72) {
        const dash = { x: cx, y: dy, w: 4, h: 40 };
        if (others.some((o) => overlap(dash, { x: o[0], y: o[1], w: o[2], h: o[3] }))) continue;
        out.push({ ...dash, color: COLORS.line });
      }
    }
  }

  for (let i = 0; i < roads.length; i += 1) {
    for (let j = i + 1; j < roads.length; j += 1) {
      const a = roads[i], b = roads[j];
      const ix1 = Math.max(a[0], b[0]);
      const iy1 = Math.max(a[1], b[1]);
      const ix2 = Math.min(a[0] + a[2], b[0] + b[2]);
      const iy2 = Math.min(a[1] + a[3], b[1] + b[3]);
      if (ix2 <= ix1 || iy2 <= iy1) continue;
      const horiz = a[2] >= a[3] ? a : b;
      const vert = horiz === a ? b : a;

      const barsH = (x, y1, y2) => {
        for (let y = y1 + 8; y + 8 <= y2 - 4; y += 20) {
          out.push({ x, y, w: 64, h: 8, color: COLORS.crosswalk });
        }
      };
      const barsV = (y, x1, x2) => {
        for (let x = x1 + 8; x + 8 <= x2 - 4; x += 20) {
          out.push({ x, y, w: 8, h: 64, color: COLORS.crosswalk });
        }
      };

      if (horiz[0] < ix1 - 32) barsH(ix1 - 72, iy1, iy2);
      if (horiz[0] + horiz[2] > ix2 + 32) barsH(ix2 + 8, iy1, iy2);
      if (vert[1] < iy1 - 32) barsV(iy1 - 72, ix1, ix2);
      if (vert[1] + vert[3] > iy2 + 32) barsV(iy2 + 8, ix1, ix2);
    }
  }
  return out;
}

// Нормализованные объекты для отрисовки (игра и Node-превью используют один список).
export function propPlan(layout, city = {}) {
  const out = [];
  const roads = (layout.roads ?? []).map((r) => ({ x: r[0], y: r[1], w: r[2], h: r[3] }));
  const metas = new Map((city.buildings ?? []).map((b) => [String(b.id), b]));
  const buildings = (layout.buildings ?? []).map((b) => ({ x: b.x, y: b.y, w: b.w, h: b.h }));

  for (const b of layout.buildings ?? []) {
    const meta = metas.get(String(b.id)) ?? {};
    out.push({
      kind: "building",
      id: String(b.id),
      x: b.x, y: b.y, w: b.w, h: b.h,
      style: meta.style === "orange" ? "orange" : "red",
      door: (b.door ?? [b.x + b.w / 2, b.y + b.h]).slice(),
      name: String(meta.name ?? b.id),
      sign: String(meta.sign ?? meta.name ?? b.id),
      icon: String(meta.icon ?? "🏢"),
    });
  }

  (layout.houses ?? []).forEach((h, i) => {
    const r = { x: h[0], y: h[1], w: h[2], h: h[3] };
    if (roads.some((o) => overlap(r, o, 8))) return;
    out.push({
      kind: "house",
      x: r.x, y: r.y, w: r.w, h: r.h,
      style: i % 2 === 0 ? "orange" : "red",
      door: [r.x + r.w / 2, r.y + r.h],
    });
  });

  for (const t of layout.trees ?? []) {
    const r = { x: t[0] - 16, y: t[1] - 64, w: 32, h: 64 };
    if (roads.some((o) => overlap(r, o, 0))) continue;
    if (buildings.some((o) => overlap(r, o, 0))) continue;
    const kind = t[2] === 1 ? "orange" : t[2] === 2 ? "bush" : "green";
    out.push({ kind: "tree", x: t[0], y: t[1], sprite: TREE_SPRITE[kind] });
  }

  for (const b of layout.benches ?? []) out.push({ kind: "bench", x: b[0], y: b[1] });
  for (const l of layout.lamps ?? []) out.push({ kind: "lamp", x: l[0], y: l[1] });

  for (const c of layout.cars ?? []) {
    const color = c[2] === 2 ? "green" : c[2] === 1 ? "red" : "yellow";
    out.push({
      kind: "car", x: c[0], y: c[1],
      sprite: CAR_SPRITE[color] ?? CAR_SPRITE.yellow,
    });
  }

  for (const s of layout.bus_stops ?? []) {
    const meta = (city.bus_stops ?? []).find((o) => String(o.id) === String(s.id)) ?? {};
    out.push({ kind: "bus_stop", id: s.id, x: s.x, y: s.y, label: String(meta.label ?? s.id), to: meta.to });
  }
  for (const d of layout.dropboxes ?? []) out.push({ kind: "dropbox", x: d[0], y: d[1] });

  if (layout.fountain) out.push({ kind: "fountain", x: layout.fountain[0], y: layout.fountain[1] });

  return out;
}

export const ROOF_COLORS = COLORS;
