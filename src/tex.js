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
  // Standalone-сборка встраивает картинки data URL, чтобы не зависеть от путей.
  const embedded = globalThis.__DEPUTY_ASSETS?.mcAtlas;
  atlasImg = await new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = rej;
    img.src = embedded ?? url;
  });
  atlasCv = document.createElement("canvas");
  atlasCv.width = atlasImg.width;
  atlasCv.height = atlasImg.height;
  atlasCv.getContext("2d").drawImage(atlasImg, 0, 0);
}

export async function loadUrban(url = "assets/urban_tilemap.png") {
  const embedded = globalThis.__DEPUTY_ASSETS?.urban;
  urbanImg = await new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = rej;
    img.src = embedded ?? url;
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

// ================= интерьеры =================
// Modern City — городской атлас: мебели в нём нет, поэтому полы, стены,
// мебель и пропсы интерьеров рисуем кодом в пиксельном стиле.

const INT = {
  outline: "#241c17",
  woodDark: "#5f412e",
  wood: "#8a603f",
  woodLight: "#aa7a51",
  woodTop: "#c18f62",
  woodEdge: "#6d4b33",
  paper: "#f1ecdf",
  paperShade: "#cec6b4",
  metalDark: "#353b40",
  metal: "#697278",
  metalLight: "#9ca6a9",
  screenDark: "#263438",
  screen: "#4d8791",
  screenLight: "#8ecdd5",
  fabricDark: "#383a49",
  fabric: "#5b5f78",
  fabricLight: "#7e839d",
  white: "#f5f3ea",
  mint: "#cfe0d8",
  blue: "#6f9aa6",
  blueLight: "#89b5c0",
  blueDeep: "#557f8c",
  green: "#5f8a5c",
  greenDeep: "#3f6040",
  red: "#a95a4c",
  gold: "#c8a85b",
  cork: "#b98a5a",
};

const INT_STYLE = {
  office: { trim: "#b98b5e" },
  school: { trim: "#d9cfb5" },
  city_hall: { trim: "#c9b37a" },
  hospital: { trim: "#e3ede7" },
  news: { trim: "#3f2e28" },
};

function intLoc(loc) {
  const key = String(loc);
  return INT_STYLE[key] ? key : "office";
}

function intTile(key, w, h, paint) {
  const k = `int:${key}`;
  const hit = _cache.get(k);
  if (hit) return hit;
  const cv = document.createElement("canvas");
  cv.width = w; cv.height = h;
  paint(cv.getContext("2d"), w, h);
  _cache.set(k, cv);
  return cv;
}

function intFill(ctx, key, tile, x, y, w, h) {
  if (w <= 0 || h <= 0) return;
  const k = `pat:${key}`;
  let pat = _cache.get(k);
  if (!pat) {
    pat = ctx.createPattern(tile, "repeat");
    _cache.set(k, pat);
  }
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = pat;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
}

function intWood(key, base, light, seam) {
  return intTile(key, 64, 64, (g) => {
    g.fillStyle = base;
    g.fillRect(0, 0, 64, 64);
    for (let r = 0; r < 4; r += 1) {
      const y = r * 16;
      g.fillStyle = r % 2 ? light : base;
      g.fillRect(0, y, 64, 16);
      g.fillStyle = seam;
      g.fillRect(0, y, 64, 1);
      const off = r % 2 ? 26 : 9;
      g.fillRect(off, y, 1, 16);
      g.fillStyle = "rgba(255,255,255,.05)";
      g.fillRect(off + 5, y + 4, 20, 1);
      g.fillRect(off + 9, y + 10, 12, 1);
      g.fillStyle = "rgba(0,0,0,.06)";
      g.fillRect(off + 40, y + 7, 14, 1);
      if (r % 2) {
        g.fillStyle = "rgba(0,0,0,.20)";
        g.fillRect(off - 3, y + 2, 2, 2);
        g.fillRect(off - 3, y + 12, 2, 2);
      }
    }
  });
}

function intMarble() {
  return intTile("marble", 64, 64, (g) => {
    g.fillStyle = "#9c9381";
    g.fillRect(0, 0, 64, 64);
    for (let ty = 0; ty < 2; ty += 1) {
      for (let tx = 0; tx < 2; tx += 1) {
        const x = tx * 32 + 1;
        const y = ty * 32 + 1;
        g.fillStyle = (tx + ty) % 2 ? "#d8d0bd" : "#cfc6b1";
        g.fillRect(x, y, 30, 30);
        g.fillStyle = "rgba(255,255,255,.24)";
        g.fillRect(x, y, 30, 2);
        g.fillRect(x, y, 2, 30);
        g.fillStyle = "rgba(112,104,88,.22)";
        g.fillRect(x + 6, y + 9, 10, 1);
        g.fillRect(x + 14, y + 12, 8, 1);
        g.fillRect(x + 9, y + 22, 12, 1);
        g.fillRect(x + 20, y + 7, 6, 1);
      }
    }
  });
}

function intHospitalFloor() {
  return intTile("hospitalFloor", 64, 64, (g) => {
    g.fillStyle = "#8fa39d";
    g.fillRect(0, 0, 64, 64);
    for (let ty = 0; ty < 2; ty += 1) {
      for (let tx = 0; tx < 2; tx += 1) {
        const x = tx * 32 + 1;
        const y = ty * 32 + 1;
        g.fillStyle = (tx + ty) % 2 ? "#b8c9c2" : "#aec1b9";
        g.fillRect(x, y, 30, 30);
        g.fillStyle = "rgba(255,255,255,.14)";
        g.fillRect(x, y, 30, 2);
        g.fillStyle = "rgba(0,0,0,.04)";
        g.fillRect(x, y + 28, 30, 2);
        g.fillStyle = "rgba(255,255,255,.24)";
        g.fillRect(x + 5, y + 8, 2, 2);
        g.fillRect(x + 22, y + 15, 2, 2);
        g.fillStyle = "rgba(70,90,84,.16)";
        g.fillRect(x + 14, y + 22, 2, 2);
      }
    }
  });
}

function intPanelWall(key, base, seam, lighter) {
  return intTile(key, 32, 32, (g) => {
    g.fillStyle = base;
    g.fillRect(0, 0, 32, 32);
    g.fillStyle = seam;
    g.fillRect(0, 0, 1, 32);
    g.fillRect(16, 0, 1, 32);
    g.fillStyle = lighter;
    g.fillRect(1, 0, 2, 32);
    g.fillRect(17, 0, 2, 32);
    g.fillStyle = "rgba(0,0,0,.07)";
    g.fillRect(14, 0, 2, 32);
    g.fillRect(30, 0, 2, 32);
  });
}

function intBrickWall(key, base, seam, lighter) {
  return intTile(key, 32, 32, (g) => {
    g.fillStyle = seam;
    g.fillRect(0, 0, 32, 32);
    for (let r = 0; r < 4; r += 1) {
      const y = r * 8;
      const off = r % 2 ? 8 : 0;
      for (let c = -1; c < 3; c += 1) {
        g.fillStyle = (r + c) % 2 ? base : lighter;
        g.fillRect(off + c * 16 + 1, y + 1, 14, 6);
      }
    }
  });
}

function intFloorTile(loc) {
  switch (intLoc(loc)) {
    case "school": return intWood("floor:school", "#a27c53", "#ae875b", "#755736");
    case "city_hall": return intMarble();
    case "hospital": return intHospitalFloor();
    case "news": return intWood("floor:news", "#684a35", "#73533c", "#483225");
    default: return intWood("floor:office", "#7e5c3f", "#896547", "#5b4230");
  }
}

function intWallTile(loc) {
  switch (intLoc(loc)) {
    case "school": return intPanelWall("wall:school", "#708a7b", "#5c7366", "#88a293");
    case "city_hall": return intPanelWall("wall:city", "#6e6977", "#5b5765", "#85808e");
    case "hospital": return intPanelWall("wall:hospital", "#93aba4", "#7f9992", "#a9c0b9");
    case "news": return intBrickWall("wall:news", "#7a554a", "#5e4037", "#8c6458");
    default: return intPanelWall("wall:office", "#3f414c", "#33343d", "#545665");
  }
}

export function interiorFloor(ctx, loc, x, y, w, h) {
  const key = intLoc(loc);
  intFill(ctx, `floor:${key}`, intFloorTile(key), x, y, w, h);
}

function iRug(ctx, x, y, w, h, base, border, inner) {
  iRect(ctx, x, y, w, h, border);
  iRect(ctx, x + 4, y + 4, w - 8, h - 8, base);
  iRect(ctx, x + 10, y + 10, w - 20, h - 20, inner);
  iRect(ctx, x + 13, y + 13, w - 26, 2, "rgba(255,255,255,.12)");
  iRect(ctx, x + 13, y + h - 15, w - 26, 2, "rgba(0,0,0,.14)");
  ctx.save();
  ctx.beginPath();
  ctx.rect(x + 12, y + 12, w - 24, h - 24);
  ctx.clip();
  ctx.strokeStyle = "rgba(255,255,255,.08)";
  ctx.lineWidth = 2;
  for (let d = -h; d < w + h; d += 30) {
    ctx.beginPath();
    ctx.moveTo(x + d, y);
    ctx.lineTo(x + d + h, y + h);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x + d, y + h);
    ctx.lineTo(x + d + h, y);
    ctx.stroke();
  }
  ctx.restore();
}

export function interiorRug(ctx, loc, w, h) {
  const key = intLoc(loc);
  if (key === "office") iRug(ctx, w / 2 - 190, 360, 380, 170, "#6c3f3f", "#a97f54", "#7f4c4c");
  else if (key === "city_hall") iRug(ctx, w / 2 - 80, 230, 160, 420, "#7d3f3a", "#c8a85b", "#8d4a44");
  else if (key === "news") iRug(ctx, w / 2 - 130, 360, 260, 150, "#474b57", "#7d829c", "#555a6b");
  else if (key === "school") iRug(ctx, w / 2 - 230, 300, 460, 190, "#3d5361", "#8fb0bd", "#4a6472");
  else if (key === "hospital") iRug(ctx, w / 2 - 210, 310, 420, 170, "#3f5a5e", "#9bc0c0", "#4c6a6e");
}

export function interiorWall(ctx, loc, side, x, y, w, h) {
  const key = intLoc(loc);
  intFill(ctx, `wall:${key}`, intWallTile(key), x, y, w, h);
  const trim = 8;
  const style = INT_STYLE[key];
  ctx.fillStyle = style.trim;
  if (side === "top") {
    ctx.fillRect(x, y + h - trim, w, trim);
    ctx.fillStyle = "rgba(0,0,0,.22)";
    ctx.fillRect(x, y + h, w, 6);
  } else if (side === "bottom") {
    ctx.fillRect(x, y, w, trim);
    ctx.fillStyle = "rgba(0,0,0,.22)";
    ctx.fillRect(x, y - 6, w, 6);
  } else if (side === "left") {
    ctx.fillRect(x + w - trim, y, trim, h);
    ctx.fillStyle = "rgba(0,0,0,.22)";
    ctx.fillRect(x + w, y, 6, h);
  } else {
    ctx.fillRect(x, y, trim, h);
    ctx.fillStyle = "rgba(0,0,0,.22)";
    ctx.fillRect(x - 6, y, 6, h);
  }
  ctx.fillStyle = "rgba(255,255,255,.12)";
  if (side === "top") ctx.fillRect(x, y + h - trim, w, 1);
  else if (side === "bottom") ctx.fillRect(x, y + trim - 1, w, 1);
  else if (side === "left") ctx.fillRect(x + w - trim, y, 1, h);
  else ctx.fillRect(x + trim - 1, y, 1, h);
}

// ---------- мелкие детали мебели ----------

function iRect(ctx, x, y, w, h, color) {
  if (w <= 0 || h <= 0) return;
  ctx.fillStyle = color;
  ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
}

function iFrame(ctx, x, y, w, h, fill, edge = INT.outline, t = 2) {
  iRect(ctx, x, y, w, h, edge);
  iRect(ctx, x + t, y + t, w - 2 * t, h - 2 * t, fill);
}

function iShadow(ctx, x, y, w, h) {
  iRect(ctx, x + 5, y + h - 1, Math.max(0, w - 10), 5, "rgba(0,0,0,.16)");
}

function iPapers(ctx, x, y, w = 16, h = 11) {
  iRect(ctx, x + 1, y + 1, w, h, INT.paperShade);
  iRect(ctx, x, y, w, h, INT.paper);
  iRect(ctx, x + 3, y + 3, w - 6, 1, "#8f8a7d");
  iRect(ctx, x + 3, y + 5, w - 9, 1, "#a9a395");
  iRect(ctx, x + 3, y + 7, w - 5, 1, "#a9a395");
}

function iMug(ctx, x, y) {
  iRect(ctx, x, y, 7, 8, INT.outline);
  iRect(ctx, x + 1, y + 1, 5, 6, "#c97b5a");
  iRect(ctx, x + 5, y + 2, 3, 4, "#c97b5a");
  iRect(ctx, x + 5, y + 3, 2, 2, INT.outline);
}

function iKeyboard(ctx, x, y) {
  iRect(ctx, x, y, 24, 8, INT.outline);
  iRect(ctx, x + 1, y + 1, 22, 6, "#cfcabf");
  ctx.fillStyle = "#8f897c";
  for (let r = 0; r < 2; r += 1) {
    for (let c = 0; c < 8; c += 1) ctx.fillRect(x + 3 + c * 2, y + 2 + r * 2, 1, 1);
  }
}

function iMonitor(ctx, x, y, w = 28, h = 20) {
  iRect(ctx, x - 2, y - 2, w + 4, h + 4, INT.outline);
  iRect(ctx, x, y, w, h, INT.screenDark);
  iRect(ctx, x + 3, y + 3, w - 6, h - 6, INT.screen);
  iRect(ctx, x + 3, y + 3, w - 6, 2, INT.screenLight);
  iRect(ctx, x + w / 2 - 4, y + h, 8, 3, INT.metalDark);
  iRect(ctx, x + w / 2 - 9, y + h + 3, 18, 2, INT.metal);
}

function iPhone(ctx, x, y) {
  iRect(ctx, x, y, 10, 15, INT.outline);
  iRect(ctx, x + 1, y + 1, 8, 10, "#333a3e");
  iRect(ctx, x + 2, y + 2, 6, 3, INT.screenLight);
  iRect(ctx, x + 3, y + 6, 1, 1, "#d8d2c0");
  iRect(ctx, x + 5, y + 6, 1, 1, "#d8d2c0");
  iRect(ctx, x + 7, y + 6, 1, 1, "#d8d2c0");
  iRect(ctx, x + 2, y + 8, 6, 2, "#525a5e");
}

function iChair(ctx, x, y, w, h, back = "bottom", color = INT.fabric, backColor = INT.fabricDark) {
  iShadow(ctx, x, y, w, h);
  iRect(ctx, x, y, w, h, INT.outline);
  iRect(ctx, x + 2, y + 2, w - 4, h - 4, color);
  iRect(ctx, x + 4, y + 4, w - 8, 3, "rgba(255,255,255,.16)");
  if (back === "top") iRect(ctx, x + 2, y - 1, w - 4, 5, backColor);
  else iRect(ctx, x + 2, y + h - 4, w - 4, 5, backColor);
}

function iPlant(ctx, x, y, s = 38) {
  iShadow(ctx, x, y, s, s);
  iRect(ctx, x + s / 2 - 10, y + s - 14, 20, 14, INT.outline);
  iRect(ctx, x + s / 2 - 8, y + s - 12, 16, 12, "#8d5b3e");
  iRect(ctx, x + s / 2 - 8, y + s - 12, 16, 2, "#b07a52");
  iRect(ctx, x + s / 2 - 3, y + 10, 6, s - 24, INT.greenDeep);
  iRect(ctx, x + 6, y + 4, s - 12, s - 26, INT.greenDeep);
  iRect(ctx, x + 2, y + 12, s - 4, s - 30, INT.green);
  iRect(ctx, x + 10, y + 2, s - 20, 10, INT.green);
  iRect(ctx, x + 12, y + 8, s - 24, 6, "#7ba36f");
}

// ---------- мебель ----------

function drawDeskScene(ctx, x, y, w, h, opts = {}) {
  const stations = Math.max(1, opts.stations ?? (w >= 210 ? 2 : 1));
  const chairH = h >= 68 && opts.chair !== false ? 28 : 0;
  const deskH = h - chairH;
  iShadow(ctx, x, y, w, h);
  iRect(ctx, x + 2, y + 2, w - 4, deskH - 2, INT.outline);
  iRect(ctx, x + 4, y + 4, w - 8, deskH - 6, INT.wood);
  iRect(ctx, x + 6, y + 6, w - 12, 3, INT.woodTop);
  iRect(ctx, x + 4, y + deskH - 7, w - 8, 3, INT.woodDark);

  const drawerW = Math.min(30, Math.max(20, w * 0.12));
  iRect(ctx, x + 7, y + 11, drawerW, deskH - 22, INT.woodDark);
  const half = (deskH - 26) / 2;
  iRect(ctx, x + 9, y + 13, drawerW - 4, Math.max(4, half - 2), INT.wood);
  iRect(ctx, x + 9, y + 17 + half, drawerW - 4, Math.max(4, half - 2), INT.wood);
  iRect(ctx, x + 9 + drawerW / 2 - 4, y + 17, 8, 2, INT.metalLight);
  iRect(ctx, x + 9 + drawerW / 2 - 4, y + 21 + half, 8, 2, INT.metalLight);

  const areaX = x + 7 + drawerW + 8;
  const areaW = w - (areaX - x) - 14;
  const sw = areaW / stations;
  for (let i = 0; i < stations; i += 1) {
    const cx = areaX + sw * i + sw / 2;
    const mw = Math.min(28, Math.max(20, sw - 26));
    iMonitor(ctx, cx - mw / 2, y + 9, mw);
    if (sw > 58) iKeyboard(ctx, cx - 12, y + deskH - 20);
    if (sw > 82) {
      iPapers(ctx, cx + 24, y + 12, 14, 10);
      iMug(ctx, cx - 34, y + deskH - 20);
    }
    if (chairH) iChair(ctx, cx - 15, y + deskH - 4, 30, chairH, "bottom");
  }
}

function iPrinter(ctx, x, y) {
  iShadow(ctx, x, y, 58, 46);
  iRect(ctx, x - 2, y - 2, 60, 46, INT.outline);
  iRect(ctx, x, y, 56, 42, INT.metalDark);
  iRect(ctx, x + 4, y + 4, 48, 10, "#242a2e");
  iRect(ctx, x + 6, y + 6, 44, 6, INT.paper);
  iRect(ctx, x + 6, y + 20, 28, 5, INT.metal);
  iRect(ctx, x + 38, y + 20, 10, 5, INT.screenLight);
  iRect(ctx, x + 14, y + 30, 24, 3, "#242a2e");
  iRect(ctx, x + 16, y + 32, 20, 6, INT.paper);
  iRect(ctx, x + 16, y + 38, 20, 2, INT.paperShade);
}

function drawPrinterStation(ctx, x, y, w, h) {
  iShadow(ctx, x, y, w, h);
  iRect(ctx, x + 4, y + 12, w - 8, h - 16, INT.outline);
  iRect(ctx, x + 6, y + 14, w - 12, h - 22, INT.wood);
  iRect(ctx, x + 8, y + 16, w - 16, 3, INT.woodTop);
  const doorY = y + 46;
  const doorH = Math.max(10, h - 56);
  iRect(ctx, x + 12, doorY, (w - 34) / 2, doorH, INT.woodDark);
  iRect(ctx, x + w / 2 + 5, doorY, (w - 34) / 2, doorH, INT.woodDark);
  iRect(ctx, x + w / 2 - 4, doorY + 4, 7, 2, INT.metalLight);
  // стеллаж для бумаги: сам принтер стоит отдельным интерактивным объектом
  for (let i = 0; i < 3; i += 1) {
    iPapers(ctx, x + 16 + i * 18, y + 20, 18, 13);
    iRect(ctx, x + 16 + i * 18, y + 33, 18, 3, INT.paperShade);
  }
  iFrame(ctx, x + w - 52, y + 20, 38, 30, "#a87e52");
  iRect(ctx, x + w - 48, y + 24, 30, 2, INT.paperShade);
  iRect(ctx, x + w - 48, y + 30, 30, 2, INT.paperShade);
  iRect(ctx, x + w - 48, y + 36, 22, 2, INT.paperShade);
  iFrame(ctx, x + 18, y + 42, 54, 20, INT.metal, INT.outline, 2);
  iRect(ctx, x + 22, y + 46, 46, 3, INT.metalDark);
  iRect(ctx, x + 22, y + 51, 26, 7, "#383e43");
  iRect(ctx, x + 52, y + 51, 12, 7, INT.screenLight);
}

function drawDirectorScene(ctx, x, y, w, h) {
  iShadow(ctx, x, y, w, h);
  iFrame(ctx, x + 8, y + 4, w - 76, 26, INT.wood, INT.outline, 2);
  const colors = ["#b45d4e", "#5f8a5c", "#5b6f9a", "#c8a85b", "#8d5b3e", "#7e839d"];
  for (let i = 0; i < 9; i += 1) {
    iRect(ctx, x + 13 + i * ((w - 88) / 9), y + 8, Math.max(4, (w - 96) / 12), 16, colors[i % colors.length]);
  }
  iRect(ctx, x + 8, y + 29, w - 76, 2, INT.woodDark);
  iPlant(ctx, x + w - 62, y + 2, 48);
  drawDeskScene(ctx, x + 20, y + h - 80, w - 40, 80, { stations: 1 });
}

function iStudentDesk(ctx, x, y, w) {
  iFrame(ctx, x, y, w, 24, INT.wood, INT.outline, 2);
  iRect(ctx, x + 4, y + 3, w - 8, 2, INT.woodTop);
  iPapers(ctx, x + 8, y + 7, 14, 10);
  iRect(ctx, x + w - 18, y + 8, 9, 6, "#b45d4e");
  iRect(ctx, x + w - 16, y + 9, 5, 1, INT.paper);
  iChair(ctx, x + w / 2 - 10, y + 22, 20, 16, "bottom", "#9a6c46", INT.woodDark);
}

function drawClassroom(ctx, x, y, w, h) {
  iShadow(ctx, x, y, w, h);
  iFrame(ctx, x + 14, y + 4, w - 28, 22, "#28463c", INT.outline, 2);
  iRect(ctx, x + 18, y + 8, w - 36, 2, "rgba(255,255,255,.18)");
  iRect(ctx, x + 22, y + 13, 22, 1, "rgba(255,255,255,.35)");
  iRect(ctx, x + 50, y + 17, 30, 1, "rgba(255,255,255,.22)");
  const dw = (w - 34) / 2;
  const rows = [y + 32, y + 74];
  for (let r = 0; r < rows.length; r += 1) {
    for (let c = 0; c < 2; c += 1) {
      iStudentDesk(ctx, x + 12 + c * (dw + 10), rows[r], dw);
    }
  }
}

function drawReception(ctx, x, y, w, h) {
  iShadow(ctx, x, y, w, h);
  const cy = y + 12;
  const ch = 50;
  iRect(ctx, x + 18, cy, w - 36, ch, INT.outline);
  iRect(ctx, x + 20, cy + 2, w - 40, ch - 18, INT.wood);
  iRect(ctx, x + 22, cy + 4, w - 44, 4, INT.woodTop);
  iRect(ctx, x + 22, cy + ch - 16, w - 44, 14, INT.woodDark);
  iRect(ctx, x + w / 2 - 32, cy + ch - 13, 64, 2, INT.woodEdge);
  iMonitor(ctx, x + w / 2 - 40, cy + 4, 26);
  iPapers(ctx, x + w / 2 + 18, cy + 8, 16, 11);
  iPhone(ctx, x + w / 2 - 78, cy + 8);
  iChair(ctx, x + 42, y + h - 34, 30, 28, "top");
  iChair(ctx, x + 94, y + h - 34, 30, 28, "top");
  iPlant(ctx, x + w - 58, y + 8, 46);
}

function iFlag(ctx, x, y) {
  iRect(ctx, x + 4, y, 2, 32, INT.metalDark);
  iRect(ctx, x + 6, y + 1, 18, 5, INT.white);
  iRect(ctx, x + 6, y + 6, 18, 5, "#5b6f9a");
  iRect(ctx, x + 6, y + 11, 18, 5, "#a95a4c");
  iRect(ctx, x + 1, y + 31, 10, 3, INT.metal);
}

function drawMeeting(ctx, x, y, w, h) {
  iShadow(ctx, x, y, w, h);
  iFlag(ctx, x + 16, y + 6);
  iFlag(ctx, x + w - 32, y + 6);
  const tx = x + 30;
  const ty = y + 46;
  const tw = w - 60;
  const th = h - 82;
  iFrame(ctx, tx, ty, tw, th, INT.wood, INT.outline, 2);
  iRect(ctx, tx + 6, ty + 6, tw - 12, 3, INT.woodTop);
  iRect(ctx, tx + 10, ty + th / 2 - 7, tw - 20, 14, "#8e3f3a");
  iRect(ctx, tx + 10, ty + th / 2 - 7, tw - 20, 2, INT.gold);
  iRect(ctx, tx + 10, ty + th / 2 + 5, tw - 20, 2, INT.gold);
  for (let i = 0; i < 3; i += 1) {
    const px = tx + 20 + i * ((tw - 50) / 3);
    iPapers(ctx, px, ty + 8, 14, 9);
    iRect(ctx, px + 24, ty + 12, 12, 5, INT.metalLight);
    iRect(ctx, px + 27, ty + 9, 5, 3, INT.metalDark);
  }
  const cw = 28;
  const gap = (tw - 3 * cw) / 4;
  for (let i = 0; i < 3; i += 1) {
    const cx = tx + gap + i * (cw + gap);
    iChair(ctx, cx, y + 18, cw, 26, "top");
    iChair(ctx, cx, ty + th + 2, cw, 26, "bottom");
  }
}

function iHospitalBed(ctx, x, y, w, h) {
  iShadow(ctx, x, y, w, h);
  iRect(ctx, x + 4, y + 2, w - 8, h - 4, INT.outline);
  iRect(ctx, x + 6, y + 4, w - 12, h - 8, "#d7dad6");
  iRect(ctx, x + 4, y, w - 8, 8, INT.metalDark);
  iRect(ctx, x + w / 2 - 18, y + 12, 36, 14, INT.white);
  iRect(ctx, x + w / 2 - 14, y + 14, 28, 2, INT.paperShade);
  iRect(ctx, x + 8, y + 38, w - 16, h - 48, INT.blue);
  iRect(ctx, x + 8, y + 38, w - 16, 3, INT.blueLight);
  iRect(ctx, x + 8, y + 41, w - 16, 2, INT.blueDeep);
  iRect(ctx, x + 2, y + 16, 3, h - 28, INT.metal);
  iRect(ctx, x + w - 5, y + 16, 3, h - 28, INT.metal);
  iRect(ctx, x + w / 2 - 2, y + 54, 4, 12, INT.white);
  iRect(ctx, x + w / 2 - 6, y + 58, 12, 4, INT.white);
}

function drawWard(ctx, x, y, w, h) {
  iShadow(ctx, x, y, w, h);
  const bw = (w - 54) / 2;
  iHospitalBed(ctx, x + 18, y + 10, bw, h - 20);
  iHospitalBed(ctx, x + w - 18 - bw, y + 10, bw, h - 20);
  iRect(ctx, x + w / 2 - 2, y + 24, 3, h - 44, INT.metalLight);
  iRect(ctx, x + w / 2 - 9, y + 26, 18, 12, INT.paper);
  iRect(ctx, x + w / 2 - 7, y + 29, 14, 3, "#c9d3cf");
  iRect(ctx, x + w / 2 - 8, y + h - 20, 18, 3, INT.metal);
}

function iShelfUnit(ctx, x, y, w, h, kind = "med") {
  iFrame(ctx, x, y, w, h, "#3f4548", INT.outline, 2);
  iRect(ctx, x + 3, y + 3, w - 6, h - 6, "#303639");
  const rows = kind === "med" ? 4 : 3;
  const cols = kind === "med" ? 4 : 7;
  const rh = (h - 6) / rows;
  const iw = (w - 10) / cols;
  const colors = ["#c9d3cf", "#b45d4e", "#d8b45a", "#6c9c8f"];
  for (let r = 0; r < rows; r += 1) {
    const ry = y + 3 + r * rh;
    iRect(ctx, x + 3, ry + rh - 2, w - 6, 2, INT.metal);
    for (let c = 0; c < cols; c += 1) {
      const ix = x + 5 + c * iw;
      if (kind === "med") {
        iRect(ctx, ix + 2, ry + 3, Math.max(3, iw - 4), rh - 8, colors[(r * cols + c) % colors.length]);
        iRect(ctx, ix + 2, ry + 3, Math.max(3, iw - 4), 2, "rgba(255,255,255,.30)");
      } else {
        iRect(ctx, ix + 1, ry + 3, Math.max(3, iw - 2), rh - 7, "#d4c8a8");
        iRect(ctx, ix + 1, ry + 3, 2, rh - 7, "#8f7b55");
        iRect(ctx, ix + 3, ry + 5, Math.max(1, iw - 6), 1, "#a4906a");
      }
    }
  }
}

function drawPharmacy(ctx, x, y, w, h) {
  iShadow(ctx, x, y, w, h);
  const sw = (w - 40) / 2;
  iShelfUnit(ctx, x + 14, y + 10, sw, h - 20, "med");
  iShelfUnit(ctx, x + w - 14 - sw, y + 10, sw, h - 20, "med");
}

function drawNewsroom(ctx, x, y, w, h) {
  iShadow(ctx, x, y, w, h);
  const gap = 10;
  const dw = (w - 24 - gap * 2) / 3;
  for (let i = 0; i < 3; i += 1) {
    drawDeskScene(ctx, x + 12 + i * (dw + gap), y + 18, dw, 82, { stations: 1 });
  }
}

function drawArchive(ctx, x, y, w, h) {
  iShadow(ctx, x, y, w, h);
  const gap = 10;
  const sw = (w - 24 - gap * 2) / 3;
  for (let i = 0; i < 3; i += 1) {
    iShelfUnit(ctx, x + 12 + i * (sw + gap), y + 10, sw, h - 20, "archive");
  }
}

function drawSofaBed(ctx, x, y, w, h) {
  iShadow(ctx, x, y, w, h);
  iFrame(ctx, x + 4, y + 4, w - 8, 26, INT.fabricDark, INT.outline, 2);
  iFrame(ctx, x + 4, y + 30, w - 8, h - 38, INT.fabric, INT.outline, 2);
  iRect(ctx, x + 2, y + 20, 14, h - 20, INT.fabricDark);
  iRect(ctx, x + w - 16, y + 20, 14, h - 20, INT.fabricDark);
  iRect(ctx, x + 20, y + 34, (w - 46) / 2, h - 46, INT.fabricLight);
  iRect(ctx, x + w / 2 + 3, y + 34, (w - 46) / 2, h - 46, INT.fabricLight);
  iRect(ctx, x + 24, y + 14, 30, 14, INT.paper);
  iRect(ctx, x + w - 72, y + 40, 46, 22, INT.blue);
  iRect(ctx, x + w - 72, y + 40, 46, 3, INT.blueLight);
  iRect(ctx, x + w - 72, y + 60, 46, 2, INT.blueDeep);
}

function drawGenericFurniture(ctx, x, y, w, h) {
  iShadow(ctx, x, y, w, h);
  iFrame(ctx, x + 6, y + 8, w - 12, h - 14, INT.wood, INT.outline, 2);
  iRect(ctx, x + 10, y + 12, w - 20, 3, INT.woodTop);
  iFrame(ctx, x + w / 2 - 18, y + h / 2 - 12, 36, 26, "#a87e52");
  iRect(ctx, x + w / 2 - 14, y + h / 2 - 8, 28, 2, INT.paperShade);
  iRect(ctx, x + w / 2 - 14, y + h / 2 - 2, 28, 2, INT.paperShade);
}

export function furnitureScene(ctx, label, x, y, w, h) {
  switch (String(label)) {
    case "Стол": drawDeskScene(ctx, x, y, w, h); return;
    case "Принтерная": drawPrinterStation(ctx, x, y, w, h); return;
    case "Диван-кровать": drawSofaBed(ctx, x, y, w, h); return;
    case "Класс 1":
    case "Класс 2": drawClassroom(ctx, x, y, w, h); return;
    case "Кабинет директора": drawDirectorScene(ctx, x, y, w, h); return;
    case "Приёмная": drawReception(ctx, x, y, w, h); return;
    case "Зал заседаний": drawMeeting(ctx, x, y, w, h); return;
    case "Палата": drawWard(ctx, x, y, w, h); return;
    case "Склад лекарств": drawPharmacy(ctx, x, y, w, h); return;
    case "Отдел новостей": drawNewsroom(ctx, x, y, w, h); return;
    case "Архив": drawArchive(ctx, x, y, w, h); return;
    default: drawGenericFurniture(ctx, x, y, w, h);
  }
}

// ---------- пропсы интерьеров ----------

function propCanvas(key, w, h, paint) {
  const k = `prop:int:${key}`;
  const hit = _cache.get(k);
  if (hit) return hit;
  const cv = document.createElement("canvas");
  cv.width = w;
  cv.height = h;
  paint(cv.getContext("2d"), w, h);
  _cache.set(k, cv);
  return cv;
}

function drawPaperProp(g, w, h) {
  iRect(g, 4, 8, w - 8, h - 12, INT.outline);
  iRect(g, 6, 6, w - 12, h - 14, INT.paper);
  iRect(g, 10, 10, w - 20, 3, "#4b4b4b");
  iRect(g, 10, 15, 10, 2, "#8f8a7d");
  iRect(g, 22, 15, w - 32, 2, "#8f8a7d");
  iRect(g, 10, 19, w - 20, 2, "#a9a395");
  iRect(g, 10, 23, w - 26, 2, "#a9a395");
  iRect(g, w - 16, 10, 6, 8, "#b45d4e");
}

function drawBedProp(g, w, h) {
  iShadow(g, 4, 4, w - 8, h - 8);
  iRect(g, 4, 4, w - 8, h - 8, INT.outline);
  iRect(g, 6, 6, w - 12, h - 12, INT.wood);
  iRect(g, 8, 8, w - 16, h - 16, INT.paper);
  iRect(g, 8, 8, w - 16, 10, INT.woodDark);
  iRect(g, w / 2 - 20, 22, 40, 18, INT.white);
  iRect(g, w / 2 - 16, 25, 32, 3, INT.paperShade);
  iRect(g, 10, 46, w - 20, h - 58, INT.blue);
  iRect(g, 10, 46, w - 20, 4, INT.blueLight);
  iRect(g, 10, 52, w - 20, 3, INT.blueDeep);
  iRect(g, 4, 12, 3, h - 24, INT.woodDark);
  iRect(g, w - 7, 12, 3, h - 24, INT.woodDark);
}

function drawBoardProp(g, w, h) {
  iFrame(g, 4, 4, w - 8, h - 8, INT.cork, INT.outline, 3);
  iRect(g, 8, 8, w - 16, h - 16, "#8e6744");
  const pins = ["#f1ecdf", "#f1ecdf", "#d8cfa8"];
  for (let i = 0; i < 3; i += 1) {
    const x = 14 + i * ((w - 34) / 3);
    iRect(g, x, 14, 14, 18, pins[i]);
    iRect(g, x + 2, 17, 10, 1, "#8f8a7d");
    iRect(g, x + 2, 20, 8, 1, "#a9a395");
    iRect(g, x + 2, 23, 10, 1, "#a9a395");
    iRect(g, x + 6, 11, 3, 3, "#b45d4e");
  }
  iRect(g, 12, h - 14, w - 24, 2, INT.woodDark);
}

function drawCouncilProp(g, w, h) {
  iFrame(g, 4, 2, w - 8, h - 6, INT.woodDark, INT.outline, 3);
  iRect(g, 8, 6, (w - 22) / 2, h - 14, INT.wood);
  iRect(g, w / 2 + 3, 6, (w - 22) / 2, h - 14, INT.wood);
  iRect(g, 12, 10, (w - 30) / 2, h - 22, INT.woodDark);
  iRect(g, w / 2 + 7, 10, (w - 30) / 2, h - 22, INT.woodDark);
  iRect(g, w / 2 - 2, h / 2 - 1, 4, 10, INT.gold);
  iRect(g, w / 2 - 9, h / 2 - 2, 7, 2, INT.gold);
  iRect(g, w / 2 + 2, h / 2 - 2, 7, 2, INT.gold);
  iRect(g, w / 2 - 18, 8, 36, 8, INT.woodTop);
  iRect(g, w / 2 - 12, 10, 24, 2, INT.woodEdge);
}

function drawCabinetProp(g, w, h) {
  iFrame(g, 4, 2, w - 8, h - 4, "#70797d", INT.outline, 3);
  iRect(g, 8, 6, w - 16, h - 12, "#a9c7c9");
  for (let r = 0; r < 3; r += 1) {
    const y = 10 + r * ((h - 20) / 3);
    iRect(g, 8, y + (h - 20) / 3 - 2, w - 16, 2, "#70797d");
    const colors = ["#c9d3cf", "#b45d4e", "#d8b45a", "#6c9c8f"];
    for (let c = 0; c < 4; c += 1) {
      iRect(g, 12 + c * ((w - 26) / 4), y + 2, (w - 30) / 4, (h - 20) / 3 - 6, colors[(r + c) % colors.length]);
    }
  }
  iRect(g, w / 2 - 12, 4, 24, 10, INT.white);
  iRect(g, w / 2 - 2, 6, 4, 6, "#b45d4e");
  iRect(g, w / 2 - 6, 7, 12, 2, "#b45d4e");
}

function drawArchiveProp(g, w, h) {
  iFrame(g, 4, 4, w - 8, h - 8, "#8e6744", INT.outline, 3);
  iRect(g, 8, 8, w - 16, h - 16, "#5f4630");
  iRect(g, 10, 10, w - 20, 5, INT.paperShade);
  iRect(g, 10, 17, w - 20, 4, INT.paper);
  iRect(g, 10, 23, w - 20, 3, INT.paperShade);
  iRect(g, 10, 28, w - 20, 4, INT.paper);
  iRect(g, 10, 34, w - 20, 2, "#8f8a7d");
  iRect(g, 10, h - 16, w - 20, 6, "#b45d4e");
  iRect(g, 10, h - 16, w - 20, 2, "#cf7b6e");
}

function drawExitProp(g, w, h) {
  iRect(g, 4, 2, w - 8, h - 6, "#2e3338");
  iRect(g, 7, 5, w - 14, h - 12, "#474d55");
  iRect(g, 10, h - 12, w - 20, 2, "#5b626a");
  iRect(g, w / 2 - 2, 7, 4, 9, "#e0d9c6");
  iRect(g, w / 2 - 7, 14, 14, 3, "#e0d9c6");
  iRect(g, w / 2 - 4, 17, 8, 3, "#e0d9c6");
}

function drawGenericProp(g, w, h) {
  iShadow(g, 4, 6, w - 8, h - 10);
  iFrame(g, 4, 4, w - 8, h - 10, INT.wood, INT.outline, 2);
  iRect(g, 8, 8, w - 16, 3, INT.woodTop);
  iRect(g, 10, 14, w - 20, 2, INT.paperShade);
  iRect(g, 10, 20, w - 24, 2, INT.paperShade);
}

export function propSprite(p) {
  const kind = String(p.kind ?? "flavor");
  const id = String(p.id ?? "");
  const label = String(p.label ?? "");
  switch (kind) {
    case "exit": return propCanvas("exit", 72, 30, drawExitProp);
    case "printer": return propCanvas("printer", 58, 50, (g) => iPrinter(g, 1, 2));
    case "paper": return propCanvas("paper", 54, 34, drawPaperProp);
    case "bed": return propCanvas("bed", 76, 108, drawBedProp);
    case "info_board": return propCanvas("board", 88, 58, drawBoardProp);
    case "flavor": {
      if (id.includes("council") || label.includes("Двери")) return propCanvas("council", 76, 76, drawCouncilProp);
      if (id.includes("cabinet") || label.includes("лекарств")) return propCanvas("cabinet", 76, 96, drawCabinetProp);
      if (id.includes("archive") || label.includes("Подшивка")) return propCanvas("archive", 74, 74, drawArchiveProp);
      return propCanvas(`flavor:${id}`, 50, 50, drawGenericProp);
    }
    default: return propCanvas(`flavor:${id}:${kind}`, 50, 50, drawGenericProp);
  }
}
