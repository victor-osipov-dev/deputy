// Сборка статической версии игры: dist/deputy-<version>/ + zip-архив.
// Запуск: npm install && npm run build.
//
// index.html — полностью автономная версия: Babylon, модули, данные и картинки
// встроены внутрь HTML. Она не делает ни одного внешнего запроса и работает
// даже в iframe с sandbox/строгими запретами каталогов (частая причина 403).
// index-network.html — обычная модульная версия с отдельными файлами.

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { build as esbuild } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const version = String(pkg.version ?? "1.0.0");
const name = `deputy-${version}`;
const distDir = path.join(root, "dist");
const outDir = path.join(distDir, name);
const zipPath = path.join(distDir, `${name}.zip`);

const FILES = ["index.html", "style.css", "README.md", "package.json", "serve.js"];
const DATA_INLINE = [
  "locations", "topics", "infos", "npcs", "dialogues", "promises", "travel",
  "events", "newspaper", "strategies", "dilemmas", "activities", "city", "interiors",
  "city_layout", "interiors_layout",
];

function copy(rel, filter = null) {
  copyTo(rel, rel, filter);
}

function copyTo(fromRel, toRel, filter = null) {
  const from = path.join(root, fromRel);
  const to = path.join(outDir, toRel);
  if (!fs.existsSync(from)) throw new Error(`Нет обязательного файла: ${fromRel}`);
  fs.cpSync(from, to, { recursive: true, filter: filter ?? undefined });
}

function gitHash() {
  try {
    return execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
  } catch {
    return "";
  }
}

function validate() {
  const dataDir = path.join(outDir, "data");
  for (const f of fs.readdirSync(dataDir)) {
    if (!f.endsWith(".json")) continue;
    try {
      JSON.parse(fs.readFileSync(path.join(dataDir, f), "utf8"));
    } catch (e) {
      throw new Error(`Битый JSON в data/${f}: ${e.message}`);
    }
  }
  for (const rel of ["assets/game", "src"]) {
    const srcDir = path.join(outDir, rel);
    for (const f of fs.readdirSync(srcDir)) {
      if (!f.endsWith(".js")) continue;
      execFileSync(process.execPath, ["--check", path.join(srcDir, f)], { stdio: "pipe" });
    }
  }
  const html = fs.readFileSync(path.join(outDir, "index.html"), "utf8");
  if (!html.includes("__DEPUTY_DATA")) throw new Error("standalone index.html не содержит встроенных данных");
  if (!html.includes("__DEPUTY_ASSETS")) throw new Error("standalone index.html не содержит встроенных картинок");
  if (html.includes('src="src/main.js"')) throw new Error("standalone index.html всё ещё грузит внешний модуль");
}

function zip() {
  fs.rmSync(zipPath, { force: true });
  if (process.platform === "win32") {
    execFileSync("powershell.exe", [
      "-NoProfile", "-Command",
      `Compress-Archive -Path '${outDir}' -DestinationPath '${zipPath}' -CompressionLevel Optimal -Force`,
    ], { stdio: "pipe" });
  } else {
    execFileSync("zip", ["-qr", zipPath, name], { cwd: distDir, stdio: "pipe" });
  }
}

function sizeText(bytes) {
  return bytes >= 1024 * 1024
    ? `${(bytes / 1024 / 1024).toFixed(1)} МБ`
    : `${Math.round(bytes / 1024)} КБ`;
}

function inlineData() {
  const data = {};
  for (const f of DATA_INLINE) {
    const file = path.join(root, "data", `${f}.json`);
    if (fs.existsSync(file)) data[f] = JSON.parse(fs.readFileSync(file, "utf8"));
  }
  return JSON.stringify(data).replace(/</g, "\\u003c");
}

function dataUrl(rel) {
  return `data:image/png;base64,${fs.readFileSync(path.join(root, rel)).toString("base64")}`;
}

function networkIndex(sourceHtml) {
  const boot = `<script type="module">
  const showBootError = () => {
    const box = document.createElement("div");
    box.style.cssText = "position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;padding:24px;background:#11151d;color:#fff;font:17px/1.45 system-ui,Segoe UI,sans-serif;text-align:center";
    box.innerHTML = "<div style='max-width:560px'><h1 style='color:#ffd54a;font-size:24px;margin:0 0 12px'>Не удалось загрузить игру</h1><p>Сервер вернул ошибку на файлы игры. Проверьте, что при загрузке на сайт попали папки <b>assets</b>, <b>src</b> и <b>data</b> целиком.</p><p style='color:#b9b9c4'>Попробуйте автономную версию <b>index.html</b> или откройте адрес с завершающим слешем.</p></div>";
    document.body.appendChild(box);
  };
  import("./assets/game/main.js").catch(() => import("./src/main.js")).catch(showBootError);
</script>`;
  return sourceHtml.replace(/<script type="module" src="src\/main\.js"><\/script>/, () => boot);
}

function standaloneIndex(sourceHtml, css, babylon, bundle) {
  const assets = {
    mcAtlas: dataUrl("assets/mc_atlas.png"),
    urban: dataUrl("assets/urban_tilemap.png"),
  };
  const boot = `<script>
window.__DEPUTY_DATA = ${inlineData()};
window.__DEPUTY_ASSETS = ${JSON.stringify(assets)};
</script>
<script>
${bundle}
</script>`;
  return sourceHtml
    .replace(/<link rel="stylesheet" href="style\.css">/, () => `<style>\n${css}\n</style>`)
    .replace(/<script src="assets\/vendor\/babylon\.js"><\/script>/, () => `<script>\n${babylon}\n</script>`)
    .replace(/<script type="module" src="src\/main\.js"><\/script>/, () => boot);
}

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });
for (const f of FILES) copy(f);
// Основной путь — assets/game (некоторые хостинги/WAF отдают 403 на /src/).
// Копия src остаётся как запасной путь для index-network.html.
copyTo("src", "assets/game");
copyTo("src", "src");
copy("data", (src) => !src.endsWith("city_layout.old.json"));
copy("assets");

const sourceHtml = fs.readFileSync(path.join(outDir, "index.html"), "utf8");
const css = fs.readFileSync(path.join(outDir, "style.css"), "utf8");
const babylon = fs.readFileSync(path.join(outDir, "assets/vendor/babylon.js"), "utf8");
const bundled = await esbuild({
  entryPoints: [path.join(root, "src/main.js")],
  bundle: true, write: false, format: "iife", platform: "browser",
  target: ["es2020"], minify: true, legalComments: "none", charset: "utf8",
});
const bundle = bundled.outputFiles[0].text;

fs.writeFileSync(path.join(outDir, "index-network.html"), networkIndex(sourceHtml), "utf8");
fs.writeFileSync(path.join(outDir, "index.html"), standaloneIndex(sourceHtml, css, babylon, bundle), "utf8");

fs.writeFileSync(path.join(outDir, "HOW_TO_RUN.txt"), `Депутат: 7 дней до выборов
Версия: ${version}

1. Установите Node.js (если ещё нет): https://nodejs.org/
2. Запустите start.cmd — он поднимет локальный сервер и откроет браузер.
   Либо выполните вручную в этой папке:
      node serve.js 8137
   и откройте http://localhost:8137
3. Чтобы остановить игру, закройте окно сервера "Deputy server".

index.html — автономная версия: весь код, данные и картинки внутри одного файла.
Она работает в iframe и на хостингах, которые запрещают /src/ или /data/.
Для автономной версии на сайт достаточно загрузить один index.html.
index-network.html — обычная версия с отдельными файлами (для отладки).

Загрузка на сайт:
Копируйте ВСЮ папку целиком. Если сайт в iframe, укажите ему
/versions/99/index.html (или просто /versions/99/).
`, "utf8");

fs.writeFileSync(path.join(outDir, "start.cmd"), `@echo off
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js не найден. Установите его с https://nodejs.org/
  pause
  exit /b 1
)
start "Deputy server" /min node serve.js 8137
timeout /t 2 /nobreak >nul
start "" http://localhost:8137
echo Сервер запущен: http://localhost:8137
echo Чтобы остановить игру, закройте окно "Deputy server".
timeout /t 3 /nobreak >nul
`, "utf8");

fs.writeFileSync(path.join(outDir, "start.sh"), `#!/usr/bin/env sh
cd "$(dirname "$0")" || exit 1
node serve.js 8137
`, "utf8");

fs.writeFileSync(path.join(outDir, "BUILD_INFO.json"), JSON.stringify({
  name,
  version,
  builtAt: new Date().toISOString(),
  commit: gitHash(),
  entry: "index.html",
  standalone: true,
  bundleBytes: bundle.length,
  networkFallback: "index-network.html",
  start: "node serve.js 8137",
}, null, 2) + "\n", "utf8");

validate();
zip();

const folderBytes = (function walk(dir) {
  let sum = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    sum += e.isDirectory() ? walk(p) : fs.statSync(p).size;
  }
  return sum;
})(outDir);
const zipBytes = fs.statSync(zipPath).size;

console.log("✅ Сборка готова");
console.log(`   папка:  ${outDir} (${sizeText(folderBytes)})`);
console.log(`   архив:  ${zipPath} (${sizeText(zipBytes)})`);
console.log(`   версия: ${version}${gitHash() ? ` @ ${gitHash()}` : ""}`);
console.log(`   standalone index.html: ${sizeText(fs.statSync(path.join(outDir, "index.html")).size)}`);
