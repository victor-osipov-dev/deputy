// Бот-симуляция полной недели: проверяет, что пассивная/хаотичная игра
// проигрывает, а готовые планы из телефона можно пройти и победить.
// Запуск: node tests/bot.js (или npm run bot).
import { GameState } from "../src/game_state.js";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const DATA_FILES = ["locations", "topics", "infos", "npcs", "dialogues", "promises", "travel", "events", "newspaper", "strategies", "dilemmas", "activities"];
const D = {};
for (const f of DATA_FILES) D[f] = JSON.parse(readFileSync(join(here, "../data", `${f}.json`), "utf8"));

const results = [];
const check = (name, cond, extra = "") => {
  results.push(`${cond ? "PASS" : "FAIL"} ${name}${extra ? ` — ${extra}` : ""}`);
  return cond;
};

class Bot {
  constructor(name) {
    this.name = name;
    this.g = new GameState(D);
    this.g.resetRun();
    this.log = [];
  }

  note(text) {
    this.log.push(text);
  }

  advance(mins) {
    if (this.g.gameOver || mins <= 0) return;
    this.g.advanceTime(mins);
  }

  sleep() {
    if (this.g.gameOver) return;
    this.g.endDay();
    this.resolveDilemma();
  }

  resolveDilemma() {
    const g = this.g;
    const d = g.pendingDilemma;
    if (!d || g.gameOver) return;
    const opts = (d.options ?? []).filter((o) => g.dilemmaAvailable(o));
    const score = (o) => Object.values(o.support ?? {}).reduce((a, b) => a + Number(b), 0) + Number(o.money ?? 0) / 100;
    const pick = opts.sort((a, b) => score(b) - score(a))[0];
    if (!pick) return;
    const before = new Set(g.promises.map((p) => p.uid));
    g.resolveDilemma(String(pick.id));
    this.note(`dilemma ${d.title}: ${pick.text}`);
    // Решение может создать новое обещание — сразу закрываем его, если успеваем.
    for (const p of g.promises) {
      if (before.has(p.uid) || !(p.status === "promised" || p.status === "progress")) continue;
      if (g.promiseBlockReason(p)) continue;
      g.fulfillPromise(String(p.uid));
      this.note(`fulfill ${p.title}: после дилеммы`);
    }
  }

  travel(loc) {
    if (this.g.gameOver || this.g.currentLocation === loc) return true;
    this.g.travelTo(loc);
    return !this.g.gameOver && this.g.currentLocation === loc;
  }

  ensureNpc(npcId) {
    const n = this.g.npcById(npcId);
    if (!n.id) return false;
    let where = this.g.npcWhere(npcId);
    if (!where.loc) {
      const h = this.g.minutes / 60;
      const from = n.from ?? 8;
      if (h < from) {
        this.advance(from * 60 - this.g.minutes);
        where = this.g.npcWhere(npcId);
      }
    }
    if (!where.loc) return false;
    if (!this.travel(String(where.loc))) return false;
    return !!this.g.npcWhere(npcId).loc;
  }

  talk(npcId, pick) {
    if (!this.ensureNpc(npcId)) return false;
    const n = this.g.npcById(npcId);
    const dlg = this.g.dialogueById(String(n.dialogue ?? ""));
    const opt = (dlg.options ?? []).find((o) => pick(o, dlg));
    if (!opt) return false;
    this.note(`talk ${npcId}: ${opt.text}`);
    this.g.applyDialogue(npcId, dlg, opt);
    return true;
  }

  talkForInfo(npcId, infoId) {
    return this.talk(npcId, (o) => (o.give_info ?? []).map(String).includes(String(infoId)));
  }

  talkForFlag(npcId, flag) {
    return this.talk(npcId, (o) => String(o.set_flag ?? "") === String(flag));
  }

  talkForPromise(npcId, tid) {
    return this.talk(npcId, (o) => String(o.creates_promise ?? "") === String(tid)
      || (o.unlock_promises ?? []).map(String).includes(String(tid)));
  }

  takePromise(tid) {
    const before = this.g.promiseByTemplate(tid);
    if (before) return before;
    const msg = this.g.makePromise(tid);
    this.note(`promise ${tid}: ${msg.split("\n")[0]}`);
    return this.g.promiseByTemplate(tid);
  }

  stepResult(kind, detail = "") {
    return { kind, detail };
  }

  execute(step) {
    const g = this.g;
    if (step.promise) {
      let p = g.promiseByTemplate(step.promise);
      if (!p) {
        const unlocked = g.unlockedPromises.includes(String(step.promise));
        if (!unlocked) {
          if (!this.talkForPromise(String(step.npc), String(step.promise))) return this.stepResult("retry", "npc");
          p = g.promiseByTemplate(step.promise);
        }
        if (!p) p = this.takePromise(String(step.promise));
        if (!p) return this.stepResult("fail", `не удалось взять ${step.promise}`);
      }
      if (p.status === "completed") return this.stepResult("ok");
      if (p.status !== "promised" && p.status !== "progress") return this.stepResult("fail", `статус ${p.status}`);
      if (p.needs_kol && !g.flags.kol_support) return this.stepResult("blocked", "Кольцов");
      const msg = g.fulfillPromise(String(p.uid));
      this.note(`fulfill ${p.title}: ${msg.split("\n")[0]}`);
      if (msg.startsWith("✅")) return this.stepResult("ok");
      if (msg.includes("времени")) return this.stepResult("sleep");
      if (msg.includes("Кольцов")) return this.stepResult("blocked", "Кольцов");
      return this.stepResult("fail", msg);
    }
    if (step.info) {
      if (g.infoCollected.includes(String(step.info))) return this.stepResult("ok");
      if (!this.talkForInfo(String(step.npc), String(step.info))) return this.stepResult("retry", "npc");
      return this.stepResult("ok");
    }
    if (step.flag) {
      if (g.flags[String(step.flag)]) return this.stepResult("ok");
      if (!this.talkForFlag(String(step.npc), String(step.flag))) return this.stepResult("retry", "npc");
      return this.stepResult("ok");
    }
    if (step.activity) {
      const a = g.activityById(String(step.activity));
      if (!a || !a.id) return this.stepResult("fail", `нет дела ${step.activity}`);
      if (g.activityUsedToday(a)) return this.stepResult("ok");
      if (g.currentLocation !== String(a.loc) && !this.travel(String(a.loc))) return this.stepResult("sleep");
      const msg = g.doActivity(String(a.id));
      this.note(`activity: ${a.title}`);
      if (g.activityUsedToday(a)) return this.stepResult("ok");
      if (msg.includes("времени") || msg.includes("Уже поздно")) return this.stepResult("sleep");
      return this.stepResult("fail", msg);
    }
    if (step.printed) {
      if (!this.travel("office")) return this.stepResult("sleep");
      if (!g.isUnlocked("printing")) return this.stepResult("fail", "принтер закрыт");
      if (g.printedTotal >= Number(step.printed)) return this.stepResult("ok");
      const msg = g.printLeaflets();
      this.note(`print: ${msg.split("\n")[0]}`);
      if (msg.includes("Напечатано")) return this.stepResult("ok");
      if (msg.includes("времени")) return this.stepResult("sleep");
      return this.stepResult("fail", msg);
    }
    if (step.distributed) {
      if (g.distributedTotal >= Number(step.distributed)) return this.stepResult("ok");
      if (g.leaflets < 10) {
        if (!this.travel("office")) return this.stepResult("sleep");
        const msg = g.printLeaflets();
        this.note(`print extra: ${msg.split("\n")[0]}`);
        if (msg.includes("времени")) return this.stepResult("sleep");
        if (!msg.includes("Напечатано")) return this.stepResult("fail", msg);
      }
      if (!this.travel("district")) return this.stepResult("sleep");
      const msg = g.distribute("hand");
      this.note(`distribute: ${msg.split("\n")[0]}`);
      if (msg.startsWith("📨")) return this.stepResult("ok");
      if (msg.includes("мин")) return this.stepResult("sleep");
      return this.stepResult("fail", msg);
    }
    return this.stepResult("fail", `неизвестный шаг ${step.id}`);
  }

  runPlan(planId, prelude) {
    for (const act of prelude) {
      let ok = false;
      if (act.info) ok = this.talkForInfo(act.npc, act.info);
      else if (act.flag) ok = this.talkForFlag(act.npc, act.flag);
      else if (act.talk) ok = this.talk(act.npc, act.pick);
      if (!ok) {
        this.note(`prelude failed: ${JSON.stringify(act)}`);
        this.sleep();
      }
      if (this.g.gameOver) break;
    }
    if (!this.g.availableStrategies().some((p) => String(p.id) === String(planId))) {
      return { error: `план ${planId} не открылся`, available: this.g.availableStrategies().map((p) => p.id) };
    }
    this.g.selectStrategy(planId);
    let guard = 0;
    while (!this.g.gameOver && guard < 120) {
      guard += 1;
      const step = this.g.strategyNextStep();
      if (!step) {
        if (this.g.day >= 7) this.g.endDay();
        else this.sleep();
        continue;
      }
      const stepStart = Array.isArray(step.day) ? Number(step.day[0] ?? 1) : 1;
      if (this.g.day < stepStart) {
        if (this.g.day >= 7) { this.g.endDay(); break; }
        this.sleep();
        continue;
      }
      const res = this.execute(step);
      if (res.kind === "ok") continue;
      if (res.kind === "sleep" || res.kind === "retry") {
        this.sleep();
        continue;
      }
      if (res.kind === "blocked") {
        // Страховка: план должен сам вести к Кольцову раньше этого шага.
        const kol = (this.g.strategySteps() ?? []).find((s) => s.flag === "kol_support" && !s.done);
        if (kol && this.talkForFlag(String(kol.npc), String(kol.flag))) continue;
        return { error: `заблокировано на ${step.id}: ${res.detail}`, step: step.id };
      }
      return { error: `шаг ${step.id}: ${res.detail}`, step: step.id };
    }
    while (!this.g.gameOver) this.g.endDay();
    return { win: !!this.g.election?.win, election: this.g.election, log: this.log };
  }
}

function idleRun() {
  const g = new GameState(D);
  g.resetRun();
  let guard = 0;
  while (!g.gameOver && guard < 10) { g.endDay(); guard += 1; }
  return { win: !!g.election?.win, election: g.election, promises: g.promises.length };
}

function allTalkNoAction() {
  const g = new GameState(D);
  g.resetRun();
  const ids = D.promises.templates.slice(0, 8).map((t) => t.id);
  for (const id of ids) g.makePromiseSilent(id);
  let guard = 0;
  while (!g.gameOver && guard < 10) { g.endDay(); guard += 1; }
  return { win: !!g.election?.win, election: g.election, promises: g.promises.length };
}

// 1. Ничего не делать — поражение.
const idle = idleRun();
check("пассивная неделя проигрывает", !idle.win, `обещаний ${idle.promises}, провалено ${idle.election?.broken ?? 0}`);

// 2. Наобещать всё и не выполнить — поражение.
const chaos = allTalkNoAction();
check("8 обещаний без действий проигрывают", !chaos.win, `провалено ${chaos.election?.broken ?? 0}`);

// 2б. Реальная плохая стратегия: обойти всех и набрать обязательств,
// потом ничего не делать.
function greedyObligations() {
  const bot = new Bot("greedy");
  const pairs = [
    ["teacher_anna", "p_school_teachers"],
    ["driver_sergey", "p_transport_buses"],
    ["activist", "p_park"],
    ["principal", "p_school_repair"],
    ["doctor_elena", "p_hospital_meds"],
  ];
  for (const [npc, tid] of pairs) {
    if (!bot.g.unlockedPromises.includes(tid)) bot.talkForPromise(npc, tid);
    if (!bot.g.promiseByTemplate(tid)) bot.takePromise(tid);
    if (bot.g.gameOver) break;
  }
  let guard = 0;
  while (!bot.g.gameOver && guard < 10) { bot.sleep(); guard += 1; }
  return { win: !!bot.g.election?.win, election: bot.g.election, promises: bot.g.promises.length };
}

const greedy = greedyObligations();
check("взять 5 обязательств и бросить — поражение", !greedy.win, `обещаний ${greedy.promises}, провалено ${greedy.election?.broken ?? 0}`);

// 3. «Быстрые дела» — можно пройти и победить.
const quick = new Bot("quick");
const quickRes = quick.runPlan("quick", [
  { npc: "doctor_elena", info: "hospital_meds" },
]);
check("план «Быстрые дела» побеждает", !!quickRes.win, quickRes.error ?? `день ${quick.g.day}, поддержка ${quick.g.election?.avg_support ?? "—"}%`);
if (quickRes.error) console.log("quick log:\n" + quick.log.join("\n"));

// 4. «Школа и автобусы» — сильная кампания с Кольцовым.
const coalition = new Bot("coalition");
const coalitionRes = coalition.runPlan("coalition", [
  { npc: "teacher_anna", info: "school_staff_shortage" },
]);
check("план «Школа и автобусы» побеждает", !!coalitionRes.win, coalitionRes.error ?? `день ${coalition.g.day}, поддержка ${coalition.g.election?.avg_support ?? "—"}%`);
if (coalitionRes.error) console.log("coalition log:\n" + coalition.log.join("\n"));

// 5. «Парк для семей» — семейная повестка.
const park = new Bot("park");
const parkRes = park.runPlan("park", [
  { npc: "activist", info: "park_conflict" },
]);
check("план «Парк для семей» побеждает", !!parkRes.win, parkRes.error ?? `день ${park.g.day}, поддержка ${park.g.election?.avg_support ?? "—"}%`);
if (parkRes.error) console.log("park log:\n" + park.log.join("\n"));

for (const line of results) console.log(line);
if (quickRes.election) console.log(`quick: выполнено ${quickRes.election.completed}, провалено ${quickRes.election.broken}, поддержка ${quickRes.election.avg_support}%, прогнозы ${(quickRes.election.predicted ?? []).length}`);
if (coalitionRes.election) console.log(`coalition: выполнено ${coalitionRes.election.completed}, провалено ${coalitionRes.election.broken}, поддержка ${coalitionRes.election.avg_support}%, прогнозы ${(coalitionRes.election.predicted ?? []).length}`);
if (parkRes.election) console.log(`park: выполнено ${parkRes.election.completed}, провалено ${parkRes.election.broken}, поддержка ${parkRes.election.avg_support}%, прогнозы ${(parkRes.election.predicted ?? []).length}`);

const bad = results.filter((l) => l.startsWith("FAIL")).length;
console.log(`ИТОГ: ${results.length - bad}/${results.length} passed`);
if (bad > 0) process.exit(1);
