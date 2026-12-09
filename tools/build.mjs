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

function copy(rel, filter = null) {
  const from = path.join(root, rel);
  const to = path.join(outDir, rel);
  if (!fs.existsSync(from)) throw new Error(`Нет обязательного файла: ${rel}`);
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
  const srcDir = path.join(outDir, "src");
  for (const f of fs.readdirSync(srcDir)) {
    if (!f.endsWith(".js")) continue;
    execFileSync(process.execPath, ["--check", path.join(srcDir, f)], { stdio: "pipe" });
  }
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
copy("src");
copy("data", (src) => !src.endsWith("city_layout.old.json"));
copy("assets");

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
