/* 室外手势（fix/gesture-old-feel：照老岛的手感重做）
   室外（能平移的场景）：
     · 单指 / 鼠标左键拖 = 转镜头（横拖转方向、不限圈数；竖拖调俯仰）—— 像素 1:1 跟手，没有惯性：手指停镜头就停
     · 鼠标右键 / 中键 / Shift 拖 = 平移（手指按住的地面点跟着走）
     · 双指 = 捏合缩放（以两指中点为中心、比例跟手）+ 两指中点移动 = 平移；缩放到头平滑贴住、不弹回
     · 滚轮 = 朝光标缩放；触控板双指滑 = 平移；触控板捏合 = 缩放
     · 轻点 = 点地面走路 / 点小人回镜头；双击小人 = 回到小人
   室内（没有平移的场景）：下面「旧版说明」里的手势一个字没变。
   旧版说明（重做之前，室内仍然用）：
   手机：
     · 单指拖 = 平移地图 —— 手指按住的**地面点一直跟着手指走**（1:1，不缩放不变速）
     · 双指捏合 = 缩放，以**两指中点**为中心
     · 双指旋转 = 转镜头（和手指转的角度 1:1）
     · 双指同时上下拖 = 调俯仰（15°~65° 不变）
     · 轻点 = 点地面走路 / 点小人回镜头（点击判定在 js/scene/click-v3.js）
   电脑：
     · 左键拖 = 平移；右键拖 / option+拖 = 旋转；滚轮 = 缩放
     · 触控板双指滑 = 平移；触控板捏合（ctrl+滚轮）= 缩放
     · 双击小人 = 回到小人（在 island-v3.js 里）
   规则：
     · 拖动过程中画面 1:1 跟手，没有延迟；松手后有 0.3~0.5 秒的缓停惯性
     · 相机自己**不跳**：缩放值是用户的，遮挡只影响渲染位置（island-v3.js 里分开存）
   所有手感参数都在下面这张 CAMCFG 表里：调手感只改这张表，不动逻辑。 */
(function () {
  var W = window;
  var DEG = Math.PI / 180;

  /* ================= 参数表 CAMCFG ================= */
  var CAMCFG = {
    /* —— 俯仰（度）：15° 贴地看、65° 俯视；开场 25° —— */
    pitchMin: 10,            // 原 15（老岛约 10°）；镜头贴地由 groundClear 兜住
    pitchMax: 74,            // 原 65（老岛约 74°）
    pitchDefault: 25,
    /* —— 距离（米）：用户要的缩放值，遮挡不许改写它 —— */
    distMin: 4.5,            // 原 5（老岛 4.5）
    distMax: 150,
    distDefault: 14,
    focusY: 1.1,             // 看小人身上多高的位置
    followRate: 7,           // 小人出画时镜头跟过去的平滑（1/秒）
    awayDist: 2.5,           // 镜头离小人这么远就算「离开了」（右下角「回到我」按钮出现）

    /* —— 点击 / 拖动 分界 —— */
    tapPx: 6,                // 移动超过这么多像素才算拖动（和 click-v3.js 的 MOVE_LIMIT 一致）
    tapMs: 900,              // 按住超过这么久也不算点击

    /* —— 平移：1:1 跟手，没有速度系数 —— */
    panInertia: 7.5,         // 平移惯性衰减（1/秒）：约 0.35 秒缓停
    panVelMax: 30,           // 平移速度上限（米/秒）：防止甩飞
    panAwayDist: 0.15,       // 平移超过这个距离就算「镜头离开小人」了（之后不再自动跟回）

    /* —— 室外单指 / 左键旋转（照老岛：按像素算，不按屏幕比例）—— */
    rotYawPerPx: 0.007,      // 横拖 1 像素转多少弧度（老岛 .007；约 900 像素转一圈）
    rotPitchPerPx: 0.005,    // 竖拖 1 像素俯仰变多少弧度（老岛 .005）
    panStepMaxD: 0.5,        // 平移：一次移动最多挪「镜头距离 × 这个数」米（低俯仰角贴地时防止一下飞出去）

    /* —— 旋转（室内沿用）—— */
    dragYawPerScreen: 2.2,   // 电脑右键拖：横拖一整屏宽 → 转多少弧度（原来 3.4，太快不跟手）
    dragPitchPerScreen: 1.6, // 竖拖一整屏高 → 俯仰变多少弧度
    legacyDragYawPerScreen: 3.4, // 不能平移的场景（室内）沿用老灵敏度，屋里的手感一个字没变
    twistYaw: 1.0,           // 手机双指旋转：和手指转的角度 1:1
    rotInertia: 6.0,         // 旋转惯性衰减（1/秒）：约 0.35 秒缓停
    rotVelMax: 2.0,          // 旋转惯性速度上限（弧度/秒）
    rotVelMaxPitch: 0.7,     // 俯仰惯性速度上限（弧度/秒）

    /* —— 缩放 —— */
    wheelZoomPerPx: 0.0015,  // 鼠标滚轮：每像素距离变多少比例（原 0.0012；老岛 0.0015）
    wheelClamp: 80,          // 滚轮一格最多按这么多像素算（老岛 80），快滚不会一下飞出去
    padPinchPerPx: 0.010,    // 触控板捏合（ctrl + wheel）：每像素距离变多少比例
    touchPinchPerScreen: 0.45, // 手机双指张开「0.45 个屏宽」→ 距离减半

    /* —— 阻尼 / 惯性 —— */
    smoothRot: 26,           // 相机自己动的时候追目标的快慢
    smoothZoom: 26,
    maxRotSpeed: 7.0,        // 弧度/秒
    maxZoomSpeed: 90,        // 米/秒
    inertiaRotMax: 1.2,      // 弧度/秒
    stopRot: 0.03,

    /* —— 防穿模（island-v3.js 用）—— */
    camRadius: 0.45,         // 镜头当成多大的球（米）
    groundClear: 0.45        // 镜头离地至少多少（米）
  };

  var api = null, cv = null;
  var S = {
    pts: {}, mode: 'none', down: null, last: null, dragging: false,
    tgt: null, real: null, vel: { th: 0, ph: 0 },
    lastMoveT: 0, frameMs: 16.7, fps: 60, padUntil: 0,
    collide: null, dbg: false, ov: null, mode2: 'new',
    /* 平移用 */
    anchor: null,            // 按下时手指按住的地面点
    panVel: { x: 0, z: 0 },  // 平移速度（世界单位/秒）
    lastPanT: 0,
    /* 旋转用 */
    rotVel: { th: 0, ph: 0 }, // 旋转速度（弧度/秒）
    lastRotT: 0,
    /* 双指用 */
    pinch: null, gest: null,
    dirty: {}          // 双指：哪些手指这一下动过了（两根都动过才结算）
  };

  function now() { return (W.performance && W.performance.now) ? W.performance.now() : Date.now(); }
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function pts() { var a = []; for (var k in S.pts) a.push(S.pts[k]); return a; }
  function pdist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }
  function pmid(a, b) { return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; }
  function pang(a, b) { return Math.atan2(b.y - a.y, b.x - a.x); }
  function vw() { return api && api.size ? api.size().w : (W.innerWidth || 390); }
  function vh() { return api && api.size ? api.size().h : (W.innerHeight || 844); }
  function phMin() { return (api && api.pitchMin ? api.pitchMin() : CAMCFG.pitchMin) * DEG; }
  function phMax() { return (api && api.pitchMax ? api.pitchMax() : CAMCFG.pitchMax) * DEG; }
  function dMin() { return api && api.minD ? api.minD() : CAMCFG.distMin; }
  function dMax() { return api && api.maxD ? api.maxD() : CAMCFG.distMax; }

  /* ==================== 目标值 ====================
     用户拖出来的值**直接落到 real**（1:1 跟手，没有延迟）；
     相机自己动的（回到小人、平滑过渡）才走 real → tgt 的阻尼。 */
  function setState(st) {
    var ph = st.ph == null ? CAMCFG.pitchDefault * DEG : st.ph;
    S.tgt = { th: st.th, ph: ph, d: st.d };
    S.real = { th: st.th, ph: ph, d: st.d };
    killVel();
  }
  function killVel() {
    S.vel.th = 0; S.vel.ph = 0;
    S.panVel.x = 0; S.panVel.z = 0;
    S.rotVel.th = 0; S.rotVel.ph = 0;
  }

  // 转方向 + 调俯仰：直接落到 real（1:1 跟手）
  function orbit(dth, dph) {
    if (!S.tgt) return;
    S.tgt.th += dth;
    if (dph) {
      // 俯视调试镜头（ph > 65°）不卡，免得调试机位一碰就跳回 65°
      if (S.tgt.ph <= phMax() + 1e-3) {
        var p = S.tgt.ph + dph;
        if (p < phMin()) p = phMin(); else if (p > phMax()) p = phMax();
        S.tgt.ph = p;
      }
    }
    if (S.real) { S.real.th = S.tgt.th; S.real.ph = S.tgt.ph; }
  }
  // 缩放：锚点由 api 处理（把手指底下那个世界点钉住）
  function zoomTo(nd, sx, sy) {
    if (!S.tgt) return;
    nd = clamp(nd, dMin(), dMax());
    S.tgt.d = nd;
    /* 有锚点缩放的场景（室外）：直接落到 real —— 1:1 跟手，没有延迟，
       锚点也是按这个距离算的，两边对得上。
       没有锚点的场景（室内）：real 不动，让真镜头带着阻尼自己追过去（屋里的手感不变）。 */
    if (api && api.zoomTo) {
      if (S.real) S.real.d = nd;
      api.zoomTo(nd, sx, sy);
    }
  }

  /* ==================== 指针 ==================== */
  function isRotBtn(e) {
    if (e.pointerType === 'mouse' && e.button === 2) return true;   // 右键
    if (e.altKey) return true;                                    // option / alt
    return false;
  }
  // 室外：右键 / 中键 / Shift 拖 = 平移（鼠标）；其余（单指、左键）= 旋转
  function isPanBtn(e) {
    return e.pointerType === 'mouse' && (e.button === 2 || e.button === 1 || e.shiftKey);
  }
  /* 这个场景能不能平移？
     室外能（api 给了 groundAt / panBy）→ 一指拖 = 平移；
     室内那套 api 没有平移 → 沿用老样子：一指拖 = 转镜头（屋里的手感一个字没变）。 */
  function canPan() { return !!(api && api.groundAt && api.panBy); }
  function yawK() { return canPan() ? CAMCFG.dragYawPerScreen : CAMCFG.legacyDragYawPerScreen; }
  function onDown(e) {
    if (!api || !S.tgt) return;
    if (e.pointerType === 'mouse' && e.button > 2) return;
    try { cv.setPointerCapture(e.pointerId); } catch (err) { }
    try { e.preventDefault(); } catch (err) { }
    S.pts[e.pointerId] = { x: e.clientX, y: e.clientY };
    killVel();                                   // 再按一下：惯性立刻断掉
    var a = pts();
    if (a.length === 1) {
      S.dragging = false;
      S.down = { x: e.clientX, y: e.clientY, t: now(), rot: isRotBtn(e) };
      S.last = { x: e.clientX, y: e.clientY };
      S.pinch = null; S.gest = null;
      S.mode = !canPan() ? 'rot' : (isPanBtn(e) ? 'pan' : 'rot');
      S.lastRotT = now();
      if (S.mode === 'pan') {
        // 按住的地面点：之后一直是它跟着手指走（1:1）
        S.anchor = (api && api.groundAt) ? api.groundAt(e.clientX, e.clientY) : null;
        S.lastPanT = now();
      }
    } else if (a.length === 2) {
      S.mode = 'gest';
      S.dragging = true;
      S.anchor = null;
      S.dirty = {};
      S.pinch = {
        d0: S.tgt.d,
        dist0: Math.max(24, pdist(a[0], a[1])),
        ang0: pang(a[0], a[1])
      };
      S.gest = { midY: (a[0].y + a[1].y) / 2, mid: pmid(a[0], a[1]) };
      S.lastRotT = now();
    }
    S.lastMoveT = now();
  }
  function onMove(e) {
    if (!S.pts[e.pointerId] || !api || !S.tgt) return;
    S.pts[e.pointerId] = { x: e.clientX, y: e.clientY };
    S.lastMoveT = now();
    var a = pts();

    /* ---------- 双指：捏合 + 旋转 + 上下拖调俯仰 ---------- */
    if (a.length === 2 && S.mode === 'gest' && S.pinch && canPan()) {
      /* 室外：捏合缩放 + 两指中点移动 = 平移（老岛的双指）。
         不再等「两根都动过」：缩放和平移只看两指**当前**位置，一根不动另一根动也照样跟手。
         缩放比例 = 两指距离的比例（手指张开 2 倍，画面近 2 倍）。 */
      var distO = Math.max(24, pdist(a[0], a[1]));
      var midO = pmid(a[0], a[1]);
      var prevMid = S.gest.mid || midO;
      var ndO = S.pinch.d0 * S.pinch.dist0 / distO;
      var ndC = clamp(ndO, dMin(), dMax());
      if (ndC !== ndO) { S.pinch.d0 = ndC; S.pinch.dist0 = distO; }   // 顶到头：以此刻为新起点，反向立刻有反应、不弹回
      zoomTo(ndC, prevMid.x, prevMid.y);                             // 先以「上一刻中点」为中心缩放
      if (api.groundAt && api.panBy) {                                // 再把中点的位移补成平移
        var g0 = api.groundAt(prevMid.x, prevMid.y), g1 = api.groundAt(midO.x, midO.y);
        if (g0 && g1) {
          var mxx = g0.x - g1.x, mzz = g0.z - g1.z, lm = Math.hypot(mxx, mzz), cap2 = S.tgt.d * CAMCFG.panStepMaxD;
          if (lm > cap2) { mxx *= cap2 / lm; mzz *= cap2 / lm; }
          api.panBy(mxx, mzz);
        }
      }
      S.gest.mid = midO;
      return;
    }
    if (a.length === 2 && S.mode === 'gest' && S.pinch) {
      /* Chrome / Safari 是**一根手指一个 pointermove**：
         只动了一根手指的时候，两指之间的几何是「半截」的（另一根还停在旧位置），
         算出来的角度和距离都是错的（转 30° 会变成 15° + 15°，中间还会一顿一顿）。
         所以等**两根手指都动过了**再算 —— 这时的两指位置是同一时刻的，差值才对。 */
      S.dirty[e.pointerId] = true;
      var nDirty = 0, dk;
      for (dk in S.dirty) nDirty++;
      if (nDirty < 2) return;
      S.dirty = {};
      var dist = Math.max(24, pdist(a[0], a[1]));
      var ang = pang(a[0], a[1]);
      var mid = pmid(a[0], a[1]);
      // 缩放：以两指中点为中心（手指张开 → 变近）
      // 用的是原来那条映射（指数），屋里的捏合手感不变；只多了「以中点为中心」
      var nd = S.pinch.d0 * Math.pow(2, (S.pinch.dist0 - dist) / (Math.max(1, vw()) * CAMCFG.touchPinchPerScreen));
      zoomTo(nd, mid.x, mid.y);
      // 旋转：和手指转的角度 1:1
      var da = ang - S.pinch.ang0;
      if (da > Math.PI) da -= Math.PI * 2; else if (da < -Math.PI) da += Math.PI * 2;
      if (da) { orbit(da * CAMCFG.twistYaw, 0); trackRot(da * CAMCFG.twistYaw, 0); }
      S.pinch.ang0 = ang;
      // 双指同时上下拖 = 调俯仰
      var midY = (a[0].y + a[1].y) / 2;
      var dy = midY - S.gest.midY;
      S.gest.midY = midY;
      if (dy) {
        var dph = dy / Math.max(1, vh()) * CAMCFG.dragPitchPerScreen;
        orbit(0, dph); trackRot(0, dph);
      }
      return;
    }

    if (a.length !== 1 || !S.last) return;
    if (S.mode === 'idle') return;      // 室外双指抬起一根后，剩下那根不再动镜头
    var dx = e.clientX - S.last.x, dy = e.clientY - S.last.y;

    /* ---------- 电脑：右键 / option 拖 = 旋转 ---------- */
    if (S.mode === 'rot') {
      if (!S.dragging) {
        if (Math.abs(e.clientX - S.down.x) <= CAMCFG.tapPx && Math.abs(e.clientY - S.down.y) <= CAMCFG.tapPx) return;
        S.dragging = true;
        S.last = { x: e.clientX, y: e.clientY };
        return;
      }
      S.last = { x: e.clientX, y: e.clientY };
      if (canPan()) {                    // 室外：照老岛，按像素 1:1，没有惯性
        orbit(-dx * CAMCFG.rotYawPerPx, dy * CAMCFG.rotPitchPerPx);
        return;
      }
      var dth = -dx / Math.max(1, vw()) * yawK();
      var dph = dy / Math.max(1, vh()) * CAMCFG.dragPitchPerScreen;
      orbit(dth, dph);
      trackRot(dth, dph);
      return;
    }

    /* ---------- 手机 / 电脑左键：单指拖 = 平移 ---------- */
    if (!S.dragging) {
      // 没超过 6 像素：还是「点一下」，镜头一点都不动
      if (Math.abs(e.clientX - S.down.x) <= CAMCFG.tapPx && Math.abs(e.clientY - S.down.y) <= CAMCFG.tapPx) return;
      S.dragging = true;
      S.last = { x: e.clientX, y: e.clientY };
      // 越过门槛那一点重新取锚点：手指已经移动了一点，不能突然跳一下
      S.anchor = (api && api.groundAt) ? api.groundAt(e.clientX, e.clientY) : null;
      S.lastPanT = now();
      return;
    }
    S.last = { x: e.clientX, y: e.clientY };
    if (!api) return;
    if (S.anchor && api.groundAt && api.panBy) {
      var cur = api.groundAt(e.clientX, e.clientY);
      if (cur) {
        var mx = S.anchor.x - cur.x, mz = S.anchor.z - cur.z;
        var lmv = Math.hypot(mx, mz), capv = S.tgt.d * CAMCFG.panStepMaxD;
        if (lmv > capv) { mx *= capv / lmv; mz *= capv / lmv; }   // 贴地角度太低时防飞
        api.panBy(mx, mz);
        /* 再收敛一次：镜头挪过去以后它**转了个角度**（还看着目标点），
           手指底下的地面点会差一点点 → 补一次（差值是平方级，越补越小）。
           不补的话拖快了会有半米多的飘。 */
        var cur2 = api.groundAt(e.clientX, e.clientY);
        if (cur2) {
          var ex = S.anchor.x - cur2.x, ez = S.anchor.z - cur2.z;
          if (Math.abs(ex) + Math.abs(ez) > .02) { api.panBy(ex, ez); mx += ex; mz += ez; }
        }
        // 记速度（世界单位/秒），松手后用来缓停
        var t1 = now(), dt = Math.max(.008, (t1 - S.lastPanT) / 1000);
        S.lastPanT = t1;
        S.panVel.x = clamp(mx / dt, -CAMCFG.panVelMax, CAMCFG.panVelMax);
        S.panVel.z = clamp(mz / dt, -CAMCFG.panVelMax, CAMCFG.panVelMax);
        return;
      }
    }
    // 打不到地面（手指指着天）：退回按屏幕位移平移
    if (api.panScreen) api.panScreen(dx, dy);
  }
  // 记旋转速度（松手后缓停用）
  function trackRot(dth, dph) {
    var t1 = now(), dt = Math.max(.008, (t1 - S.lastRotT) / 1000);
    S.lastRotT = t1;
    S.rotVel.th = clamp(dth / dt, -CAMCFG.rotVelMax, CAMCFG.rotVelMax);
    S.rotVel.ph = clamp(dph / dt, -CAMCFG.rotVelMaxPitch, CAMCFG.rotVelMaxPitch);
  }
  function onUp(e) {
    if (e && e.pointerId != null) delete S.pts[e.pointerId];
    else S.pts = {};
    var a = pts();
    if (!a.length) {
      // 松手：平移 / 旋转的速度留着 → 缓停惯性（update 里继续推）
      S.mode = 'none'; S.last = null; S.pinch = null; S.dragging = false; S.down = null;
      S.anchor = null; S.gest = null;
      if (canPan()) killVel();            // 室外没有惯性：手指抬起镜头就停
    } else if (a.length === 1 && canPan()) {
      S.mode = 'idle'; S.dragging = true; S.last = null;   // 室外：双指抬起一根，剩下的不动镜头
      S.pinch = null; S.gest = null; S.dirty = {}; S.anchor = null;
    } else if (a.length === 1) {
      // 双指变单指：以剩下的这根手指为基准接着平移（不能平移的场景就接着转），不跳
      S.mode = canPan() ? 'pan' : 'rot'; S.dragging = true;
      S.last = { x: a[0].x, y: a[0].y };
      S.pinch = null; S.gest = null; S.dirty = {};
      S.anchor = (api && api.groundAt) ? api.groundAt(a[0].x, a[0].y) : null;
      S.lastPanT = now(); S.lastRotT = now();
    }
  }
  function resetAll() {
    S.pts = {}; S.mode = 'none'; S.last = null; S.pinch = null; S.dragging = false;
    S.anchor = null; S.gest = null; S.down = null;
    killVel();
  }

  /* ==================== 滚轮 / 触控板 ====================
     鼠标滚轮 = 缩放；触控板双指滑 = 平移；触控板捏合（ctrl+滚轮）= 缩放。 */
  function isTrackpad(e) {
    var t = now();
    if (e.deltaMode !== 0) return false;
    if (t < S.padUntil) { S.padUntil = t + 400; return true; }
    var ax = Math.abs(e.deltaX), ay = Math.abs(e.deltaY), pad;
    if (typeof e.wheelDeltaY === 'number' && e.wheelDeltaY !== 0 && ay > 0) {
      pad = ax > 0 || Math.abs(e.wheelDeltaY + 3 * e.deltaY) < 1;
    } else {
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
      zoomTo(S.tgt.d * Math.exp(e.deltaY * k * CAMCFG.padPinchPerPx), e.clientX, e.clientY);
    } else if (isTrackpad(e)) {
      // 触控板双指滑 = 平移（画面跟着手指走）
      if (api.panScreen) api.panScreen(-e.deltaX * k, -e.deltaY * k);
    } else {
      // 鼠标滚轮 = 缩放（以光标为中心）
      var wy = clamp(e.deltaY * k, -CAMCFG.wheelClamp, CAMCFG.wheelClamp);
      zoomTo(S.tgt.d * (1 + wy * CAMCFG.wheelZoomPerPx), e.clientX, e.clientY);
    }
  }
  // Safari 的捏合是 gesture 事件，不是 wheel
  var gs = null;
  function onGestureStart(e) { e.preventDefault(); if (S.tgt) gs = { d0: S.tgt.d }; }
  function onGestureChange(e) {
    e.preventDefault();
    if (gs && e.scale > 0) zoomTo(gs.d0 / e.scale, e.clientX, e.clientY);
  }
  function onGestureEnd(e) { e.preventDefault(); gs = null; }

  function attach(canvas) {
    cv = canvas;
    cv.style.touchAction = 'none';                 // 手指在画布上拖 = 拖地图，不是滚页面
    cv.style.webkitUserSelect = 'none';
    cv.style.webkitTouchCallout = 'none';          // iOS 长按不弹「拷贝/查找」
    W.document.documentElement.style.overscrollBehavior = 'none';
    cv.addEventListener('pointerdown', onDown, { passive: false });
    W.addEventListener('pointermove', onMove, { passive: false });
    W.addEventListener('pointerup', onUp);
    W.addEventListener('pointercancel', onUp);
    cv.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    cv.addEventListener('wheel', onWheel, { passive: false });
    // Safari 的页面缩放手势：拦掉，别和画布上的捏合打架
    cv.addEventListener('gesturestart', onGestureStart, { passive: false });
    cv.addEventListener('gesturechange', onGestureChange, { passive: false });
    cv.addEventListener('gestureend', onGestureEnd, { passive: false });
    W.addEventListener('touchmove', function (e) { if (e.target === cv) e.preventDefault(); }, { passive: false });
    W.addEventListener('blur', resetAll);
    W.document.addEventListener('visibilitychange', function () { if (W.document.hidden) resetAll(); });
  }

  /* ==================== 每帧推进 ====================
     相机自己动的时候（回到小人、平滑过渡）走 real → tgt 的阻尼；
     用户拖出来的值已经是 real == tgt，这里只负责把值交给相机。 */
  function update(dt) {
    if (!api || !S.tgt || !S.real) return;
    dt = Math.min(0.05, Math.max(0.001, dt));
    S.frameMs = S.frameMs * 0.88 + dt * 1000 * 0.12;
    S.fps = 1000 / Math.max(1, S.frameMs);

    var idle = !pts().length;

    /* —— 平移惯性：松手后继续滑一小段，0.35 秒左右停下 —— */
    if (idle && (S.panVel.x || S.panVel.z)) {
      var dec = Math.exp(-CAMCFG.panInertia * dt);
      S.panVel.x *= dec; S.panVel.z *= dec;
      if (Math.hypot(S.panVel.x, S.panVel.z) < 0.02) { S.panVel.x = 0; S.panVel.z = 0; }
      else if (api.panBy) api.panBy(S.panVel.x * dt, S.panVel.z * dt);
    }

    /* —— 旋转惯性：松手后继续转一小段，0.35 秒左右停下 —— */
    if (idle && (S.rotVel.th || S.rotVel.ph)) {
      var dec2 = Math.exp(-CAMCFG.rotInertia * dt);
      S.rotVel.th *= dec2; S.rotVel.ph *= dec2;
      if (Math.abs(S.rotVel.th) < 0.01 && Math.abs(S.rotVel.ph) < 0.01) { S.rotVel.th = 0; S.rotVel.ph = 0; }
      else orbit(S.rotVel.th * dt, S.rotVel.ph * dt);
    }

    // real → tgt 的阻尼（只有相机自己动的时候才有差）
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

  /* ==================== 调试面板（默认关） ==================== */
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
      '手势 ' + (S.mode2 === 'old' ? '旧' : '新') + '  ' + S.mode + '  手指 ' + pts().length + '  帧 ' + S.frameMs.toFixed(1) + 'ms',
      '方向 ' + (R.th / DEG).toFixed(1) + '°  俯仰 ' + (R.ph / DEG).toFixed(1) + '°  距离 ' + R.d.toFixed(1) + 'm',
      '速  转 ' + sp.rot.toFixed(2) + '  俯 ' + sp.pitch.toFixed(2) + '  缩 ' + sp.zoom.toFixed(2),
      '碰撞 ' + (S.collide && S.collide.tag ? S.collide.tag : '无')
    ].join('\n');
  }

  /* ==================== 对外 ==================== */
  W.CAMCFG = CAMCFG;
  W.WorldGesture = {
    P: CAMCFG,
    CAMCFG: CAMCFG,
    bind: function (a) { api = a; },
    attach: attach,
    setState: setState,
    setTarget: function (th, ph, d) {
      if (!S.tgt) return;
      killVel();
      S.tgt.th = th;
      if (ph != null) S.tgt.ph = clamp(ph, phMin(), phMax());
      if (d != null) { S.tgt.d = clamp(d, dMin(), dMax()); if (S.real) S.real.d = S.tgt.d; }
    },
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
        mode: S.mode2, gesture: S.mode, fingers: pts().length, dragging: S.dragging,
        frameMs: S.frameMs, fps: S.fps,
        tgt: { th: T.th, ph: T.ph, d: T.d },
        real: { th: R.th, ph: R.ph, d: R.d },
        vel: { th: S.vel.th, ph: S.vel.ph },
        panVel: { x: S.panVel.x, z: S.panVel.z },
        rotVel: { th: S.rotVel.th, ph: S.rotVel.ph },
        collide: S.collide
      };
    }
  };
})();
