// Сборка статической версии игры: dist/deputy-<version>/ + zip-архив.
// Запуск: node tools/build.mjs (или npm run build).
//
// В сборку попадает только то, что нужно для игры: index.html, style.css,
// src/, data/, assets/, serve.js и короткая инструкция. Тесты, tools, отчёты
// плейтеста и старые бэкапы раскладки в архив не входят.

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const version = String(pkg.version ?? "1.0.0");
const name = `deputy-${version}`;
const distDir = path.join(root, "dist");
const outDir = path.join(distDir, name);
const zipPath = path.join(distDir, `${name}.zip`);

const FILES = ["index.html", "style.css", "README.md", "package.json", "serve.js"];
const ENTRY = "assets/game/main.js";
const FALLBACK = "src/main.js";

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
  if (!html.includes(`./${ENTRY}`)) throw new Error("index.html не ссылается на основной модуль сборки");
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

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });
for (const f of FILES) copy(f);
// Основной путь — assets/game (некоторые хостинги/WAF отдают 403 на /src/).
// Копия src остаётся как запасной путь, если хостинг блокирует assets/game.
copyTo("src", "assets/game");
copyTo("src", "src");
copy("data", (src) => !src.endsWith("city_layout.old.json"));
copy("assets");

// Модульная загрузка с запасным путём: если сервер запрещает одну папку,
// игра пробует вторую. Если запрещены обе — показывает понятное сообщение.
const indexPath = path.join(outDir, "index.html");
let html = fs.readFileSync(indexPath, "utf8");
const boot = `<script type="module">
  const showBootError = () => {
    const box = document.createElement("div");
    box.style.cssText = "position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;padding:24px;background:#11151d;color:#fff;font:17px/1.45 system-ui,Segoe UI,sans-serif;text-align:center";
    box.innerHTML = "<div style='max-width:560px'><h1 style='color:#ffd54a;font-size:24px;margin:0 0 12px'>Не удалось загрузить игру</h1><p>Сервер вернул ошибку на файлы игры. Проверьте, что при загрузке на сайт попали папки <b>assets</b>, <b>src</b> и <b>data</b> целиком.</p><p style='color:#b9b9c4'>Если сайт находится в подпапке, откройте его по адресу с завершающим слешем: <b>/versions/99/</b></p></div>";
    document.body.appendChild(box);
  };
  import("./${ENTRY}").catch(() => import("./${FALLBACK}")).catch(showBootError);
</script>`;
html = html.replace(/<script type="module" src="src\/main\.js"><\/script>/, boot);
fs.writeFileSync(indexPath, html, "utf8");

fs.writeFileSync(path.join(outDir, "HOW_TO_RUN.txt"), `Депутат: 7 дней до выборов
Версия: ${version}

1. Установите Node.js (если ещё нет): https://nodejs.org/
2. Запустите start.cmd — он поднимет локальный сервер и откроет браузер.
   Либо выполните вручную в этой папке:
      node serve.js 8137
   и откройте http://localhost:8137
3. Чтобы остановить игру, закройте окно сервера "Deputy server".

Почему не открыть index.html двойным щелчком?
Игра загружает JSON-данные через fetch, а браузеры запрещают это для file://.
Нужен локальный сервер — start.cmd запускает его без интернета.

Загрузка на сайт:
Копируйте ВСЮ папку целиком, сохраняя структуру: assets/, src/, data/,
index.html и style.css. Если сайт лежит в подпапке (например /versions/99/),
открывайте адрес с завершающим слешем: /versions/99/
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
  entry: ENTRY,
  fallback: FALLBACK,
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
