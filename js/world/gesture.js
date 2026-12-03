/* 手势与镜头手感（第 7 步）
   —— 目标：像「轻轻推着镜头走」——跟手、有阻尼、停得稳、不穿东西。
   —— 原来那套的毛病（诊断写在交付文档里）：
      手指位移直接改镜头本体，没有目标值、没有平滑层；
      惯性速度按「假定 60 帧」算，不是真实时间；衰减有的按帧、有的按时间；
      每帧位移没有上限，一次猛滑直接甩出去。
   —— 现在这套分四层：
      1) 手指 → 目标（tgt）：1:1，但每一步都有上限（转角/位移/缩放都限速）
      2) 目标 → 真镜头（real）：按时间归一化的指数平滑（1-exp(-k·dt)），30fps/60fps 手感一致
      3) 松手惯性：取最后 ~90ms 的平均速度，限幅 + 固定衰减，按下即打断
      4) 灵敏度按屏幕尺寸归一化：手机和电脑「滑一屏」的手感一样
   —— 手势含义没变：单指左右转、单指上下平移、双指捏合缩放。
   —— 参数全在下面这张表里：以后调手感只改这张表，不动逻辑。 */
(function () {
  var W = window;

  /* ================= 参数表 ================= */
  var P = {
    /* —— 灵敏度（按屏幕尺寸归一化）—— */
    rotPerScreen: 1.15,      // 横滑一整屏宽 → 转多少弧度（1.15 ≈ 66°）
    panPerScreen: 0.42,      // 竖滑一整屏高 → 平移多少「相机距离」（0.42×d 米）
    zoomPerScreen: 0.45,     // 捏合张开「0.45 个屏宽」→ 距离减半（张开 0.2 屏宽 ≈ 放大 1.36 倍）

    /* —— 平滑（1/秒）：每帧追目标的份额 = 1-exp(-k·dt) —— */
    smoothRot: 16,           // 时间常数 ≈ 63ms
    smoothMove: 16,
    smoothZoom: 12,

    /* —— 每帧上限（防止一次猛滑就飞出去）—— */
    maxRotSpeed: 1.70,       // 弧度/秒（≈ 97°/s）
    maxMoveSpeed: 11.0,      // 米/秒
    maxZoomSpeed: 20.0,      // 米/秒（缩放距离的变化速度）

    /* —— 松手惯性 —— */
    inertiaWindow: 90,       // 毫秒：取最后这么长时间的样本求平均
    inertiaRotMax: 1.15,     // 弧度/秒
    inertiaMoveMax: 5.0,     // 米/秒
    inertiaZoomMax: 6.0,     // 米/秒
    inertiaRotDecay: 4.6,    // 1/秒：速度按 exp(-k·t) 减下来
    inertiaMoveDecay: 4.6,
    inertiaZoomDecay: 4.2,
    stopRot: 0.02,           // 小于这个速度直接停（别磨磨蹭蹭）
    stopMove: 0.04,
    stopZoom: 0.06,

    /* —— 防穿模 —— */
    camRadius: 0.65,         // 镜头当成多大的球（米）
    groundClear: 0.45        // 镜头离地至少多少（米）
  };

  var api = null, cv = null;
  var S = {
    pts: {}, mode: 'none', last: null, pinch: null,
    tgt: null, real: null, vel: null, samples: [],
    lastMoveT: 0, frameMs: 16.7, fps: 60,
    collide: null, dbg: false, ov: null, mode2: 'new'
  };

  function now() { return (W.performance && W.performance.now) ? W.performance.now() : Date.now(); }
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function pts() { var a = []; for (var k in S.pts) a.push(S.pts[k]); return a; }
  function pdist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }
  function pmid(a, b) { return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; }
  function vw() { return api && api.size ? api.size().w : (W.innerWidth || 390); }
  function vh() { return api && api.size ? api.size().h : (W.innerHeight || 844); }
  function rotK() { return P.rotPerScreen / Math.max(1, vw()); }          // 弧度/像素
  function panK(d) { return P.panPerScreen * Math.max(1, d) / Math.max(1, vh()); }  // 米/像素

  /* ================= 目标值 ================= */
  function setState(st) {
    // y 是视点高度（缩放锚点要用；镜头的俯仰绑在缩放上，高度不能乱动）
    S.tgt = { th: st.th, x: st.x, y: st.y == null ? 1.6 : st.y, z: st.z, d: st.d };
    S.real = { th: st.th, x: st.x, y: st.y == null ? 1.6 : st.y, z: st.z, d: st.d };
    killVel();
    S.samples.length = 0;
  }
  function killVel() {
    if (!S.vel) S.vel = { th: 0, x: 0, z: 0, d: 0 };
    S.vel.th = 0; S.vel.x = 0; S.vel.z = 0; S.vel.d = 0;
  }
  // 目标平移：过界走软边界（离边 14m 减速、到边停住，不弹回）
  function moveTarget(mx, mz) {
    var nx = S.tgt.x + mx, nz = S.tgt.z + mz;
    if (api && api.limit) {
      var lim = api.limit(S.tgt.x, S.tgt.z, nx, nz);
      nx = lim.x; nz = lim.z;
    }
    S.tgt.x = nx; S.tgt.z = nz;
  }
  // 单指左右：转。手指往右 → 画面跟着往右转（和原来一致）
  function turnBy(dx, dt) {
    var want = -dx * rotK();
    var cap = P.maxRotSpeed * dt;
    S.tgt.th += clamp(want, -cap, cap);
  }
  // 单指上下 / 双指中点：平移。手指往上 → 画面往上走（和原来一致）
  function panBy(dx, dy, dt) {
    var th = S.tgt.th;
    var fwX = -Math.sin(th), fwZ = -Math.cos(th);    // 相机前方
    var rtX = Math.cos(th), rtZ = -Math.sin(th);     // 相机右方
    var k = panK(S.tgt.d);
    var mx = -(dx * rtX + dy * fwX) * k;
    var mz = -(dx * rtZ + dy * fwZ) * k;
    var l = Math.hypot(mx, mz);
    var cap = P.maxMoveSpeed * dt;
    if (l > cap) { mx = mx / l * cap; mz = mz / l * cap; }
    moveTarget(mx, mz);
  }

  /* ================= 速度样本（算惯性用） ================= */
  function sample() {
    if (!S.tgt) return;
    S.samples.push({ t: now(), th: S.tgt.th, x: S.tgt.x, z: S.tgt.z, d: S.tgt.d });
    while (S.samples.length > 24) S.samples.shift();
  }
  function computeVel() {
    var s = S.samples;
    if (s.length < 2) { killVel(); return; }
    var last = s[s.length - 1];
    var cut = last.t - P.inertiaWindow;
    var first = null;
    for (var i = s.length - 1; i >= 0; i--) { if (s[i].t <= cut) { first = s[i]; break; } }
    if (!first) first = s[0];
    var dt = (last.t - first.t) / 1000;
    if (dt < 0.02) { killVel(); return; }        // 样本太短 → 不给惯性
    S.vel.th = clamp((last.th - first.th) / dt, -P.inertiaRotMax, P.inertiaRotMax);
    var vx = (last.x - first.x) / dt, vz = (last.z - first.z) / dt;
    var vl = Math.hypot(vx, vz);
    if (vl > P.inertiaMoveMax) { vx = vx / vl * P.inertiaMoveMax; vz = vz / vl * P.inertiaMoveMax; }
    S.vel.x = vx; S.vel.z = vz;
    S.vel.d = clamp((last.d - first.d) / dt, -P.inertiaZoomMax, P.inertiaZoomMax);
  }

  /* ================= 事件 ================= */
  function onDown(e) {
    if (!api || !S.tgt) return;
    try { cv.setPointerCapture(e.pointerId); } catch (err) { }
    try { e.preventDefault(); } catch (err) { }   // 别让浏览器自己处理这次触摸（双击缩放/选中）
    S.pts[e.pointerId] = { x: e.clientX, y: e.clientY };
    killVel();                        // 再按一下：惯性立刻断掉
    var a = pts();
    if (a.length === 1) {
      S.mode = (e.button === 2) ? 'pan' : 'rot';
      S.last = { x: e.clientX, y: e.clientY };
      S.pinch = null;
    } else if (a.length === 2) {
      S.mode = 'pinch';
      S.pinch = { d0: S.tgt.d, dist0: Math.max(24, pdist(a[0], a[1])), mid: pmid(a[0], a[1]) };
    }
    S.lastMoveT = now();
    sample();
  }
  function onMove(e) {
    if (!S.pts[e.pointerId] || !api || !S.tgt) return;
    S.pts[e.pointerId] = { x: e.clientX, y: e.clientY };
    var t = now();
    var dt = clamp((t - S.lastMoveT) / 1000, 0.001, 0.1);
    S.lastMoveT = t;
    var a = pts();
    if (a.length === 1 && S.last) {
      var dx = e.clientX - S.last.x, dy = e.clientY - S.last.y;
      S.last = { x: e.clientX, y: e.clientY };
      if (S.mode === 'pan') panBy(dx, dy, dt);      // 右键：只平移
      else {
        turnBy(dx, dt);                            // 左右：转
        panBy(0, dy, dt);                          // 上下：平移
      }
    } else if (a.length === 2 && S.pinch) {
      var dd = Math.max(24, pdist(a[0], a[1]));
      var m = pmid(a[0], a[1]);
      // 缩放：以这次捏合开始时的距离为基准（绝对映射，不越拖越偏）
      var want = S.pinch.d0 * Math.pow(2, (S.pinch.dist0 - dd) / (Math.max(1, vw()) * P.zoomPerScreen));
      want = clamp(want, api.minD(), api.maxD());
      // 每一步也限速，别一捏就飞
      var nd = clamp(want, S.tgt.d - P.maxZoomSpeed * dt, S.tgt.d + P.maxZoomSpeed * dt);
      // 缩放锚点：捏合中心下面的世界位置，缩放前后不变
      if (api.anchor) {
        var ad = api.anchor(S.tgt, nd, m.x, m.y);
        if (ad) { S.tgt.x += ad.dx; S.tgt.z += ad.dz; }
      }
      S.tgt.d = nd;
      panBy(m.x - S.pinch.mid.x, m.y - S.pinch.mid.y, dt);   // 双指中点平移
      S.pinch.mid = m;
    }
    sample();
  }
  function onUp(e) {
    if (e && e.pointerId != null) delete S.pts[e.pointerId];
    else S.pts = {};
    var a = pts();
    if (!a.length) {
      computeVel();                  // 最后一根手指抬起 → 给惯性
      S.mode = 'none'; S.last = null; S.pinch = null;
    } else if (a.length === 1) {
      // 双指变单指：以剩下的这根手指为基准，接着转，不跳
      S.mode = 'rot';
      S.last = { x: a[0].x, y: a[0].y };
      S.pinch = null;
      S.lastMoveT = now();
    }
  }
  function resetAll() {
    S.pts = {}; S.mode = 'none'; S.last = null; S.pinch = null;
    killVel();
  }
  function onWheel(e) {
    if (!api || !S.tgt) return;
    e.preventDefault();
    var k = e.deltaMode === 1 ? 18 : 1;
    var t = now();
    var dt = clamp((t - S.lastMoveT) / 1000, 0.001, 0.1);
    S.lastMoveT = t;
    var want = S.tgt.d * (1 + e.deltaY * k * .0012);
    want = clamp(want, api.minD(), api.maxD());
    var nd = clamp(want, S.tgt.d - P.maxZoomSpeed * dt, S.tgt.d + P.maxZoomSpeed * dt);
    if (api.anchor) {                       // 以屏幕中心为基准缩放
      var ad = api.anchor(S.tgt, nd, vw() / 2, vh() / 2);
      if (ad) { S.tgt.x += ad.dx; S.tgt.z += ad.dz; }
    }
    S.tgt.d = nd;
    sample();
  }

  function attach(canvas) {
    cv = canvas;
    cv.style.touchAction = 'none';
    W.document.documentElement.style.overscrollBehavior = 'none';
    cv.addEventListener('pointerdown', onDown, { passive: false });
    W.addEventListener('pointermove', onMove, { passive: false });
    W.addEventListener('pointerup', onUp);
    W.addEventListener('pointercancel', onUp);
    cv.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    cv.addEventListener('wheel', onWheel, { passive: false });
    W.addEventListener('touchmove', function (e) { if (e.target === cv) e.preventDefault(); }, { passive: false });
    W.addEventListener('blur', resetAll);
    W.document.addEventListener('visibilitychange', function () { if (W.document.hidden) resetAll(); });
  }

  /* ================= 每帧推进 ================= */
  function update(dt) {
    if (!api || !S.tgt || !S.real) return;
    dt = Math.min(0.05, Math.max(0.001, dt));
    S.frameMs = S.frameMs * 0.88 + dt * 1000 * 0.12;
    S.fps = 1000 / Math.max(1, S.frameMs);

    if (!pts().length) {
      // —— 惯性：目标继续走，速度按固定衰减（时间是连续的，30/60fps 一样）——
      if (S.vel.th) {
        S.tgt.th += S.vel.th * dt;
        S.vel.th *= Math.exp(-P.inertiaRotDecay * dt);
        if (Math.abs(S.vel.th) < P.stopRot) S.vel.th = 0;
      }
      if (S.vel.x || S.vel.z) {
        moveTarget(S.vel.x * dt, S.vel.z * dt);
        var dec = Math.exp(-P.inertiaMoveDecay * dt);
        S.vel.x *= dec; S.vel.z *= dec;
        if (Math.hypot(S.vel.x, S.vel.z) < P.stopMove) { S.vel.x = 0; S.vel.z = 0; }
      }
      if (S.vel.d) {
        S.tgt.d = clamp(S.tgt.d + S.vel.d * dt, api.minD(), api.maxD());
        S.vel.d *= Math.exp(-P.inertiaZoomDecay * dt);
        if (Math.abs(S.vel.d) < P.stopZoom) S.vel.d = 0;
      }
    }

    // —— 真镜头追目标：按时间归一化的指数平滑 + 每帧上限 ——
    var R = S.real, T = S.tgt;
    var a = 1 - Math.exp(-P.smoothRot * dt);
    var cap = P.maxRotSpeed * dt;
    var dth = clamp((T.th - R.th) * a, -cap, cap);
    R.th += dth;
    var am = 1 - Math.exp(-P.smoothMove * dt);
    var mx = (T.x - R.x) * am, mz = (T.z - R.z) * am;
    var ml = Math.hypot(mx, mz);
    var capm = P.maxMoveSpeed * dt;
    if (ml > capm) { mx = mx / ml * capm; mz = mz / ml * capm; }
    R.x += mx; R.z += mz;
    var az = 1 - Math.exp(-P.smoothZoom * dt);
    var capz = P.maxZoomSpeed * dt;
    var ddz = clamp((T.d - R.d) * az, -capz, capz);
    R.d += ddz;
    // 真实速度（调试面板用）
    S.lastSpeed = {
      rot: Math.abs(dth) / dt,
      move: Math.hypot(mx, mz) / dt,
      zoom: Math.abs(ddz) / dt
    };

    api.apply(R, T, dt);
    if (S.dbg) paint();
  }

  /* ================= 调试面板（默认关） ================= */
  function makeOverlay() {
    if (S.ov) return;
    var d = W.document.createElement('div');
    d.id = 'st-gesture-dbg';
    d.style.cssText = 'position:fixed;left:8px;top:8px;z-index:9999;pointer-events:none;' +
      'background:rgba(12,16,22,.82);color:#d8ffe6;font:11px/1.5 ui-monospace,Menlo,Consolas,monospace;' +
      'padding:8px 10px;border-radius:8px;white-space:pre;line-height:1.45;max-width:94vw';
    W.document.body.appendChild(d);
    S.ov = d;
  }
  function paint() {
    if (!S.ov) return;
    var R = S.real, T = S.tgt;
    var vth = (T.th - R.th);
    var lines = [];
    var sp = S.lastSpeed || { rot: 0, move: 0, zoom: 0 };
    lines.push('手势 ' + (S.mode2 === 'old' ? '旧' : '新') + '  手指 ' + pts().length +
      '  帧 ' + S.frameMs.toFixed(1) + 'ms (' + Math.round(S.fps) + 'fps)');
    lines.push('速  转 ' + fmt(sp.rot) + ' rad/s  平 ' + fmt(sp.move) + ' m/s  缩 ' + fmt(sp.zoom) + ' m/s');
    lines.push('差  转 ' + fmt(vth) + ' rad   平 ' + fmt(Math.hypot(T.x - R.x, T.z - R.z)) + ' m   缩 ' + fmt(T.d - R.d) + ' m');
    lines.push('碰撞 ' + (S.collide && S.collide.tag ? ('撞到 ' + S.collide.tag + ' ×' + (S.collide.n || 1)) : '无'));
    S.ov.textContent = lines.join('\n');
  }
  function fmt(v) { return (v >= 0 ? ' ' : '') + v.toFixed(3); }

  /* ================= 对外 ================= */
  W.WorldGesture = {
    P: P,
    bind: function (a) { api = a; },
    attach: attach,
    setState: setState,
    update: update,
    reset: resetAll,
    killVel: killVel,
    setCollide: function (c) { S.collide = c; },
    setMode: function (m) { S.mode2 = m; if (S.dbg) paint(); },
    /* 旧手势模式：把它的状态喂进调试面板（方便 ?gesture=old&gdbg=1 直接对比速度） */
    setLegacy: function (st) {
      S.mode2 = 'old';
      var y = S.real ? S.real.y : 1.6;
      S.real = { th: st.th, x: st.x, y: y, z: st.z, d: st.d };
      S.tgt = { th: st.th, x: st.x, y: y, z: st.z, d: st.d };
      S.lastSpeed = { rot: st.rotSpeed || 0, move: 0, zoom: 0 };
      if (S.dbg) paint();
    },
    toggleDebug: function () { return this.setDebug(!S.dbg); },
    setDebug: function (on) {
      S.dbg = !!on;
      if (S.dbg) { makeOverlay(); paint(); }
      else if (S.ov) S.ov.style.display = 'none';
      return S.dbg;
    },
    info: function () {
      var R = S.real || { th: 0, x: 0, z: 0, d: 0 };
      var T = S.tgt || R;
      return {
        mode: S.mode2, fingers: pts().length,
        frameMs: S.frameMs, fps: S.fps,
        tgt: { th: T.th, x: T.x, z: T.z, d: T.d },
        real: { th: R.th, x: R.x, z: R.z, d: R.d },
        diff: { th: T.th - R.th, move: Math.hypot(T.x - R.x, T.z - R.z), d: T.d - R.d },
        vel: S.vel ? { th: S.vel.th, x: S.vel.x, z: S.vel.z, d: S.vel.d } : null,
        collide: S.collide
      };
    }
  };
})();
