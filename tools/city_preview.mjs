// Рендер города в PNG без браузера: те же слои, что и в игре.
// node tools/city_preview.mjs [--scale=1]
import fs from 'node:fs';
import zlib from 'node:zlib';
import {
  buildLayout, groundPlan, markingPlan, propPlan,
  FACADE, DOOR_TILE, FACADE_H, TILE, BENCH_TILE, FOUNTAIN_SPRITE,
  LAMP_TILE, MAILBOX_TILE, BUS_SIGN_TILE, ROOF_COLORS,
} from '../src/city_plan.js';

const SCALE = Number((process.argv.find((a) => a.startsWith('--scale=')) ?? '--scale=1').split('=')[1]) || 1;

// ---------- PNG ----------
function readPNG(file) {
  const buf = fs.readFileSync(file);
  let off = 8; const idat = []; let ihdr; let plte; let trns;
  while (off < buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('ascii', off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') ihdr = { w: data.readUInt32BE(0), h: data.readUInt32BE(4), bit: data[8], ct: data[9], interlace: data[12] };
    if (type === 'PLTE') plte = data;
    if (type === 'tRNS') trns = data;
    if (type === 'IDAT') idat.push(data);
    off += 12 + len;
  }
  if (ihdr.interlace) throw new Error('interlaced PNG not supported');
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const ch = ihdr.ct === 6 ? 4 : ihdr.ct === 2 ? 3 : 1;
  const stride = ihdr.w * ch;
  const px = Buffer.alloc(ihdr.h * stride);
  let pos = 0;
  for (let y = 0; y < ihdr.h; y += 1) {
    const f = raw[pos++];
    const line = raw.subarray(pos, pos + stride); pos += stride;
    for (let x = 0; x < stride; x += 1) {
      const a = x >= ch ? px[y * stride + x - ch] : 0;
      const b = y ? px[(y - 1) * stride + x] : 0;
      const c = x >= ch && y ? px[(y - 1) * stride + x - ch] : 0;
      let v = line[x];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += Math.floor((a + b) / 2);
      else if (f === 4) {
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      px[y * stride + x] = v & 255;
    }
  }
  return { ...ihdr, ch, px, plte, trns };
}

const crcTable = [];
for (let n = 0; n < 256; n += 1) { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcTable[n] = c >>> 0; }
const crc32 = (b) => { let c = 0xffffffff; for (let i = 0; i < b.length; i += 1) c = crcTable[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const t = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data])));
  return Buffer.concat([len, t, data, crc]);
};
function savePNG(file, w, h, rgba) {
  const rows = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y += 1) rows.set(rgba.subarray(y * w * 4, (y + 1) * w * 4), y * (w * 4 + 1) + 1);
  const header = Buffer.alloc(13);
  header.writeUInt32BE(w, 0); header.writeUInt32BE(h, 4); header[8] = 8; header[9] = 6;
  fs.writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(rows, { level: 6 })), chunk('IEND', Buffer.alloc(0))]));
}

// ---------- город ----------
const city = JSON.parse(fs.readFileSync('data/city.json', 'utf8'));
const layout = fs.existsSync('data/city_layout.json')
  ? JSON.parse(fs.readFileSync('data/city_layout.json', 'utf8'))
  : buildLayout(city);
const [W, H] = layout.size ?? city.size;
const OW = Math.round(W * SCALE), OH = Math.round(H * SCALE);
const out = Buffer.alloc(OW * OH * 4);
// фон — тёмно-серый, чтобы сразу видеть дыры
for (let i = 0; i < OW * OH; i += 1) { out[i * 4] = 22; out[i * 4 + 1] = 24; out[i * 4 + 2] = 30; out[i * 4 + 3] = 255; }

const atlas = readPNG('assets/urban_tilemap.png');
const U_COLS = 27, U_PITCH = 17, U_TILE = 16;
const tileCache = new Map();
function tileRGBA(i, size = Math.max(1, Math.round(32 * SCALE))) {
  const key = `${i}x${size}`;
  if (tileCache.has(key)) return tileCache.get(key);
  const cv = Buffer.alloc(size * size * 4);
  const col = i % U_COLS, row = Math.floor(i / U_COLS);
  for (let dy = 0; dy < size; dy += 1) {
    const ty = Math.min(15, Math.floor((dy / size) * 16));
    for (let dx = 0; dx < size; dx += 1) {
      const tx = Math.min(15, Math.floor((dx / size) * 16));
      const si = atlas.px[(row * U_PITCH + ty) * atlas.w + col * U_PITCH + tx];
      const alpha = atlas.trns && si < atlas.trns.length ? atlas.trns[si] : 255;
      const o = (dy * size + dx) * 4;
      cv[o] = atlas.plte[si * 3]; cv[o + 1] = atlas.plte[si * 3 + 1]; cv[o + 2] = atlas.plte[si * 3 + 2]; cv[o + 3] = alpha;
    }
  }
  tileCache.set(key, cv);
  return cv;
}

function px(x, y, r, g, b, a = 255) {
  if (a === 0) return;
  x = Math.round(x); y = Math.round(y);
  if (x < 0 || y < 0 || x >= OW || y >= OH) return;
  const o = (y * OW + x) * 4;
  if (a === 255) { out[o] = r; out[o + 1] = g; out[o + 2] = b; out[o + 3] = 255; return; }
  const k = a / 255;
  out[o] = Math.round(r * k + out[o] * (1 - k));
  out[o + 1] = Math.round(g * k + out[o + 1] * (1 - k));
  out[o + 2] = Math.round(b * k + out[o + 2] * (1 - k));
  out[o + 3] = 255;
}

function fillRect(x, y, w, h, color) {
  const [r, g, b] = color;
  const x0 = Math.round(x * SCALE), y0 = Math.round(y * SCALE);
  const x1 = Math.round((x + w) * SCALE), y1 = Math.round((y + h) * SCALE);
  for (let yy = Math.max(0, y0); yy < Math.min(OH, y1); yy += 1) {
    for (let xx = Math.max(0, x0); xx < Math.min(OW, x1); xx += 1) {
      const o = (yy * OW + xx) * 4; out[o] = r; out[o + 1] = g; out[o + 2] = b; out[o + 3] = 255;
    }
  }
}

function blit(tile, dx, dy, size, flipX = false, flipY = false) {
  const s = Math.round(size * SCALE);
  const x0 = Math.round(dx * SCALE), y0 = Math.round(dy * SCALE);
  const src = tileRGBA(tile, s);
  for (let y = 0; y < s; y += 1) {
    const sy = flipY ? s - 1 - y : y;
    for (let x = 0; x < s; x += 1) {
      const sx = flipX ? s - 1 - x : x;
      const so = (sy * s + sx) * 4;
      px(x0 + x, y0 + y, src[so], src[so + 1], src[so + 2], src[so + 3]);
    }
  }
}

function fillTile(tile, x, y, w, h) {
  const step = 32;
  for (let yy = y; yy < y + h; yy += step) {
    for (let xx = x; xx < x + w; xx += step) {
      const tw = Math.min(step, x + w - xx);
      const th = Math.min(step, y + h - yy);
      const s = Math.round(step * SCALE);
      const src = tileRGBA(tile, s);
      const x0 = Math.round(xx * SCALE), y0 = Math.round(yy * SCALE);
      const w0 = Math.round(tw * SCALE), h0 = Math.round(th * SCALE);
      for (let py = 0; py < h0; py += 1) {
        for (let pxx = 0; pxx < w0; pxx += 1) {
          const so = (Math.min(s - 1, py) * s + Math.min(s - 1, pxx)) * 4;
          px(x0 + pxx, y0 + py, src[so], src[so + 1], src[so + 2], src[so + 3]);
        }
      }
    }
  }
}

function mosaic(rows, x, y, pxSize = 32, flipX = false, flipY = false) {
  const rh = rows.length, rw = rows[0].length;
  for (let r = 0; r < rh; r += 1) {
    for (let c = 0; c < rw; c += 1) {
      const tile = rows[r][c];
      if (tile === null || tile === undefined) continue;
      const dx = x + (flipX ? (rw - 1 - c) : c) * pxSize;
      const dy = y + (flipY ? (rh - 1 - r) : r) * pxSize;
      blit(tile, dx, dy, pxSize, flipX, flipY);
    }
  }
}

// Мозаика с поворотом вокруг центра (turns: 1 = 90° по часовой, 2 = 180°, 3 = 270°).
function mosaicRot(rows, cx, cy, pxSize = 32, turns = 0) {
  const rh = rows.length, rw = rows[0].length;
  const t = ((turns % 4) + 4) % 4;
  const w = rw * pxSize, h = rh * pxSize;
  const bw = t % 2 ? h : w, bh = t % 2 ? w : h;
  const s = Math.round(pxSize * SCALE);
  const bws = Math.round(bw * SCALE), bhs = Math.round(bh * SCALE);
  const x0 = Math.round((cx - bw / 2) * SCALE), y0 = Math.round((cy - bh / 2) * SCALE);
  for (let dy = 0; dy < bhs; dy += 1) {
    for (let dx = 0; dx < bws; dx += 1) {
      const lx = dx + 0.5 - bws / 2, ly = dy + 0.5 - bhs / 2;
      let sx, sy;
      if (t === 0) { sx = lx; sy = ly; }
      else if (t === 1) { sx = ly; sy = -lx; }
      else if (t === 2) { sx = -lx; sy = -ly; }
      else { sx = -ly; sy = lx; }
      const u = sx + (w * SCALE) / 2, v = sy + (h * SCALE) / 2;
      if (u < 0 || v < 0 || u >= w * SCALE || v >= h * SCALE) continue;
      const col = Math.min(rw - 1, Math.floor(u / s));
      const row = Math.min(rh - 1, Math.floor(v / s));
      const tile = rows[row][col];
      if (tile === null || tile === undefined) continue;
      const src = tileRGBA(tile, s);
      const tx = Math.min(s - 1, Math.floor(u - col * s));
      const ty = Math.min(s - 1, Math.floor(v - row * s));
      const so = (ty * s + tx) * 4;
      px(x0 + dx, y0 + dy, src[so], src[so + 1], src[so + 2], src[so + 3]);
    }
  }
}

function nineSlice(b, x, y, w, h, pxSize = 32) {
  const cols = Math.max(1, Math.round(w / pxSize));
  const rows = Math.max(1, Math.round(h / pxSize));
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      let i;
      if (rows === 1) i = c === 0 ? b.l : c === cols - 1 ? b.r : b.c;
      else if (r === 0) i = c === 0 ? b.tl : c === cols - 1 ? b.tr : b.t;
      else if (r === rows - 1) i = c === 0 ? b.bl : c === cols - 1 ? b.br : b.b;
      else i = c === 0 ? b.l : c === cols - 1 ? b.r : b.c;
      blit(i, x + c * pxSize, y + r * pxSize, pxSize);
    }
  }
}

function strokeRect(x, y, w, h, color, lw) {
  fillRect(x, y, w, lw, color);
  fillRect(x, y + h - lw, w, lw, color);
  fillRect(x, y, lw, h, color);
  fillRect(x + w - lw, y, lw, h, color);
}

const hex = (s) => [parseInt(s.slice(1, 3), 16), parseInt(s.slice(3, 5), 16), parseInt(s.slice(5, 7), 16)];

// ---- земля и разметка ----
const parseTint = (s) => {
  const m = String(s).match(/rgba?\(([^)]+)\)/);
  if (!m) return null;
  const p = m[1].split(',').map((n) => Number(n.trim()));
  return { r: p[0], g: p[1], b: p[2], a: p[3] ?? 1 };
};
function fillRectAlpha(x, y, w, h, c) {
  const x0 = Math.round(x * SCALE), y0 = Math.round(y * SCALE);
  const x1 = Math.round((x + w) * SCALE), y1 = Math.round((y + h) * SCALE);
  for (let yy = Math.max(0, y0); yy < Math.min(OH, y1); yy += 1) {
    for (let xx = Math.max(0, x0); xx < Math.min(OW, x1); xx += 1) {
      const o = (yy * OW + xx) * 4;
      out[o] = Math.round(c.r * c.a + out[o] * (1 - c.a));
      out[o + 1] = Math.round(c.g * c.a + out[o + 1] * (1 - c.a));
      out[o + 2] = Math.round(c.b * c.a + out[o + 2] * (1 - c.a));
      out[o + 3] = 255;
    }
  }
}
for (const g of groundPlan(layout)) {
  fillTile(g.tile, g.x, g.y, g.w, g.h);
  if (g.tint) fillRectAlpha(g.x, g.y, g.w, g.h, parseTint(g.tint));
}
for (const m of markingPlan(layout)) fillRect(m.x, m.y, m.w, m.h, hex(m.color));

// ---- объекты (сортируем по y, как в игре) ----
const ops = [];
for (const p of propPlan(layout, city)) {
  if (p.kind === 'building') {
    const bottom = p.y + p.h, facadeY = bottom - FACADE_H;
    const style = FACADE[p.style] ?? FACADE.red;
    ops.push({ y: bottom, draw: () => {
      fillTile(TILE.roof, p.x, p.y, p.w, bottom - p.y - FACADE_H);
      strokeRect(p.x + 3, p.y + 3, p.w - 6, bottom - p.y - FACADE_H - 6, hex(ROOF_COLORS.roofBorder), 6);
      strokeRect(p.x + 6, p.y + 6, p.w - 12, bottom - p.y - FACADE_H - 12, hex(ROOF_COLORS.roofInner), 2);
      if (p.w >= 320 && bottom - p.y - FACADE_H >= 128) {
        const vw = 56, vh = 40;
        fillRect(p.x + p.w - vw - 24, p.y + 24, vw, vh, hex(ROOF_COLORS.roofHatch));
        fillRect(p.x + p.w - vw - 20, p.y + 28, vw - 8, 8, hex(ROOF_COLORS.roofHatchTop));
      }
      nineSlice(style, p.x, facadeY, p.w, FACADE_H);
      fillRect(p.door[0] - 38, bottom - 6, 76, 8, [185, 182, 154]);
      blit(DOOR_TILE[p.id] ?? DOOR_TILE.office, p.door[0] - 16, bottom - 32, 32);
    } });
  } else if (p.kind === 'house') {
    const bottom = p.y + p.h, facadeY = bottom - FACADE_H;
    const style = FACADE[p.style] ?? FACADE.orange;
    ops.push({ y: bottom, draw: () => {
      fillTile(TILE.roof, p.x, p.y, p.w, bottom - p.y - FACADE_H);
      strokeRect(p.x + 3, p.y + 3, p.w - 6, bottom - p.y - FACADE_H - 6, hex(ROOF_COLORS.roofBorder), 6);
      strokeRect(p.x + 6, p.y + 6, p.w - 12, bottom - p.y - FACADE_H - 12, hex(ROOF_COLORS.roofInner), 2);
      nineSlice(style, p.x, facadeY, p.w, FACADE_H);
      fillRect(p.door[0] - 32, bottom - 6, 64, 8, [185, 182, 154]);
      blit(DOOR_TILE.house, p.door[0] - 16, bottom - 32, 32);
    } });
  } else if (p.kind === 'tree') {
    const h = p.sprite.length * 32, w = (p.sprite[0]?.length ?? 1) * 32;
    ops.push({ y: p.y, draw: () => mosaic(p.sprite, p.x - w / 2, p.y - h, 32) });
  } else if (p.kind === 'bench') {
    ops.push({ y: p.y, draw: () => blit(BENCH_TILE, p.x - 24, p.y - 48, 48) });
  } else if (p.kind === 'lamp') {
    ops.push({ y: p.y, draw: () => blit(LAMP_TILE, p.x - 24, p.y - 48, 48) });
  } else if (p.kind === 'car') {
    ops.push({ y: p.y + 32, draw: () => mosaicRot(p.sprite, p.x, p.y, 32, p.turns ?? 0) });
  } else if (p.kind === 'bus_stop') {
    ops.push({ y: p.y, draw: () => blit(BUS_SIGN_TILE, p.x - 24, p.y - 48, 48) });
  } else if (p.kind === 'dropbox') {
    ops.push({ y: p.y, draw: () => blit(MAILBOX_TILE, p.x - 16, p.y - 32, 32) });
  } else if (p.kind === 'fountain') {
    const w = FOUNTAIN_SPRITE[0].length * 32, h = FOUNTAIN_SPRITE.length * 32;
    ops.push({ y: p.y + h / 2, draw: () => mosaic(FOUNTAIN_SPRITE, p.x - w / 2, p.y - h / 2, 32) });
  }
}
ops.sort((a, b) => a.y - b.y);
for (const op of ops) op.draw();

savePNG(`city_preview${SCALE === 1 ? '' : `_${SCALE}`}.png`, OW, OH, out);
console.log(`city_preview${SCALE === 1 ? '' : `_${SCALE}`}.png ${OW}x${OH}`);
console.log('props:', ops.length, 'ground:', groundPlan(layout).length, 'markings:', markingPlan(layout).length);
