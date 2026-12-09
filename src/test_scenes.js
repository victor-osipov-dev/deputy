// Изолированные сцены для ручного тестирования (?scene=...).
// Модуль НЕ меняет игровую логику: состояние готовится через методы GameState,
// переходы — через существующий World.gotoMap, интерфейс — через существующий UI.

const SAVE_KEY = "deputy_save_v1";
const BACKUP_KEY = "deputy_save_v1__scene_backup";
const MARK_KEY = "deputy_scene_mode";

// Обычное сохранение убирается из виду на время теста и возвращается при выходе
// из сцены (переход на / без ?scene). Сохранение, сделанное внутри сцены, при
// выходе отбрасывается — тестовые данные никогда не попадают в основную игру.
export function setupIsolatedSave(sceneMode) {
  try {
    if (sceneMode) {
      if (!localStorage.getItem(MARK_KEY)) {
        localStorage.setItem(MARK_KEY, "1");
        const current = localStorage.getItem(SAVE_KEY);
        if (current === null) localStorage.removeItem(BACKUP_KEY);
        else localStorage.setItem(BACKUP_KEY, current);
        localStorage.removeItem(SAVE_KEY); // в сцене обычное сохранение не видно
      }
    } else if (localStorage.getItem(MARK_KEY)) {
      const backup = localStorage.getItem(BACKUP_KEY);
      if (backup === null) localStorage.removeItem(SAVE_KEY);
      else localStorage.setItem(SAVE_KEY, backup);
      localStorage.removeItem(BACKUP_KEY);
      localStorage.removeItem(MARK_KEY);
    }
  } catch {
    // localStorage недоступен — работаем без изоляции (Node/тесты).
  }
}

// ---------- подготовка состояния (только существующие поля/методы) ----------

function setClock(g, day, minutes) {
  g.day = day;
  g.minutes = minutes;
  for (let d = 2; d <= day; d += 1) g.applyDayEvents(d);
  g.stateChanged();
}

function giveInfo(g, iid, npcId, day) {
  g.gainInfo(iid, npcId);
  if (day !== undefined) g.infoDay[String(iid)] = day;
}

function addPromise(g, tid, patch) {
  g.makePromiseSilent(tid);
  const p = g.promises[g.promises.length - 1];
  if (p && patch) Object.assign(p, patch);
  return p;
}

export const SCENES = {
  walk: {
    title: "1. Движение, двери, автобус",
    goal: "Проверить ходьбу, коллизии, камеру, подсказки E, переходы между картами и автобус.",
    checks: [
      "WASD/стрелки: подойди к двери офиса — появится подсказка E; войди и выйди обратно.",
      "Попробуй пройти сквозь здание или дерево: персонаж должен остановиться у стены.",
      "Дойди до остановки (центр, 1230,920) и нажми E: автобус за 5€ перенесёт в район.",
      "Следи за HUD: время идёт и при ходьбе, и при простое (медленнее).",
    ],
    map: "city",
    pos: { x: 360, y: 860 },
    setup(g) {
      setClock(g, 1, 9 * 60);
      g.visited = ["city"];
      g.stateChanged();
    },
    actions: [
      { label: "🏢 Офис", map: "office", pos: { x: 550, y: 470 } },
      { label: "🏫 Школа", map: "school", pos: { x: 400, y: 470 } },
      { label: "🏛 Мэрия", map: "city_hall", pos: { x: 300, y: 460 } },
      { label: "🚏 К автобусу", map: "city", pos: { x: 1230, y: 940 } },
      { label: "🏠 Район", map: "city", pos: { x: 2100, y: 930 } },
    ],
  },

  talk: {
    title: "2. Диалоги, слухи, блокнот, доверие",
    goal: "Проверить реплики, добычу информации, слухи и подтверждения, порог доверия.",
    checks: [
      "E рядом с Анной → «Почему так случилось?»: появится информация, −20 минут, +3 доверия.",
      "У директора первая реплика 🔒 (нужно 2 доверия): сначала два других ответа, затем повтори.",
      "📱 → Блокнот: assistant_brief — подтверждённый факт (❗), hospital_queues — слух (?).",
      "Телепорт в медпункт → Елена → «Насколько всё серьёзно?»: слух про лекарства должен подтвердиться.",
      "У Кольцова/Иры проверь реплику с порогом доверия до и после разговоров.",
    ],
    map: "school",
    pos: { x: 400, y: 470 },
    setup(g) {
      setClock(g, 2, 10 * 60);
      giveInfo(g, "assistant_brief", "assistant");      // надёжность 1.0 → факт
      giveInfo(g, "hospital_queues", "patient_granny"); // надёжность 0.7 → слух
      g.rel.set("principal", 0);
      g.visited = ["office", "school"];
      g.stateChanged();
    },
    actions: [
      { label: "🏫 Директор", map: "school", pos: { x: 850, y: 420 } },
      { label: "🏥 Медпункт", map: "hospital", pos: { x: 350, y: 460 } },
      { label: "🏢 Мила", map: "office", pos: { x: 550, y: 470 } },
      { label: "📰 Ира", map: "news", pos: { x: 500, y: 460 } },
      { label: "🏛 Кольцов", map: "city_hall", pos: { x: 800, y: 510 } },
      { label: "🏠 Зоя", map: "city", pos: { x: 2100, y: 1060 } },
      { label: "📓 Блокнот", phone: "notes" },
    ],
  },

  promises: {
    title: "3. Обещания: цена, дедлайны, Кольцов",
    goal: "Проверить экран обещаний, выполнение, блокировку ⚠, сделку с Кольцовым и просрочки.",
    checks: [
      "📱 → Обещания: 4 активных; «Нанять 5 учителей» помечено ⚠ нужен Кольцов.",
      "Нажми «Выполнить» у учителей: должно отказать без поддержки Кольцова.",
      "Телепорт в мэрию → Кольцов → «Согласен. Жми руку»: появится флаг kol_support.",
      "Вернись и выполни обещание: −1200€, −90 мин, поддержка родителей/учителей выросла.",
      "Сходи спать (подтверди «Лечь спать»): «Лекарства для пункта» (дедлайн 5) станет нарушенным, поддержка упадёт.",
      "После перехода в день 6 «Ремонт главной улицы» подорожает на 300€.",
    ],
    map: "office",
    pos: { x: 550, y: 480 },
    setup(g) {
      setClock(g, 5, 11 * 60);
      g.money = 6000;
      g.noteDialogueShown(g.dialogueById("dlg_kol")); // открывает обещания и шаблоны
      g.unlockMechanic("budget");
      addPromise(g, "p_school_repair", { memory: 65, visibility: 55 });
      addPromise(g, "p_school_teachers", { memory: 40, visibility: 70 });
      addPromise(g, "p_hospital_meds", { memory: 20, visibility: 80 });
      addPromise(g, "p_roads", { status: "progress", memory: 40 });
      g.support.set("parents", 55);
      g.support.set("teachers", 40);
      g.support.set("drivers", 35);
      g.visited = ["office", "city", "city_hall"];
      g.stateChanged();
    },
    actions: [
      { label: "📝 Обещания", phone: "promises" },
      { label: "🏛 К мэрии", map: "city_hall", pos: { x: 800, y: 510 } },
      { label: "🛏 Офис/сон", map: "office", pos: { x: 250, y: 470 } },
      { label: "🏫 Школа", map: "school", pos: { x: 400, y: 470 } },
    ],
  },

  campaign: {
    title: "4. Печать и агитация",
    goal: "Проверить принтер, расход листовок, раздачу лично/массово и рост запоминаемости.",
    checks: [
      "E у принтера: откроется экран «Листовки напечатаны» — темы, оба способа раздачи и прогноз эффекта.",
      "Вручение лично — 10 листовок одному человеку, раз в день. Массово — 20 листовок в один ящик, раз в день.",
      "Поговори с Милой → «Вручить листовку лично»: подтверждение, затем итог и отметка, что Миле сегодня уже вручал.",
      "Телепорт в район, E у почтового ящика: подтверждение массового разброса. В тот же ящик второй раз за день нельзя.",
      "Пройди по нескольким ящикам: 6 адресов по 20 листовок закрывают все 100.",
      "Сравни память/заметность в панели сцены до и после: «своя территория» даёт больше.",
      "Попробуй раздать, когда листовок меньше 10: должно отказать.",
    ],
    map: "office",
    pos: { x: 810, y: 290 },
    setup(g) {
      setClock(g, 3, 10 * 60);
      g.money = 3000;
      g.unlockMechanic("printing");
      g.unlockMechanic("promises");
      addPromise(g, "p_transport_buses", { memory: 50, visibility: 20 }); // у темы transport дом — район
      g.visited = ["office", "city", "district"];
      g.stateChanged();
    },
    actions: [
      { label: "🖨 К принтеру", map: "office", pos: { x: 810, y: 290 } },
      { label: "🧑‍💼 К Миле", map: "office", pos: { x: 550, y: 470 } },
      { label: "📮 В район", map: "city", pos: { x: 1740, y: 1715 } },
      { label: "📝 Обещания", phone: "promises" },
    ],
  },

  cycle: {
    title: "5. Сутки: газета, ночь, повестка",
    goal: "Проверить газету, экран ночи, события утра, рост повестки и просрочку обещаний.",
    checks: [
      "E у газеты: откроется выпуск дня 3, 📱 → Газета станет доступна.",
      "📓 Блокнот: сводка тем до сна (школа 45, транспорт 25).",
      "E у кровати (18:30): подтверждение «Лечь спать?», затем ночной экран с фидбэком дня и списком событий дня 4.",
      "«Проснуться в офисе»: день 4, 08:00; повестка школы +20, транспорта +15.",
      "Обещание с дедлайном 3 стало нарушенным, поддержка водителей/окраины упала.",
      "Телепорт в школу → E у стенда: теперь видна стадия повестки.",
    ],
    map: "office",
    pos: { x: 250, y: 470 },
    setup(g) {
      setClock(g, 3, 18 * 60 + 30);
      g.money = 1800;
      g.unlockMechanic("newspaper");
      g.unlockMechanic("promises");
      g.paperSeen = false;
      g.paperRead = {};
      giveInfo(g, "transport_buses", "driver_sergey", 3);
      addPromise(g, "p_transport_buses", { deadline: 3, memory: 60, visibility: 70 });
      g.visited = ["office", "city", "school"];
      g.stateChanged();
    },
    actions: [
      { label: "📰 Газета", phone: "paper" },
      { label: "🛏 Кровать", map: "office", pos: { x: 250, y: 470 } },
      { label: "🏫 Школа/стенд", map: "school", pos: { x: 550, y: 250 } },
      { label: "📓 Блокнот", phone: "notes" },
    ],
  },

  plan: {
    title: "6. План и подсказки",
    goal: "Проверить вкладку План: выбор стратегии, маршрут по дням, кнопки «Взять обещание» и «Выполнить».",
    checks: [
      "📱 → План: доступны 3 стратегии, но задач пока нет — сначала выбери план.",
      "Нажми «Быстрые дела»: появятся задачи, цель сверху и маршрут по дням.",
      "Шаг «Лекарства» уже активен: нажми «✅ Выполнить» (700€, 45 мин) и проверь, что он стал ✓.",
      "На шаге «Освещение перехода» нажми «Дать обещание»: ты далеко от Зои — откроется карта с подсветкой района.",
      "Смени карточку на «Школа и автобусы»: задачи, цель сверху и маршрут переключатся.",
    ],
    map: "office",
    pos: { x: 550, y: 480 },
    setup(g) {
      setClock(g, 2, 10 * 60);
      g.money = 3500;
      giveInfo(g, "hospital_meds", "doctor_elena", 1);
      giveInfo(g, "roads_dark", "activist", 1);
      giveInfo(g, "school_staff_shortage", "teacher_anna", 1);
      giveInfo(g, "transport_buses", "driver_sergey", 1);
      giveInfo(g, "park_conflict", "activist", 1);
      g.noteDialogueShown(g.dialogueById("dlg_doctor"));
      g.noteDialogueShown(g.dialogueById("dlg_residents"));
      g.noteDialogueShown(g.dialogueById("dlg_journalist"));
      g.noteDialogueShown(g.dialogueById("dlg_anna"));
      g.noteDialogueShown(g.dialogueById("dlg_principal"));
      g.noteDialogueShown(g.dialogueById("dlg_driver"));
      g.noteDialogueShown(g.dialogueById("dlg_kol"));
      addPromise(g, "p_hospital_meds", { memory: 50, visibility: 20 });
      g.visited = ["office", "hospital", "district", "city", "school"];
      g.stateChanged();
    },
    actions: [
      { label: "🧭 План", phone: "plan" },
      { label: "📝 Обещания", phone: "promises" },
      { label: "🏥 Медпункт", map: "hospital", pos: { x: 350, y: 460 } },
      { label: "🏠 Район", map: "city", pos: { x: 2100, y: 1060 } },
    ],
  },

  election: {
    title: "7. Выборы: победа / поражение",
    goal: "Проверить финальный экран и учёт выполненных/нарушенных обещаний, прогнозов и поддержки.",
    checks: [
      "E у кровати (день 7, 19:30): экран выборов с итогами и текстом победы.",
      "Проверь список решённых/упущенных проблем и фразу про предсказанную повестку.",
      "«Начать заново» → чистый день 1 в городе.",
      "Для поражения открой ?scene=election&variant=lose и нажми R: 2 дешёвых сделаны, 3 провалено.",
    ],
    map: "office",
    pos: { x: 250, y: 470 },
    setup(g, qs) {
      const win = qs.get("variant") !== "lose";
      setClock(g, 7, 19 * 60 + 30);
      g.unlockMechanic("promises");
      if (win) {
        g.flags.kol_support = true;
        addPromise(g, "p_school_teachers", { status: "completed", memory: 100, visibility: 80 });
        addPromise(g, "p_transport_buses", { status: "completed", memory: 90, visibility: 70 });
        addPromise(g, "p_park", { status: "completed", memory: 85, visibility: 60 });
        giveInfo(g, "council_meeting", "official", 2);       // факт, school
        giveInfo(g, "transport_buses", "driver_sergey", 2);   // слух → подтверждён ниже
        g.confirmInfos(["transport_buses"]);
        for (const k of g.support.keys()) g.support.set(k, 70);
      } else {
        addPromise(g, "p_meeting", { status: "completed", memory: 50, visibility: 20 });
        addPromise(g, "p_roads_light", { status: "completed", memory: 20, visibility: 15 });
        addPromise(g, "p_school_repair", { status: "broken", memory: 10, visibility: 80 });
        addPromise(g, "p_hospital_meds", { status: "broken", memory: 10, visibility: 60 });
        addPromise(g, "p_park", { status: "broken", memory: 10, visibility: 70 });
        for (const k of g.support.keys()) g.support.set(k, 20);
      }
      g.visited = ["office", "city", "school", "district", "city_hall"];
      g.stateChanged();
    },
    actions: [
      { label: "🛏 Кровать (итоги)", map: "office", pos: { x: 250, y: 470 } },
      { label: "📝 Обещания", phone: "promises" },
    ],
  },
};

export function applyScene({ game, ui, id, qs }) {
  const key = SCENES[id] ? id : "walk";
  if (key !== id) ui.toast(`Неизвестная сцена «${id}» — открыта «walk».`);
  const scene = SCENES[key];
  scene.setup(game, qs);
  // Тестовые сцены должны соблюдать те же правила открытий, что и обычная игра.
  if (game.promises.length > 0 || game.printedTotal > 0 || game.leaflets > 0) game.unlockMechanic("printing");
  if (game.day >= 4) game.unlockMechanic("agenda_view");
  if (game.day >= 5) game.unlockMechanic("budget");
  game.spawnOverride = { map: scene.map, pos: { ...scene.pos } };
  return { ...scene, id: key };
}

// ---------- панель управления сценой (только тестовая обвязка) ----------

function snapshot(game, world, scene) {
  const g = game;
  const lines = [
    `${scene.title} | ${world.mapId}`,
    `${g.dayName()} ${g.timeStr()} • €${g.money} • 📄${g.leaflets}`,
    `цель: ${g.currentObjective().title}`,
  ];
  const mechs = Object.keys(g.unlocked).filter((k) => g.unlocked[k]);
  lines.push(`открыто: ${mechs.join(" ") || "—"}`);
  lines.push(`план: ${g.selectedStrategy().title ?? "—"} · шаг: ${g.strategyNextStep()?.title ?? "—"}`);
  lines.push(`флаги: ${Object.keys(g.flags).join(" ") || "—"}`);
  for (const p of g.activePromises().slice(0, 6)) {
    lines.push(`• ${p.title}: ${p.status}, до ${p.deadline}, память ${p.memory ?? 50}, изв. ${p.visibility ?? 20}, ${p.cost}€`);
  }
  lines.push(`поддержка: ${[...g.support].map(([k, v]) => `${k} ${v}`).join(" | ")}`);
  lines.push(`инфо ${g.infoCollected.length}: ${g.infoCollected.join(" ") || "—"}`);
  lines.push(`слухи: ${g.infoCollected.filter((i) => g.infoState[i] === "rumor").join(" ") || "—"}`);
  return lines.join("\n");
}

export function installSceneUI({ game, world, ui, scene }) {
  if (!document.getElementById("test-scene-style")) {
    const css = document.createElement("style");
    css.id = "test-scene-style";
    css.textContent = `
      #test-scene { position:fixed; left:8px; bottom:8px; z-index:35; width:420px; max-height:72vh;
        overflow:auto; background:rgba(8,14,10,.9); color:#e8ffe0; border:1px solid #6c9;
        border-radius:6px; padding:8px 10px; font:16px/1.45 Consolas,monospace;
        box-shadow:0 2px 12px rgba(0,0,0,.6); }
      #test-scene b { color:#ffe08a; }
      #test-scene .ts-row { display:flex; gap:5px; flex-wrap:wrap; margin:6px 0; }
      #test-scene button { font:16px Consolas,monospace; padding:3px 6px; cursor:pointer;
        background:#253a2c; color:#e8ffe0; border:1px solid #6c9; border-radius:3px; }
      #test-scene button:hover { background:#36563f; }
      #test-scene a { color:#9cf; }
      #test-scene details { margin:5px 0; }
      #test-scene ol { margin:4px 0 4px 16px; padding:0; }
      #test-scene pre { white-space:pre-wrap; margin:5px 0 0; padding:5px;
        background:rgba(0,0,0,.45); border:1px solid #375; font:16px/1.35 Consolas,monospace; }
    `;
    document.head.appendChild(css);
  }

  const box = document.createElement("div");
  box.id = "test-scene";
  const head = document.createElement("div");
  head.innerHTML = `<b>${scene.title}</b> <span style="color:#9cf">[${scene.id}]</span>`;
  box.appendChild(head);

  const row = document.createElement("div");
  row.className = "ts-row";
  const again = document.createElement("button");
  again.textContent = "↻ Заново (R)";
  again.addEventListener("click", () => window.location.reload());
  row.appendChild(again);
  const exit = document.createElement("a");
  exit.href = "./";
  exit.textContent = "◀ В игру";
  exit.title = "Вернуть обычное сохранение";
  row.appendChild(exit);
  box.appendChild(row);

  const details = document.createElement("details");
  const summary = document.createElement("summary");
  summary.textContent = "Что проверить вручную";
  details.appendChild(summary);
  const list = document.createElement("ol");
  for (const text of scene.checks ?? []) {
    const li = document.createElement("li");
    li.textContent = text;
    list.appendChild(li);
  }
  details.appendChild(list);
  box.appendChild(details);

  const actionsRow = document.createElement("div");
  actionsRow.className = "ts-row";
  for (const a of scene.actions ?? []) {
    const b = document.createElement("button");
    b.textContent = a.label;
    b.addEventListener("click", () => {
      if (a.phone) {
        ui.phoneTab = a.phone;
        ui.drawPhone();
        ui.modals.phone.dim.style.display = "";
      } else if (a.map) {
        world.gotoMap(a.map, a.pos ?? { x: 550, y: 600 });
      }
    });
    actionsRow.appendChild(b);
  }
  box.appendChild(actionsRow);

  const pre = document.createElement("pre");
  box.appendChild(pre);
  document.body.appendChild(box);
  const refresh = () => { pre.textContent = snapshot(game, world, scene); };
  refresh();
  setInterval(refresh, 300);

  window.addEventListener("keydown", (e) => {
    if (e.code === "KeyR" && !e.ctrlKey && !e.altKey && !e.metaKey) window.location.reload();
  });
}
