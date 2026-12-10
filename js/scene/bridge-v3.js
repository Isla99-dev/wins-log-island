/*
 * 新岛适配层（M1）
 * ==================
 * 旧岛 island3d.js 把面板需要的东西都挂在 window.Island 上；新岛是 IslandV3，
 * 这里做两件事：
 *   1. 把 window.Island 的旧接口转给 IslandV3 —— 面板代码（js/ui/*、js/game/farm-ui.js）
 *      一个字都不用改，任务清单 / 助手 / 金币 / Wins / 商店 / 本月 / 历史照旧工作。
 *   2. 把旧岛 island3d.js 顺带提供的「面板能力」补齐（否则新岛的面板是残的）：
 *      切页（island:page 事件 + 标签栏点击）、商店列表、本月、历史、金币与今日 Wins 数字、
 *      岛上的气泡标签（锚点 + 遮挡判断）、完成一件事的金币反馈、R6 键盘构图。
 *
 * 这一版还不开放的（留到后面的里程碑）：
 *   陪伴（书桌 / 田园）和农田 = 空实现，点了提示「这一版还没开放」；
 *   商店摆放、小人、树、点击处理、天气昼夜 = 不做。
 */
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var T = function (k, p) { return I18n.t(k, p); };
  var clamp = function (v, a, b) { return Math.max(a, Math.min(b, v)); };
  var esc = function (s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  };

  var A = null;      // IslandV3
  var cv = null;     // 画布
  var labels = [];   // 岛上的气泡标签
  var started = false;
  var page = "tasks";

  /* 商店：和旧岛 island3d.js 同一张表（价格一样；这一版还不能买来摆放） */
  var SHOP = [
    { id: "flowers", price: 20 },
    { id: "bush", price: 25 },
    { id: "pot", price: 30 },
    { id: "bench", price: 40 },
    { id: "lantern", price: 50 },
    { id: "lamp", price: 60 }
  ];
  var PRICE = {};
  SHOP.forEach(function (s) { PRICE[s.id] = s.price; });

  /* ================= 这一版还没开放 ================= */
  function soonText() { return I18n.isEn() ? "Not open in this version yet" : "这一版还没开放"; }
  var toastT = 0;
  function soon() {
    var el = $("farm-toast"); if (!el) return;
    el.textContent = soonText();
    el.classList.add("is-on");
    clearTimeout(toastT);
    toastT = setTimeout(function () { el.classList.remove("is-on"); }, 2400);
  }
  /* ================= 陪伴 / 农田 =================
     书桌场景（M5 第 3 步）：屋里那间小屋的实现接管（js/scene/indoor-v3.js 的 focus*）——
     人走到椅子边坐下、镜头切到书桌、桌上的盆栽随进度长大、做完庆祝。
     还在岛上就先进屋再坐下；屋里没有这套东西才回一句「还没开放」。 */
  var deskApi = {
    on: false,
    enter: function (seatKey, viewKey) {
      var I = window.IndoorV3;
      if (!I || !I.focusEnter) { soon(); return; }
      if (I.active()) { I.focusEnter(seatKey, viewKey); return; }
      I.enter();                                       // 还在岛上：先进屋
      // 进屋要走一遍淡入 + 等家具模型，900ms 常常还没准备好 —— 重试几次，
      // 屋子真的 active 了才坐下来（不然「从岛上开始」会站着不坐）
      var tries = 0;
      var wait = setInterval(function () {
        tries++;
        if (I.active()) { clearInterval(wait); I.focusEnter(seatKey, viewKey); return; }
        if (tries > 40) clearInterval(wait);           // 大约 20 秒还没进去：算了
      }, 500);
    },
    // 「结束整个陪伴」（Companion.quit）→ 盆栽复位；只是出门不走这里（走 IndoorV3.leaveRoom）
    leave: function () { var I = window.IndoorV3; if (I && I.focusLeave) I.focusLeave(true); },
    pose: function (st) { var I = window.IndoorV3; if (I && I.focusPose) I.focusPose(st); },
    progress: function (k) { var I = window.IndoorV3; if (I && I.focusProgress) I.focusProgress(k); },
    startReward: function () { var I = window.IndoorV3; if (I && I.focusReward) I.focusReward(); },
    showPot: function () { var I = window.IndoorV3; if (I && I.focusPot) I.focusPot(); },
    cheer: function () { var I = window.IndoorV3; if (I && I.focusCheer) I.focusCheer(); },
    idle: function (now) { var I = window.IndoorV3; if (I && I.focusIdle) I.focusIdle(now); }
  };
  var farmSceneApi = {
    on: false,
    enter: function () { soon(); },
    leave: function () { },
    pose: function () { },
    progress: function () { },
    startReward: function () { },
    showPot: function () { },
    cheer: function () { }
  };
  var farmApi = {
    sync: function () { },
    work: function (cell, kind, cb) { if (cb) cb(); },
    pop: function () { },
    pickSite: function () { soon(); },
    stopPick: function () { },
    burst: function () { },
    cellPos: function () { return null; },
    cellIndex: function () { return -1; },
    tillable: function () { return []; },
    spot: function () { return null; },
    project: function () { return { x: 0, y: 0, ok: false }; }
  };

  /* ================= 岛上的气泡标签 =================
     旧岛的锚点是 "house" / "tree:<id>" / "area:beach"（岛上的实物）。
     新岛还没有树、也没有海滩 —— 这里做「占位映射」：
       house      → 离镜头最近的那栋房（WorldAnchors 的落脚点）
       tree:<id>  → 小镇果园里离镜头最近的那棵树（坐标取自内容表）
       area:beach → 往码头的南口（town.gate.south）
     M2 / M3 / M4 再接真实位置。 */
  function anchorList() { return (window.WorldAnchors && WorldAnchors.list()) || []; }
  function fruitTrees() {
    var c = window.WorldContent && WorldContent.town && WorldContent.town.data;
    return (c && c.FRUIT) || [];
  }
  function targetXY() {
    var c = A && A.cam ? A.cam() : null;
    return c ? { x: c.tgt[0], z: c.tgt[2] } : { x: 0, z: 0 };
  }
  function anchorXZ(a) { return a && a.cam && a.cam.t ? [a.cam.t[0], a.cam.t[2]] : null; }
  function nearest(list, t, getXZ) {
    var best = null, bd = Infinity;
    list.forEach(function (a) {
      var p = getXZ(a); if (!p) return;
      var d = Math.hypot(p[0] - t.x, p[1] - t.z);
      if (d < bd) { bd = d; best = a; }
    });
    return best;
  }
  function houses() { return anchorList().filter(function (a) { return a.type === "house"; }); }
  function gates() { return anchorList().filter(function (a) { return a.type === "gate"; }); }
  function at(anchor, up) {
    if (!anchor || !anchor.cam || !anchor.cam.t) return null;
    return { x: anchor.cam.t[0], y: anchor.cam.t[1] + up, z: anchor.cam.t[2] };
  }
  function anchorPoint(name) {
    var t = targetXY();
    if (name === "house") {
      var h = nearest(houses(), t, anchorXZ);
      return h ? at(h, 2.4) : null;
    }
    if (name && name.indexOf("tree:") === 0) {
      var fr = fruitTrees();
      if (fr.length) {
        var f = nearest(fr, t, function (p) { return [p.x, p.z]; });
        if (f) return { x: f.x, y: 2.1, z: f.z };
      }
      var h2 = nearest(houses(), t, anchorXZ);
      return h2 ? at(h2, 2.4) : null;
    }
    if (name && name.indexOf("area:") === 0) {
      var g = (window.WorldAnchors && WorldAnchors.get("town.gate.south")) || nearest(gates(), t, anchorXZ);
      return g ? at(g, 2.0) : null;
    }
    return null;
  }
  // 世界坐标 → 屏幕坐标（新岛没暴露 project，这里用渲染用的那只相机算）
  function project(p) {
    if (!p || !window.__bench || !window.__bench.cam || !window.THREE) return null;
    var cam = window.__bench.cam;
    cam.updateMatrixWorld();
    var v = new THREE.Vector3(p.x, p.y, p.z);
    v.project(cam);
    if (v.z > 1 || v.x < -1.05 || v.x > 1.05 || v.y < -1 || v.y > 1) return null;
    var r = cv.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    return { x: r.left + (v.x + 1) / 2 * r.width, y: r.top + (1 - v.y) / 2 * r.height };
  }
  function setLabels(list) {
    var box = $("i3-labels"); if (!box) return;
    labels.forEach(function (l) { l.el.remove(); });
    labels = (list || []).slice(0, 3).map(function (l) {
      var el = document.createElement("div");
      el.className = "i3-label" + (l.kind ? " i3-label--" + l.kind : "");
      var b = document.createElement("b"); b.textContent = l.place; el.appendChild(b);
      el.appendChild(document.createTextNode(" · " + l.text));
      box.appendChild(el);
      return { el: el, at: l.anchor };
    });
  }
  // 标签跟着镜头走 + 被面板挡住就不显示（和旧岛同一套判断）
  var blockAt = 0, blocks = [];
  function stepLabels() {
    var now = performance.now();
    if (now - blockAt > 400) {
      blockAt = now;
      blocks = ["i3-nav", "i3-home", "i3-panel", "i3-status"].map(function (id) { return $(id); })
        .filter(function (e) { return e && e.offsetParent !== null && getComputedStyle(e).opacity !== "0"; })
        .map(function (e) { return e.getBoundingClientRect(); });
    }
    // M5：在屋里的时候，岛上那些气泡标签全藏起来（屋里由室内自己的提示接管）
    var indoor = !!(window.IndoorV3 && IndoorV3.active());
    for (var i = 0; i < labels.length; i++) {
      var l = labels[i];
      if (indoor) { l.el.style.display = "none"; continue; }
      var p = anchorPoint(l.at);
      var s = p ? project(p) : null;
      if (!s) { l.el.style.display = "none"; continue; }
      var w = l.el.offsetWidth || 160;
      var x = clamp(s.x, w / 2 + 8, window.innerWidth - w / 2 - 8);
      var y = s.y;
      var hit = false;
      for (var b = 0; b < blocks.length; b++) {
        var r = blocks[b];
        if (x + w / 2 > r.left && x - w / 2 < r.right && y > r.top && y - 30 < r.bottom) { hit = true; break; }
      }
      l.el.style.display = hit ? "none" : "";
      l.el.style.left = Math.round(x) + "px";
      l.el.style.top = Math.round(y) + "px";
    }
  }
  // 给金币动画用：第一个看得见的标签在屏幕上的位置
  function labelPoint() {
    for (var i = 0; i < labels.length; i++) {
      var l = labels[i];
      if (l.el.style.display === "none") continue;
      var r = l.el.getBoundingClientRect();
      if (!r.width) continue;
      // 落在标签下面一点：标签自己也是浅色玻璃，叠在一起看不清
      return { x: r.left + r.width / 2, y: Math.min(r.bottom + 20, window.innerHeight - 46) };
    }
    return null;
  }

  /* ================= 面板：切页 / 商店 / 本月 / 历史 / 数字 ================= */
  function showPage(p) {
    var panel = $("i3-panel"); if (!panel) return;
    page = p;
    panel.querySelectorAll(".i3-tab").forEach(function (b) {
      var on = b.dataset.page === p;
      b.classList.toggle("is-on", on);
      b.setAttribute("aria-selected", on ? "true" : "false");
    });
    panel.querySelectorAll(".i3-page").forEach(function (el) { el.hidden = el.dataset.page !== p; });
    refresh();
  }
  function refresh() {
    if (!window.Store) return;
    var coins = window.CoinFX ? CoinFX.value() : Store.coins();
    var c = $("i3-coins"); if (c) c.textContent = coins;
    var w = $("i3-wins"); if (w) w.textContent = Store.winsOf().length;
    if (page === "shop") {
      var box = $("i3-shop");
      // M3：商店页由 shop-v3.js 渲染（能买、能摆、余额不够会说明原因）
      if (window.ShopV3 && ShopV3.renderShop) ShopV3.renderShop(box);
      else if (box) {
        box.innerHTML = SHOP.map(function (s) {
          return '<div class="i3-item"><span>' + esc(T("i3.item." + s.id)) + "<small>" + esc(T("i3.item." + s.id + "Note")) +
            '</small></span><b>' + s.price + '</b><button class="i3-btn" type="button" data-buy="' + s.id + '"' +
            (coins < s.price ? " disabled" : "") + ">" + esc(T("i3.buy")) + "</button></div>";
        }).join("") + '<p class="i3-note">' + esc(T("i3.shopNote")) + "</p>";
        box.querySelectorAll("[data-buy]").forEach(function (x) {
          x.onclick = function () { soon(); };
        });
      }
    } else if (page === "month") {
      var m = $("i3-month");
      if (m && window.History) History.renderMonth(m);
    } else if (page === "history") {
      var h = $("i3-history");
      if (h && window.History) History.renderCalendar(h);
    }
  }

  /* ================= 镜头 / 区域按钮 ================= */
  function turn(dir) {
    if (!A) return;
    var c = A.cam();
    A.look(null, null, c.theta + dir * Math.PI / 4, null);
  }
  function zoomBy(k) {
    if (!A) return;
    var z = A.zoom();
    A.zoomTo(z.d * k);
  }
  function gotoRegion(id) {
    if (!A || !window.World || !window.WorldRegionsMgr) return;
    var r = World.regionById(id); if (!r) return;
    var c = WorldRegionsMgr.centerOf(r);
    /* 镜头是跟着小人走的 → 飞过去以后，镜头落在「人站的地方 + 后面一段」。
       距离给大了，镜头会飞出区域边界，钻进边界的树墙里 —— 满屏树冠，什么都看不见。
       所以：目标改成「人在这个区里站的位置」，距离按「还能往后退多少米」算。 */
    var spot = (window.CharsV3 && CharsV3.regionSpot) ? CharsV3.regionSpot(id) : null;
    if (!spot) { A.look([c.x, 1.6, c.z], 46, 0, 0.12); return; }
    var rad = r.radius || 48;
    var back = (c.z + rad - 10) - spot.z;      // 往南（镜头退的方向）还有多少米
    var d = Math.max(12, Math.min(46, back));
    A.look([spot.x, 1.6, spot.z], d, 0, 0.12);
  }
  function bindCtrl() {
    var rotl = $("i3-rotl"), rotr = $("i3-rotr"), zin = $("i3-zin"), zout = $("i3-zout");
    if (rotl) rotl.onclick = function () { turn(1); };
    if (rotr) rotr.onclick = function () { turn(-1); };
    if (zin) zin.onclick = function () { zoomBy(1 / 1.3); };
    if (zout) zout.onclick = function () { zoomBy(1.3); };
    var box = $("i3-areas");
    if (box) {
      var open = (window.World && World.Regions ? World.Regions : []).filter(function (r) { return r.state === "open"; });
      box.innerHTML = open.map(function (r) {
        return '<button class="i3-btn" type="button" data-region="' + r.id + '">' +
          esc(I18n.isEn() ? (r.name && r.name.en) : (r.name && r.name.zh)) + "</button>";
      }).join("");
      box.addEventListener("click", function (e) {
        var b = e.target.closest("[data-region]"); if (!b) return;
        gotoRegion(b.dataset.region);
        box.querySelectorAll(".i3-btn").forEach(function (x) { x.classList.toggle("is-on", x === b); });
      });
    }
    var hide = $("i3-hide"), show = $("i3-show"), view = $("view-island");
    if (hide) hide.onclick = function () { if (view) view.classList.add("is-bare"); };
    if (show) show.onclick = function () { if (view) view.classList.remove("is-bare"); };
  }
  function bindKeys() {
    document.addEventListener("keydown", function (e) {
      var view = $("view-island");
      if (!view || view.hidden) return;
      if (document.body.classList.contains("has-modal")) return;
      if (/INPUT|TEXTAREA|SELECT|BUTTON/.test(e.target.tagName)) return;
      if (e.key === "h" || e.key === "H") { view.classList.toggle("is-bare"); return; }
      if (e.key === "ArrowLeft") { turn(1); e.preventDefault(); }
      if (e.key === "ArrowRight") { turn(-1); e.preventDefault(); }
    });
  }

  /* ================= R6：键盘弹出时锁住画布宽高比 =================
     手机上弹出键盘 → 布局视口变矮 → 画布变矮 → 相机宽高比变了 → fov 变了 → 构图一跳。
     这里在键盘开着的时候把画布的高度钉在弹出前的样子（宽高比不变 → fov 不变 → 构图不动），
     键盘收起后再放开、让小岛按新尺寸重算一次。
     gesture.js / collide.js / cammath.js 一个字没动。 */
  var kbLock = false, lockH = 0, focusIn = false;
  // 等 ms 毫秒（用 rAF 计时：后台标签页里 setTimeout 会被降频到 1Hz）
  function after(ms, fn) {
    var t0 = performance.now();
    (function w() {
      if (performance.now() - t0 >= ms) { fn(); return; }
      requestAnimationFrame(w);
    })();
  }
  function lockCanvas() {
    if (kbLock || !cv) return;
    var h = cv.clientHeight; if (!h) return;
    lockH = h; kbLock = true;
    cv.style.height = h + "px";
  }
  function unlockCanvas() {
    if (!kbLock || !cv) return;
    kbLock = false; lockH = 0;
    cv.style.height = "";
    after(60, function () {
      try { window.dispatchEvent(new Event("resize")); } catch (e) { }
    });
  }
  function kbOpen() {
    var vv = window.visualViewport; if (!vv) return false;
    return (window.innerHeight - vv.height - vv.offsetTop) > 80;
  }
  function onViewport() {
    if (kbOpen()) lockCanvas();
    else if (!focusIn) unlockCanvas();
  }
  function bindViewport() {
    document.addEventListener("focusin", function (e) {
      if (!/INPUT|TEXTAREA/.test(e.target.tagName)) return;
      focusIn = true;
      lockCanvas();          // 键盘还没弹出来就先钉住，别等它弹
    });
    document.addEventListener("focusout", function () {
      focusIn = false;
      after(350, function () { if (!focusIn && !kbOpen()) unlockCanvas(); });
    });
    if (window.visualViewport) {
      window.visualViewport.addEventListener("resize", onViewport);
      window.visualViewport.addEventListener("scroll", onViewport);
    }
    window.addEventListener("orientationchange", function () {
      after(300, function () { if (!focusIn && !kbOpen()) unlockCanvas(); });
    });
  }

  /* ================= 事件接线 ================= */
  function bindPanel() {
    var panel = $("i3-panel");
    if (panel) {
      var tabs = panel.querySelector(".i3-tabs");
      if (tabs) tabs.addEventListener("click", function (e) {
        var b = e.target.closest(".i3-tab"); if (b) showPage(b.dataset.page);
      });
    }
    document.addEventListener("island:page", function (e) {
      var p = e.detail && e.detail.page; if (!p) return;
      showPage(p);
      var el = panel && panel.querySelector('.i3-page[data-page="' + p + '"]');
      if (el) el.scrollTop = 0;
    });
    document.addEventListener("wins:ask", function () { showPage("helper"); });
    document.addEventListener("farm:change", function () { refresh(); });
    document.addEventListener("shop:change", function () { refresh(); });   // M3：买完/放完刷新状态条和商店页
    document.addEventListener("wins:change", function (e) {
      var d = e.detail || {}, type = d.type;
      if (type === "complete") {
        if (window.CoinFX) CoinFX.complete(1);
        if (window.CharsV3) CharsV3.celebrate();     // 小人庆祝一下（只做动作，不改别的）
      }
      else if (type === "undo" || type === "remove") { if (window.CoinFX) CoinFX.rollback(); }
      else refresh();
    });
  }

  /* ================= 启动 ================= */
  function start() {
    if (started) return;
    started = true;
    cv = $("island3d");
    A = window.IslandV3;
    if (!A || !cv) return;
    // 旧岛存档一次性导入（和 island3d.js 一样）：两个世界的金币口径才一致
    try { if (window.Store && Store.importIsland3d) Store.importIsland3d(PRICE); } catch (e) { }
    if (window.CoinFX) {
      CoinFX.init({
        get: function () { return Store.coins(); },
        onDone: function () { refresh(); }
      });
    }
    bindPanel();
    bindCtrl();
    bindKeys();
    bindViewport();
    A.start(cv);
    if (window.CharsV3 && CharsV3.start) CharsV3.start();   // M2：小人和猫（小镇区才有）
    if (window.FarmV3 && FarmV3.start) FarmV3.start();       // M3.6：农田牧场区的农田
    if (window.ShopV3 && ShopV3.start) ShopV3.start();           // M3：商店 + 摆放
    if (window.ClickV3 && ClickV3.start) ClickV3.start();       // M3：点按检测 + 信息卡
    showPage("tasks");
    refresh();
    var qpg = /[#&]page=(\w+)/.exec(location.hash);
    if (qpg) showPage(qpg[1]);
    (function loop() { requestAnimationFrame(loop); stepLabels(); })();
  }

  /* window.Island —— 面板只认这一个接口 */
  window.Island = {
    init: function () { start(); },
    camInfo: function () {
      if (!A) return null;
      var c = A.cam(), z = A.zoom();
      var out = { x: c.tgt[0], y: c.tgt[1], z: c.tgt[2], dist: c.dist, theta: c.theta, phi: c.phi, fov: z.fov, world: "v3" };
      // 旧岛的 camInfo 里还有 me / meFace / cat（面板没用，是测试脚本和调试用的），
      // 这里照旧给上，免得别的地方读到 undefined
      if (window.CharsV3 && CharsV3.state) {
        var st = CharsV3.state();
        out.me = st.me; out.meFace = st.meFace; out.cat = st.cat;
      }
      return out;
    },
    desk: function () { return deskApi; },
    sprout: function () { },          // 种树是 M4 的事
    // M3.6：农田接到新岛 —— 面板 farm-ui.js 靠这两个接口开田 / 播种 / 收割
    farm: function () { return window.FarmV3 ? FarmV3.api() : farmApi; },
    farmScene: function () { return window.FarmV3 ? FarmV3.sceneApi() : farmSceneApi; },
    setLabels: function (l) { setLabels(l); },
    relayout: function () { stepLabels(); }
  };

  window.IslandBridge = {
    start: start,
    labelPoint: labelPoint,
    charPoint: function () { return window.CharsV3 && CharsV3.headPoint ? CharsV3.headPoint() : null; },
    soon: soon
  };
})();
