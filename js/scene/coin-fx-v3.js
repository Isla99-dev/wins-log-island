/* 金币反馈（M1 · 新岛）
 *
 * 完成一件事（wins:change / complete）：
 *   画面中央偏下（或最近的落脚点标签位置）弹出「+N 金币」→ 一枚金币沿弧线飞向顶部状态条的金币数字
 *   → 到达后数字跳上去。同一瞬间完成多件 → 合并成一次（不刷屏）。
 * 撤销 / 删除（undo / remove）：数字平滑回落，不做飞出动画。
 *
 * 金额从 FarmConfig.COINS.PER_TASK 读（不写死）。
 * 纯 HTML + CSS/JS 动画：不进 3D 场景、不吃帧率、不挡点击。
 * 所有计时用 rAF（不用 setTimeout）—— 动画不受后台降频影响。
 */
window.CoinFX = (function () {
  var $ = function (id) { return document.getElementById(id); };
  var reduce = false;
  try { reduce = !!(window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches); } catch (e) { }

  var layer = null;      // 动画层
  var shown = 0;         // 现在显示的金币数
  var busy = false;      // 正在演
  var pending = 0;       // 合并中的完成件数
  var debounceRaf = 0;   // 合并窗口（同一次点击里的好几件先攒着）
  var ownRaf = 0;        // 接管状态条数字的循环
  var opts = { get: function () { return 0; }, onDone: function () { } };

  function ensure() {
    if (layer) return layer;
    layer = document.createElement("div");
    layer.className = "coinfx";
    layer.setAttribute("aria-hidden", "true");
    document.body.appendChild(layer);
    return layer;
  }
  function perTask() {
    return (window.FarmConfig && FarmConfig.COINS && FarmConfig.COINS.PER_TASK) || 10;
  }
  // 等 ms 毫秒（用 rAF 计时）
  function after(ms, fn) {
    var t0 = performance.now();
    (function w() {
      if (performance.now() - t0 >= ms) { fn(); return; }
      requestAnimationFrame(w);
    })();
  }
  // 接管顶部状态条的金币数字：动画期间由这里写，面板自己的刷新别插进来
  function own(on) {
    var el = $("st-coins"); if (!el) return;
    cancelAnimationFrame(ownRaf); ownRaf = 0;
    if (!on) { el.textContent = shown; return; }
    (function loop() { el.textContent = shown; ownRaf = requestAnimationFrame(loop); })();
  }
  function bump(cls) {
    var el = $("st-coins"); if (!el) return;
    el.classList.remove("is-bump", "is-down");
    void el.offsetWidth;
    el.classList.add(cls);
    after(480, function () { el.classList.remove(cls); });
  }
  function countTo(v, dur) {
    var from = shown, t0 = performance.now();
    (function step(now) {
      var k = Math.min(1, (now - t0) / dur);
      var e = 1 - Math.pow(1 - k, 3);
      shown = Math.round(from + (v - from) * e);
      if (k < 1) requestAnimationFrame(step);
      else shown = v;
    })(performance.now());
  }
  // 弹出位置：优先用岛上的落脚点标签，没有就用画面中央偏下
  function origin() {
    // M2：小人在屏幕里 → 从小人头顶飞出；不在屏幕里 → 用 M1 的位置（岛上标签 / 画面中央偏下）
    var ch = window.IslandBridge && IslandBridge.charPoint ? IslandBridge.charPoint() : null;
    if (ch) return ch;
    var p = window.IslandBridge && IslandBridge.labelPoint ? IslandBridge.labelPoint() : null;
    if (p) return p;
    return { x: window.innerWidth / 2, y: window.innerHeight * 0.62 };
  }
  // 落点：顶部状态条的金币数字
  function targetPoint() {
    var el = $("st-coins"); if (!el) return null;
    var r = el.getBoundingClientRect();
    if (!r.width && !r.height) return null;
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }
  function pop(amount, from) {
    var el = document.createElement("div");
    el.className = "coinfx-pop";
    el.innerHTML = '<i class="coinfx-ico"></i><b>+' + amount + "</b>";
    el.style.left = Math.round(from.x) + "px";
    el.style.top = Math.round(from.y) + "px";
    ensure().appendChild(el);
    after(reduce ? 260 : 800, function () { el.remove(); });
  }
  function fly(from, to, done) {
    var coin = document.createElement("div");
    coin.className = "coinfx-coin";
    ensure().appendChild(coin);
    var dur = reduce ? 160 : 430;
    var mx = (from.x + to.x) / 2;
    var my = Math.min(from.y, to.y) - Math.min(140, Math.abs(to.x - from.x) * 0.3 + 70);
    var t0 = performance.now();
    (function step(now) {
      var k = Math.min(1, (now - t0) / dur);
      var e = 1 - Math.pow(1 - k, 2);
      var x = (1 - e) * (1 - e) * from.x + 2 * (1 - e) * e * mx + e * e * to.x;
      var y = (1 - e) * (1 - e) * from.y + 2 * (1 - e) * e * my + e * e * to.y;
      coin.style.transform = "translate(" + x.toFixed(1) + "px," + y.toFixed(1) + "px)";
      if (k < 1) requestAnimationFrame(step);
      else { coin.remove(); if (done) done(); }
    })(performance.now());
  }
  function settle() {
    countTo(opts.get(), reduce ? 130 : 340);
    bump("is-bump");
    after(reduce ? 170 : 380, function () {
      busy = false;
      own(false);
      if (opts.onDone) opts.onDone();
      if (pending) launch();
    });
  }
  function launch() {
    if (busy || !pending) return;
    var n = pending; pending = 0;
    busy = true;
    var amount = n * perTask();
    var from = origin(), to = targetPoint();
    pop(amount, from);
    if (!to) { settle(); return; }
    fly(from, to, settle);
  }
  // 完成一件（合并：同一瞬间完成多件 → 攒到下一次一起弹）
  function complete(n) {
    pending += (n || 1);
    own(true);                       // 先接管显示：数字先别跳，等金币飞到
    if (debounceRaf) return;
    var f = 0;
    (function wait() {
      if (++f < 3) { debounceRaf = requestAnimationFrame(wait); return; }
      debounceRaf = 0;
      launch();
    })();
  }
  // 撤销 / 删除：数字平滑回落
  function rollback() {
    var t = opts.get();
    if (t === shown) { if (opts.onDone) opts.onDone(); return; }
    own(true);
    countTo(t, reduce ? 130 : 380);
    bump("is-down");
    after(reduce ? 170 : 420, function () {
      own(false);
      if (opts.onDone) opts.onDone();
    });
  }
  return {
    init: function (o) {
      opts = o || opts;
      shown = opts.get ? opts.get() : 0;
      return this;
    },
    complete: complete,
    rollback: rollback,
    value: function () { return (busy || pending) ? shown : (opts.get ? opts.get() : shown); },
    busy: function () { return busy || pending > 0; }
  };
})();
