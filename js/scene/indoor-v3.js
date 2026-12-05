/*
 * M5 第 1 步：室内小屋 —— 门口触发 + 进屋 / 出屋转场
 *
 * 这一步只把「进屋、出来」这条流程打通：
 *   · 小人走到小屋门口 → 门口出现「小屋 · 进去坐坐」→ 点它 → 走到门口 → 淡出 → 切室内 → 淡入
 *   · 屋里点「出去」→ 淡出 → 切回室外 → 淡入 → 小人站在小屋门口
 *   · 屋里点「一起做」→ 只给一句温和的提示 + 一个「出去」按钮（陪伴本身还没接进室内）
 *
 * 室内是**独立场景**（不是室外场景里的一块区域），理由三条：
 *   1. 室外峰值 draw call 已经贴线（house2 = 210，正好是预算上限）；
 *      室内再塞进同一个场景，要么镇子继续渲染（超预算），要么把镇子整个藏掉（那其实就是手工做场景切换）。
 *   2. 室外的雾（暖粉 #F2DCCB）、太阳位置、色调映射是给一整座岛调的；室内要单独一套。
 *   3. 小人的落地高度用室外地形函数 groundY()（农田还下沉 0.22），室内地板是平的，坐标体系不成立。
 *   —— 详细方案见 交接文档-新岛.md 5.18。
 *
 * 渲染：沿用室外那条 EffectComposer，只把 RenderPass（和 SSAOPass）的 scene / camera 换成室内的，
 * 所以色调映射、泛光、暗角跟室外完全一致 —— 换场景不等于换画面风格。
 *
 * 这一轮室内的房间本体只是**占位**（一块地板 + 两面墙 + 暖光），
 * 正式的房间（窗、门、家具、碰撞）在第 2 步搭。
 */
window.IndoorV3 = (function () {
  var T = window.THREE;
  var A = window.ArtSpec;

  var FADE_MS = 300;          // 淡出 / 淡入各 300ms（合起来 0.6s，在 0.5~0.8s 里）
  var NOOP = function () {};   // 空回调（排队用，不能是 null —— falsy 就把排队记录抹了）
  var NEAR = 2.2;             // 离门口多近算「在门口」（米）

  var S = {
    started: false,
    on: false,                // 现在是不是在屋里
    busy: false,              // 转场中（别重复触发）
    scene: null, cam: null,
    rp: null, ssao: null, tilt: null,
    outScene: null, outCam: null,
    fade: null, doorEl: null, noticeEl: null,
    near: false,
    lastMs: 0,
    pendingExit: null       // 转场中点的「出去」：排队，等这一轮转场结束再执行
  };

  function T_(k, p) {
    if (window.IndoorI18n) return IndoorI18n.t(k, p);
    if (window.I18n) return I18n.t(k, p);
    return k;
  }

  /* ---------- 门口：小屋门前的位置（数据源：WorldHome） ---------- */
  function door() {
    var h = window.WorldHome && WorldHome.HOME;
    if (!h || !h.door) return null;
    return { x: h.door.x, z: h.door.z, rot: (h.house ? (h.house.rot || 0) : 0) };
  }

  /* ---------- 室内场景（第 2 步再换成正式房间，这里只占位） ---------- */
  function buildScene() {
    var sc = new T.Scene();
    sc.background = new T.Color(0xefe4d2);
    var floor = new T.Mesh(new T.BoxGeometry(7.2, .18, 6.4), A.matFlat(A.PAL.woodLight, .92));
    floor.position.y = -.09; floor.receiveShadow = true; sc.add(floor);
    var back = new T.Mesh(new T.BoxGeometry(7.2, 3.0, .16), A.matFlat(A.PAL.wallCream, .95));
    back.position.set(0, 1.5, -3.2); sc.add(back);
    var side = new T.Mesh(new T.BoxGeometry(.16, 3.0, 6.4), A.matFlat(A.PAL.wallCream, .95));
    side.position.set(-3.6, 1.5, 0); sc.add(side);
    // 暖光：屋子里的光是暖的（不要大块死黑）
    sc.add(new T.HemisphereLight(0xfff3de, 0x8a7a62, .82));
    var sun = new T.DirectionalLight(0xffe6c0, .85);
    sun.position.set(2.6, 4.2, 3.4); sc.add(sun);
    var fill = new T.DirectionalLight(0xdfe8f2, .25);
    fill.position.set(-3.4, 2.2, -2.4); sc.add(fill);
    return sc;
  }

  /* ---------- 室内相机：固定斜俯视，不跟随、不旋转 ---------- */
  function buildCam() {
    var c = new T.PerspectiveCamera(40, 1.6, .1, 60);
    // 固定斜俯视：退得开一点，整间屋子的地板 / 墙 / 人都在画面里
    c.position.set(0, 5.0, 8.6);
    c.lookAt(0, .95, -.6);
    return c;
  }

  /* ---------- DOM：转场遮罩 / 门口提示 / 屋内提示 ---------- */
  function ensureDom() {
    if (!S.fade) {
      var f = document.createElement('div');
      f.id = 'indoor-fade';
      document.body.appendChild(f);
      S.fade = f;
    }
    if (!S.doorEl) {
      var d = document.createElement('div');
      d.className = 'indoor-door';
      var b = document.createElement('b'); b.textContent = T_('indoor.door');
      var btn = document.createElement('button');
      btn.type = 'button'; btn.className = 'indoor-door-btn'; btn.textContent = T_('indoor.doorEnter');
      btn.addEventListener('click', function (e) { e.stopPropagation(); onDoorClick(); });
      d.appendChild(b); d.appendChild(btn);
      d.addEventListener('click', onDoorClick);
      document.body.appendChild(d);
      S.doorEl = d;
    }
    if (!S.noticeEl) {
      var n = document.createElement('div');
      n.className = 'indoor-notice';
      var t = document.createElement('span'); t.textContent = T_('indoor.togetherHint');
      var ob = document.createElement('button');
      ob.type = 'button'; ob.textContent = T_('indoor.leave');
      ob.addEventListener('click', function () { hideNotice(); exit(); });
      n.appendChild(t); n.appendChild(ob);
      document.body.appendChild(n);
      S.noticeEl = n;
    }
  }

  /* 世界坐标 → 屏幕坐标（用渲染用的那只相机算） */
  function project(x, y, z) {
    var b = window.__bench;
    if (!b || !b.cam) return null;
    b.cam.updateMatrixWorld();
    var v = new T.Vector3(x, y, z);
    v.project(b.cam);
    if (v.z > 1 || v.x < -1.02 || v.x > 1.02 || v.y < -1 || v.y > 1) return null;
    // 用画布自己的位置（画布不一定是铺满窗口的）
    var r = b.renderer.domElement.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    return { x: r.left + (v.x + 1) / 2 * r.width, y: r.top + (1 - v.y) / 2 * r.height };
  }

  /* ---------- 转场 ---------- */
  function fade(on) {
    if (!S.fade) return;
    S.fade.style.opacity = on ? '1' : '0';
    if (on) S.fade.classList.add('on'); else S.fade.classList.remove('on');
  }

  // 换场景：只改 RenderPass / SSAOPass 指向谁，画面风格（色调映射等）不变
  function swap(toIndoor) {
    var b = window.__bench;
    if (!b || !b.composer) return;
    var d = door();
    if (toIndoor) {
      S.outScene = S.rp.scene; S.outCam = S.rp.camera;
      S.rp.scene = S.scene; S.rp.camera = S.cam;
      if (S.ssao) { S.ssao.scene = S.scene; S.ssao.camera = S.cam; }
      if (S.tilt) S.tilt.uniforms.amount.value = 0;   // 屋里不要移轴微缩
      S.on = true;
      // 小人搬进室内场景：站在房间中间，脸朝着镜头（屋里的相机是固定的那只）
      if (window.CharsV3 && CharsV3.enterIndoor) {
        CharsV3.enterIndoor(S.scene, 0, .4, 0);
      }
    } else {
      S.rp.scene = S.outScene; S.rp.camera = S.outCam;
      if (S.ssao) { S.ssao.scene = S.outScene; S.ssao.camera = S.outCam; }
      S.on = false;
      // 小人搬回室外场景：站在家门口（和进屋前同一个门口）
      if (window.CharsV3 && CharsV3.leaveIndoor && d) {
        CharsV3.leaveIndoor(S.outScene, d.x, d.z, d.rot);
      }
      // 让室外重新算一次移轴（进屋时把它关掉了）
      if (window.IslandV3 && IslandV3.look) IslandV3.look();
    }
  }

  function enter(cb) {
    if (S.busy || S.on) return false;
    S.busy = true;
    S.pendingExit = null;
    hideDoor();
    fade(true);
    setTimeout(function () {
      swap(true);
      fade(false);
      setTimeout(function () {
        S.busy = false;
        if (cb) cb();
        // 淡入期间就点了「出去」→ 这时候排上队，等淡入完了再出去
        if (S.pendingExit) { var pe = S.pendingExit; S.pendingExit = null; exit(pe); }
      }, FADE_MS);
    }, FADE_MS);
    return true;
  }

  function exit(cb) {
    if (!S.on) return false;
    // 正在淡入（刚进屋就点「出去」）：别静默拒绝，排上队等这一轮转场结束
    // 注意：这里必须存一个「真值」—— 不带回调调用 exit() 时 cb 是 undefined，
    // 直接存 cb || null 会把排队记录抹掉（undefined || null === null），点「出去」就没反应了。
    if (S.busy) { S.pendingExit = cb || NOOP; return true; }
    S.busy = true;
    hideNotice();
    fade(true);
    setTimeout(function () {
      swap(false);
      fade(false);
      setTimeout(function () {
        S.busy = false;
        if (cb) cb();
        if (S.pendingExit) { var pe2 = S.pendingExit; S.pendingExit = null; exit(pe2); }
      }, FADE_MS);
    }, FADE_MS);
    return true;
  }

  /* ---------- 门口的提示 ---------- */
  function hideDoor() {
    if (S.doorEl) S.doorEl.classList.remove('on');
    S.near = false;
  }

  function updateDoor() {
    if (S.on || S.busy) { hideDoor(); return; }
    var d = door();
    if (!d || !window.CharsV3 || !CharsV3.personPos) { hideDoor(); return; }
    var p = CharsV3.personPos();
    if (!p) { hideDoor(); return; }
    var dist = Math.hypot(p.x - d.x, p.z - d.z);
    if (dist > NEAR) { hideDoor(); return; }
    var s = project(d.x, 1.75, d.z);
    if (!s) { hideDoor(); return; }
    S.doorEl.style.left = Math.round(s.x) + 'px';
    S.doorEl.style.top = Math.round(s.y) + 'px';
    S.doorEl.classList.add('on');
    S.near = true;
  }

  function onDoorClick() {
    if (S.busy || S.on) return;
    var d = door();
    if (!d) return;
    hideDoor();
    var p = window.CharsV3 && CharsV3.personPos ? CharsV3.personPos() : null;
    var there = p && Math.hypot(p.x - d.x, p.z - d.z) < .7;
    if (there || !window.CharsV3 || !CharsV3.walkToDone) { enter(); return; }
    // 先走到门口，站稳了再切场景
    if (!CharsV3.walkToDone(d.x, d.z, function () { enter(); })) enter();
  }

  /* ---------- 屋里的温和提示 ---------- */
  function showNotice() {
    if (!S.noticeEl) return;
    S.noticeEl.classList.add('on');
  }
  function hideNotice() {
    if (S.noticeEl) S.noticeEl.classList.remove('on');
  }

  // 屋里点「一起做」：这一版陪伴还没接进室内 —— 给一句温和的提示 + 一个「出去」按钮。
  // 用捕获阶段监听，这样能先于主界面的处理把「一起做」拦下来（不启动计时、不跳回室外）。
  document.addEventListener('click', function (e) {
    if (!S.on || S.busy) return;
    var el = e.target && e.target.closest ? e.target.closest('#togo, [data-go="together"]') : null;
    if (!el) return;
    e.preventDefault();
    e.stopPropagation();
    showNotice();
  }, true);

  /* ---------- 每帧（屋里） ---------- */
  function render(dt) {
    var b = window.__bench;
    if (!b || !b.composer) return;
    // 相机是固定的，但画布尺寸变了要跟上
    var w = b.renderer.domElement.clientWidth, h = b.renderer.domElement.clientHeight;
    if (w && h && (S.cam.aspect !== w / h || S.cam.__w !== w)) {
      S.cam.aspect = w / h; S.cam.__w = w; S.cam.updateProjectionMatrix();
    }
    b.composer.render();
  }

  /* ---------- 启动 ---------- */
  function start() {
    if (S.started) return true;
    var b = window.__bench;
    if (!b || !b.composer || !b.renderer) return false;
    S.started = true;
    S.rp = b.composer.passes[0];
    for (var i = 0; i < b.composer.passes.length; i++) {
      var p = b.composer.passes[i];
      if (p !== S.rp && p.beautyRenderTarget && p.scene && p.camera) S.ssao = p;
      if (p.uniforms && p.uniforms.amount && p.uniforms.resolution) S.tilt = p;
    }
    S.scene = buildScene();
    S.cam = buildCam();
    ensureDom();
    // 门口的提示每帧跟着人走（屋里不显示）
    (function loop() {
      requestAnimationFrame(loop);
      if (!S.on) updateDoor();
    })();
    return true;
  }

  // 等场景准备好（island-v3.js 建好 __bench 之后）
  (function wait() {
    if (start()) return;
    requestAnimationFrame(wait);
  })();

  return {
    start: start,
    active: function () { return S.on; },
    busy: function () { return S.busy; },
    render: render,
    enter: enter,
    exit: exit,
    door: door,
    state: function () {
      return { on: S.on, busy: S.busy, near: S.near,
               door: door(), scene: !!S.scene, cam: !!S.cam };
    }
  };
})();
