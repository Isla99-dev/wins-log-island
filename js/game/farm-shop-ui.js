/* 农场商店（C 轮）· 界面层
 *
 * 只做「买 → 摆 → 收起」这一条路：
 *   · 弹窗：三个标签（建筑 / 围栏 / 动物），每个商品一张卡
 *     （名字、价格、占几格、已拥有/上限、缺什么前置）
 *   · 点「买」→ 进入摆放模式（岛上高亮能放的格子）→ 放下那一刻才扣钱（逻辑层 farm.js）
 *   · 取消 / 按 Esc / 点空白 → 都不扣钱
 *   · 摆好的东西点一下 → 「收起」（默认不返钱）
 *
 * 文案全在 js/ui/i18n.js 的中英文字典里，用 I18n.t 取。
 * 数值（价格 / 上限 / 占格 / 前置条件）全在 js/game/farm-config.js 里，这里不写死。
 */
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var T = function (k, p) { return I18n.t(k, p); };
  var esc = function (s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  };
  var ICO = { build: "shopbuild", fence: "shopfence", animal: "shopanimal" };

  var placing = null;    // 正在摆的模型 id
  var tab = "build";

  function api() { return window.Island && Island.farm ? Island.farm() : null; }
  function cfg() { return (window.FarmConfig && FarmConfig.SHOP) || {}; }
  function defs() { return cfg().ITEMS || {}; }
  function cats() { return cfg().CATS || []; }
  // 线上发布版（github.io）默认不显示动物那一类（许可还没确认）
  function isProd() { return /(^|\.)github\.io$/i.test(location.hostname || ""); }
  function showAnimals() { return cfg().ENABLE_ANIMALS_IN_PROD || !isProd(); }
  function itemName(model) { return T("farm.item." + model); }

  /* ---------------- 弹窗 ---------------- */
  function ensureDlg() {
    var d = $("farm-shop-modal");
    if (d) return d;
    d = document.createElement("div");
    d.className = "modal";
    d.id = "farm-shop-modal";
    d.setAttribute("role", "dialog");
    d.setAttribute("aria-modal", "true");
    d.hidden = true;
    d.innerHTML =
      '<section class="panel farm-modal-card glass" style="max-width:560px">' +
      '<h2 class="panel-title" id="farm-shop-t"></h2>' +
      '<div class="i3-tabs" id="farm-shop-tabs" role="tablist"></div>' +
      '<div class="farm-modal-opts" id="farm-shop-list"></div>' +
      '<div class="farm-modal-btns"><button class="pixel-btn" id="farm-shop-no" type="button">' +
      esc(T("farm.shopClose")) + '</button></div>' +
      '</section>';
    document.body.appendChild(d);
    $("farm-shop-no").onclick = close;
    $("farm-shop-tabs").addEventListener("click", function (e) {
      var b = e.target.closest("[data-cat]");
      if (!b) return;
      tab = b.dataset.cat;
      render();
    });
    $("farm-shop-list").addEventListener("click", function (e) {
      var b = e.target.closest("[data-item]");
      if (!b) return;
      buy(b.dataset.item);
    });
    return d;
  }

  function render() {
    var dlg = ensureDlg();
    $("farm-shop-t").textContent = T("farm.shopTitle");
    // 标签
    var tabs = cats().filter(function (c) { return c.id !== "animal" || showAnimals(); });
    if (!tabs.some(function (c) { return c.id === tab; })) tab = tabs.length ? tabs[0].id : "build";
    $("farm-shop-tabs").innerHTML = tabs.map(function (c) {
      return '<button class="i3-tab' + (c.id === tab ? " is-on" : "") + '" type="button" data-cat="' + c.id + '">' +
        esc(T(c.nameKey)) + '</button>';
    }).join("");
    // 商品卡
    var d = defs(), keys = Object.keys(d), html = "";
    keys.forEach(function (k) {
      var it = d[k];
      if (it.cat !== tab) return;
      if (it.cat === "animal" && !showAnimals()) return;
      var owned = window.Farm ? Farm.ownedCount(k) : 0;
      var chk = window.Farm ? Farm.canBuy(k) : { ok: false, why: "coins" };
      var note = T("farm.shopPrice", { n: it.price }) + " · " + T("farm.shopSpace", { w: it.fw, d: it.fd }) +
        " · " + T("farm.shopOwned", { n: owned, max: it.limit });
      if (!chk.ok) {
        if (chk.why === "coins") note += " · " + T("farm.shopNoCoins");
        else if (chk.why === "limit") note += " · " + T("farm.shopFull");
        else if (chk.why === "need") note += " · " + T("farm.shopNeed", { name: itemName(chk.miss) });
      }
      var icon = window.Icons ? Icons.svg(ICO[it.cat] || "island", 18) : "";
      html += '<button class="farm-seed" type="button" data-item="' + k + '"' + (chk.ok ? "" : " disabled") + '>' +
        icon + '<b>' + esc(itemName(k)) + '</b><small>' + esc(note) + '</small></button>';
    });
    $("farm-shop-list").innerHTML = html || '<p class="farm-modal-d">' + esc(T("farm.shopEmpty")) + '</p>';
  }

  function open() {
    var a = api();
    if (!a) return;
    ensureDlg();
    render();
    $("farm-shop-modal").hidden = false;
    document.body.classList.add("has-modal");
    if (a.focusShop) a.focusShop();     // 镜头飞到农场区（人站在哪，镜头就在后面）
  }
  function close() {
    var d = $("farm-shop-modal");
    if (d) d.hidden = true;
    document.body.classList.remove("has-modal");
  }
  function isOpen() { var d = $("farm-shop-modal"); return !!(d && !d.hidden); }

  /* ---------------- 买 → 摆放 ---------------- */
  function buy(model) {
    var a = api();
    if (!a) return;
    var chk = window.Farm ? Farm.canBuy(model) : { ok: false };
    if (!chk.ok) {
      if (window.FarmUI && FarmUI.toast) {
        if (chk.why === "coins") FarmUI.toast(T("farm.shopNoCoins"));
        else if (chk.why === "limit") FarmUI.toast(T("farm.shopFull"));
        else if (chk.why === "need") FarmUI.toast(T("farm.shopNeed", { name: itemName(chk.miss) }));
      }
      return;
    }
    placing = model;
    close();
    a.pickSpot(model);              // 进摆放模式：岛上高亮能放的格子
    if (window.FarmUI && FarmUI.toast) FarmUI.toast(T("farm.shopPick", { name: itemName(model) }));
  }
  // 岛上放好了（逻辑层已经扣过钱）
  function onSpot(e) {
    var d = e.detail || {};
    var a = api();
    if (!placing || !a) { if (a) a.stopPick(); placing = null; return; }
    var it = a.placeSpot(placing, d.cell, d.rot);
    if (!it) {
      if (window.FarmUI && FarmUI.toast) FarmUI.toast(T("farm.shopNoRoom"));
    }
    placing = null;
    a.stopPick();
  }
  // 取消摆放（Esc / 点空白）：什么都不扣
  function cancel() {
    if (!placing) return;
    var a = api();
    placing = null;
    if (a) a.stopPick();
  }
  // 点到摆好的东西 → 收起
  function onItem(e) {
    var d = e.detail || {};
    var a = api();
    if (!a || !d.id) return;
    ask.show({
      title: T("farm.collectTitle", { name: itemName(d.model) }),
      desc: T("farm.collectDesc"),
      okText: T("farm.collectOk"),
      onOk: function () {
        a.collectSpot(d.id);
      }
    });
  }
  // 问的时候借用农场那个弹窗（farm-ui.js 里的 ask 是一套，这里自己摆一个最小的）
  var ask = (function () {
    function show(o) {
      var m = $("farm-modal");
      if (!m) return;
      $("farm-modal-t").textContent = o.title || "";
      var dd = $("farm-modal-d");
      dd.textContent = o.desc || ""; dd.hidden = !o.desc;
      var box = $("farm-modal-opts");
      box.innerHTML = ""; box.hidden = true;
      var yes = $("farm-modal-yes"), no = $("farm-modal-no");
      yes.textContent = o.okText || T("farm.ok");
      yes.hidden = false; no.hidden = false;
      $("farm-modal-btns").classList.remove("is-single");
      m.hidden = false;
      document.body.classList.add("has-modal");
      var fn = o.onOk;
      yes.onclick = function () { closeModal(); if (fn) fn(); };
      no.onclick = function () { closeModal(); };
    }
    function closeModal() {
      var m = $("farm-modal");
      if (m) m.hidden = true;
      document.body.classList.remove("has-modal");
    }
    return { show: show, close: closeModal };
  })();

  /* ---------------- 启动 ---------------- */
  function init() {
    // 「更多」菜单里的「农场商店」：自己接，不改 home.js
    var more = document.getElementById("i3-more");
    if (more) more.addEventListener("click", function (e) {
      var b = e.target.closest('[data-more="farmshop"]');
      if (!b) return;
      e.preventDefault();
      e.stopPropagation();          // 别让 home.js 去开一个不存在的页面
      more.hidden = true;
      open();
    }, true);
    document.addEventListener("farm:spot", onSpot);
    document.addEventListener("farm:item", onItem);
    document.addEventListener("keydown", function (e) {
      if (e.key !== "Escape") return;
      if (placing) { cancel(); return; }
      if (isOpen()) close();
    });
    document.addEventListener("pointerdown", function (e) {
      if (isOpen() && !e.target.closest("#farm-shop-modal")) close();
    }, true);
  }

  window.FarmShopUI = {
    init: init, open: open, close: close, buy: buy,
    placing: function () { return placing; },
    cancel: cancel
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
