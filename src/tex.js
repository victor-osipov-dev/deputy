// Tex — порт scripts/world/tex.gd (Godot) на Canvas2D.
// Атлас Kenney Roguelike Modern City (CC0) + генерация пиксельных пешеходов кодом.

export const MC_COLS = 37;
export const MC_PITCH = 17;
// Kenney RPG Urban Kit: 27x18 тайлов 16x16 с зазором 1px.
export const U_COLS = 27;
export const U_PITCH = 17;
export const U_TILE = 16;
export const PX = 32; // размер тайла мира на экране

let atlasImg = null;
let atlasCv = null;
let urbanImg = null;
let urbanCv = null;
const _cache = new Map();

export async function loadAtlas(url = "assets/mc_atlas.png") {
  atlasImg = await new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = rej;
    img.src = url;
  });
  atlasCv = document.createElement("canvas");
  atlasCv.width = atlasImg.width;
  atlasCv.height = atlasImg.height;
  atlasCv.getContext("2d").drawImage(atlasImg, 0, 0);
}

export async function loadUrban(url = "assets/urban_tilemap.png") {
  urbanImg = await new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = rej;
    img.src = url;
  });
  urbanCv = document.createElement("canvas");
  urbanCv.width = urbanImg.width;
  urbanCv.height = urbanImg.height;
  urbanCv.getContext("2d").drawImage(urbanImg, 0, 0);
}

// Один тайл Kenney RPG Urban Kit по индексу (row*27+col), увеличенный до px.
export function urbanBig(i, px = PX) {
  const k = `ub${i}x${px}`;
  if (_cache.has(k)) return _cache.get(k);
  const col = i % U_COLS;
  const row = Math.floor(i / U_COLS);
  const cv = document.createElement("canvas");
  cv.width = px; cv.height = px;
  const c = cv.getContext("2d");
  c.imageSmoothingEnabled = false;
  c.drawImage(urbanCv, col * U_PITCH, row * U_PITCH, U_TILE, U_TILE, 0, 0, px, px);
  _cache.set(k, cv);
  return cv;
}

// Заливка прямоугольника тайлом городского набора.
export function urbanTiled(ctx, i, x, y, w, h, px = PX) {
  if (w <= 0 || h <= 0) return;
  const t = urbanBig(i, px);
  const key = `patU${i}x${px}`;
  let pat = _cache.get(key);
  if (!pat) {
    pat = ctx.createPattern(t, "repeat");
    _cache.set(key, pat);
  }
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = pat;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
}

// Один тайл в точку; flipX/flipY — зеркально.
export function urbanDraw(ctx, i, x, y, size, flipX = false, flipY = false) {
  const col = i % U_COLS;
  const row = Math.floor(i / U_COLS);
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  if (flipX || flipY) {
    ctx.translate(flipX ? x + size : x, flipY ? y + size : y);
    ctx.scale(flipX ? -1 : 1, flipY ? -1 : 1);
    ctx.drawImage(urbanCv, col * U_PITCH, row * U_PITCH, U_TILE, U_TILE, 0, 0, size, size);
  } else {
    ctx.drawImage(urbanCv, col * U_PITCH, row * U_PITCH, U_TILE, U_TILE, x, y, size, size);
  }
  ctx.restore();
}

// Мозаика: rows — массив строк с индексами тайлов (null = прозрачно).
// Верхний левый угол мозаики в (x, y), размер тайла px.
export function urbanMosaic(ctx, rows, x, y, px = PX, flipX = false, flipY = false) {
  const rh = rows.length;
  const rw = rows[0]?.length ?? 0;
  if (!rh || !rw) return;
  const w = rw * px, h = rh * px;
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.translate(flipX ? x + w : x, flipY ? y + h : y);
  ctx.scale(flipX ? -1 : 1, flipY ? -1 : 1);
  for (let r = 0; r < rh; r += 1) {
    for (let c = 0; c < rw; c += 1) {
      const i = rows[r][c];
      if (i === null || i === undefined) continue;
      const col = i % U_COLS;
      const row = Math.floor(i / U_COLS);
      ctx.drawImage(urbanCv, col * U_PITCH, row * U_PITCH, U_TILE, U_TILE, c * px, r * px, px, px);
    }
  }
  ctx.restore();
}

// Мозаика с поворотом вокруг центра (turns: 1 = 90° по часовой, -1 = против, 2 = 180°).
// Нужна для машин: спрайт нарисован «лицом вниз», на горизонтальной дороге его поворачиваем.
export function urbanMosaicRot(ctx, rows, cx, cy, px = PX, turns = 0) {
  const rh = rows.length;
  const rw = rows[0]?.length ?? 0;
  if (!rh || !rw) return;
  const w = rw * px, h = rh * px;
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.translate(cx, cy);
  ctx.rotate((turns * Math.PI) / 2);
  for (let r = 0; r < rh; r += 1) {
    for (let c = 0; c < rw; c += 1) {
      const i = rows[r][c];
      if (i === null || i === undefined) continue;
      const col = i % U_COLS;
      const row = Math.floor(i / U_COLS);
      ctx.drawImage(
        urbanCv, col * U_PITCH, row * U_PITCH, U_TILE, U_TILE,
        -w / 2 + c * px, -h / 2 + r * px, px, px,
      );
    }
  }
  ctx.restore();
}

// 9-slice из блока фасада: b = {tl,t,tr,l,c,r,bl,b,br}. Ширина/высота кратны px.
export function urbanNineSlice(ctx, b, x, y, w, h, px = PX) {
  const cols = Math.max(1, Math.round(w / px));
  const rows = Math.max(1, Math.round(h / px));
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      let i;
      if (rows === 1) i = c === 0 ? b.l : c === cols - 1 ? b.r : b.c;
      else if (r === 0) i = c === 0 ? b.tl : c === cols - 1 ? b.tr : b.t;
      else if (r === rows - 1) i = c === 0 ? b.bl : c === cols - 1 ? b.br : b.b;
      else i = c === 0 ? b.l : c === cols - 1 ? b.r : b.c;
      urbanDraw(ctx, i, x + c * px, y + r * px, px);
    }
  }
}

// Один тайл modern-city по индексу (row*37+col), увеличенный до px пикселей.
export function mcBig(i, px = PX) {
  const k = `mcb${i}x${px}`;
  if (_cache.has(k)) return _cache.get(k);
  const col = i % MC_COLS;
  const row = Math.floor(i / MC_COLS);
  const cv = document.createElement("canvas");
  cv.width = px; cv.height = px;
  const c = cv.getContext("2d");
  c.imageSmoothingEnabled = false;
  c.drawImage(atlasCv, col * MC_PITCH, row * MC_PITCH, 16, 16, 0, 0, px, px);
  _cache.set(k, cv);
  return cv;
}

// В атласе Modern City нет принтера, газеты и кровати — рисуем их в том же 16x16 стиле.
const PROP_ATLAS_TILE = { info_board: 616, flavor: 543 };
const HEX = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];

function sprite16(paint) {
  const cv = document.createElement("canvas");
  cv.width = 16; cv.height = 16;
  const c = cv.getContext("2d");
  const img = c.createImageData(16, 16);
  const set = (x, y, color) => {
    if (x < 0 || x > 15 || y < 0 || y > 15) return;
    const [r, g, b] = HEX(color);
    const o = (y * 16 + x) * 4;
    img.data[o] = r; img.data[o + 1] = g; img.data[o + 2] = b; img.data[o + 3] = 255;
  };
  const rect = (x, y, w, h, color) => {
    for (let yy = y; yy < y + h; yy += 1) for (let xx = x; xx < x + w; xx += 1) set(xx, yy, color);
  };
  paint({ set, rect });
  c.putImageData(img, 0, 0);
  return cv;
}

const PROP_SPRITES = {
  printer: () => sprite16(({ set, rect }) => {
    rect(5, 1, 6, 4, "#f4f4ee");   // лист бумаги
    rect(5, 1, 6, 1, "#9aa5a7");
    rect(4, 5, 8, 1, "#2b2b2b");
    rect(3, 6, 10, 7, "#2b2b2b");  // корпус
    rect(4, 7, 8, 5, "#9aa5a7");
    rect(5, 8, 6, 2, "#6f7b7d");   // панель
    set(9, 9, "#c04b3e"); set(11, 9, "#e8c34a");
    rect(5, 11, 6, 1, "#3a3a3a");  // щель выдачи
    rect(4, 13, 8, 1, "#6f7b7d");  // лоток
  }),
  paper: () => sprite16(({ set, rect }) => {
    rect(2, 2, 12, 12, "#2b2b2b");
    rect(3, 3, 10, 10, "#f4f4ee"); // газетный лист
    rect(4, 4, 8, 3, "#2b2b2b");   // заголовок
    rect(5, 5, 3, 1, "#f4f4ee");
    rect(4, 8, 3, 4, "#777f82");   // колонки текста
    rect(9, 8, 3, 4, "#777f82");
    rect(8, 3, 1, 10, "#c9cfcb");  // сгиб
    set(4, 13, "#c04b3e");
  }),
  bed: () => sprite16(({ set, rect }) => {
    rect(2, 3, 1, 11, "#8a5a3b");  // спинка
    rect(3, 7, 11, 6, "#2b2b2b");  // каркас
    rect(4, 8, 9, 4, "#8a5a3b");
    rect(4, 6, 9, 2, "#f4f4ee");   // матрас
    rect(4, 5, 3, 2, "#f4f4ee");   // подушка
    rect(8, 6, 5, 2, "#496b8c");   // одеяло
    rect(8, 8, 5, 1, "#6b8fb3");
    rect(3, 13, 1, 2, "#2b2b2b");  // ножки
    rect(12, 13, 1, 2, "#2b2b2b");
  }),
};

// Текстура пропса: свои спрайты для принтера/газеты/кровати, остальное — из атласа.
export function propTex(kind, px = PX) {
  const key = `prop${kind}x${px}`;
  if (_cache.has(key)) return _cache.get(key);
  const src = PROP_SPRITES[kind] ? PROP_SPRITES[kind]() : mcBig(PROP_ATLAS_TILE[kind] ?? 543, 16);
  const cv = document.createElement("canvas");
  cv.width = px; cv.height = px;
  const c = cv.getContext("2d");
  c.imageSmoothingEnabled = false;
  c.drawImage(src, 0, 0, 16, 16, 0, 0, px, px);
  _cache.set(key, cv);
  return cv;
}

// Мебель интерьеров: где в атласе нет подходящего тайла, рисуем свой 16x16 спрайт.
const FURN_SPRITES = {
  "Диван-кровать": () => PROP_SPRITES.bed(),
};

export function furnitureTex(label, fallbackIndex, px = PX) {
  const key = `furn${label}x${px}`;
  if (_cache.has(key)) return _cache.get(key);
  const custom = FURN_SPRITES[label]?.();
  let cv;
  if (custom) {
    cv = document.createElement("canvas");
    cv.width = px; cv.height = px;
    const c = cv.getContext("2d");
    c.imageSmoothingEnabled = false;
    c.drawImage(custom, 0, 0, 16, 16, 0, 0, px, px);
  } else {
    cv = mcBig(fallbackIndex ?? 546, px);
  }
  _cache.set(key, cv);
  return cv;
}

let _tileSeq = 0;
// Заливка прямоугольника произвольной текстурой (для мебельных спрайтов).
export function tiledCanvas(ctx, src, x, y, w, h) {
  if (w <= 0 || h <= 0) return;
  if (!src.__tileKey) src.__tileKey = `src${_tileSeq += 1}`;
  const key = `pat${src.__tileKey}`;
  let pat = _cache.get(key);
  if (!pat) { pat = ctx.createPattern(src, "repeat"); _cache.set(key, pat); }
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = pat;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
}

// Заливка прямоугольника тайлом (земля, дороги, стены, полы). Аналог Tex.tiled().
export function tiled(ctx, i, x, y, w, h, px = PX) {
  if (w <= 0 || h <= 0) return;
  const t = mcBig(i, px);
  const key = `pat${i}x${px}`;
  let pat = _cache.get(key);
  if (!pat) {
    pat = ctx.createPattern(t, "repeat");
    _cache.set(key, pat);
  }
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = pat;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
}

// Сброс кэша (при пересоздании DynamicTexture новый контекст).
export function clearTexCache() {
  for (const k of Array.from(_cache.keys())) {
    if (String(k).startsWith("pat")) _cache.delete(k);
  }
}

// Мозаика из атласа: col,row — левый верхний тайл, w,h — размер в тайлах.
// Тайлы сшиваются вплотную (щель атласа в 1px не рисуем) — машины/деревья цельные.
export function drawMosaic(ctx, col, row, w, h, cx, cy, scale) {
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  const ox = cx - (w * 16 * scale) / 2;
  const oy = cy - (h * 16 * scale) / 2;
  for (let ty = 0; ty < h; ty += 1) {
    for (let tx = 0; tx < w; tx += 1) {
      ctx.drawImage(atlasCv, (col + tx) * MC_PITCH, (row + ty) * MC_PITCH, 16, 16,
        ox + tx * 16 * scale, oy + ty * 16 * scale, 16 * scale, 16 * scale);
    }
  }
  ctx.restore();
}

// пиксельный пешеход: [цвет волос, цвет пиджака/платья, цвет брюк]
const P_PAL = [
  [[71, 48, 31], [41, 51, 82], [26, 26, 36]],       // игрок: депутат
  [[217, 179, 102], [153, 158, 168], [64, 69, 77]], // помощник
  [[51, 38, 26], [51, 115, 115], [51, 61, 71]],     // учительница
  [[179, 179, 179], [115, 51, 61], [38, 38, 46]],   // директор
  [[31, 26, 26], [51, 77, 56], [26, 26, 26]],       // чиновник
  [[153, 115, 77], [89, 64, 115], [38, 38, 51]],    // коллега
  [[26, 26, 31], [64, 89, 140], [31, 31, 41]],      // журналист
  [[89, 61, 36], [235, 235, 235], [89, 102, 115]],  // врач
  [[217, 217, 217], [191, 128, 140], [128, 89, 102]],// бабушка
  [[51, 38, 26], [204, 115, 38], [51, 51, 64]],     // водитель
  [[26, 20, 20], [128, 89, 51], [77, 77, 87]],      // строитель
  [[179, 77, 38], [77, 128, 77], [51, 51, 61]],     // активист
];

export function personIndex(npcId) {
  switch (npcId) {
    case "player": return 0;
    case "assistant": return 1;
    case "teacher_anna": return 2;
    case "principal": return 3;
    case "official": return 4;
    case "deputy_kol": return 5;
    case "journalist": return 6;
    case "doctor_elena": return 7;
    case "patient_granny": return 8;
    case "driver_sergey": return 9;
    case "builder": return 10;
    case "activist": return 11;
    default: return 4;
  }
}

const _people = [];

// Один тайл атласа в точку (x, y), size — размер на экране; flipX — зеркально по X.
export function drawTileAt(ctx, col, row, x, y, size, flipX = false) {
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  if (flipX) {
    ctx.translate(x + size, y);
    ctx.scale(-1, 1);
    ctx.drawImage(atlasCv, col * MC_PITCH, row * MC_PITCH, 16, 16, 0, 0, size, size);
  } else {
    ctx.drawImage(atlasCv, col * MC_PITCH, row * MC_PITCH, 16, 16, x, y, size, size);
  }
  ctx.restore();
}

// Скамья: правая половина из атласа + её зеркальная копия слева (цельная скамья).
export function drawBench(ctx, cx, cy, size = 64) {
  const x0 = cx - size; // левая половина начинается на size левее центра
  const y0 = cy - size / 2;
  drawTileAt(ctx, 18, 15, x0 + size, y0, size, false); // правая
  drawTileAt(ctx, 18, 15, x0, y0, size, true);         // левая (зеркало)
}

// Спрайт-канва пешехода 16x24 по индексу (порт _build_people/_one_person).
export function personTex(i) {
  if (_people.length === 0) buildPeople();
  return _people[Math.abs(i) % _people.length];
}

function buildPeople() {
  for (const p of P_PAL) {
    const cv = document.createElement("canvas");
    cv.width = 16; cv.height = 24;
    const c = cv.getContext("2d");
    const img = c.createImageData(16, 24);
    onePerson(img, p);
    c.putImageData(img, 0, 0);
    _people.push(cv);
  }
}

function setPx(img, x, y, r, g, b, a = 255) {
  if (x < 0 || x >= 16 || y < 0 || y >= 24) return;
  const o = (y * 16 + x) * 4;
  img.data[o] = r; img.data[o + 1] = g; img.data[o + 2] = b; img.data[o + 3] = a;
}

function onePerson(img, p) {
  const [hair, suit, pants] = p;
  const skin = [235, 199, 163];
  const shirt = [255, 255, 255];
  const dark = [33, 31, 31];
  const eye = [20, 18, 18];
  // волосы
  for (let y = 0; y < 3; y += 1) for (let x = 4; x < 12; x += 1) setPx(img, x, y, ...hair);
  // лицо
  for (let y = 3; y < 8; y += 1) for (let x = 4; x < 12; x += 1) setPx(img, x, y, ...skin);
  for (let y = 3; y < 5; y += 1) { setPx(img, 3, y, ...hair); setPx(img, 12, y, ...hair); }
  setPx(img, 6, 5, ...eye);
  setPx(img, 9, 5, ...eye);
  // пиджак
  for (let y = 8; y < 17; y += 1) for (let x = 3; x < 13; x += 1) setPx(img, x, y, ...suit);
  for (let x = 7; x < 9; x += 1) setPx(img, x, 8, ...shirt);
  setPx(img, 3, 16, ...skin);
  setPx(img, 12, 16, ...skin);
  // штанины
  for (let y = 17; y < 22; y += 1) {
    for (let x = 4; x < 7; x += 1) setPx(img, x, y, ...pants);
    for (let x = 9; x < 12; x += 1) setPx(img, x, y, ...pants);
  }
  // обувь
  for (let x = 3; x < 7; x += 1) setPx(img, x, 22, ...dark);
  for (let x = 9; x < 13; x += 1) setPx(img, x, 22, ...dark);
}

// Случайный прохожий для толпы.
export function ambientChar(i) {
  const pool = [11, 1, 9, 3, 6, 10];
  return personTex(pool[((i % pool.length) + pool.length) % pool.length]);
}

// Конвертация Godot Color(0..1 floats) → css строка.
export function col(r, g, b, a = 1) {
  const c = (v) => Math.round(Math.min(1, Math.max(0, v)) * 255);
  return `rgba(${c(r)},${c(g)},${c(b)},${a})`;
}
