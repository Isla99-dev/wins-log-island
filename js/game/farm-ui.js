/*
 * 经营玩法（第 1 期）· 界面层
 *
 * 只管「给人看的」：小岛面板里的农场页、确认弹窗、田块上方的进度条、顶部的小麦数量。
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

  /* ---------------- 确认弹窗 ---------------- */
  var pending = null;
  function ask(title, desc, okText, onOk) {
    pending = onOk;
    $("farm-modal-t").textContent = title;
    $("farm-modal-d").textContent = desc;
    $("farm-modal-yes").textContent = okText || T("farm.ok");
    $("farm-modal").hidden = false;
    document.body.classList.add("has-modal");
    $("farm-modal-yes").focus();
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
  // 小提示（钱不够、田还在长……）
  var toastT = 0;
  function toast(text) {
    var el = $("farm-toast");
    if (!el) return;
    el.textContent = text;
    el.classList.add("is-on");
    clearTimeout(toastT);
    toastT = setTimeout(function () { el.classList.remove("is-on"); }, 2200);
  }

  /* ---------------- 农场页 ---------------- */
  function leftText(ms) {
    var s = Math.max(0, Math.ceil(ms / 1000));
    return s < 60 ? T("farm.secLeft", { n: s }) : T("farm.minLeft", { n: Math.ceil(s / 60) });
  }
  function rowHtml(f, i) {
    var h = '<li class="farm-row" data-field="' + f.id + '">';
    h += '<span class="farm-no">' + (i + 1) + '</span><span class="farm-info">';
    if (!f.crop) {
      h += '<b>' + esc(T("farm.emptyField")) + '</b><small>' + esc(T("farm.emptyFieldNote")) + '</small>';
    } else {
      var d = Farm.cropDef(f.crop.type) || {};
      h += '<b>' + esc(T(d.nameKey || "farm.wheat")) + '</b>';
      if (f.crop.ready) {
        h += '<small>' + esc(T("farm.ready")) + '</small>';
      } else {
        h += '<small>' + esc(leftText(Farm.remainMs(f))) + '</small>';
        h += '<span class="farm-bar"><i style="width:' + (Farm.progressOf(f) * 100).toFixed(1) + '%"></i></span>';
      }
    }
    h += '</span><span class="farm-do">';
    if (!f.crop) h += '<button class="farm-mini" type="button" data-farm-act="plant" data-id="' + f.id + '">' + esc(T("farm.plantBtn", { n: Farm.seedPrice("wheat") })) + '</button>';
    else if (f.crop.ready) h += '<button class="farm-mini is-harvest" type="button" data-farm-act="harvest" data-id="' + f.id + '">' + esc(T("farm.harvest")) + '</button>';
    h += '</span></li>';
    return h;
  }
  function render(host) {
    if (!host) return;
    var list = Farm.fields(), coins = Farm.coins(), price = Farm.fieldPrice();
    var full = list.length >= maxFields(), poor = coins < price;
    var h = '<div class="farm-top">'
      + '<span class="farm-stock"><i aria-hidden="true">🌾</i><b>' + Farm.wheat() + '</b><small>' + esc(T("farm.wheatUnit")) + '</small></span>'
      + '<span class="farm-wallet"><b>' + coins + '</b><small>' + esc(T("status.coins")) + '</small></span>'
      + '</div>';
    h += '<button class="farm-big" id="farm-dig" type="button"' + (full || poor ? " disabled" : "") + '>'
      + '<b>' + esc(T("farm.dig")) + '</b><small>' + esc(full ? T("farm.digFull") : T("farm.digPrice", { n: price })) + '</small></button>';
    if (!list.length) h += '<p class="farm-empty">' + esc(T("farm.empty")) + '</p>';
    else {
      h += '<ul class="farm-list">';
      list.forEach(function (f, i) { h += rowHtml(f, i); });
      h += '</ul>';
    }
    h += '<p class="farm-note">' + esc(T("farm.note")) + '</p>';
    host.innerHTML = h;

    var dig = $("farm-dig");
    if (dig) dig.onclick = startDig;
    host.querySelectorAll("[data-farm-act]").forEach(function (b) {
      b.onclick = function () {
        var id = b.dataset.id;
        if (b.dataset.farmAct === "plant") askPlant(id);
        else if (b.dataset.farmAct === "harvest") askHarvest(id);
      };
    });
    paintBars();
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
        el.innerHTML = '<i></i>';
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

  /* ---------------- 三件事：开田 / 播种 / 收割 ---------------- */
  function startDig() {
    var a = api(); if (!a) return;
    a.pickSite();   // 让用户到岛上点一块空地
  }
  function onSite(e) {
    var d = e.detail || {}, price = Farm.fieldPrice();
    if (Farm.fields().length >= maxFields()) { toast(T("farm.digFull")); return; }
    if (Farm.coins() < price) { toast(T("farm.noCoins")); return; }
    ask(T("farm.digTitle"), T("farm.digDesc", { n: price }), T("farm.digOk"), function () {
      var f = Farm.dig(d.x, d.z, 0);
      if (!f) { toast(T("farm.noCoins")); return; }
      var a = api();
      if (!a) { Farm.finishDig(f.id); return; }
      a.work(d.x, d.z, "dig", function () { Farm.finishDig(f.id); });
    });
  }
  function askPlant(id) {
    var f = Farm.fieldById(id); if (!f) return;
    var price = Farm.seedPrice("wheat");
    if (Farm.coins() < price) { toast(T("farm.noCoins")); return; }
    var desc = f && !Farm.fields().some(function (x) { return x.crop; })
      ? T("farm.plantDescFirst", { n: price, name: T("farm.wheat") })
      : T("farm.plantDesc", { n: price, name: T("farm.wheat") });
    ask(T("farm.plantTitle"), desc, T("farm.plantOk"), function () {
      var c = Farm.plant(id, "wheat");
      if (!c) { toast(T("farm.noCoins")); return; }
      var a = api();
      if (!a) { Farm.finishSow(id); return; }
      a.work(f.x, f.z, "sow", function () { Farm.finishSow(id); });
    });
  }
  function askHarvest(id) {
    var f = Farm.fieldById(id); if (!f) return;
    var y = Farm.yieldOf(f);
    ask(T("farm.harvestTitle", { name: T("farm.wheat") }), T("farm.harvestDesc", { n: y, name: T("farm.wheat") }), T("farm.harvestOk"), function () {
      var a = api();
      if (!a) { var n = Farm.harvest(id); toast(T("farm.gotWheat", { n: n })); return; }
      a.work(f.x, f.z, "cut", function () {
        var got = Farm.harvest(id);
        a.pop(f.x, f.z, "+" + got, T("farm.wheatUnit"));
        if (window.Sound) Sound.play("add");
      });
    });
  }
  function onField(e) {
    var d = e.detail || {}, f = Farm.fieldById(d.id);
    if (!f) return;
    if (!f.crop) askPlant(d.id);
    else if (Farm.canHarvest(f)) askHarvest(d.id);
    else {
      // 还在长：把农场页打开，那里有进度
      toast(T("farm.growing", { n: leftText(Farm.remainMs(f)) }));
      document.dispatchEvent(new CustomEvent("island:page", { detail: { page: "farm" } }));
    }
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
    document.addEventListener("farm:change", function () { render($("i3-farm")); paintBars(); });
    (function loop() { requestAnimationFrame(loop); tickBars(); })();
  }

  return { init: init, render: render, toast: toast };
})();
