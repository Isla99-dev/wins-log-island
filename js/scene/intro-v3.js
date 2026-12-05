/* M2.5 开场定格
 * ============================================================================
 * 做什么：进新岛 → 镜头对着小人家门口定住一下 → 慢慢推近 → 小人站在门口挥一下手
 *
 * 为什么这么设计（用户定的）：
 *   - 小人的家 = HOME（js/world/home.js）—— 北岔路尽头那栋独立红顶房。
 *     开场就对着家门口，画面里是小人在自己家门口，不是空街。
 *   - 定格 + 推近 = 给「她住在家里」一个落点；推近之后小人更好点（屏幕占比更大）。
 *   - 小人挥一下手 = 打招呼。用现成的庆祝动作（举左手挥 + 笑脸），
 *     **不新增动画状态、不改 chibi.js / characters.js**。
 *
 * 硬约束：
 *   - **不改 js/scene/island-v3.js**（原则只读文件）：镜头靠公开的 IslandV3.look()
 *     逐帧驱动，逐帧写进 CAM（t / d / th / ph），和 island 自己每帧的 updateCam() 共用同一份状态。
 *   - 只在新岛分支加载（?world=old 那一支不加载这个文件）。
 *   - 网址加 ?nointro=1 可以跳过（截图 / 测试用）。
 *   - 用户一碰屏幕就跳过（不让开场挡住人干活）。
 *
 * 小人挥完手会回到「站着不动」并重新开始 90 秒计时 ——
 * 那是 chars-v3.js 的 celebrate() 修好之后的 behaviour（原来挥完手就自己跑掉了）。
 */
(function () {
  if (!window.IslandV3) return;                 // 旧岛没有这个文件也无所谓
  if (/[?&]nointro=1/.test(location.search)) return;

  /* ---------- 参数（想改时长 / 推近幅度改这里） ---------- */
  var HOLD = 1.1;      // 定住多久（秒）
  var PUSH = 2.8;      // 推近多久（秒）
  var TAIL = 0.35;     // 到位后停一下（秒）
  var D_END = 0.71;    // 推近到原来的 71%（16m → 11.4m）
  var PH_END = 0.05;   // 推近时镜头微微抬一点
  /* 每一段至少走这么多帧。正常 60fps 下时间条件先生效（时间到了就进下一段），
     帧数只是兜底：帧率极低的时候（老机器 / 沙箱）不然推镜会变成「跳一下就没」。
     推镜另外还有一条「每帧最多走 1/PUSH_FRAMES」——
     不然一帧就跨过整段（帧间隔比整段还长的时候）→ 画面上就是「跳一下」，不是推镜。 */
  var HOLD_FRAMES = 3, PUSH_FRAMES = 8, TAIL_FRAMES = 2;

  var started = false, done = false, touched = false;
  var t0 = 0, cam = null, d0 = 16, ph0 = 0, dEnd = 11.4, phEnd = 0.05;
  var phase = 0, phaseT0 = 0, frames = 0, uPrev = 0;

  function ready() {
    try { return !!(window.IslandV3 && window.IslandV3.ready && window.IslandV3.ready() === true); }
    catch (e) { return false; }
  }
  function personOK() {
    try { return !!(window.CharsV3 && window.CharsV3.stats().personMeshes > 0); }
    catch (e) { return false; }
  }
  function painted() {
    // 渲染器已经画过东西了 —— 别在第一帧出来之前就动镜头
    try {
      var b = window.__bench;
      return !!(b && b.renderer && b.renderer.info && b.renderer.info.render &&
                b.renderer.info.render.frame > 0);
    } catch (e) { return false; }
  }
  function easeOutCubic(x) { return 1 - Math.pow(1 - x, 3); }
  function clamp01(x) { return x < 0 ? 0 : (x > 1 ? 1 : x); }
  function setCam(d, ph) {
    try { window.IslandV3.look(cam.t, d, cam.th, ph); } catch (e) { }
  }

  function start(now) {
    var H = window.WorldHome && window.WorldHome.HOME;
    if (!H || !H.cam) { done = true; return; }
    cam = { t: [H.cam.t[0], H.cam.t[1], H.cam.t[2]], d: H.cam.d, th: H.cam.th, ph: H.cam.ph };
    d0 = cam.d; ph0 = cam.ph;
    dEnd = d0 * D_END; phEnd = PH_END;
    /* fix/camera-chars：镜头永远绕着小人转 —— 开场也对着小人：
       从稍远稍高（默认距离 ×1.35、俯仰 +8°）推到默认机位（CAMCFG：14m、25°） */
    var C = window.CAMCFG, P = window.CharsV3 && CharsV3.personPos && CharsV3.personPos();
    if (C && P && !/[?&]gesture=old\b/.test(location.search)) {
      cam.t = [P.x, C.focusY, P.z];
      dEnd = C.distDefault; phEnd = C.pitchDefault * Math.PI / 180;
      d0 = dEnd * 1.35; ph0 = phEnd + 8 * Math.PI / 180;
    }
    t0 = now; phaseT0 = now; phase = 0; frames = 0; uPrev = 0;
    started = true;
    setCam(d0, ph0);                       // 开场就位（和 island 的 openShot 一致）
    try { if (window.CharsV3 && CharsV3.celebrate) CharsV3.celebrate(); } catch (e) { }
    // 挥手 1.9 秒，够覆盖「定住 + 推近」的前半段
  }

  function finish() {
    if (done) return;
    done = true;
    if (cam) setCam(dEnd, phEnd);          // 镜头停在推近后的位置
  }

  function tick(now) {
    if (done) return;
    if (!started) {
      if (touched) { done = true; return; }          // 加载的时候用户碰过屏幕 → 不播
      if (!ready() || !personOK() || !painted()) { requestAnimationFrame(tick); return; }
      start(now);
      if (done) return;
    }
    var el = (now - phaseT0) / 1000;
    frames++;
    if (phase === 0) {                                  // 定住
      setCam(d0, ph0);
      if (el >= HOLD && frames >= HOLD_FRAMES) { phase = 1; phaseT0 = now; frames = 0; }
    } else if (phase === 1) {                           // 推近
      // 时间进度 和 「每帧最多走 1/PUSH_FRAMES」取小的：
      //   正常帧率下时间说了算（2.8 秒推完）；
      //   帧率极低时每帧只走一小步，就不会变成「跳一下就没」。
      var uT = clamp01(el / PUSH);
      var u = Math.min(uT, uPrev + 1 / PUSH_FRAMES);
      uPrev = u;
      var e = easeOutCubic(u);
      setCam(d0 + (dEnd - d0) * e, ph0 + (phEnd - ph0) * e);
      if (u >= 1 && el >= PUSH) { phase = 2; phaseT0 = now; frames = 0; uPrev = 0; }
    } else if (phase === 2) {                           // 到位
      setCam(dEnd, phEnd);
      if (el >= TAIL && frames >= TAIL_FRAMES) { finish(); return; }
    }
    requestAnimationFrame(tick);
  }

  // 用户一碰屏幕就跳过（不让开场挡住人干活）
  window.addEventListener('pointerdown', function () {
    touched = true;
    if (started && !done) finish();
  }, true);

  requestAnimationFrame(tick);

  /* ---------- 调试 / 测试用的小口 ---------- */
  window.IntroV3 = {
    state: function () {
      return { started: started, done: done, touched: touched,
               elapsed: started ? (performance.now() - t0) / 1000 : 0 };
    },
    skip: function () { touched = true; finish(); },
    params: { HOLD: HOLD, PUSH: PUSH, TAIL: TAIL, D_END: D_END, PH_END: PH_END }
  };
})();
