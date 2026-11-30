/*
 * 经营玩法（第 1 期）· 界面层
 *
 * 没有单独的农场页 —— 开田、播种、收割都在小岛上点：
 *   点空地（开田模式）→ 问要不要花金币开田
 *   点空田             → 选种子
 *   点成熟的田         → 问要不要收
 *   点还在长的田       → 提示还差多少专注时间
 *
 * 做什么、多少钱、能不能做 —— 全在 js/game/farm.js；数字在 js/game/farm-config.js；
 * 画面在 js/scene/island3d.js。这里不写死任何数值。
 */
var FarmUI = (function () {
  var $ = function (id) { return document.getElementById(id); };
  var T = function (k, p) { return I18n.t(k, p); };
  var esc = function (s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]);
    });
  };
  function maxFields() { return (window.FarmConfig && FarmConfig.FIELD && FarmConfig.FIELD.MAX) || 99; }
  function api() { return window.Island && Island.farm ? Island.farm() : null; }
  function crops() { return (window.FarmConfig && FarmConfig.CROP) || {}; }

  /* ---------------- 弹窗 ---------------- */
  // o: { title, desc, okText, onOk, options: [{label, sub, onPick}] }
  // 有 options 的时候，下面那排选项就是要做的事，「好」按钮不显示。
  var pending = null;
  function ask(o) {
    pending = o.onOk || null;
    $("farm-modal-t").textContent = o.title || "";
    var d = $("farm-modal-d");
    d.textContent = o.desc || ""; d.hidden = !o.desc;
    var box = $("farm-modal-opts");
    box.innerHTML = "";
    var opts = o.options || [];
    opts.forEach(function (op) {
      var b = document.createElement("button");
      b.type = "button"; b.className = "farm-seed";
      b.innerHTML = "<b>" + esc(op.label) + "</b>" + (op.sub ? "<small>" + esc(op.sub) + "</small>" : "");
      b.onclick = function () { closeAsk(); if (op.onPick) op.onPick(); };
      box.appendChild(b);
    });
    box.hidden = !opts.length;
    var yes = $("farm-modal-yes");
    yes.textContent = o.okText || T("farm.ok");
    yes.hidden = !o.onOk;
    $("farm-modal-btns").classList.toggle("is-single", !o.onOk);
    $("farm-modal").hidden = false;
    document.body.classList.add("has-modal");
    (opts.length ? box.firstChild : yes).focus();
  }
  function anyModalOpen() {
    return ["farm-modal", "settings-modal", "printer-modal", "chibi-modal"].some(function (id) {
      var el = $(id); return el && !el.hidden;
    });
  }
  function closeAsk() {
    pending = null;
    $("farm-modal").hidden = true;
    if (!anyModalOpen()) document.body.classList.remove("has-modal");
  }
  // 小提示（钱不够、没地方开田、田还在长……）
  var toastT = 0;
  function toast(text) {
    var el = $("farm-toast");
    if (!el) return;
    el.textContent = text;
    el.classList.add("is-on");
    clearTimeout(toastT);
    toastT = setTimeout(function () { el.classList.remove("is-on"); }, 2400);
  }
  // 「还要专注 42 秒」/「还要专注 7 分钟」
  function leftText(ms) {
    var s = Math.max(0, Math.ceil(ms / 1000));
    return s < 60 ? T("farm.secLeft", { n: s }) : T("farm.minLeft", { n: Math.ceil(s / 60) });
  }
  function cropName(id) {
    var c = Farm.cropDef(id) || {};
    return T(c.nameKey || "farm.wheat");
  }

  /* ---------------- 田块上方的进度条 ---------------- */
  var layer = null, bars = new Map();
  function getLayer() { if (!layer) layer = $("i3-farm-layer"); return layer; }
  function paintBars() {
    var l = getLayer(); if (!l) return;
    var list = Farm.fields();
    bars.forEach(function (el, id) {          // 不该有的收掉
      var f = Farm.fieldById(id);
      if (!f || !f.crop || !f.crop.sown) { el.remove(); bars.delete(id); }
    });
    list.forEach(function (f) {
      if (!f.crop || !f.crop.sown) return;
      var el = bars.get(f.id);
      if (!el) {
        el = document.createElement("div");
        el.className = "farm-bar-float";
        el.innerHTML = "<i></i>";
        l.appendChild(el);
        bars.set(f.id, el);
      }
      var p = Math.round(Farm.progressOf(f) * 100);
      el.querySelector("i").style.width = p + "%";
      el.classList.toggle("is-ready", !!f.crop.ready);
      el.setAttribute("data-pct", p);
    });
  }
  function tickBars() {
    var l = getLayer(); if (!l || !bars.size) return;
    var a = api(); if (!a) return;
    bars.forEach(function (el, id) {
      var s = a.spot(id);
      if (!s) { el.style.display = "none"; return; }
      var p = a.project(s.x, s.y + .68, s.z);
      if (!p.ok) { el.style.display = "none"; return; }
      el.style.display = "";
      el.style.left = p.x + "px";
      el.style.top = p.y + "px";
    });
  }

  /* ---------------- 开田 ---------------- */
  // 从「更多」菜单进来：先看看有没有钱、有没有空地，再让用户去岛上点
  function startDig() {
    var a = api();
    if (!a) return;
    if (Farm.fields().length >= maxFields()) { toast(T("farm.digFull")); return; }
    if (Farm.coins() < Farm.fieldPrice()) { toast(T("farm.noCoins")); return; }
    if (!a.tillable || !a.tillable().length) { toast(T("farm.noRoom")); return; }
    a.pickSite();
  }
  // 岛上点了空地：问要不要花金币开田
  function onSite(e) {
    var d = e.detail || {}, price = Farm.fieldPrice();
    if (Farm.fields().length >= maxFields()) { toast(T("farm.digFull")); return; }
    if (Farm.coins() < price) { toast(T("farm.noCoins")); return; }
    ask({
      title: T("farm.digTitle"), desc: T("farm.digDesc", { n: price }), okText: T("farm.digOk"),
      onOk: function () {
        var f = Farm.dig(d.cell, d.rot);
        if (!f) { toast(T("farm.noCoins")); return; }
        var a = api();
        if (!a) { Farm.finishDig(f.id); return; }
        a.work(f.cell, "dig", function () { Farm.finishDig(f.id); });
      }
    });
  }

  /* ---------------- 播种：选种子 ---------------- */
  function askPlant(id) {
    var f = Farm.fieldById(id); if (!f) return;
    var list = crops(), keys = Object.keys(list);
    if (!keys.length) { toast(T("farm.noSeed")); return; }
    var options = keys.map(function (k) {
      var c = list[k], price = Farm.seedPrice(k);
      var ms = Farm.nextGrowMs(k), mins = Math.round(ms / 60000);
      return {
        label: cropName(k) + " · " + price + " " + T("status.coins"),
        sub: Farm.isTutorialNext()
          ? T("farm.growTutorial")
          : (mins >= 1 ? T("farm.growMin", { n: mins }) : T("farm.growSec", { n: Math.round(ms / 1000) })),
        onPick: function () {
          if (Farm.coins() < price) { toast(T("farm.noCoins")); return; }
          var crop = Farm.plant(id, k);
          if (!crop) { toast(T("farm.noCoins")); return; }
          var a = api();
          if (!a) { Farm.finishSow(id); return; }
          a.work(f.cell, "sow", function () { Farm.finishSow(id); });
        }
      };
    });
    ask({ title: T("farm.seedTitle"), desc: T("farm.seedDesc"), options: options });
  }

  /* ---------------- 收割 ---------------- */
  function askHarvest(id) {
    var f = Farm.fieldById(id); if (!f) return;
    var name = cropName(f.crop.type), y = Farm.yieldOf(f);
    ask({
      title: T("farm.harvestTitle", { name: name }), desc: T("farm.harvestDesc", { n: y, name: name }), okText: T("farm.harvestOk"),
      onOk: function () {
        var a = api();
        if (!a) { var n = Farm.harvest(id); toast(T("farm.gotWheat", { n: n })); return; }
        a.work(f.cell, "cut", function () {
          var got = Farm.harvest(id);
          a.pop(f.cell, "+" + got, T("farm.wheatUnit"));
          if (window.Sound) Sound.play("add");
        });
      }
    });
  }

  // 岛上点了某块田
  function onField(e) {
    var d = e.detail || {}, f = Farm.fieldById(d.id);
    if (!f) return;
    if (!f.crop) askPlant(d.id);
    else if (Farm.canHarvest(f)) askHarvest(d.id);
    else toast(T("farm.growing", { n: leftText(Farm.remainMs(f)) }));
  }

  /* ---------------- 启动 ---------------- */
  function init() {
    if (!$("farm-modal")) return;
    $("farm-modal-no").onclick = closeAsk;
    $("farm-modal-yes").onclick = function () { var f = pending; closeAsk(); if (f) f(); };
    $("farm-modal").addEventListener("click", function (e) { if (e.target === $("farm-modal")) closeAsk(); });
    document.addEventListener("keydown", function (e) { if (e.key === "Escape" && !$("farm-modal").hidden) closeAsk(); });
    document.addEventListener("farm:site", onSite);
    document.addEventListener("farm:field", onField);
    document.addEventListener("farm:change", function () { paintBars(); });
    (function loop() { requestAnimationFrame(loop); tickBars(); })();
  }

  return { init: init, startDig: startDig, toast: toast };
})();
