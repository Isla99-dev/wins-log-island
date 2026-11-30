/*
 * 主界面（改版）：打开 5 秒内看懂「这是一个陪我做事、帮我看见自己做到了什么的小岛」
 *
 * 横屏 / 电脑：
 *   左边竖排导航：小岛 / 说出来 / 一起做 / 更多（今日清单、商店、本月、历史、世界地图、镜头和天气、结束今天）
 *   上面中间状态条：今日 Wins / 累计 Wins / 金币
 *   右边一栏：小助手卡片（按时间和最近的 Wins 打招呼 + 三个快捷回复 + 输入框）、今天的 Wins（小胶囊）、大的「一起做」按钮
 *   小岛上最多 3 个气泡标签，把现实和小岛连起来（「小屋 · 你在做……」「论文之树 · 刚长成」……）
 * 竖屏 / 手机：小助手卡片和导航图标放进底部抽屉的收起栏，「一起做」悬浮在右下角
 * 手机横屏（横着且高度 ≤ 500）：导航缩成图标条，小助手和 Wins 收进右边可以展开的侧栏；打字时侧栏铺满整屏
 *
 * 视图：home（小岛）/ talk（说出来 = 原来的助手页）/ page（更多里的某一页，原来的任务 / 商店 / 本月 / 历史）
 * 原来的面板 #i3-panel 还在，用来显示 talk 和 page；home 时收起来。
 */
var Home = (function () {
  var $ = function (id) { return document.getElementById(id); };
  var T = function (k, p) { return I18n.t(k, p); };
  var view = "home", page = null;
  var PHONE_LAND = "(orientation: landscape) and (max-height: 500px)";

  function portrait() { return document.body.classList.contains("layout-portrait"); }
  function phoneLand() { return window.matchMedia && matchMedia(PHONE_LAND).matches; }
  function short(t, n) { t = String(t || ""); n = n || 14; return t.length > n ? t.slice(0, n) + "…" : t; }

  /* ---------------- 视图切换 ---------------- */
  function setView(v, pg, fromSheet) {
    view = v; page = v === "page" ? pg : v === "talk" ? "helper" : null;
    document.body.dataset.hv = v;
    $("i3-nav").querySelectorAll(".nav-btn").forEach(function (b) {
      b.classList.toggle("is-on", b.dataset.go === (v === "page" ? "more" : v));
    });
    $("i3-back").hidden = v === "home";
    closeMore();
    if (page) document.dispatchEvent(new CustomEvent("island:page", { detail: { page: page } }));
    if (portrait() && window.Sheet && !fromSheet) Sheet.go(v === "home" ? "peek" : "full");
    if (v === "talk" && !portrait() && !phoneLand()) setTimeout(function () { var i = $("chat-input"); if (i) i.focus(); }, 60);
    if (v === "home") { document.body.classList.remove("side-open"); $("i3-side-toggle").setAttribute("aria-expanded", "false"); $("i3-side-toggle").innerHTML = Icons.svg("chat", 18); }
    document.dispatchEvent(new CustomEvent("home:view", { detail: { view: v, page: page } }));
    refreshLabels();
  }

  /* ---------------- 「更多」菜单 ---------------- */
  function openMore() {
    var m = $("i3-more"), b = $("i3-nav").querySelector('[data-go="more"]');
    m.hidden = false; b.setAttribute("aria-expanded", "true");
    var r = b.getBoundingClientRect();
    if (portrait()) { m.style.left = "50%"; m.style.top = "auto"; m.style.bottom = (r.height + 24 + (window.innerHeight - r.bottom)) + "px"; m.style.transform = "translateX(-50%)"; }
    else { m.style.left = (r.right + 10) + "px"; m.style.top = Math.max(8, r.top - 40) + "px"; m.style.bottom = "auto"; m.style.transform = ""; }
  }
  function closeMore() { $("i3-more").hidden = true; $("i3-nav").querySelector('[data-go="more"]').setAttribute("aria-expanded", "false"); }
  function moreItem(k) {
    closeMore();
    if (k === "map") { var t = document.querySelector('.tab[data-view="map"]'); if (t) t.click(); return; }
    if (k === "camera") { document.body.classList.toggle("ctrl-open"); return; }
    if (k === "endday") { var e = $("end-day"); if (e) e.click(); return; }
    // 开田：不是单独一页，是让用户到岛上点一块空地
    if (k === "farm") { if (window.FarmUI) FarmUI.startDig(); return; }
    setView("page", k);
  }

  /* ---------------- 状态条、小助手、今天的 Wins ---------------- */
  function renderStatus() {
    $("st-today").textContent = Store.winsOf().length;
    $("st-total").textContent = Store.allWins().length;
    $("st-coins").textContent = Store.coins();
    var w = $("st-wheat"); if (w) w.textContent = window.Farm ? Farm.wheat() : 0;   // 经营玩法：库存里的小麦
  }

  // 按时间、今天最近的一件 Win、电量打招呼
  function greeting() {
    var h = new Date().getHours();
    var part = h < 5 ? "night" : h < 11 ? "morning" : h < 14 ? "noon" : h < 18 ? "afternoon" : h < 22 ? "evening" : "night";
    var wins = Store.winsOf(), last = wins[wins.length - 1], energy = Store.userMeta().energy;
    var s = T("greet." + part);
    s += last ? T("greet.lastWin", { win: short(last.text, 16) }) : T("greet.noWin");
    s += T(energy === "low" ? "greet.askLow" : part === "night" || (part === "evening" && h >= 21) ? "greet.askNight" : "greet.ask");
    return s;
  }
  function chips() {
    var h = new Date().getHours(), todo = Store.todosOf()[0];
    if (h >= 21 || h < 5) return [T("hchip.today"), T("hchip.tired"), T("hchip.tomorrow")];
    return [T("hchip.done"), T("hchip.stuck"), todo ? T("hchip.continue", { text: short(todo.text, 10) }) : T("hchip.plan")];
  }
  function renderCard() {
    $("hcard-say").textContent = greeting();
    var box = $("hcard-chips"); box.innerHTML = "";
    chips().forEach(function (t) {
      var b = document.createElement("button"); b.type = "button"; b.className = "chip"; b.textContent = t;
      b.addEventListener("click", function () { say(t); });
      box.appendChild(b);
    });
  }
  function renderWins() {
    var wins = Store.winsOf(), box = $("wcard-pills");
    $("wcard-n").textContent = wins.length;
    box.innerHTML = "";
    wins.slice().reverse().slice(0, 12).forEach(function (w) {
      var p = document.createElement("span"); p.className = "wpill"; p.textContent = short(w.text, 12); p.title = w.text;
      box.appendChild(p);
    });
    if (wins.length > 12) { var m = document.createElement("span"); m.className = "wpill wpill--more"; m.textContent = "+" + (wins.length - 12); box.appendChild(m); }
    $("wcard-empty").hidden = wins.length > 0;
  }

  // 输入框 / 快捷回复：切到「说出来」，把这句话交给聊天面板
  function say(text) {
    text = String(text || "").trim(); if (!text) return;
    setView("talk");
    document.dispatchEvent(new CustomEvent("wins:ask", { detail: { text: text } }));
  }

  /* ---------------- 小岛上的气泡标签（最多 3 个） ---------------- */
  function refreshLabels() {
    if (!window.Island || !Island.setLabels) return;
    if (view !== "home") { Island.setLabels([]); return; }
    var out = [], c = window.Companion && Companion.state(), todo = Store.todosOf()[0];
    if (c && c.state !== "done") out.push({ anchor: "house", place: T("label.house"), text: T("label.houseDoing", { text: short(c.text, 10) }) });
    else if (todo) out.push({ anchor: "house", place: T("label.house"), text: T("label.houseNext", { text: short(todo.text, 10) }) });
    else out.push({ anchor: "house", place: T("label.house"), text: T("label.houseIdle") });
    var wins = Store.winsOf(), last = wins[wins.length - 1];
    if (last) out.push({ anchor: "tree:" + last.id, place: T("label.tree", { text: short(last.text, 8) }), text: T("label.treeNew"), kind: "win" });
    out.push({ anchor: "area:beach", place: T("label.beach"), text: T("label.beachCoins", { n: Store.coins() }), kind: "coin" });
    Island.setLabels(out);
  }

  function refreshAll() { renderStatus(); renderCard(); renderWins(); refreshLabels(); }

  // 农场动了（金币花出去、库存变了）→ 顶部状态条跟着更新
  document.addEventListener("farm:change", function () { renderStatus(); refreshLabels(); });

  /* ---------------- 竖屏：小助手卡片和导航放进底部抽屉的收起栏 ---------------- */
  function place() {
    var peek = $("i3-peek"), home = $("i3-home"), card = $("hcard"), nav = $("i3-nav");
    var back = $("i3-back"), head = $("i3-sheet-head");
    if (portrait()) {
      if (card.parentNode !== peek) { peek.appendChild(card); peek.appendChild(nav); head.insertBefore(back, peek); }
    } else if (card.parentNode !== home) {
      home.insertBefore(card, home.firstChild);
      $("view-island").insertBefore(nav, home);
      $("view-island").insertBefore(back, home);
    }
    if (window.Sheet && Sheet.remeasure) setTimeout(Sheet.remeasure, 0);
    // 太阳 / 月亮按钮（选岛上的时间）放进右上角那一排：和「中 / EN」、设置按钮一样的玻璃按钮
    var tb = $("i3-timebtn"), lt = $("lang-toggle");
    if (tb && lt && tb.parentNode !== lt.parentNode) { lt.parentNode.insertBefore(tb, lt); tb.className = "tab tab--icon glass i3-timebtn"; }
  }

  /* ---------------- 手机横屏：打字时侧栏铺满整屏，键盘收起后恢复 ---------------- */
  var kbTimer = 0;
  function onFocus(e) {
    if (!phoneLand() || !/INPUT|TEXTAREA/.test(e.target.tagName)) return;
    if (e.target.id !== "hcard-input" && e.target.id !== "chat-input") return;
    clearTimeout(kbTimer); document.body.classList.add("kb-land");
    setTimeout(function () { var l = $("chat-log"); if (l) l.scrollTop = l.scrollHeight; e.target.scrollIntoView({ block: "nearest" }); }, 300);
  }
  function onBlur() { clearTimeout(kbTimer); kbTimer = setTimeout(function () { var a = document.activeElement; if (!a || !/INPUT|TEXTAREA/.test(a.tagName)) document.body.classList.remove("kb-land"); }, 200); }

  function init() {
    if (!$("i3-nav")) return;
    $("i3-nav").addEventListener("click", function (e) {
      var b = e.target.closest(".nav-btn"); if (!b) return;
      var g = b.dataset.go;
      if (g === "more") { if ($("i3-more").hidden) openMore(); else closeMore(); return; }
      if (g === "together") { closeMore(); if (window.Companion) Companion.open(); return; }
      setView(g);
    });
    $("i3-more").addEventListener("click", function (e) { var b = e.target.closest("[data-more]"); if (b) moreItem(b.dataset.more); });
    document.addEventListener("click", function (e) { if (!$("i3-more").hidden && !e.target.closest("#i3-more") && !e.target.closest('[data-go="more"]')) closeMore(); });
    $("i3-back").addEventListener("click", function () { setView("home"); });
    $("togo").addEventListener("click", function () { if (window.Companion) Companion.open(); });
    $("hcard-form").addEventListener("submit", function (e) { e.preventDefault(); var i = $("hcard-input"), t = i.value; i.value = ""; say(t); });
    $("i3-side-toggle").addEventListener("click", function () {
      var on = !document.body.classList.contains("side-open");
      document.body.classList.toggle("side-open", on); this.setAttribute("aria-expanded", on ? "true" : "false");
      this.innerHTML = Icons.svg(on ? "close" : "chat", 18); // 展开时变成「收起」
      document.dispatchEvent(new CustomEvent("home:view", { detail: { view: view } }));
    });
    document.addEventListener("focusin", onFocus);
    document.addEventListener("focusout", onBlur);
    // 抽屉被拖到收起：回到小岛；从收起拖上来：打开「说出来」
    document.addEventListener("sheet:state", function (e) {
      if (!portrait()) return;
      var st = e.detail.state;
      if (st === "peek" && view !== "home") setView("home", null, true);
      else if (st !== "peek" && view === "home") setView("talk", null, true);
    });
    document.addEventListener("layout:change", function () { place(); setTimeout(function () { document.dispatchEvent(new CustomEvent("home:view", { detail: { view: view } })); }, 50); });
    document.addEventListener("wins:change", function () { setTimeout(refreshAll, 50); });
    document.addEventListener("energy:change", renderCard);
    document.addEventListener("companion:change", refreshLabels);
    // 原来面板里的「一起做」入口也还能用；聊天面板里的 wins:ask 会自己切到助手页
    place();
    refreshAll();
    var m = /[#&]page=(\w+)/.exec(location.hash); // 网址加 #page=helper / shop / month / history 直接打开（截图检查用）
    setView(m ? (m[1] === "helper" ? "talk" : "page") : "home", m && m[1] !== "helper" ? m[1] : null);
    [800, 2500, 6000].forEach(function (ms) { setTimeout(refreshLabels, ms); }); // 小岛的模型是慢慢载入的，等它好了再放标签
    setInterval(function () { renderCard(); refreshLabels(); }, 5 * 60 * 1000); // 时间变了，招呼也跟着变
  }

  return { init: init, view: function () { return view; }, go: setView, refresh: refreshAll };
})();
