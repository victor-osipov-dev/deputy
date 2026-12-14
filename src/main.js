// Boot: данные → GameState → Babylon (DynamicTexture) → World → UI.

import { GameState } from "./game_state.js";
import { World } from "./world.js";
import { UI } from "./ui.js";
import { Editor } from "./editor.js";
import { Autoplay } from "./autoplay.js";
import { loadAtlas, loadUrban, clearTexCache } from "./tex.js";
import { setupIsolatedSave, applyScene, installSceneUI } from "./test_scenes.js";

const DATA_FILES = ["locations", "topics", "infos", "npcs", "dialogues", "promises", "travel", "events", "newspaper", "strategies", "dilemmas", "activities", "city", "interiors"];

// DEV: ошибки видимы на скриншотах без консоли.
window.addEventListener("error", (e) => {
  document.getElementById("hud-obj").textContent = `⚠ ${e.message} @ ${e.filename?.split("/").pop()}:${e.lineno}`;
});
window.addEventListener("unhandledrejection", (e) => {
  document.getElementById("hud-obj").textContent = `⚠ ${e.reason}`;
});

async function loadData() {
  // Standalone-сборка кладёт данные прямо в HTML: никаких fetch и внешних путей,
  // поэтому игра работает даже в sandbox-iframe и на хостингах с запретом /data/.
  if (globalThis.__DEPUTY_DATA) return globalThis.__DEPUTY_DATA;
  const D = {};
  await Promise.all(DATA_FILES.map(async (f) => {
    const r = await fetch(`data/${f}.json`, { cache: "no-store" });
    D[f] = r.ok ? await r.json() : {};
  }));
  // Раскладки из редактора (если сохраняли)
  try {
    const r = await fetch("data/city_layout.json", { cache: "no-store" });
    if (r.ok) D.city_layout = await r.json();
  } catch {
    // файла ещё нет — не страшно
  }
  try {
    const r = await fetch("data/interiors_layout.json", { cache: "no-store" });
    if (r.ok) D.interiors_layout = await r.json();
  } catch {
    // файла ещё нет — не страшно
  }
  return D;
}

const canvas = document.getElementById("scene");
const engine = new BABYLON.Engine(canvas, true, { preserveDrawingBuffer: true, stencil: false });
const scene = new BABYLON.Scene(engine);
scene.clearColor = new BABYLON.Color4(0.05, 0.07, 0.05, 1);
const camera = new BABYLON.FreeCamera("cam", new BABYLON.Vector3(0, 0, -10), scene);
camera.mode = BABYLON.Camera.ORTHOGRAPHIC_CAMERA;
camera.orthoLeft = -1; camera.orthoRight = 1;
camera.orthoTop = 1; camera.orthoBottom = -1;
camera.setTarget(BABYLON.Vector3.Zero());

const plane = BABYLON.MeshBuilder.CreatePlane("screen", { width: 2, height: 2 }, scene);
const mat = new BABYLON.StandardMaterial("mat", scene);
mat.emissiveTexture = null;
mat.diffuseColor = new BABYLON.Color3(1, 1, 1);
mat.specularColor = new BABYLON.Color3(0, 0, 0);
mat.backFaceCulling = false;
plane.material = mat;

let dynTex = null;
let ctx = null;

function makeDynTex(w, h) {
  dynTex = new BABYLON.DynamicTexture("world", { width: w, height: h }, scene, false);
  mat.emissiveTexture = dynTex;
  ctx = dynTex.getContext();
  clearTexCache();
  return ctx;
}

async function main() {
  const qs = new URLSearchParams(window.location.search);
  const sceneId = qs.get("scene");
  setupIsolatedSave(!!sceneId); // тестовые сцены не трогают обычное сохранение

  const D = await loadData();
  await Promise.all([loadAtlas(), loadUrban()]);
  const game = new GameState(D);
  const world = new World(game, null, canvas);
  const ui = new UI(game, world);
  world.ui = ui;

  function fit() {
    const w = canvas.clientWidth || window.innerWidth;
    const h = canvas.clientHeight || window.innerHeight;
    world.view.w = w; world.view.h = h;
    makeDynTex(w, h);
  }
  fit();
  window.addEventListener("resize", () => engine.resize());

  ui.init();
  world.attachInput();
  // DEV/консоль: доступ к состоянию для отладки и плейтест-бота.
  window.__deputy = { game, world, ui };

  // Изолированные сцены для ручной проверки (?scene=walk|talk|promises|campaign|cycle|election).
  const testScene = sceneId ? applyScene({ game, ui, id: sceneId, qs }) : null;
  if (testScene) installSceneUI({ game, world, ui, scene: testScene });
  // DEV/скриншоты: ?noscene=1 убирает панель ручной сцены.
  if (qs.get("noscene") === "1") document.getElementById("test-scene")?.remove();

  // Виртуальный джойстик (joystick.gd → touch): тяни левый круг — идти.
  const stick = document.getElementById("stick");
  const knob = document.getElementById("stick-knob");
  if (window.matchMedia("(pointer: coarse)").matches) stick.classList.remove("hidden");
  let stickId = null;
  const stickSet = (e) => {
    const r = stick.getBoundingClientRect();
    let dx = (e.clientX - (r.left + r.width / 2)) / (r.width / 2);
    let dy = (e.clientY - (r.top + r.height / 2)) / (r.height / 2);
    const len = Math.hypot(dx, dy);
    if (len > 1) { dx /= len; dy /= len; }
    world.joy.x = dx; world.joy.y = dy;
    knob.style.transform = `translate(calc(-50% + ${dx * 70}px), calc(-50% + ${dy * 70}px))`;
  };
  stick.addEventListener("pointerdown", (e) => {
    stickId = e.pointerId;
    stick.setPointerCapture(e.pointerId);
    stickSet(e);
  });
  stick.addEventListener("pointermove", (e) => {
    if (e.pointerId === stickId) stickSet(e);
  });
  const stickEnd = (e) => {
    if (e.pointerId !== stickId) return;
    stickId = null;
    world.joy.x = 0; world.joy.y = 0;
    knob.style.transform = "translate(-50%, -50%)";
  };
  stick.addEventListener("pointerup", stickEnd);
  stick.addEventListener("pointercancel", stickEnd);

  // DEV/скриншоты: ?map=office&pos=550,600 — сразу в нужную карту.
  // Параметр ?scene имеет приоритет: карту и точку старта задаёт сцена.
  const qmap = testScene?.map ?? qs.get("map");
  const qpos = testScene ? null : qs.get("pos");
  if (qpos) {
    const [px, py] = qpos.split(",").map(Number);
    game.spawnOverride = { map: qmap ?? "city", pos: { x: px, y: py } };
  }
  if (qmap && qmap !== "city") world.buildInterior(qmap);
  else world.buildCity();

  // Редактор карты (после постройки карты): F2 или ?edit=1
  const editor = new Editor(world);
  if (qs.get("edit") === "1") editor.setActive(true);

  // DEV/скриншоты: ?phone=map|notes|promises|summary|paper — сразу открыть телефон.
  const qphone = qs.get("phone");
  if (qphone) {
    const allowed = ["map", "plan", "notes", "promises", "summary", "paper"];
    ui.phoneTab = allowed.includes(qphone) ? qphone : "map";
    if (qs.get("pview") === "available") ui.promisesView = "available";
    if (qs.get("nfilter")) ui.notesFilter = qs.get("nfilter");
    if (qs.get("ntopic")) ui.notesTopic = qs.get("ntopic");
    ui.togglePhone(true);
  }

  // DEV/скриншоты: ?show=night|election — сразу показать итоговый экран.
  const qshow = qs.get("show");
  if (qshow === "night") {
    game.endDay();
    ui.showNight(game.lastNight);
  } else if (qshow === "election") {
    game.endDay();
    ui.showElection();
  }

  // Обычный запуск: короткий стартовый экран вместо мгновенного падения в мир.
  const devLaunch = ["scene", "edit", "map", "pos", "phone", "show", "noscene", "bot"].some((k) => qs.has(k));
  if (!devLaunch) ui.showStart();

  // Плейтест-бот: физически играет в текущий мир и пишет отчёт (см. src/autoplay.js).
  const botOn = qs.has("bot") && qs.get("bot") !== "0";
  if (botOn) {
    const bot = new Autoplay(game, world, ui, { qs });
    window.__bot = bot;
    setTimeout(() => bot.start(), 250);
  }

  // Подсказка при входе (world_base._intro_hints).
  if (!devLaunch && game.seenHint("move")) {
    if (window.matchMedia("(pointer: coarse)").matches) {
      ui.toast("Тяни левый круг — идти. Подходи к людям.");
    } else {
      ui.toast("WASD — идти, E — говорить. Найди свой офис.");
    }
  }

  engine.runRenderLoop(() => {
    const w = canvas.clientWidth || window.innerWidth;
    const h = canvas.clientHeight || window.innerHeight;
    if (!dynTex || dynTex.getSize().width !== w || dynTex.getSize().height !== h) fit();
    const dt = Math.min(engine.getDeltaTime() / 1000, 0.1);
    // Ускорение плейтеста: несколько обычных шагов за кадр. Игровая экономика
    // не меняется — ходьба и время ускоряются вместе.
    const steps = Math.max(1, Math.min(4, Math.round(world.timeScale || 1)));
    for (let i = 0; i < steps; i += 1) world.update(dt);
    world.render(ctx);
    dynTex.update(true);
    scene.render();
  });
}

main();
