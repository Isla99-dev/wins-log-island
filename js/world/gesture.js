/* 手势与镜头手感（fix/camera-chars 重做）
   —— 镜头永远绕着小人转：没有平移，只有「转方向 / 调俯仰 / 拉远近」三件事。
   —— 鼠标：左键点击走路（click-v3.js 管）、左键拖动绕小人转（左右 = 方向，上下 = 俯仰）、
           滚轮缩放、双击小人回到默认视角（island-v3.js 管双击）。
   —— Mac 触控板：轻点走路、双指左右转、双指上下微调俯仰、双指捏合缩放（浏览器给的是带 ctrlKey 的 wheel）。
   —— 手机 / 平板：点击走路、单指拖动转（上下同样调俯仰）、双指捏合缩放。
   —— 移动超过 tapPx（6 像素）才算拖动；点一下不会让镜头动一丝。
   —— 有一点阻尼（追目标的平滑），松手惯性很短；不自动旋转。
   —— 所有参数都在下面这张 CAMCFG 表里：调手感只改这张表，不动逻辑。 */
(function () {
  var W = window;
  var DEG = Math.PI / 180;

  /* ================= 参数表 CAMCFG ================= */
  var CAMCFG = {
    /* —— 俯仰（度）：15° 贴地看、65° 俯视；开场 25° —— */
    pitchMin: 15,
    pitchMax: 65,
    pitchDefault: 25,
    /* —— 距离（米）：小人身上的看点到镜头 —— */
    distMin: 5,
    distMax: 150,            // 实测（1024×768）：65° 俯视 150m 能看到整个镇子和小屋，农田 / 果园在画面上方（远处被雾淡化）
    distDefault: 14,
    focusY: 1.1,             // 看小人身上多高的位置（她高 1.68m）
    followRate: 7,           // 镜头跟着小人走的平滑（1/秒）

    /* —— 点击 / 拖动 —— */
    tapPx: 6,                // 移动超过这么多像素才算拖动（和 click-v3.js 的 MOVE_LIMIT 一致）

    /* —— 灵敏度 —— */
    dragYawPerScreen: 3.4,   // 横拖一整屏宽 → 转多少弧度（≈ 195°）
    dragPitchPerScreen: 1.6, // 竖拖一整屏高 → 俯仰变多少弧度（≈ 92°，会被 15°~65° 卡住）
    padYawPerPx: 0.0045,     // 触控板双指左右：每像素转多少弧度
    padPitchPerPx: 0.0016,   // 触控板双指上下：每像素俯仰变多少（「微调」，比左右慢）
    wheelZoomPerPx: 0.0012,  // 鼠标滚轮：每像素距离变多少比例
    padPinchPerPx: 0.010,    // 触控板捏合（ctrl + wheel）：每像素距离变多少比例
    touchPinchPerScreen: 0.45, // 手机双指张开「0.45 个屏宽」→ 距离减半

    /* —— 阻尼：每帧追目标的份额 = 1-exp(-k·dt) —— */
    smoothRot: 14,
    smoothZoom: 12,
    maxRotSpeed: 7.0,        // 弧度/秒（拖得再猛也不会一下甩过去）
    maxZoomSpeed: 90,        // 米/秒

    /* —— 松手惯性（很短）—— */
    inertiaWindow: 80,       // 毫秒：取最后这么长时间的样本
    inertiaRotMax: 1.2,      // 弧度/秒
    inertiaDecay: 9,         // 1/秒：大约 0.3 秒停下
    stopRot: 0.03,

    /* —— 防穿模（island-v3.js 用）—— */
    camRadius: 0.45,         // 镜头当成多大的球（米）
    groundClear: 0.45        // 镜头离地至少多少（米）
  };

  var api = null, cv = null;
  var S = {
    pts: {}, mode: 'none', down: null, last: null, pinch: null, dragging: false,
    tgt: null, real: null, vel: { th: 0, ph: 0 }, samples: [],
    lastMoveT: 0, frameMs: 16.7, fps: 60, padUntil: 0,
    collide: null, dbg: false, ov: null, mode2: 'new'
  };

  function now() { return (W.performance && W.performance.now) ? W.performance.now() : Date.now(); }
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function pts() { var a = []; for (var k in S.pts) a.push(S.pts[k]); return a; }
  function pdist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }
  function vw() { return api && api.size ? api.size().w : (W.innerWidth || 390); }
  function vh() { return api && api.size ? api.size().h : (W.innerHeight || 844); }
  // 俯仰上下限：默认用 CAMCFG；场景可以自己给（api.pitchMin / api.pitchMax，返回角度）。
  // 室外那套 api 没有这两个钩子 → 行为一个字都没变。
  function phMin() { return (api && api.pitchMin ? api.pitchMin() : CAMCFG.pitchMin) * DEG; }
  function phMax() { return (api && api.pitchMax ? api.pitchMax() : CAMCFG.pitchMax) * DEG; }
  function dMin() { return api && api.minD ? api.minD() : CAMCFG.distMin; }
  function dMax() { return api && api.maxD ? api.maxD() : CAMCFG.distMax; }

  /* ================= 目标值 ================= */
  function setState(st) {
    var ph = st.ph == null ? CAMCFG.pitchDefault * DEG : st.ph;
    S.tgt = { th: st.th, ph: ph, d: st.d };
    S.real = { th: st.th, ph: ph, d: st.d };
    killVel();
    S.samples.length = 0;
  }
  function killVel() { S.vel.th = 0; S.vel.ph = 0; }
  // 转方向 + 调俯仰（俯仰卡在 15°~65°；俯视调试镜头 ph > 65° 时不卡，免得一碰就跳）
  function orbit(dth, dph) {
    S.tgt.th += dth;
    if (S.tgt.ph <= phMax() + 1e-3) S.tgt.ph = clamp(S.tgt.ph + dph, phMin(), phMax());
  }
  function zoomTo(nd) { S.tgt.d = clamp(nd, dMin(), dMax()); }

  /* ================= 速度样本（算惯性用） ================= */
  function sample() {
    if (!S.tgt) return;
    S.samples.push({ t: now(), th: S.tgt.th, ph: S.tgt.ph });
    while (S.samples.length > 24) S.samples.shift();
  }
  function computeVel() {
    var s = S.samples;
    if (s.length < 2) { killVel(); return; }
    var last = s[s.length - 1];
    if (now() - last.t > 60) { killVel(); return; }   // 停住了才松手 → 不给惯性
    var cut = last.t - CAMCFG.inertiaWindow, first = null;
    for (var i = s.length - 1; i >= 0; i--) { if (s[i].t <= cut) { first = s[i]; break; } }
    if (!first) first = s[0];
    var dt = (last.t - first.t) / 1000;
    if (dt < 0.02) { killVel(); return; }
    S.vel.th = clamp((last.th - first.th) / dt, -CAMCFG.inertiaRotMax, CAMCFG.inertiaRotMax);
    S.vel.ph = clamp((last.ph - first.ph) / dt, -CAMCFG.inertiaRotMax * .5, CAMCFG.inertiaRotMax * .5);
  }

  /* ================= 指针（鼠标 / 手指） ================= */
  function onDown(e) {
    if (!api || !S.tgt) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;   // 只认左键
    try { cv.setPointerCapture(e.pointerId); } catch (err) { }
    try { e.preventDefault(); } catch (err) { }
    S.pts[e.pointerId] = { x: e.clientX, y: e.clientY };
    killVel();                                   // 再按一下：惯性立刻断掉
    var a = pts();
    if (a.length === 1) {
      S.mode = 'rot'; S.dragging = false;
      S.down = { x: e.clientX, y: e.clientY };
      S.last = { x: e.clientX, y: e.clientY };
      S.pinch = null;
    } else if (a.length === 2) {
      S.mode = 'pinch'; S.dragging = true;
      S.pinch = { d0: S.tgt.d, dist0: Math.max(24, pdist(a[0], a[1])) };
    }
    S.lastMoveT = now();
    sample();
  }
  function onMove(e) {
    if (!S.pts[e.pointerId] || !api || !S.tgt) return;
    S.pts[e.pointerId] = { x: e.clientX, y: e.clientY };
    S.lastMoveT = now();
    var a = pts();
    if (a.length === 1 && S.last && S.mode === 'rot') {
      if (!S.dragging) {
        // 没超过 6 像素：还是「点一下」，镜头一点都不动
        if (Math.abs(e.clientX - S.down.x) <= CAMCFG.tapPx && Math.abs(e.clientY - S.down.y) <= CAMCFG.tapPx) return;
        S.dragging = true;
        S.last = { x: e.clientX, y: e.clientY };   // 从越过门槛的那一点开始算，不会一下跳 6 像素
        return;
      }
      var dx = e.clientX - S.last.x, dy = e.clientY - S.last.y;
      S.last = { x: e.clientX, y: e.clientY };
      orbit(-dx / Math.max(1, vw()) * CAMCFG.dragYawPerScreen,
             dy / Math.max(1, vh()) * CAMCFG.dragPitchPerScreen);
    } else if (a.length === 2 && S.pinch) {
      var dd = Math.max(24, pdist(a[0], a[1]));
      // 以捏合开始时的距离为基准（绝对映射，不越拖越偏）；只缩放，不平移
      zoomTo(S.pinch.d0 * Math.pow(2, (S.pinch.dist0 - dd) / (Math.max(1, vw()) * CAMCFG.touchPinchPerScreen)));
    }
    sample();
  }
  function onUp(e) {
    if (e && e.pointerId != null) delete S.pts[e.pointerId];
    else S.pts = {};
    var a = pts();
    if (!a.length) {
      if (S.dragging && S.mode === 'rot') computeVel(); else killVel();
      S.mode = 'none'; S.last = null; S.pinch = null; S.dragging = false; S.down = null;
    } else if (a.length === 1) {
      // 双指变单指：以剩下的这根手指为基准接着转，不跳
      S.mode = 'rot'; S.dragging = true;
      S.last = { x: a[0].x, y: a[0].y };
      S.pinch = null;
    }
  }
  function resetAll() {
    S.pts = {}; S.mode = 'none'; S.last = null; S.pinch = null; S.dragging = false;
    killVel();
  }

  /* ================= 滚轮：鼠标滚轮 / 触控板 ================= */
  // 触控板的双指滑动也是 wheel 事件：带 deltaX、或者数值小且带小数 → 当成触控板；
  // 一旦认出是触控板，接下来 400ms 内的 wheel 都按触控板处理（免得一串里忽左忽右）。
  function isTrackpad(e) {
    var t = now();
    if (e.deltaMode !== 0) return false;                        // 按行滚：一定是鼠标
    if (t < S.padUntil) { S.padUntil = t + 400; return true; }
    var ax = Math.abs(e.deltaX), ay = Math.abs(e.deltaY), pad;
    if (typeof e.wheelDeltaY === 'number' && e.wheelDeltaY !== 0 && ay > 0) {
      // Chrome / Safari：触控板的 wheelDeltaY 正好是 deltaY 的 -3 倍；鼠标滚轮是 120 的倍数
      pad = ax > 0 || Math.abs(e.wheelDeltaY + 3 * e.deltaY) < 1;
    } else {
      // Firefox 等没有 wheelDeltaY：带 deltaX、或者数值小 / 带小数 → 触控板
      pad = ax > 0 || (ay > 0 && ay < 40) || (ay % 1 !== 0 && ay < 100);
    }
    if (pad) S.padUntil = t + 400;
    return pad;
  }
  function onWheel(e) {
    if (!api || !S.tgt) return;
    e.preventDefault();
    killVel();
    var k = e.deltaMode === 1 ? 18 : (e.deltaMode === 2 ? 300 : 1);
    if (e.ctrlKey) {
      // 触控板捏合（Chrome / Firefox 给的是 ctrl + wheel）：张开 = deltaY < 0 = 拉近
      zoomTo(S.tgt.d * Math.exp(e.deltaY * k * CAMCFG.padPinchPerPx));
    } else if (isTrackpad(e)) {
      // 双指滑：左右转、上下微调俯仰（方向和「抓着画面拖」一致）
      orbit(e.deltaX * k * CAMCFG.padYawPerPx, -e.deltaY * k * CAMCFG.padPitchPerPx);
    } else {
      zoomTo(S.tgt.d * (1 + e.deltaY * k * CAMCFG.wheelZoomPerPx));
    }
    sample();
  }
  // Safari 的捏合是 gesture 事件，不是 wheel
  var gs = null;
  function onGestureStart(e) { e.preventDefault(); if (S.tgt) gs = { d0: S.tgt.d }; }
  function onGestureChange(e) { e.preventDefault(); if (gs && e.scale > 0) zoomTo(gs.d0 / e.scale); }
  function onGestureEnd(e) { e.preventDefault(); gs = null; }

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
    cv.addEventListener('gesturestart', onGestureStart, { passive: false });
    cv.addEventListener('gesturechange', onGestureChange, { passive: false });
    cv.addEventListener('gestureend', onGestureEnd, { passive: false });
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

    if (!pts().length && (S.vel.th || S.vel.ph)) {        // 很短的惯性
      orbit(S.vel.th * dt, S.vel.ph * dt);
      var dec = Math.exp(-CAMCFG.inertiaDecay * dt);
      S.vel.th *= dec; S.vel.ph *= dec;
      if (Math.abs(S.vel.th) < CAMCFG.stopRot) S.vel.th = 0;
      if (Math.abs(S.vel.ph) < CAMCFG.stopRot) S.vel.ph = 0;
    }

    // 真镜头追目标：按时间归一化的指数平滑 + 每帧上限（就是那一点阻尼）
    var R = S.real, T = S.tgt;
    var a = 1 - Math.exp(-CAMCFG.smoothRot * dt), cap = CAMCFG.maxRotSpeed * dt;
    var dth = clamp((T.th - R.th) * a, -cap, cap);
    var dph = clamp((T.ph - R.ph) * a, -cap, cap);
    R.th += dth; R.ph += dph;
    var az = 1 - Math.exp(-CAMCFG.smoothZoom * dt), capz = CAMCFG.maxZoomSpeed * dt;
    var ddz = clamp((T.d - R.d) * az, -capz, capz);
    R.d += ddz;
    S.lastSpeed = { rot: Math.abs(dth) / dt, pitch: Math.abs(dph) / dt, zoom: Math.abs(ddz) / dt };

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
    var R = S.real, sp = S.lastSpeed || { rot: 0, pitch: 0, zoom: 0 };
    S.ov.textContent = [
      '手势 ' + (S.mode2 === 'old' ? '旧' : '新') + '  手指 ' + pts().length + '  帧 ' + S.frameMs.toFixed(1) + 'ms',
      '方向 ' + (R.th / DEG).toFixed(1) + '°  俯仰 ' + (R.ph / DEG).toFixed(1) + '°  距离 ' + R.d.toFixed(1) + 'm',
      '速  转 ' + sp.rot.toFixed(2) + '  俯 ' + sp.pitch.toFixed(2) + '  缩 ' + sp.zoom.toFixed(2),
      '碰撞 ' + (S.collide && S.collide.tag ? S.collide.tag : '无')
    ].join('\n');
  }

  /* ================= 对外 ================= */
  W.CAMCFG = CAMCFG;
  W.WorldGesture = {
    P: CAMCFG,
    CAMCFG: CAMCFG,
    bind: function (a) { api = a; },
    attach: attach,
    setState: setState,
    setTarget: function (th, ph, d) { if (!S.tgt) return; killVel(); S.tgt.th = th; S.tgt.ph = ph; zoomTo(d); },
    update: update,
    reset: resetAll,
    killVel: killVel,
    dragging: function () { return S.dragging; },
    setCollide: function (c) { S.collide = c; },
    setMode: function (m) { S.mode2 = m; if (S.dbg) paint(); },
    /* 旧手势模式（?gesture=old）：只把它的状态喂进调试面板 */
    setLegacy: function (st) {
      S.mode2 = 'old';
      var ph = S.real ? S.real.ph : CAMCFG.pitchDefault * DEG;
      S.real = { th: st.th, ph: ph, d: st.d };
      S.tgt = { th: st.th, ph: ph, d: st.d };
      S.lastSpeed = { rot: st.rotSpeed || 0, pitch: 0, zoom: 0 };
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
      var R = S.real || { th: 0, ph: 0, d: 0 };
      var T = S.tgt || R;
      return {
        mode: S.mode2, fingers: pts().length, dragging: S.dragging,
        frameMs: S.frameMs, fps: S.fps,
        tgt: { th: T.th, ph: T.ph, d: T.d },
        real: { th: R.th, ph: R.ph, d: R.d },
        vel: { th: S.vel.th, ph: S.vel.ph },
        collide: S.collide
      };
    }
  };
})();
