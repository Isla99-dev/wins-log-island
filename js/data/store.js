/*
 * 数据层：所有数据存在浏览器 localStorage。
 *
 * 结构（版本 2）：
 * {
 *   version: 2,
 *   days: {
 *     "2026-11-25": { tasks: [{ id, text, createdAt, doneAt }], chat?: [], endedAt?: 时间戳 }   // doneAt 为 null 表示未完成
 *   },
 *   island: { spent, rain, objs: [{ type, x, z, rot, date }], trees: { 任务id: "x,z" } },   // 金币、商店买的东西、树的位置
 *   farm: { fields: [{ id, x, z, rot, built, crop }], inventory: { 小麦: 数量 }, spent, tutorial },   // 农田、作物、库存
 *   meta: { importedV1, importedIsland3d, lastBackupAt }
 * }
 *
 * 版本号和升级：
 * - 数据里的 version 记着它是哪一版的格式；SCHEMA 是现在这份代码认识的最新一版。
 * - 打开网页时，如果存档比 SCHEMA 旧，就按 MIGRATIONS 里的步骤一版一版升上去。
 * - 升级之前，先把整份旧存档原样另存到 "winslog-island-v1.before-migrate-v<旧版本>"，
 *   这样不管升级出什么问题，原来的数据都还在。
 * - 以后改存档格式：SCHEMA 加 1，在 MIGRATIONS 里加一个“从旧版本升到下一版”的函数，别的不用动。
 * - 存档比 SCHEMA 还新（比如在新版网页里存的、又拿回旧版用）：不改动、不降级，原样保留。
 */
var Store = (function () {
  var KEY = "winslog-island-v1";
  var OLD_KEY = "wins-log-v1"; // 旧版单文件原型 wins-log.html 的数据

  function pad(n) { return String(n).padStart(2, "0"); }

  function dayKey(date) {
    var d = date || new Date();
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
  }

  function read(key) {
    try { return JSON.parse(localStorage.getItem(key)); } catch (e) { return null; }
  }

  var SCHEMA = 5;

  function fresh() {
    return { version: SCHEMA, days: {}, meta: {} };
  }

  function newId() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }

  function num(v) { return typeof v === "number" && isFinite(v) ? v : null; }

  // 整理一项任务：只补缺的、纠正类型，不删文字、不改时间
  function cleanTask(t) {
    if (!t || typeof t !== "object" || t.text == null || t.text === "") return null;
    t.id = t.id ? String(t.id) : newId();
    t.text = String(t.text);
    t.createdAt = num(t.createdAt) || num(t.doneAt) || Date.now();
    t.doneAt = num(t.doneAt) || (t.doneAt ? t.createdAt : null);
    return t;
  }

  // 每一项：from 版本 → from + 1 版本。只做“整理 / 补全”，不删记录。
  var MIGRATIONS = {
    // 1 → 2：把早期随用随加的字段整理成固定结构（每天都有 tasks 数组、每个任务字段齐全，小岛数据 island 固定存在）
    1: function (d) {
      if (!d.meta || typeof d.meta !== "object") d.meta = {};
      Object.keys(d.days).forEach(function (k) {
        var day = d.days[k];
        if (!day || typeof day !== "object") { d.days[k] = { tasks: [] }; return; }
        day.tasks = (Array.isArray(day.tasks) ? day.tasks : []).map(cleanTask).filter(Boolean);
        if (day.chat && !Array.isArray(day.chat)) delete day.chat;
        if (day.endedAt != null && num(day.endedAt) === null) delete day.endedAt;
      });
      normalizeIsland(d);
      return d;
    },
    // 2 → 3：加上农场（田地 / 作物进度 / 库存 / 花掉的金币）
    2: function (d) {
      normalizeFarm(d);
      return d;
    },
    // 3 → 4：加上金币账本（流水 island.ledger + 其它收入 island.earned）
    //     只加字段：不删、不改名、不改任何已有字段的含义。
    //     island.spent / farm.spent 还是「花掉的金币」，一个字没动；
    //     island.objs / island.trees 也不动。
    //     余额公式只多了 island.earned（默认 0），所以升级前后余额必须一模一样 ——
    //     migrate() 会逐项核对，核对不过就不覆盖原存档（见下面的 snapshot / sameSnapshot）。
    3: function (d) {
      if (!d.island || typeof d.island !== "object") d.island = {};
      var s = d.island;
      if (typeof s.earned !== "number" || !isFinite(s.earned)) s.earned = 0;
      if (!Array.isArray(s.ledger)) s.ledger = [];
      return d;
    },
    // 4 → 5：加上农场商店买来的东西（farm.items：模型 id + 格子编号）
    //     只加字段：farm.items 缺就补成空数组，已有的田 / 作物 / 库存一个字不动。
    4: function (d) {
      normalizeFarm(d);
      return d;
    }
  };

  function normalizeIsland(d) {
    if (!d.island || typeof d.island !== "object") d.island = {};
    var s = d.island;
    if (typeof s.spent === "string" && isFinite(Number(s.spent))) s.spent = Number(s.spent);
    if (typeof s.spent !== "number") s.spent = 0;
    if (typeof s.rain !== "boolean") s.rain = true;
    if (!Array.isArray(s.objs)) s.objs = [];
    if (!s.trees || typeof s.trees !== "object") s.trees = {};
    // 金币账本（版本 4 加的）：流水 + 其它收入。已有值不动，只补缺的。
    if (typeof s.earned !== "number" || !isFinite(s.earned)) s.earned = 0;
    if (!Array.isArray(s.ledger)) s.ledger = [];
    return s;
  }

  // 农场存档：田地、作物进度、库存、花掉的金币
  // 只做「整理 / 补全」，不删已经有的田和作物
  // 田的位置存的是「格子编号」（cell），不是坐标 —— 换岛只改小岛那边的换算函数
  function normalizeFarm(d) {
    if (!d.farm || typeof d.farm !== "object") d.farm = {};
    var f = d.farm;
    if (!Array.isArray(f.fields)) f.fields = [];
    f.fields = f.fields.filter(function (x) { return x && typeof x === "object" && typeof x.cell === "number" && isFinite(x.cell); })
      .map(function (x) {
        x.id = x.id ? String(x.id) : newId();
        x.cell = Math.round(x.cell);
        x.rot = num(x.rot) || 0;
        if (x.built == null) x.built = true;   // 没写完的田（挖到一半刷新了）算挖好了
        if (x.crop && typeof x.crop === "object") {
          var c = x.crop;
          c.type = String(c.type || "wheat");
          c.progressMs = num(c.progressMs) || 0;
          c.stage = num(c.stage) || 0;
          c.ready = !!c.ready;
          if (c.sown == null) c.sown = true;
          c.tutorial = !!c.tutorial;
        } else x.crop = null;
        return x;
      });
    if (!f.inventory || typeof f.inventory !== "object") f.inventory = {};
    Object.keys(f.inventory).forEach(function (k) { if (typeof f.inventory[k] !== "number" || !isFinite(f.inventory[k])) f.inventory[k] = 0; });
    // 配置里有的作物，库存里都补上 0（存档结构保持一致）
    var crops = (window.FarmConfig && window.FarmConfig.CROP) || {};
    Object.keys(crops).forEach(function (k) { if (typeof f.inventory[k] !== "number" || !isFinite(f.inventory[k])) f.inventory[k] = 0; });
    if (typeof f.spent !== "number" || !isFinite(f.spent)) f.spent = 0;
    if (typeof f.tutorial !== "boolean") f.tutorial = false;   // 第一株小麦种过没有（决定成熟时长）
    // 商店买来的东西（版本 5 加的）：{ id: 实例 id, model: 模型 id, cell: 格子编号, rot: 朝向 }
    // 位置只存格子编号，不存坐标 —— 换岛只改小岛那边的换算函数
    if (!Array.isArray(f.items)) f.items = [];
    f.items = f.items.filter(function (x) { return x && typeof x === "object"; })
      .map(function (x) {
        x.id = x.id ? String(x.id) : newId();
        x.model = String(x.model || "");
        x.cell = Math.round(num(x.cell) || 0);
        x.rot = num(x.rot) || 0;
        return x;
      });
    return f;
  }

  // 迁移前记一份「不能变的东西」。迁移后逐项核对，核对不过就不覆盖原存档。
  // 只看数量和余额，不看具体内容：迁移只允许加字段，所以这些都不能变。
  function snapshot(d) {
    var tasks = 0, done = 0;
    Object.keys(d.days || {}).forEach(function (k) {
      var day = d.days[k];
      if (!day || !Array.isArray(day.tasks)) return;
      tasks += day.tasks.length;
      day.tasks.forEach(function (t) { if (t && t.doneAt) done++; });
    });
    var isl = d.island || {}, frm = d.farm || {};
    return {
      tasks: tasks, done: done,
      objs: Array.isArray(isl.objs) ? isl.objs.length : 0,
      trees: isl.trees ? Object.keys(isl.trees).length : 0,
      spent: typeof isl.spent === "number" ? isl.spent : 0,
      farmSpent: typeof frm.spent === "number" ? frm.spent : 0,
      coins: coinsOf(d)
    };
  }
  function sameSnapshot(a, b) {
    return a.tasks === b.tasks && a.done === b.done && a.objs === b.objs &&
      a.trees === b.trees && a.spent === b.spent && a.farmSpent === b.farmSpent &&
      a.coins === b.coins;
  }
  // 给任意一份存档算余额（迁移前后都用同一个口径，才能比）
  function coinsOf(d) {
    var cfg = (window.FarmConfig && window.FarmConfig.COINS) || { START: 60, PER_TASK: 10 };
    var n = 0;
    Object.keys(d.days || {}).forEach(function (k) {
      var day = d.days[k];
      if (!day || !Array.isArray(day.tasks)) return;
      day.tasks.forEach(function (t) { if (t && t.doneAt) n++; });
    });
    var isl = d.island || {}, frm = d.farm || {};
    var earned = typeof isl.earned === "number" && isFinite(isl.earned) ? isl.earned : 0;
    return cfg.START + n * cfg.PER_TASK + earned -
      (typeof isl.spent === "number" ? isl.spent : 0) -
      (typeof frm.spent === "number" ? frm.spent : 0);
  }

  // 把一份存档升到最新版。返回 { data, from, migrated }。
  // backup=true 时，真的要升级之前先把原样的整份另存一份。
  // 迁移只在副本上做：出错或核对不过，原存档一个字节都不动，页面继续用版本 3。
  function migrate(d, backup) {
    var from = typeof d.version === "number" ? d.version : 1;
    if (from >= SCHEMA) return { data: d, from: from, migrated: false };
    var original = JSON.parse(JSON.stringify(d));   // 原样留一份（回滚用）
    if (backup) {
      try {
        var bk = KEY + ".before-migrate-v" + from;
        if (localStorage.getItem(bk) === null) localStorage.setItem(bk, JSON.stringify(original));
      } catch (e) { /* 存不了备份也不能让页面打不开 */ }
    }
    var before = snapshot(original), err = null;
    var out = JSON.parse(JSON.stringify(original));   // 迁移在另一个副本上做：original 保持原样，好回滚
    try {
      for (var v = from; v < SCHEMA; v++) out = MIGRATIONS[v](out);
    } catch (e) { err = String(e && e.message || e); }
    if (!err) {
      out.version = SCHEMA;
      // 逐项核对：任务数 / 完成数 / 摆件数 / 树数 / 花掉的金币 / 余额，一样才能升
      if (!sameSnapshot(before, snapshot(out))) err = "migration check failed";
    }
    if (err) {
      // 迁移没过：原样退回版本 3，不覆盖 localStorage 里的原存档
      return { data: original, from: from, migrated: false, error: err };
    }
    return { data: out, from: from, migrated: true };
  }

  // 记录永久保存、按日期存，任何时候都不自动删除。
  // 读不出来的旧数据也不会被盖掉：先原样留一份，再另起一份新的。
  var rawLoaded = null;
  try { rawLoaded = localStorage.getItem(KEY); } catch (e) { /* 读不到就当没有 */ }
  var hadStorage = rawLoaded !== null; // 这个浏览器里以前有没有存过
  var data = read(KEY);
  if (!data || typeof data !== "object" || !data.days) {
    if (rawLoaded) { try { localStorage.setItem(KEY + ".unreadable-" + Date.now(), rawLoaded); } catch (e) {} }
    data = fresh();
  }
  if (!data.meta) data.meta = {};
  var migration = migrate(data, true); // 旧版存档先备份再升级
  data = migration.data;
  if (migration.migrated) { try { localStorage.setItem(KEY, JSON.stringify(data)); } catch (e) {} }

  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(data)); } catch (e) { /* 存不了就算了，页面照常用 */ }
  }

  // 当前余额（和 coinsOf 同一个口径）
  function coinsNow() { return coinsOf(data); }

  // 记一条流水。流水太多就丢最老的（存档在 localStorage 里，不能无限长）
  var LEDGER_MAX = 400;
  function pushLedger(amt, reason, bal) {
    var s = island();
    if (!Array.isArray(s.ledger)) s.ledger = [];
    s.ledger.push({ t: Date.now(), amt: amt, reason: reason || "", bal: bal });
    if (s.ledger.length > LEDGER_MAX) s.ledger.splice(0, s.ledger.length - LEDGER_MAX);
  }

  function getDay(key) {
    key = key || dayKey();
    if (!data.days[key]) data.days[key] = { tasks: [] };
    return data.days[key];
  }

  // 把旧版记录导入成“已完成”的任务（只导入一次，不会重复）
  function importV1() {
    if (data.meta.importedV1) return 0;
    var old = read(OLD_KEY);
    var added = 0;
    if (old && typeof old === "object") {
      Object.keys(old).forEach(function (k) {
        if (!Array.isArray(old[k])) return;
        var day = getDay(k);
        var seen = {};
        day.tasks.forEach(function (t) { seen[t.id] = true; });
        old[k].forEach(function (item) {
          if (!item || !item.text || seen[item.id]) return;
          day.tasks.push({
            id: item.id || Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
            text: String(item.text),
            createdAt: item.t || Date.now(),
            doneAt: item.t || Date.now()
          });
          added++;
        });
      });
    }
    data.meta.importedV1 = true;
    save();
    return added;
  }

  function find(id) {
    var tasks = getDay().tasks;
    for (var i = 0; i < tasks.length; i++) if (tasks[i].id === id) return tasks[i];
    return null;
  }

  return {
    SCHEMA: SCHEMA,
    version: function () { return data.version; },
    migratedFrom: migration.migrated ? migration.from : null, // 这次打开时从哪一版升上来的（没升级过是 null）
    dayKey: dayKey,
    getDay: getDay,
    save: save,
    importV1: importV1,

    // 今天还没完成的任务（按添加顺序）
    todosOf: function (key) {
      return getDay(key).tasks.filter(function (t) { return !t.doneAt; });
    },
    // 今天已完成的（按完成时间排序）
    winsOf: function (key) {
      return getDay(key).tasks
        .filter(function (t) { return t.doneAt; })
        .sort(function (a, b) { return a.doneAt - b.doneAt; });
    },

    // 所有日子里完成过的事（按完成时间排序），小岛用它来决定长出什么
    allWins: function () {
      var all = [];
      Object.keys(data.days).forEach(function (k) {
        data.days[k].tasks.forEach(function (t) { if (t.doneAt) all.push(t); });
      });
      return all.sort(function (a, b) { return a.doneAt - b.doneAt; });
    },

    // 加一件今天要做的事。parentId 给了就挂在别的任务下面（小步骤 / 子项）
    addTask: function (text, parentId) {
      var task = { id: newId(), text: String(text).slice(0, 200), createdAt: Date.now(), doneAt: null };
      if (parentId) task.parentId = parentId;
      getDay().tasks.push(task);
      save();
      return task;
    },
    completeTask: function (id) {
      var t = find(id);
      if (t && !t.doneAt) { t.doneAt = Date.now(); save(); }
      return t;
    },
    uncompleteTask: function (id) {
      var t = find(id);
      if (t) { t.doneAt = null; save(); }
      return t;
    },
    // ---------- 备份 ----------
    exportData: function () {
      return { app: "wins-log-island", version: SCHEMA, exportedAt: new Date().toISOString(), data: data };
    },
    // 看看一个文件是不是我们的备份；是的话返回里面有多少天、多少件 Wins
    inspectBackup: function (obj) {
      if (!obj || obj.app !== "wins-log-island" || !obj.data || typeof obj.data.days !== "object") return null;
      var days = Object.keys(obj.data.days), wins = 0;
      days.forEach(function (k) {
        var d = obj.data.days[k];
        if (d && Array.isArray(d.tasks)) d.tasks.forEach(function (t) { if (t && t.doneAt) wins++; });
      });
      return { days: days.length, wins: wins };
    },
    importData: function (obj) {
      // 导入会替换现在的记录：替换之前先把现在的整份留一份，万一导错了还能找回来
      try { localStorage.setItem(KEY + ".before-import", JSON.stringify(data)); } catch (e) {}
      data = obj.data;
      if (!data.meta) data.meta = {};
      data = migrate(data, false).data; // 旧版备份文件：导入时升到最新格式（现在的整份已经另存过了）
      data.meta.importedV1 = true; // 导入后不再从旧版原型重复导入
      save();
    },
    // 用户摘要、今天的电量（低 / 中 / 高）等给 AI 用的小信息，放在 meta 里；现在只留字段，还没有界面去改
    userMeta: function () {
      var d = data.days[dayKey()];
      return { summary: data.meta.userSummary || "", energy: (d && d.energy) || null };
    },
    // 「第一次打开的 2 分钟」走过没有
    // 家园：每一层「邻居可见」开不开（默认开）、办公室「显示任务内容」（默认关）。放在 meta 里，不改存档版本
    homeVis: function (layer) { var v = data.meta.homeVis; return !v || v[layer] !== false; },
    setHomeVis: function (layer, on) { if (!data.meta.homeVis) data.meta.homeVis = {}; data.meta.homeVis[layer] = !!on; save(); },
    officeShowTasks: function () { return !!data.meta.officeShowTasks; },
    setOfficeShowTasks: function (on) { data.meta.officeShowTasks = !!on; save(); },
    onboarded: function () { return !!data.meta.onboarded; },
    markOnboarded: function () { if (!data.meta.onboarded) { data.meta.onboarded = Date.now(); save(); } },
    // 今天的电量："low" | "mid" | "high"；null = 跳过了。每天问一次（存在当天的记录里）
    setEnergy: function (level) {
      var d = getDay();
      d.energy = ["low", "mid", "high"].indexOf(level) >= 0 ? level : null;
      d.energyAsked = true;
      save();
    },
    energyAsked: function () { var d = data.days[dayKey()]; return !!(d && d.energyAsked); },
    // 小助手记得的事（用户摘要，200 字以内）：只存在这台电脑的浏览器里，设置里可以查看和清空
    setSummary: function (text, day) {
      data.meta.userSummary = String(text || "").slice(0, 200);
      if (day) data.meta.summaryDay = day;   // 这一天的对话已经总结过了
      save();
    },
    clearSummary: function () {
      data.meta.userSummary = "";
      data.meta.summaryDay = dayKey();      // 清空后今天不再自动写回去
      save();
    },
    summaryDay: function () { return data.meta.summaryDay || null; },
    // 某一天和小助手的聊天（只读；没有就是空数组）
    chatOf: function (key) { var d = data.days[key]; return (d && Array.isArray(d.chat)) ? d.chat : []; },
    markBackup: function () {
      data.meta.lastBackupAt = Date.now();
      save();
    },
    lastBackupAt: function () { return data.meta.lastBackupAt || null; },
    // ---------- 历史：按天查（只读，不会新建空的一天） ----------
    hadStorage: hadStorage,
    dayKeys: dayKeys,                       // 有记录的日期，从早到晚
    hasData: function () { return dayKeys().length > 0; },
    dayInfo: dayInfo,                       // { key, total, done, wins:[已完成，按时间], open:[没做完], endedAt }
    allDays: function () {
      return Object.keys(data.days).sort().map(function (k) { return { key: k, tasks: data.days[k].tasks || [] }; });
    },

    // 今天和小助手的聊天记录（只保留最近 60 条）
    getChat: function () {
      var day = getDay();
      if (!day.chat) day.chat = [];
      return day.chat;
    },
    saveChat: function (list) {
      getDay().chat = list.slice(-60);
      save();
    },

    // 记下“结束今天”的时间（可以重复打印，以最后一次为准）
    markEnded: function () {
      getDay().endedAt = Date.now();
      save();
    },
    removeTask: function (id) {
      var day = getDay();
      day.tasks = day.tasks.filter(function (t) { return t.id !== id; });
      save();
    },

    // ---------- 3D 小岛 ----------
    // island: { spent, rain, objs:[{type,x,z,rot,date}], trees:{taskId:"x,z"} }
    // 金币 = 起始 + 每件完成的事 × 每件多少 − 商店花掉的 − 农场花掉的
    // （数值写在 js/game/farm-config.js 里：FarmConfig.COINS）
    island: island,
    farm: farm,
    // 余额 = 起始 + 每件完成的事 × 每件多少 + 账本里的其它收入 − 岛内花掉的 − 农场花掉的
    // （数值写在 js/game/farm-config.js 里：FarmConfig.COINS）
    // 「完成一件任务 +10」这一笔还是派生的（任务那 10 金币没进账本，见 KNOWN_ISSUES.md 第 7 条）
    coins: coinsNow,

    // ---------- 金币账本（M3）：唯一的余额出入口 ----------
    // 商店、农场、树、房间、服装以后都走这两个函数，不许各自改余额。
    // 余额不够 → 返回 { ok:false, code:'insufficient', balance, need }，
    //   不写流水、不动余额、余额永远不为负。
    spendCoins: function (amount, reason, bucket) {
      var amt = Math.floor(Number(amount) || 0);
      var bal = coinsNow();
      if (!(amt > 0)) return { ok: false, code: "badAmount", balance: bal, need: 0 };
      if (bal < amt) return { ok: false, code: "insufficient", balance: bal, need: amt - bal };
      var s = island(), f = farm();
      // bucket='farm' 记到农场的账上，其它都记到小岛的账上（island.spent 含义没变）
      if (bucket === "farm") f.spent = (f.spent || 0) + amt;
      else s.spent = (s.spent || 0) + amt;
      var after = coinsNow();
      pushLedger(-amt, reason, after);
      save();
      return { ok: true, balance: after, spent: amt };
    },
    earnCoins: function (amount, reason) {
      var amt = Math.floor(Number(amount) || 0);
      var bal = coinsNow();
      if (!(amt > 0)) return { ok: false, code: "badAmount", balance: bal };
      var s = island();
      s.earned = (s.earned || 0) + amt;
      var after = coinsNow();
      pushLedger(amt, reason, after);
      save();
      return { ok: true, balance: after, earned: amt };
    },
    // 流水：时间 / 数量 / 原因 / 变动后的余额
    ledger: function () { return island().ledger || []; },
    importIsland3d: importIsland3d
  };

  function dayKeys() {
    return Object.keys(data.days).filter(function (k) { return data.days[k] && data.days[k].tasks && data.days[k].tasks.length; }).sort();
  }
  function dayInfo(key) {
    var d = data.days[key], tasks = (d && d.tasks) || [];
    var wins = tasks.filter(function (t) { return t.doneAt; }).sort(function (a, b) { return a.doneAt - b.doneAt; });
    return { key: key, total: tasks.length, done: wins.length, wins: wins, open: tasks.filter(function (t) { return !t.doneAt; }), endedAt: (d && d.endedAt) || null };
  }

  function island() { return normalizeIsland(data); }
  function farm() { return normalizeFarm(data); }

  // 导入 3D 原型（Desktop/index.html）的存档：做过的事、买过的东西（只导入一次）
  // prices：商店价格表，用来算出原型里花掉了多少金币
  function importIsland3d(prices) {
    if (data.meta.importedIsland3d) return 0;
    var old = read("winsIsland3d.v2");
    var s = island(), added = 0;
    if (old && typeof old === "object") {
      var SAMPLE = ["写 300 字论文 draft", "打开 Google Scholar 找三篇文献", "出门晒十分钟太阳"];
      (old.tasks || []).forEach(function (t) {
        if (!t || !t.text) return;
        if (!t.done && SAMPLE.indexOf(t.text) >= 0) return; // 原型自带的示例任务
        var key = t.done && /^\d{4}-\d\d-\d\d$/.test(t.doneDate || "") ? t.doneDate : dayKey();
        var stamp = new Date(key + "T12:00:00").getTime();
        getDay(key).tasks.push({ id: newId(), text: String(t.text).slice(0, 200), createdAt: stamp, doneAt: t.done ? stamp : null });
        added++;
      });
      (old.objs || []).forEach(function (o) {
        if (!o || o.sample || o.type === "tree" || !prices[o.type]) return;
        var p = String(o.key || "").split(",").map(Number);
        s.objs.push({ type: o.type, x: p[0] || 0, z: p[1] || 0, rot: o.rot || 0, date: o.date || dayKey() });
        s.spent += prices[o.type];
        added++;
      });
      if (typeof old.rain === "boolean") s.rain = old.rain;
    }
    data.meta.importedIsland3d = true;
    save();
    return added;
  }
})();
