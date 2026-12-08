/*
 * 陪伴模式（第 2 期）· 先做「书桌」场景的「专注陪伴」
 *
 * 流程：
 *   打开（任务页的「🪑 一起做」，或手机收起栏里点「下一件」）→ 选在哪儿陪你（三张大场景卡片：书桌 / 田园 / 办公室，
 *     后两个暂时「快来了」）、做哪件事（今天的任务 + 写一件新的）、多久（15 / 25 / 45 / 不计时 / 自定义）
 *   → 点「开始」：镜头飞进小木屋（屋顶和两面墙藏起来），小人坐到书桌前；
 *     这一刻就有奖励：一颗种子落进书桌上的小花盆、冒芽，小人站起来欢呼一下（奖励开始，不只奖励完成）
 *   → 计时（倒计时；不计时就正着数），小芽跟着进度长高
 *   → 底部三个按钮：
 *       ✓ 做完了       ：这件事记进今天的 Wins（小岛种树、+1、+10 金币），小人欢呼，显示这次专注了多久
 *       ✂ 太难了，拆小一点：计时先暂停，打开小助手，让它帮你拆；拆完点「继续」
 *       ☕ 先歇 5 分钟  ：休息倒计时 5 分钟（小人去打会儿游戏），歇完问你要不要回来
 *   → 计时到了不会硬停：提示「时间到啦，做到哪儿都算数」，可以做完了 / 再来 5 分钟 / 先歇
 *
 * 状态存在 localStorage 的 winslog-companion（刷新页面后接着计时）；界面文字都在 js/ui/i18n.js 的 comp.*。
 * 以后的「探索陪伴」「田园」「办公室」共用这套计时器和底部按钮。
 */
var Companion = (function () {
  var $ = function (id) { return document.getElementById(id); };
  var T = function (k, p) { return I18n.t(k, p); };
  var KEY = "winslog-companion";
  var BREAK_MS = 5 * 60 * 1000;

  // s = { text, minutes(0=不计时), scene, state: "run"|"pause"|"break"|"timeup"|"done", acc(已专注毫秒), runAt, breakEnd, startedAt }
  var s = null, tick = 0, pick = { text: "", minutes: 25, custom: false, scene: "desk", pose: "desk", view: "face" };

  function save() {
    try { if (s) localStorage.setItem(KEY, JSON.stringify(s)); else localStorage.removeItem(KEY); } catch (e) {}
    document.dispatchEvent(new CustomEvent("companion:change", { detail: { state: s && s.state } })); // 主界面的小岛标签跟着变
  }
  function load() { try { return JSON.parse(localStorage.getItem(KEY)); } catch (e) { return null; } }
  function desk() { return window.Island && Island.desk && Island.desk(); }
  // 当前场景：小屋书桌 / 田园（岛上的田）。田园里镜头留在岛上，人站在田边，计时照跑。
  function scene() {
    if (pick.scene === "farm") return window.Island && Island.farmScene ? Island.farmScene() : null;
    return desk();
  }
  function focusedMs() { return s ? s.acc + (s.state === "run" ? Date.now() - s.runAt : 0) : 0; }
  function mmss(ms) {
    var t = Math.max(0, Math.round(ms / 1000)), h = Math.floor(t / 3600), m = Math.floor(t % 3600 / 60), x = t % 60;
    return (h ? h + ":" + (m < 10 ? "0" : "") : "") + m + ":" + (x < 10 ? "0" : "") + x;
  }

  /* ---------------- 选任务和时长 ---------------- */
  function openSetup(preText, scene) {
    if (s) { showHud(); return; } // 已经在陪伴中：直接回到计时
    var todos = Store.todosOf();
    pick.text = preText || (todos[0] && todos[0].text) || "";
    // M5 第 3 步：屋里只有「书桌」这一种场景 → 锁定书桌、隐藏场景卡片。
    // 但**别覆盖玩家之前在岛上选的场景**（覆盖了的话：岛上选了田园 → 进屋点一次
    // 一起做 → 退出去，下次打开就变成书桌了）。屋里点进来时沿用当前选择。
    var inRoom = !!(window.IndoorV3 && IndoorV3.active && IndoorV3.active());
    var lockDesk = scene === "desk" && inRoom;
    if (lockDesk) pick.scene = "desk";
    document.body.classList.toggle("comp-desk-only", lockDesk);
    // 「坐哪儿」「怎么陪」两行的显隐放在 paintSetup 里（姿势/场景变了要跟着变）
    var list = $("comp-tasks"); list.innerHTML = "";
    todos.slice(0, 8).forEach(function (t) {
      var b = document.createElement("button");
      b.type = "button"; b.className = "chip comp-task"; b.textContent = t.text; b.dataset.text = t.text;
      list.appendChild(b);
    });
    $("comp-tasks-empty").hidden = todos.length > 0;
    $("comp-new").value = todos.some(function (t) { return t.text === pick.text; }) ? "" : pick.text;
    paintSetup();
    $("comp-setup").hidden = false;
    document.body.classList.add("comp-choosing");
  }
  function closeSetup() { $("comp-setup").hidden = true; document.body.classList.remove("comp-choosing", "comp-desk-only"); }
  function paintSetup() {
    $("comp-tasks").querySelectorAll(".comp-task").forEach(function (b) { b.classList.toggle("is-on", b.dataset.text === pick.text && !$("comp-new").value.trim()); });
    var custom = pick.custom;
    $("comp-mins").querySelectorAll("[data-min]").forEach(function (b) {
      var v = b.dataset.min; b.classList.toggle("is-on", v === "custom" ? custom : +v === pick.minutes);
    });
    $("comp-custom").hidden = !custom;
    if (custom && document.activeElement !== $("comp-custom-n")) $("comp-custom-n").value = pick.minutes;
    $("comp-scenes").querySelectorAll("[data-scene]").forEach(function (b) {
      var on = b.dataset.scene === pick.scene;
      b.classList.toggle("is-on", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });
    // M5 第 3 步：「坐哪儿」—— 只有书桌场景才有这一问
    var showPose = (pick.scene === "desk");
    var qp = $("comp-q-pose"), cs = $("comp-seats");
    if (qp) qp.hidden = !showPose;
    if (cs) cs.hidden = !showPose;
    var seats = $("comp-seats");
    if (seats) seats.querySelectorAll("[data-seat]").forEach(function (b) {
      var on = b.dataset.seat === pick.pose;
      b.classList.toggle("is-on", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });
    // M5 第 4 步：「怎么陪」（并肩 / 面对面）—— 只有书桌这个座位有
    var showView = (pick.scene === "desk" && pick.pose === "desk");
    var qv = $("comp-q-view"), cv = $("comp-views");
    if (qv) qv.hidden = !showView;
    if (cv) cv.hidden = !showView;
    if (cv) cv.querySelectorAll("[data-view]").forEach(function (b) {
      var on = b.dataset.view === pick.view;
      b.classList.toggle("is-on", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });
    var text = $("comp-new").value.trim() || pick.text;
    $("comp-go").disabled = !text;
  }

  /* ---------------- 开始 ---------------- */
  function start() {
    var typed = $("comp-new").value.trim(), text = typed || pick.text;
    if (!text) return;
    if (typed && !Store.todosOf().some(function (t) { return t.text === typed; })) Tasks.addMany([typed]); // 新写的事也放进今日任务
    var mins = pick.custom ? Math.max(1, Math.min(180, Math.round(+$("comp-custom-n").value || 30))) : pick.minutes;
    s = { text: text, minutes: mins, scene: pick.scene, state: "run", acc: 0, runAt: Date.now(), startedAt: Date.now(), breakEnd: 0 };
    save();
    closeSetup();
    enterScene(true);
  }
  function enterScene(reward) {
    document.body.classList.add("is-companion");
    if (window.Sheet && document.body.classList.contains("layout-portrait")) Sheet.go("peek");
    var d = scene();
    if (d) {
      d.enter(pick.scene === "desk" ? pick.pose : null,
              pick.scene === "desk" ? pick.view : null);
      if (reward) setTimeout(function () { if (d.startReward) d.startReward(); }, 1000);
      else if (d.showPot) d.showPot();
    }
    if (reward) Sound.play("grow");
    showHud();
    clearInterval(tick); tick = setInterval(render, 250);
    render();
  }
  function showHud() { $("comp-hud").hidden = false; document.body.classList.add("is-companion"); render(); }

  /* ---------------- 底部按钮 ---------------- */
  function done() {
    if (!s) return;
    var ms = focusedMs();
    s.acc = ms; s.state = "done"; save();
    Tasks.recordDone([s.text]); // 记进今天的 Wins：小岛种树、冲出 +1、+10 金币
    var d = scene(); if (d) d.cheer();
    $("comp-done-text").textContent = T("comp.doneText", { text: s.text, n: Math.max(1, Math.round(ms / 60000)) });
    render();
  }
  function tooHard() {
    if (!s) return;
    pause();
    document.body.classList.add("comp-asking"); // 让面板露出来，和小助手聊
    document.dispatchEvent(new CustomEvent("wins:ask", { detail: { text: T("tasks.splitRequest", { text: s.text }) } }));
    if (window.Sheet && document.body.classList.contains("layout-portrait")) Sheet.go("full");
  }
  function pause() {
    if (!s || s.state !== "run") return;
    s.acc = focusedMs(); s.state = "pause"; save();
    var d = scene(); if (d) d.pose("sit");
    render();
  }
  function resume() {
    if (!s) return;
    document.body.classList.remove("comp-asking");
    if (window.Sheet && document.body.classList.contains("layout-portrait")) Sheet.go("peek");
    s.state = "run"; s.runAt = Date.now(); s.breakEnd = 0; save();
    var d = scene(); if (d) d.pose("type");
    render();
  }
  function takeBreak() {
    if (!s) return;
    if (s.state === "run") s.acc = focusedMs();
    s.state = "break"; s.breakEnd = Date.now() + BREAK_MS; save();
    var d = scene(); if (d) d.pose("game");
    render();
  }
  function moreFive() { if (!s) return; s.minutes = Math.ceil(focusedMs() / 60000) + 5; resume(); }
  /* 出门：只离开小屋，**不结束专注计时**。
     计时条留在屏幕上，盆栽进度照常；回到屋里再进去接着看同一个计时。
     「结束整个陪伴」是另一件事（专注卡右上角的 × → quit）。 */
  function leaveRoom() {
    var I = window.IndoorV3;
    if (I && I.leaveRoom) { I.leaveRoom(); return; }
    // 没有小屋可退（比如旧世界）→ 退回结束陪伴
    quit();
  }
  function quit() {
    clearInterval(tick); tick = 0;
    s = null; save();
    $("comp-hud").hidden = true;
    document.body.classList.remove("is-companion", "comp-asking");
    var d = scene(); if (d) d.leave();   // 结束专注区（盆栽复位）
    // 文案是「结束陪伴，回到小岛」→ 真的要回小岛
    var I = window.IndoorV3;
    if (I && I.active && I.active() && I.leaveRoom) I.leaveRoom();
  }

  /* ---------------- 每 0.25 秒画一次 ---------------- */
  function render() {
    if (!s) return;
    var hud = $("comp-hud"), ms = focusedMs(), now = Date.now(), d = scene();
    // 计时到了：不硬停，问一下
    if (s.state === "run" && s.minutes && ms >= s.minutes * 60000) {
      s.acc = s.minutes * 60000; s.state = "timeup"; save();
      if (d) d.pose("sit");
      Sound.play("done");
      ms = s.acc;
    }
    if (s.state === "break" && now >= s.breakEnd) { s.state = "pause"; s.breakEnd = 0; save(); if (d) d.pose("sit"); Sound.play("add"); }
    hud.dataset.state = s.state;
    // 当前视角（并肩 / 面对面）—— .comp-fg 的虚化前景只在面对面时显示
    hud.dataset.view = (window.IndoorV3 && IndoorV3.focusView) ? IndoorV3.focusView() : "face";
    $("comp-task").textContent = s.text;
    var big, label;
    if (s.state === "break") { big = mmss(s.breakEnd - now); label = T("comp.stateBreak"); }
    else if (s.state === "done") { big = mmss(ms); label = T("comp.stateDone"); } // 做完了：显示这次一共专注了多久
    else if (s.minutes) { big = mmss(s.minutes * 60000 - ms); label = T(s.state === "pause" ? "comp.statePause" : s.state === "timeup" ? "comp.stateTimeup" : s.state === "done" ? "comp.stateDone" : "comp.stateRun"); }
    else { big = mmss(ms); label = T(s.state === "pause" ? "comp.statePause" : s.state === "done" ? "comp.stateDone" : "comp.stateFree"); }
    $("comp-time").textContent = big;
    $("comp-state").textContent = label;
    var k = s.minutes ? Math.min(1, ms / (s.minutes * 60000)) : Math.min(1, ms / (25 * 60000));
    $("comp-bar").style.width = (k * 100).toFixed(1) + "%";
    if (d) d.progress(k);
    paintMenu();
    // 不同状态下显示哪一排按钮
    $("comp-btns-run").hidden = !(s.state === "run");
    $("comp-btns-pause").hidden = !(s.state === "pause" || s.state === "break");
    $("comp-btns-timeup").hidden = s.state !== "timeup";
    $("comp-btns-done").hidden = s.state !== "done";
    $("comp-resume").textContent = T(s.state === "break" ? "comp.backEarly" : "comp.resume");
    $("comp-pause-hint").textContent = s.state === "break" ? T("comp.breakHint") : T(document.body.classList.contains("comp-asking") ? "comp.askHint" : "comp.pauseHint");
  }

  /* ---------- 计时卡右上角的菜单（换个姿势 / 换个视角）---------- */
  function paintMenu() {
    var list = $("comp-menu-seats");
    var cur = (window.IndoorV3 && IndoorV3.focusSeat) ? IndoorV3.focusSeat() : "desk";
    if (list) list.querySelectorAll("[data-seat]").forEach(function (b) {
      var on = b.dataset.seat === cur;
      b.classList.toggle("is-on", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });
    // 视角一节：只有书桌这个座位有（沙发 / 床上是纯 3D，没有屏幕空间的前景层）
    var mv = $("comp-menu-views"), mh = $("comp-menu-view-h");
    var curView = (window.IndoorV3 && IndoorV3.focusView) ? IndoorV3.focusView() : "face";
    var showV = (cur === "desk");
    if (mv) mv.hidden = !showV;
    if (mh) mh.hidden = !showV;
    if (mv) mv.querySelectorAll("[data-view]").forEach(function (b) {
      var on = b.dataset.view === curView;
      b.classList.toggle("is-on", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });
  }
  function closeMenu() {
    var m = $("comp-menu"), btn = $("comp-menu-btn");
    if (!m) return;
    m.hidden = true;
    if (btn) btn.setAttribute("aria-expanded", "false");
  }
  function init() {
    if (!$("comp-setup")) return;
    // 默认场景：岛上有田就去田园陪你看麦子，没有就去小屋
    pick.scene = (window.Farm && Farm.fields && Farm.fields().length) ? "farm" : "desk";
    // 放到 <body> 最外层：不然在手机竖屏时会被小岛那一层（抽屉）盖住
    document.body.appendChild($("comp-setup")); document.body.appendChild($("comp-hud"));
    // 选任务、时长、场景
    $("comp-tasks").addEventListener("click", function (e) { var b = e.target.closest(".comp-task"); if (!b) return; pick.text = b.dataset.text; $("comp-new").value = ""; paintSetup(); });
    $("comp-new").addEventListener("input", paintSetup);
    $("comp-mins").addEventListener("click", function (e) {
      var b = e.target.closest("[data-min]"); if (!b) return;
      pick.custom = b.dataset.min === "custom";
      if (pick.custom) { pick.minutes = +$("comp-custom-n").value || 30; setTimeout(function () { $("comp-custom-n").focus(); }, 0); }
      else pick.minutes = +b.dataset.min;
      paintSetup();
    });
    $("comp-custom-n").addEventListener("input", function () { var v = Math.round(+this.value); if (v >= 1) pick.minutes = v; });
    $("comp-scenes").addEventListener("click", function (e) { var b = e.target.closest("[data-scene]"); if (!b || b.disabled) return; pick.scene = b.dataset.scene; paintSetup(); });
    // M5 第 3 步：坐哪儿（书桌场景）
    var seatsEl = $("comp-seats");
    if (seatsEl) seatsEl.addEventListener("click", function (e) {
      var b = e.target.closest("[data-seat]"); if (!b || b.disabled) return;
      pick.pose = b.dataset.seat; paintSetup();
    });
    // M5 第 4 步：怎么陪（并肩 / 面对面）
    var viewsEl = $("comp-views");
    if (viewsEl) viewsEl.addEventListener("click", function (e) {
      var b = e.target.closest("[data-view]"); if (!b || b.disabled) return;
      pick.view = b.dataset.view; paintSetup();
    });
    $("comp-go").addEventListener("click", start);
    $("comp-cancel").addEventListener("click", closeSetup);
    // 计时界面的按钮
    $("comp-done").addEventListener("click", done);
    $("comp-hard").addEventListener("click", tooHard);
    $("comp-break").addEventListener("click", takeBreak);
    $("comp-resume").addEventListener("click", resume);
    $("comp-t-done").addEventListener("click", done);
    $("comp-t-more").addEventListener("click", moreFive);
    $("comp-t-break").addEventListener("click", takeBreak);
    $("comp-p-done").addEventListener("click", done);
    $("comp-home").addEventListener("click", leaveRoom);
    // 计时卡右上角的菜单：换个姿势（以后并列肩 / 面对面两种视角也放这儿）
    var menuBtn = $("comp-menu-btn"), menu = $("comp-menu");
    if (menuBtn && menu) {
      menuBtn.addEventListener("click", function () {
        var open = menu.hidden;
        menu.hidden = !open;
        menuBtn.setAttribute("aria-expanded", open ? "true" : "false");
        if (open) paintMenu();
      });
      var menuViews = $("comp-menu-views");
      if (menuViews) menuViews.addEventListener("click", function (e) {
        var b = e.target.closest("[data-view]"); if (!b) return;
        // 换视角：计时不重置（走 focusSetMode）
        if (window.IndoorV3 && IndoorV3.focusSetMode) IndoorV3.focusSetMode(b.dataset.view);
        closeMenu();
      });
      var menuSeats = $("comp-menu-seats");
      if (menuSeats) menuSeats.addEventListener("click", function (e) {
        var b = e.target.closest("[data-seat]"); if (!b || b.disabled) return;
        // 换座位：计时不重置（走 focusSetSeat，不走 focusLeave/focusEnter）
        if (window.IndoorV3 && IndoorV3.focusSetSeat) IndoorV3.focusSetSeat(b.dataset.seat);
        closeMenu();
      });
      document.addEventListener("click", function (e) {
        if (menu.hidden) return;
        if (menu.contains(e.target) || menuBtn.contains(e.target)) return;
        closeMenu();
      });
    }
    $("comp-quit").addEventListener("click", quit);
    // Esc：先关选任务面板；在屋里 → 出门（桌面端快捷键）
    document.addEventListener("keydown", function (e) {
      if (e.key !== "Escape") return;
      if (!$("comp-setup").hidden) { closeSetup(); return; }
      var I = window.IndoorV3;
      if (I && I.active && I.active() && I.leaveRoom) { e.preventDefault(); I.leaveRoom(); }
    });
    // 入口
    $("comp-open").addEventListener("click", function () { openSetup(); });
    document.addEventListener("companion:start", function (e) { openSetup(e.detail && e.detail.text); });
    // 刷新页面前在陪伴中：接着来（12 小时以内）。
    // M5：屋里 / 屋外是两个场景了 —— 刷新后**不自动进屋**（那是「卡在屋里」），
    // 只把计时接上（计时条留在屏幕上），用户自己点「进去坐坐」再进去。
    var old = load();
    if (old && old.state && old.state !== "done" && Date.now() - old.startedAt < 12 * 3600 * 1000) {
      s = old;
      setTimeout(function () {
        document.body.classList.add("is-companion");
        showHud();
        clearInterval(tick); tick = setInterval(render, 250);
        render();
      }, 1200);
    } else if (old) { s = null; save(); }
    if (/[#&]companion\b/.test(location.hash)) setTimeout(function () { openSetup(); }, 600); // 截图检查用
  }

  return { init: init, open: openSetup, quit: quit, leaveRoom: leaveRoom, state: function () { return s; } };
})();
