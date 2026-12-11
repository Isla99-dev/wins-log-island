/*
 * 经营玩法（第 1 期）· 逻辑层
 *
 * 这一层只管「发生了什么」，不碰画面、不碰 DOM：田在哪、作物长到哪、库存有多少、
 * 什么时候该播什么特效，都由这里决定，再通过事件告诉外面。
 *
 * 数值全在 js/game/farm-config.js 里，这里一个数字都不写死。
 *
 * 规则：
 *   - 金币只来自「做完清单任务」（Store.coins() 算的）。开田、买种要花金币，收割不产金币。
 *   - 作物只在「一起做」计时进行时生长。现实时间不算，离线不算。
 *     （探索小岛的时候计时没停，所以那时候也算。）
 *
 * 事件：
 *   farm:change  —— 状态变了（开田 / 播种 / 生长 / 收割）
 *   farm:stage   —— 作物换了阶段（幼苗 → 长高 → 成熟），3D 那边放闪光
 */
var Farm = (function () {
  var CFG = window.FarmConfig || {};
  var FIELD = CFG.FIELD || {};
  var CROPS = CFG.CROP || {};

  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  function st() { return Store.farm(); }
  function fields() { return st().fields; }
  function cropDef(id) { return CROPS[id] || null; }
  function coins() { return Store.coins(); }

  function fieldById(id) {
    var f = fields().filter(function (x) { return x.id === id; })[0];
    return f || null;
  }
  // 田在哪个格子：存的是「格子编号」，不是坐标。
  // 编号 → 岛上的位置由小岛那边换算（Island.farm().cellPos），玩法这边不用知道岛长什么样。
  function fieldAt(cell) {
    var f = fields().filter(function (a) { return a.cell === cell; })[0];
    return f || null;
  }
  /* 两个世界共用一份存档（本地 / 云端都一样）：旧岛的田编号是 0~624，
     新岛的田从 100000 起。小岛可以登记自己的编号范围（setCellScope），
     这样「算几块田」「占没占名额」只看当前世界的田，不会被另一个世界挤掉。 */
  var cellScope = null;
  function setCellScope(fn) { cellScope = fn; }
  function inScope(cell) { return cellScope ? !!cellScope(cell) : true; }
  /* 小岛还可以登记「这一格被别的东西占住了」（新岛的谷仓、筒仓、围栏会占格）。
     没登记就照旧 —— 旧岛不登记，行为一个字没变。 */
  var cellGuard = null;
  function setCellGuard(fn) { cellGuard = fn; }
  function blocked(cell) { return cellGuard ? !cellGuard(cell) : false; }
  /* 商店摆东西用得着的钩子：小岛登记「这一格能不能放东西」
     （放不下：占住了 / 压着田 / 超出农场区）。没登记就照旧 —— 旧岛不登记。 */
  var placeGuard = null;
  function setPlaceGuard(fn) { placeGuard = fn; }
  function canPlaceAt(cell, model) { return placeGuard ? !!placeGuard(cell, model) : true; }
  function myFields() {
    return fields().filter(function (f) { return inScope(f.cell); });
  }
  /* 真田的只读接口（家园面板「田地」层的预览用）：
     空地 / 刚种下 / 长高 / 成熟 —— 位置只给格子编号。 */
  function plots() {
    return myFields().map(function (f) {
      var st = "empty";
      if (f.crop) {
        if (f.crop.ready) st = "ready";
        else if (f.crop.stage >= 2) st = "grow";
        else st = "sprout";
      }
      return { id: f.id, cell: f.cell, rot: f.rot || 0, crop: f.crop ? f.crop.type : null, stage: st };
    });
  }

  function emit(what) { document.dispatchEvent(new CustomEvent("farm:change", { detail: what || {} })); }

  /* ================= 价格 ================= */

  // 下一块田的价格：第一块便宜，之后每块贵一点
  function fieldPrice() {
    var n = myFields().length;
    return (FIELD.FIRST_PRICE || 0) + n * (FIELD.PRICE_STEP || 0);
  }
  function seedPrice(cropId) {
    var c = cropDef(cropId || "wheat");
    return c ? (c.price || 0) : 0;
  }
  // 库存
  function wheat() { return st().inventory.wheat || 0; }
  function inventoryOf(id) { return st().inventory[id] || 0; }

  /* ================= 生长：只认「一起做」的专注时间 ================= */

  // 一株作物要专注多久才成熟（第一株是新手引导，1 分钟；之后 10 分钟）
  function growMs(crop) {
    var c = cropDef(crop.type) || {};
    return crop.tutorial ? (c.TUTORIAL_GROW_MS || 60000) : (c.GROW_MS || 600000);
  }
  // 下一株（还没种下的）要专注多久才熟 —— 界面上告诉用户用这个
  function nextGrowMs(cropId) {
    var c = cropDef(cropId || "wheat") || {};
    return isTutorialNext() ? (c.TUTORIAL_GROW_MS || 60000) : (c.GROW_MS || 600000);
  }
  // 第一株还没种过没有（第一株是新手引导）
  function isTutorialNext() { return !st().tutorial; }
  // 进度 0~1 → 阶段（0 幼苗 / 1 长高 / 2 成熟）
  function stageOf(ratio, cropId) {
    var c = cropDef(cropId) || {}, at = c.STAGE_AT || [0, .34, .67], s = 0;
    for (var i = 0; i < at.length; i++) if (ratio >= at[i]) s = i;
    return s;
  }
  function progressOf(f) {
    if (!f || !f.crop) return 0;
    return Math.min(1, f.crop.progressMs / growMs(f.crop));
  }
  // 还要专注多久才熟（毫秒）
  function remainMs(f) {
    if (!f || !f.crop) return 0;
    return Math.max(0, growMs(f.crop) - f.crop.progressMs);
  }

  // 当前「一起做」累计专注了多少毫秒
  function focusNow() {
    var c = (window.Companion && Companion.state) ? Companion.state() : null;
    if (!c) return { id: null, ms: 0 };
    var acc = c.acc || 0;
    var run = c.state === "run" ? (Date.now() - (c.runAt || Date.now())) : 0;
    return { id: c.startedAt || null, ms: acc + run };
  }

  // 上一次记到的专注时间。换了计时（新开一次 / 刷新后接着上次）就重新对表，
  // 这样离线的那段时间不会被算进作物里。
  var lastFocus = { id: null, ms: 0 };

  function tick() {
    var f = focusNow();
    if (f.id !== lastFocus.id) { lastFocus = { id: f.id, ms: f.ms }; return; }
    var delta = f.ms - lastFocus.ms;
    lastFocus.ms = f.ms;
    if (delta > 0) grow(delta);
  }

  function grow(delta) {
    var moved = false, staged = [];
    fields().forEach(function (f) {
      var c = f.crop;
      if (!c || !c.sown || c.ready) return;      // 没种下的、已经熟的，都不动
      var need = growMs(c);
      c.progressMs = Math.min(need, c.progressMs + delta);
      moved = true;                             // 只要长了一点就要存盘：中途关页面也不丢进度
      var s = stageOf(c.progressMs / need, c.type);
      if (s !== c.stage) { c.stage = s; staged.push({ field: f, stage: s }); }
      if (c.progressMs >= need && !c.ready) { c.ready = true; }
    });
    if (!moved) return;
    Store.save();
    emit({ type: "grow" });
    // 阶段变了 → 让 3D 那边放个闪光（只给格子编号，位置由小岛那边换算）
    staged.forEach(function (x) {
      document.dispatchEvent(new CustomEvent("farm:stage", { detail: { id: x.field.id, cell: x.field.cell, stage: x.stage } }));
    });
  }

  /* ================= 开田 ================= */

  // 开一块田：扣钱、记下这块地。田的画面等挖地动画做完才出现（built = false → true）
  // cell 是格子编号：位置、能不能开，都是小岛那边的事，这里只管记账
  function canDig(cell) {
    if (fields().length >= (FIELD.MAX || 99)) return false;
    if (fieldAt(cell)) return false;
    if (blocked(cell)) return false;     // 被小岛那边的建筑 / 围栏占住了
    return true;
  }
  function dig(cell, rot) {
    if (!canDig(cell)) return null;
    var price = fieldPrice();
    if (coins() < price) return null;
    // 扣币统一走 Store.spendCoins：余额、流水（island.ledger）、存盘都在一处管
    var r = Store.spendCoins(price, "farm.dig", "farm");
    if (!r || !r.ok) return null;
    var f = { id: uid(), cell: cell, rot: rot || 0, built: false, crop: null };
    fields().push(f);
    Store.save();
    emit({ type: "dig", id: f.id });
    return f;
  }
  // 挖完了：这块田正式出现
  function finishDig(id) {
    var f = fieldById(id); if (!f) return null;
    f.built = true;
    Store.save();
    emit({ type: "built", id: id });
    return f;
  }

  /* ================= 播种 ================= */

  function canPlant(f) { return !!(f && f.built && !f.crop); }
  function plant(fieldId, cropId) {
    var f = fieldById(fieldId);
    if (!canPlant(f)) return null;
    cropId = cropId || "wheat";
    var c = cropDef(cropId); if (!c) return null;
    if (coins() < (c.price || 0)) return null;
    var r = Store.spendCoins(c.price || 0, "farm.seed", "farm");
    if (!r || !r.ok) return null;
    var first = !st().tutorial;                 // 第一株是新手引导：1 分钟就熟
    f.crop = { type: cropId, progressMs: 0, stage: 0, ready: false, sown: false, tutorial: first };
    st().tutorial = true;
    Store.save();
    emit({ type: "plant", id: fieldId });
    return f.crop;
  }
  // 播完了：幼苗冒出来
  function finishSow(fieldId) {
    var f = fieldById(fieldId); if (!f || !f.crop) return null;
    f.crop.sown = true;
    Store.save();
    emit({ type: "sown", id: fieldId });
    return f.crop;
  }

  /* ================= 收割 ================= */

  function canHarvest(f) { return !!(f && f.crop && f.crop.sown && f.crop.ready); }
  function yieldOf(f) {
    var c = cropDef(f.crop.type) || {};
    return c.YIELD || 1;
  }
  // 收完：作物进库存（小麦 +1）。不产金币 —— 金币只来自做完清单任务
  function harvest(fieldId) {
    var f = fieldById(fieldId);
    if (!canHarvest(f)) return 0;
    var type = f.crop.type, y = yieldOf(f);
    f.crop = null;
    st().inventory[type] = (st().inventory[type] || 0) + y;
    Store.save();
    emit({ type: "harvest", id: fieldId, crop: type, amount: y });
    return y;
  }

  /* ================= 商店（C 轮）：买 → 摆 → 存档 =================
     逻辑层只管三件事：买没买、放在哪、能不能买。
     - 位置存的是**格子编号**（不是坐标）—— 岛长什么样这一层不知道，
       编号 → 位置由小岛那边换算（Island.farm().cellPos）。
     - 钱：**放下那一刻**才扣（Store.spendCoins，reason = "farm.shop.<模型 id>"）。
       买之前 / 取消 / 放不下都不扣。
     - 商店只花币，不产币（收起默认不返钱：返钱就破坏了「金币只来自做完清单任务」这条规矩）。
     - 前置条件：鸡鸭要先有鸡舍，牛羊猪要先有任一谷仓（needs 在 farm-config.js 里）。 */
  function shopCfg() { return CFG.SHOP || {}; }
  function shopDefs() { return shopCfg().ITEMS || {}; }
  function shopDef(model) { return shopDefs()[model] || null; }
  function items() { var f = st(); return Array.isArray(f.items) ? f.items : []; }
  function itemById(id) {
    var list = items();
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }
  function ownedCount(model) {
    var n = 0, list = items();
    for (var i = 0; i < list.length; i++) if (list[i].model === model) n++;
    return n;
  }
  // 还缺哪个前置模型（没有 = 都满足了）
  function missingNeed(model) {
    var d = shopDef(model);
    if (!d || !d.needs || !d.needs.length) return null;
    var have = items().map(function (x) { return x.model; });
    for (var i = 0; i < d.needs.length; i++) if (have.indexOf(d.needs[i]) < 0) return d.needs[i];
    return null;
  }
  /* 商店的商品清单（界面拿这个画卡片）：
     建筑 / 围栏 / 动物来自 farm-config.js 的 SHOP，种子来自 CROP（价格取配置里的真价格）。
     界面上不写死任何数字 —— 也不读假数据（homeland-fake.js 那套是别的层的）。 */
  function shopItems() {
    var out = [], C = CFG.SHOP || {}, items = C.ITEMS || {};
    Object.keys(items).forEach(function (id) {
      var d = items[id];
      out.push({ id: id, kind: "model", cat: d.cat, price: d.price, limit: d.limit, fw: d.fw, fd: d.fd, needs: d.needs || null });
    });
    var crops = CFG.CROP || {};
    Object.keys(crops).forEach(function (cid) {
      var c = crops[cid];
      out.push({ id: cid, kind: "seed", cat: "seed", price: c.price, limit: 999, fw: 0, fd: 0, needs: null });
    });
    return out;
  }
  // 能不能买：钱够不够 / 上限到了没 / 前置条件满足没
  function canBuy(model) {
    var d = shopDef(model);
    if (!d) return { ok: false, why: "unknown", model: model };
    if (ownedCount(model) >= d.limit) return { ok: false, why: "limit", model: model, def: d };
    if (coins() < d.price) return { ok: false, why: "coins", model: model, def: d };
    var miss = missingNeed(model);
    if (miss) return { ok: false, why: "need", model: model, def: d, miss: miss };
    return { ok: true, model: model, def: d };
  }
  // 放下：这一步才扣钱
  function placeItem(model, cell, rot) {
    var d = shopDef(model);
    if (!d) return null;
    if (!canBuy(model).ok) return null;
    if (cell == null || !isFinite(cell)) return null;
    if (!canPlaceAt(cell, model)) return null;      // 这一格放不下（占住 / 压着田 / 出界）
    var r = Store.spendCoins(d.price, "farm.shop." + model, "farm");
    if (!r || !r.ok) return null;
    var it = { id: uid(), model: model, cell: cell, rot: rot || 0 };
    items().push(it);
    Store.save();
    emit({ type: "place", id: it.id, model: model, cell: cell });
    return it;
  }
  // 收起：退回仓库（默认不返钱）
  function collectItem(id) {
    var list = items(), i = -1;
    for (var k = 0; k < list.length; k++) if (list[k].id === id) { i = k; break; }
    if (i < 0) return null;
    var it = list.splice(i, 1)[0];
    Store.save();
    emit({ type: "collect", id: it.id, model: it.model });
    return it;
  }

  /* ================= 启动 ================= */

  var timer = 0;
  function init() {
    if (timer) return;
    // 刷新后接着上次：没挖完的田算挖好了（钱已经付过了）
    fields().forEach(function (f) { if (!f.built) f.built = true; });
    // 已经离开的计时：重新对表，离线时间不算
    lastFocus = { id: null, ms: 0 };
    timer = setInterval(tick, CFG.TICK_MS || 1000);
    document.addEventListener("farm:reset-focus", function () { lastFocus = { id: null, ms: 0 }; });
  }

  return {
    init: init, tick: tick,
    fields: fields, fieldById: fieldById, fieldAt: fieldAt,
    // 小岛登记自己的格子编号范围（两个世界共用一份存档，见上面那段说明）
    setCellScope: setCellScope, myFields: myFields, plots: plots,
    setCellGuard: setCellGuard, setPlaceGuard: setPlaceGuard,
    fieldPrice: fieldPrice, seedPrice: seedPrice,
    dig: dig, finishDig: finishDig, canDig: canDig,
    // C 轮：商店
    items: items, itemById: itemById, ownedCount: ownedCount,
    shopDef: shopDef, shopDefs: shopDefs, shopCfg: shopCfg,
    canBuy: canBuy, missingNeed: missingNeed, shopItems: shopItems,
    placeItem: placeItem, collectItem: collectItem,
    plant: plant, finishSow: finishSow, canPlant: canPlant,
    harvest: harvest, canHarvest: canHarvest, yieldOf: yieldOf,
    progressOf: progressOf, remainMs: remainMs, growMs: growMs, nextGrowMs: nextGrowMs, isTutorialNext: isTutorialNext, stageOf: stageOf,
    wheat: wheat, inventoryOf: inventoryOf, coins: coins, cropDef: cropDef
  };
})();
