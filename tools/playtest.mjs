// Headless-плейтест: запускает игру с ?bot=1, ждёт отчёт бота и сохраняет
// JSON + скриншоты. Требует запущенный сервер: node serve.js 8137.
//
//   node tools/playtest.mjs --plan=quick --speed=4
//   node tools/playtest.mjs --plan=coalition --style=completionist --speed=2
//
// Результат: reports/<plan>-<style>.json и reports/<plan>-dayN.png.
// Браузер всегда закрывается, профиль удаляется (см. AGENTS.md).

import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const CHROME = process.env.CHROME_PATH ?? "C:/Program Files/Google/Chrome/Application/chrome.exe";
const BASE = process.env.DEPUTY_URL ?? "http://localhost:8137";
const OUT_DIR = "reports";

const args = new Map();
for (const raw of process.argv.slice(2)) {
  const [k, v] = raw.replace(/^--/, "").split("=");
  args.set(k, v ?? "1");
}
const plan = args.get("plan") ?? "quick";
const style = args.get("style") ?? "focused";
const speed = Math.max(1, Math.min(4, Number(args.get("speed") ?? 2) || 2));
const timeoutMin = Math.max(1, Number(args.get("timeout") ?? 12) || 12);
const noShots = args.has("no-shots");
const tag = String(args.get("tag") ?? `${plan}-${style}`).replace(/[^\w.-]+/g, "_");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function ensureServer() {
  return fetch(`${BASE}/index.html`, { cache: "no-store" })
    .then((r) => r.ok)
    .catch(() => false);
}

async function main() {
  if (!(await ensureServer())) {
    console.error(`Сервер не отвечает: ${BASE}\nЗапусти: node serve.js 8137`);
    process.exit(2);
  }
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const udd = fs.mkdtempSync(path.join(os.tmpdir(), "cdp-"));
  const proc = spawn(CHROME, [
    "--headless=new", "--hide-scrollbars", "--mute-audio", "--disable-extensions",
    "--no-first-run", "--no-default-browser-check", "--remote-debugging-port=0",
    `--user-data-dir=${udd}`, "--window-size=1280,720", "about:blank",
  ], { stdio: "ignore" });

  let ws;
  let id = 0;
  const pending = new Map();
  const send = (method, params = {}) => new Promise((res, rej) => {
    const mid = ++id;
    pending.set(mid, { res, rej });
    ws.send(JSON.stringify({ id: mid, method, params }));
  });
  const evalJS = async (expression) => {
    const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text ?? "eval error");
    return r.result?.value;
  };
  const shot = async (name) => {
    if (noShots) return;
    const s = await send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(path.join(OUT_DIR, `${tag}-${name}.png`), Buffer.from(s.data, "base64"));
    console.log(`  📸 ${OUT_DIR}/${tag}-${name}.png`);
  };

  try {
    let port = 0;
    for (let i = 0; i < 120; i += 1) {
      try {
        port = Number(fs.readFileSync(path.join(udd, "DevToolsActivePort"), "utf8").split(/\r?\n/)[0]);
        if (port > 0) break;
      } catch { /* профиль ещё пишется */ }
      await sleep(100);
    }
    if (!port) throw new Error("Chrome не открыл DevToolsActivePort");
    const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    const page = list.find((t) => t.type === "page");
    if (!page) throw new Error("Нет вкладки");
    ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      if (!m.id) {
        if (m.method === "Runtime.exceptionThrown") {
          const d = m.params?.exceptionDetails;
          const text = d?.exception?.description ?? d?.text ?? "exception";
          console.error("  PAGE EXCEPTION:", String(text).split("\n").slice(0, 6).join("\n  "));
        }
        if (m.method === "Log.entryAdded" && m.params?.entry?.level === "error") {
          console.error("  PAGE LOG:", m.params.entry.text);
        }
        return;
      }
      if (!pending.has(m.id)) return;
      const p = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) p.rej(new Error(JSON.stringify(m.error)));
      else p.res(m.result);
    };
    await send("Page.enable");
    await send("Runtime.enable");
    await send("Log.enable");
    await send("Emulation.setDeviceMetricsOverride", {
      width: 1280, height: 720, deviceScaleFactor: 1, mobile: false,
    });

    const url = `${BASE}/?bot=1&plan=${encodeURIComponent(plan)}&style=${encodeURIComponent(style)}&speed=${speed}&maxmin=${timeoutMin}`;
    console.log(`▶ ${url}`);
    await send("Page.navigate", { url });

    const started = Date.now();
    let lastDay = 0;
    let lastStatus = "";
    let shots = 0;
    while (Date.now() - started < timeoutMin * 60000 + 15000) {
      await sleep(1500);
      const state = await evalJS(`(() => ({
        done: !!window.__botDone,
        status: document.getElementById('bot-status')?.textContent ?? '',
        day: window.__bot?.game?.day ?? 0,
        report: window.__botDone ? window.__botReport : null,
        hudError: document.getElementById('hud-obj')?.textContent?.startsWith('⚠') ?? false,
        hudText: document.getElementById('hud-obj')?.textContent ?? '',
        botStatus: window.__bot?.lastStatus ?? '',
      }))()`).catch(() => null);
      if (!state) continue;
      if (state.status && state.status !== lastStatus) {
        lastStatus = state.status;
        console.log(`  ${state.status}`);
      }
      if (state.day && state.day !== lastDay) {
        lastDay = state.day;
        if (shots < 4) { shots += 1; await shot(`day${state.day}`); }
      }
      if (state.hudError) console.log(`  ⚠ HUD: ${state.hudText}`);
      if (state.done) {
        const report = state.report;
        fs.writeFileSync(path.join(OUT_DIR, `${tag}.json`), JSON.stringify(report, null, 2));
        await shot("final");
        printSummary(report, tag);
        return;
      }
    }
    await shot("timeout");
    console.error("⏱ Бот не закончил за отведённое время");
    process.exitCode = 3;
  } finally {
    try { ws?.close(); } catch { /* уже закрыт */ }
    try { execFileSync("taskkill", ["/PID", String(proc.pid), "/T", "/F"], { stdio: "ignore" }); } catch { /* процесс уже умер */ }
    await sleep(500);
    try { fs.rmSync(udd, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* Windows держит файлы */ }
  }
}

function printSummary(report, tag) {
  const r = report.result ?? {};
  const t = report.totals ?? {};
  console.log("\n================ ИТОГ ПЛЕЙТЕСТА ================");
  console.log(`${tag}: ${r.win ? "ПОБЕДА" : "ПОРАЖЕНИЕ"} · выполнено ${r.completed ?? 0}, провалено ${r.broken ?? 0}, поддержка ${r.avgSupport ?? "?"}%`);
  console.log(`день ${r.day ?? "?"}/7 · реальное время ${t.realSeconds ?? "?"} с · действий ${t.actions ?? "?"}`);
  console.log(`дорога: ${t.walkGameMinutes ?? 0} игровых минут, ${t.distance ?? 0} px · диалогов ${t.dialogs ?? 0} · печать ${t.prints ?? 0} · раздача ${t.distributions ?? 0}`);
  if (t.anomaliesByKind && Object.keys(t.anomaliesByKind).length) {
    console.log(`аномалии: ${Object.entries(t.anomaliesByKind).map(([k, v]) => `${k}=${v}`).join(", ")}`);
  }
  for (const d of report.days ?? []) {
    const left = d.minutesLeftAtSleep;
    console.log(`  день ${d.day}: ${d.verdict || "?"} · хорошего ${d.goods ?? 0}, плохого ${d.bads ?? 0}${left != null ? ` · спал за ${left} мин до конца (${d.sleepReason || "?"})` : ""}`);
  }
  if (t.anomaliesByKind?.early_sleep) console.log("⚠ Есть ранний сон: контента на день не хватает или бот не видит смысла действий.");
  if (t.anomaliesByKind?.stuck) console.log("⚠ Есть застревания: проверить навигацию/коллизии.");
  if (t.anomaliesByKind?.nav_fail) console.log("⚠ Есть провалы навигации: проверить точки входа и NPC.");
  if (t.anomaliesByKind?.promise_blocked) console.log("⚠ Обещания блокировались: проверить деньги/время/Кольцова.");
  console.log(`JSON: ${OUT_DIR}/${tag}.json`);
  console.log("===============================================\n");
}

main().catch((e) => {
  console.error("ОШИБКА ПЛЕЙТЕСТА:", e?.message ?? e);
  process.exitCode = 1;
});
