// Смоук-тест игровой логики — порт tests/smoke_test.gd.
// Запуск: node tests/smoke.js (или npm test). Проверяет ядро game_state.js.

import { GameState } from "../src/game_state.js";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const DATA_FILES = ["locations", "topics", "infos", "npcs", "dialogues", "promises", "travel", "events", "newspaper", "strategies", "dilemmas", "activities"];
const D = {};
for (const f of DATA_FILES) D[f] = JSON.parse(readFileSync(join(here, "../data", `${f}.json`), "utf8"));

const results = [];
const check = (name, cond) => results.push((cond ? "PASS " : "FAIL ") + name);

const gs = new GameState(D);
gs.resetRun();

// --- база (ядро) ---
check("старт день=1", gs.day === 1);
check("старт деньги=3500", gs.money === 3500);
check("повестка 5 тем", gs.agenda.size === 5);
check("механики закрыты", !gs.isUnlocked("notebook") && !gs.isUnlocked("printing"));
check("цель 1: найти офис", String(gs.currentObjective().title ?? "") === "Найди свой офис");
gs.enterMap("office");
check("офис посещён", gs.visited.includes("office"));
check("цель 2: поговорить", String(gs.currentObjective().title ?? "") === "Поговори с Милой в офисе");

// --- диалог с Милой ---
const dass = gs.dialogueById("dlg_assistant");
gs.applyDialogue("assistant", dass, dass.options[0]);
check("разговор открыл talking", gs.isUnlocked("talking"));
check("инфа от Милы подтверждена (1.0)", String(gs.infoState.assistant_brief ?? "") === "confirmed");

// --- слухи: баба Валя -> врач ---
const dpat = gs.dialogueById("dlg_patient");
gs.applyDialogue("patient_granny", dpat, dpat.options[0]);
check("слух записан", String(gs.infoState.hospital_queues ?? "") === "rumor");
check("блокнот открыт (2 инфо)", gs.isUnlocked("notebook"));
const ddoc = gs.dialogueById("dlg_doctor");
gs.applyDialogue("doctor_elena", ddoc, ddoc.options[0]);
check("второй источник подтвердил", String(gs.infoState.hospital_queues ?? "") === "confirmed");
check("журнал-блокнот группирует", gs.journalNotebook().includes("БЛОКНОТ"));

// --- rel-гейт: журналист закрыт, потом открыт ---
const dj = gs.dialogueById("dlg_journalist");
check("гейт Иры держит", gs.relGate(dj.options[0], "journalist") !== "");
gs.applyDialogue("journalist", dj, dj.options[1]);
gs.applyDialogue("journalist", dj, dj.options[1]);
check("гейт Иры открыт при rel>=2", gs.relGate(dj.options[0], "journalist") === "");

// --- увидел опции, но ушёл: телефон уже знает ---
const peek = gs.dialogueById("dlg_anna");
const notes = gs.noteDialogueShown(peek);
check("увиденное открыто без выбора", gs.unlockedPromises.includes("p_school_teachers"));
check("без выбора обещаний нет", gs.activePromises().length === 0);
check("заметка об узнанном", notes.length > 0);
// --- Анна: обещание прямо из диалога ---
const dlg = gs.dialogueById("dlg_anna");
let opt = {};
for (const o of dlg.options ?? []) {
  if (String(o.creates_promise ?? "") === "p_school_teachers") opt = o;
}
check("опция-создатель найдена", !!opt.creates_promise);
gs.applyDialogue("teacher_anna", dlg, opt);
check("обещание создано диалогом", gs.activePromises().length === 1);
check("механика обещаний открыта", gs.isUnlocked("promises"));
check("принтер открылся после обещания", gs.isUnlocked("printing"));
check("причина блокировки — Кольцов", gs.promiseBlockReason(gs.activePromises()[0]).includes("Кольцов"));
const dup = gs.makePromise("p_school_teachers");
check("дубликат запрещён", dup.includes("уже активно"));
const ff = gs.fulfillPromise(gs.activePromises()[0].uid);
check("без Кольцова отказ", ff.includes("Кольцова"));

// --- напоминание NPC ---
gs.day = 3;
const rem = gs.reminderFor("teacher_anna");
check("Анна напоминает про учителей", String(rem.template ?? "") === "p_school_teachers");
gs.day = 1;

// --- посты NPC ---
gs.minutes = 10 * 60;
gs.day = 1;
check("Анна в школе утром", String(gs.npcWhere("teacher_anna").loc ?? "") === "school");
gs.minutes = Math.floor(16.5 * 60);
check("Анны нет в 16:30 (перерыв)", Object.keys(gs.npcWhere("teacher_anna")).length === 0);
gs.minutes = 18 * 60;
check("Анна вечером в районе", String(gs.npcWhere("teacher_anna").loc ?? "") === "district");
gs.day = 4;
gs.minutes = 14 * 60;
check("Ира у школы днём 4+", String(gs.npcWhere("journalist").loc ?? "") === "city");
gs.day = 1;
gs.minutes = 8 * 60;

// --- газета подтверждает слухи ---
gs.day = 2;
check("газета дня 2", String(gs.todayPaper().topic ?? "") === "hospital");
const pt = gs.pickupPaper();
check("подбор газеты", pt.includes("Очереди") || pt.length > 20);
gs.day = 1;

// --- газета помнит вчерашние дела ---
const gnp = new GameState(D);
gnp.resetRun();
gnp.day = 3;
gnp.promises = [{ title: "Освещение", status: "completed", completed_day: 2 }];
const np = gnp.todayPaper();
check("газета помнит вчерашнее", String(np.body ?? "").includes("Вчера депутат закрыл"));
check("газета называет обещание", String(np.body ?? "").includes("Освещение"));

// --- листовки с районным бонусом ---
gs.currentLocation = "office";
gs.minutes = 8 * 60;
gs.money = 3500;
gs.printLeaflets();
check("печать открыла агитацию", gs.isUnlocked("campaigning"));
gs.makePromise("p_roads_light");
gs.currentLocation = "city"; // дом дорог — улицы города
const leafPreview = gs.leafletPreview("hand");
const leafTarget = leafPreview.targets.find((t) => t.template === "p_roads_light");
check("листовки показывают тему и район", !!leafTarget && leafTarget.topic === "roads" && leafTarget.home);
check("прогноз памяти листовок", leafTarget?.memory === 50 && leafTarget?.memoryAfter === 53.5);
check("прогноз заметности листовок", leafTarget?.visibility === 20 && leafTarget?.visibilityAfter === 24.5);
gs.distribute("hand");
check("итог раздачи сохранён для UI", gs.lastDistribution?.targets?.find((t) => t.template === "p_roads_light")?.memoryAfter === 53.5);
check("листовки уходят партией 10", gs.leaflets === 90 && gs.distributedTotal === 10);
let mem = 50;
for (const p of gs.promises) {
  if (p.template === "p_roads_light") mem = p.memory ?? 50;
}
check("домашний бонус памяти", mem >= 53);
let uidLight = "";
for (const p of gs.activePromises()) {
  if (p.template === "p_roads_light") uidLight = p.uid;
}
const moneyBefore = gs.money;
check("выполнение освещения", gs.fulfillPromise(uidLight).startsWith("✅"));
check("деньги списаны 400", gs.money === moneyBefore - 400);
check("выполненное обещание повторно не дают", gs.makePromise("p_roads_light").includes("уже выполнено"));
check("диалог не создаёт дубль выполненного", gs.makePromiseSilent("p_roads_light").includes("уже выполнено"));
const dupesBefore = gs.promises.length;
gs.promises.push({ ...gs.promises.find((p) => p.template === "p_roads_light"), uid: "pr_dup" });
check("дубль выполненного вычищается", gs.dedupeCompletedPromises() === 1 && gs.promises.length === dupesBefore);

// --- предсказание ---
gs.day = 1;
check("школа предсказана (подтверждено до дня 4)", gs.predictedTopics().includes("school"));

// --- сейв/лоад нового состояния ---
check("сейв ок", gs.saveGame().includes("Сохранено"));
gs.infoState = {};
gs.loadGame();
check("лоад вернул слухи", String(gs.infoState.hospital_queues ?? "") === "confirmed");
check("лоад вернул открытия", gs.isUnlocked("campaigning"));
gs.unlocked.printing = false;
gs.saveGame();
gs.loadGame();
check("старый сейв включает принтер", gs.isUnlocked("printing"));

// --- стратегии из информации ---
const gp = new GameState(D);
gp.resetRun();
const planNotes = gp.gainInfo("hospital_meds", "doctor_elena");
check("инфа сразу предлагает план", planNotes.some((n) => n.includes("Новая стратегия")));
check("план не навязан автоматически", String(gp.strategy) === "");
check("игра просит выбрать план", gp.needsPlanChoice());
const planSel = gp.selectStrategy("quick");
check("план выбран вручную", String(gp.strategy) === "quick" && planSel.includes("План выбран"));
check("HUD ведёт по плану", String(gp.currentObjective().id ?? "").startsWith("plan:quick"));
check("первый шаг плана — лекарства", String(gp.currentObjective().title ?? "").includes("Лекарства"));
gp.saveGame();
gp.strategy = "";
gp.loadGame();
check("план сохраняется", String(gp.strategy) === "quick");

// --- после Милы: быстрый план и подсказка о дороге ---
const gm = new GameState(D);
gm.resetRun();
gm.enterMap("office");
const dMila = gm.dialogueById("dlg_assistant");
gm.applyDialogue("assistant", dMila, dMila.options[0]);
check("после Милы доступен быстрый план", gm.availableStrategies().some((p) => p.id === "quick"));
check("после Милы цель — выбрать план", String(gm.currentObjective().title).includes("Выбери план"));
gm.selectStrategy("quick");
const gmStep = gm.strategyNextStep(gm.selectedStrategy());
check("план ведёт к лекарствам", String(gmStep.promise ?? "") === "p_hospital_meds");
check("подсказка плана зовёт в карту", gm.strategyHudHint(gmStep).includes("Карта"));
check("дорога в школу 20 мин/20€", JSON.stringify(gm.travelCost("office", "school")) === "[20,20]");
check("дорога на улицы из офиса 10/10", JSON.stringify(gm.travelCost("office", "city")) === "[10,10]");

// --- поздние шаги плана и шестичасовой день ---
const glate = new GameState(D);
glate.resetRun();
glate.enterMap("office");
glate.gainInfo("assistant_brief", "assistant");
glate.selectStrategy("quick");
glate.day = 4;
glate.minutes = 8 * 60;
glate.currentLocation = "city_hall";
glate.doActivity("a_roundtable");
check("шаг плана «Круглый стол» засчитан", glate.strategySteps(glate.selectedStrategy()).find((s) => s.id === "roundtable")?.done === true);
glate.day = 5;
glate.minutes = 8 * 60;
const gstep5 = glate.strategyNextStep(glate.selectedStrategy());
check("в день 5 план не уходит в пропущенный день 4", !!gstep5 && (Number(gstep5.day?.[0] ?? 1) <= 5 && Number(gstep5.day?.[1] ?? 9) >= 5));
const gend = new GameState(D);
gend.resetRun();
gend.minutes = 14 * 60 - 1;
gend.advanceTime(1);
check("рабочий день заканчивается в 14:00", gend.day === 2 && gend.timeStr() === "08:00");

// --- выборы: дешёвый спидран проигрывает ---
const gw = new GameState(D);
gw.resetRun();
gw.makePromiseSilent("p_roads_light");
gw.makePromiseSilent("p_meeting");
for (const p of gw.promises) p.status = "completed";
gw.money = 9999;
gw.day = 7;
gw.minutes = 19 * 60;
gw.endDay();
check("выборы кончились", gw.gameOver);
check("2 дешёвых НЕ дают победу", !gw.election.win);
check("текст без формулы", !gw.electionText().includes("45+"));

// --- выборы: значимая кампания выигрывает ---
const gv = new GameState(D);
gv.resetRun();
gv.flags.kol_support = true;
gv.makePromiseSilent("p_school_teachers");
gv.makePromiseSilent("p_transport_buses");
gv.makePromiseSilent("p_school_repair");
for (const p of gv.promises) {
  p.status = "completed";
  p.memory = 80;
}
gv.day = 7;
gv.minutes = 19 * 60;
gv.endDay();
check("сильная кампания побеждает", !!gv.election.win);
check("темы решены", (gv.election.resolved ?? []).includes("school"));

// --- поддержка без выполненных дел не заменяет обещания ---
const gsup = new GameState(D);
gsup.resetRun();
for (const k of gsup.support.keys()) gsup.support.set(k, 100);
gsup.flags.kol_support = true;
gsup.predictedTopics = () => ["school", "transport", "park", "hospital", "roads"];
gsup.day = 7;
gsup.minutes = 18 * 60;
gsup.endDay();
check("поддержка без дел не даёт победу", gsup.gameOver && !gsup.election.win);

// --- обещание одноразовое: повторный диалог после выполнения ---
const gd = new GameState(D);
gd.resetRun();
gd.money = 9999;
gd.minutes = 8 * 60;
const dmed = gd.dialogueById("dlg_doctor");
const medOpt = (dmed.options ?? []).find((o) => String(o.creates_promise ?? "") === "p_hospital_meds");
gd.applyDialogue("doctor_elena", dmed, medOpt);
gd.fulfillPromise(gd.activePromises()[0].uid);
gd.money = 9999;
gd.minutes = 8 * 60;
gd.applyDialogue("doctor_elena", dmed, medOpt);
check("повторный диалог не дублирует выполненное обещание", gd.promises.filter((p) => p.template === "p_hospital_meds").length === 1);

// --- листовки: партии и лимит на адресата/ящик ---
const gl = new GameState(D);
gl.resetRun();
gl.money = 9999;
gl.printLeaflets();
gl.makePromise("p_roads_light");
gl.currentLocation = "city";
const handMsg = gl.distribute("hand", { npcId: "assistant" });
check("листовки в руки партией 10", handMsg.startsWith("📨") && gl.leaflets === 90 && gl.distributedTotal === 10);
check("повторно тому же человеку нельзя", gl.distribute("hand", { npcId: "assistant" }).includes("уже вручал"));
const massMsg = gl.distribute("mass", { boxId: "box1" });
check("в ящик партией 20", massMsg.startsWith("📦") && gl.leaflets === 70 && gl.distributedTotal === 30);
check("повторно в тот же ящик нельзя", gl.distribute("mass", { boxId: "box1" }).includes("уже кидал"));

// --- вечерний фидбэк: что получилось и что нет ---
const gf = new GameState(D);
gf.resetRun();
gf.money = 9999;
gf.minutes = 8 * 60;
gf.makePromiseSilent("p_roads_light");
const gfPromise = gf.promises.find((p) => p.template === "p_roads_light");
gf.fulfillPromise(gfPromise.uid);
gf.endDay();
check("фидбэк дня сформирован", gf.lastDayFeedback?.day === 1);
check("фидбэк: выполненное обещание в плюсах", (gf.lastDayFeedback?.good ?? []).some((x) => String(x.title).includes("Выполнено")));
check("фидбэк: счётчик выполненных", gf.lastDayFeedback?.stats?.completed === 1);
check("фидбэк: снимок нового дня обновлён", gf.dayStart?.printed === gf.printedTotal);

const gb = new GameState(D);
gb.resetRun();
gb.minutes = 19 * 60;
gb.makePromiseSilent("p_hospital_meds");
gb.promises[0].deadline = 1;
gb.endDay();
check("фидбэк: просрочка в минусах", (gb.lastDayFeedback?.bad ?? []).some((x) => String(x.title).includes("Не успел")));
check("просроченное обещание помечено днём", gb.promises[0].status === "broken" && gb.promises[0].broken_day === 1);

// --- прогноз выборов ---
const gc = new GameState(D);
gc.resetRun();
gc.money = 9999;
gc.minutes = 8 * 60;
const fc0 = gc.campaignForecast();
check("прогноз выборов: прогресс 0..100", fc0.progress >= 0 && fc0.progress <= 100);
gc.makePromiseSilent("p_hospital_meds");
gc.fulfillPromise(gc.promises[0].uid);
const fc1 = gc.campaignForecast();
check("прогноз выборов: выполненное обещание двигает кампанию", fc1.completed === 1 && fc1.progress > fc0.progress);
const beforeJson = JSON.stringify(gc.promises);
gc.campaignForecast();
check("прогноз выборов не меняет обещания", JSON.stringify(gc.promises) === beforeJson);

// --- утренние дилеммы ---
const gdil = new GameState(D);
gdil.resetRun();
gdil.applyDayEvents(3);
check("дилемма дня 3 появилась", gdil.pendingDilemma?.id === "d_parents_school");
const dsupBefore = gdil.support.get("parents");
const dmoneyBefore = gdil.money;
const dmsg = gdil.resolveDilemma("fund");
check("дилемма применяет эффект", gdil.support.get("parents") === dsupBefore + 6 && gdil.money === dmoneyBefore - 300);
check("дилемма запомнена и закрыта", gdil.pendingDilemma === null && gdil.dilemmasSeen.includes("d_parents_school"));
check("дилемма не повторяется", (gdil.applyDayEvents(3), gdil.pendingDilemma === null));
check("дилемма возвращает результат", dmsg.includes("Родители"));
check("у каждой дилеммы есть вариант без денег", (D.dilemmas.dilemmas ?? []).every((d) => (d.options ?? []).some((o) => Number(o.money ?? 0) >= 0)));

// --- поздняя неделя: бесплатный выход из дилеммы и события по дням ---
const gd6 = new GameState(D);
gd6.resetRun();
gd6.day = 6;
gd6.applyDayEvents(6);
const free6 = gd6.pendingDilemma?.options?.find((o) => o.id === "support");
check("день 6: есть вариант без обещания и без денег", !!free6 && !free6.creates_promise && Number(free6.money ?? 0) === 0);

// --- городские дела ---
const ga = new GameState(D);
ga.resetRun();
ga.enterMap("office");
ga.minutes = 9 * 60 + 30;
const officeAct = ga.activityById("a_office_hours");
check("дело доступно в своём месте и часы", ga.activityAvailable(officeAct).ok);
const aSupBefore = ga.support.get("residents");
const aMoneyBefore = ga.money;
const amsg = ga.doActivity("a_office_hours");
check("дело даёт поддержку", ga.support.get("residents") > aSupBefore);
check("дело тратит время", ga.minutes === 9 * 60 + 30 + 60);
check("дело не тратит деньги", ga.money === aMoneyBefore);
check("дело нельзя повторить в тот же день", !ga.activityAvailable(officeAct).ok);
check("сообщение о деле", amsg.includes("Приём граждан"));
check("дело записано в отчёт дня", ga.lastActivity?.id === "a_office_hours");

ga.activityUsedDay = {};
ga.minutes = 7 * 60 + 30;
check("дело закрыто до своего времени", !ga.activityAvailable(officeAct).ok);
ga.minutes = 9 * 60;
check("дело требует нужное место", !ga.activityAvailable(officeAct, "school").ok);
const radio = ga.activityById("a_radio");
ga.money = 0;
check("платное дело без денег недоступно", !ga.activityAvailable(radio, "news").ok);
ga.money = 500;
ga.minutes = 12 * 60 + 30;
check("платное дело с деньгами доступно", ga.activityAvailable(radio, "news").ok);

ga.activityUsedDay = {};
ga.day = 2;
ga.minutes = 9 * 60;
check("на новый день дело снова доступно", ga.activityAvailable(officeAct).ok);
check("все дела имеют место, время и эффект", (D.activities.activities ?? []).every((a) => a.id && a.loc && Number(a.time) > 0 && Object.keys(a.support ?? {}).length > 0));
check("все группы дел существуют", (D.activities.activities ?? []).every((a) => Object.keys(a.support ?? {}).every((g) => ga.support.has(g))));

// --- события поздней недели привязаны к дню ---
const gday = new GameState(D);
gday.resetRun();
gday.minutes = 10 * 60;
gday.day = 4;
check("дебаты закрыты до дня 5", !gday.activityAvailable(gday.activityById("a_debate"), "news").ok);
check("круглый стол доступен в день 4", gday.activityAvailable(gday.activityById("a_roundtable"), "city_hall").ok);
gday.day = 5;
check("дебаты доступны в день 5", gday.activityAvailable(gday.activityById("a_debate"), "news").ok);
gday.day = 6;
check("дебаты закрыты после дня 5", !gday.activityAvailable(gday.activityById("a_debate"), "news").ok);
check("встреча у пустыря доступна в день 6", gday.activityAvailable(gday.activityById("a_park_meeting"), "city").ok);
gday.day = 7;
check("финальный обход доступен в день 7", gday.activityAvailable(gday.activityById("a_final_walk"), "city").ok);

for (const line of results) console.log(line);
const bad = results.filter((l) => l.startsWith("FAIL")).length;
console.log(`ИТОГ: ${results.length - bad}/${results.length} passed`);
if (bad > 0) process.exit(1);
