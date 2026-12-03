// Проверка раскладки: объекты не должны стоять внутри зданий, домов и дорог.
import fs from 'node:fs';
import { propPlan } from '../src/city_plan.js';

const city = JSON.parse(fs.readFileSync('data/city.json', 'utf8'));
const L = JSON.parse(fs.readFileSync('data/city_layout.json', 'utf8'));
const props = propPlan(L, city);
const rects = [
  ...L.buildings.map((b) => ({ tag: `building:${b.id}`, x: b.x, y: b.y, w: b.w, h: b.h })),
  ...(L.houses ?? []).map((h, i) => ({ tag: `house:${i + 1}`, x: h[0], y: h[1], w: h[2], h: h[3] })),
  ...(L.roads ?? []).map((r, i) => ({ tag: `road:${i + 1}`, x: r[0], y: r[1], w: r[2], h: r[3] })),
];
const hit = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
let bad = 0;
// Спрайты машин в атласе только вертикальные и смотрят вниз — поворот запрещён.
(L.cars ?? []).forEach((c, i) => {
  if (c[3] !== 'v' || c[4] !== 'down') {
    console.log(`CAR ${i + 1} (${c[0]},${c[1]}): need dir "v" and facing "down"`);
    bad += 1;
  }
});
for (const p of props) {
  if (p.kind === 'building' || p.kind === 'house') continue;
  let box;
  if (p.kind === 'tree') box = { x: p.x - 8, y: p.y - 12, w: 16, h: 12 };
  else if (p.kind === 'bench') box = { x: p.x - 24, y: p.y - 48, w: 48, h: 48 };
  else if (p.kind === 'lamp') box = { x: p.x - 8, y: p.y - 48, w: 16, h: 48 };
  else if (p.kind === 'car') box = { x: p.x - 28, y: p.y - 28, w: 56, h: 56 };
  else if (p.kind === 'dropbox') box = { x: p.x - 12, y: p.y - 32, w: 24, h: 32 };
  else if (p.kind === 'bus_stop') box = { x: p.x - 10, y: p.y - 48, w: 20, h: 48 };
  else if (p.kind === 'fountain') box = { x: p.x - 40, y: p.y - 40, w: 80, h: 80 };
  else continue;
  for (const r of rects) {
    if (!hit(box, r)) continue;
    if (p.kind === 'car' && r.tag.startsWith('road:')) continue;
    console.log(`OVERLAP ${p.kind} (${p.x},${p.y}) with ${r.tag}`);
    bad += 1;
  }
}
console.log(bad ? `problems: ${bad}` : 'layout ok');
