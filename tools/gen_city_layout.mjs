// Генерирует data/city_layout.json из data/city.json (единый источник замысла).
// Старую раскладку сохраняет в data/city_layout.old.json (один раз).
import fs from 'node:fs';
import { buildLayout } from '../src/city_plan.js';

const city = JSON.parse(fs.readFileSync('data/city.json', 'utf8'));
const layout = buildLayout(city);

if (fs.existsSync('data/city_layout.json') && !fs.existsSync('data/city_layout.old.json')) {
  fs.copyFileSync('data/city_layout.json', 'data/city_layout.old.json');
  console.log('backup: data/city_layout.old.json');
}
fs.writeFileSync('data/city_layout.json', `${JSON.stringify(layout, null, 2)}\n`);
console.log('wrote: data/city_layout.json');
console.log('size:', layout.size.join('x'), 'buildings:', layout.buildings.length,
  'houses:', layout.houses.length, 'trees:', layout.trees.length, 'paths:', layout.paths.length);
