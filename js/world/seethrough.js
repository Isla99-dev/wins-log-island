/*
 * 镜头修穿模 · 小物件镂空（fix/camera-chars）
 *
 * 树、栅栏、灌木挡在镜头和小人之间时，不挪镜头，而是把挡住的那一块「点阵镂空」成半透明。
 * 做法：给场景材质打一个小补丁（onBeforeCompile），不新增材质、不加 draw call。
 * 一个像素只有同时满足下面几条才会被挖掉：
 *   1) 在「小人 → 镜头」这根管子里（离连线不到 R 米）；
 *   2) 在某一个挡路小物件的体积里（体积由 WorldCollide.seeList() 每帧给出：树按树冠、栅栏按盒子、灌木按圆）；
 *   3) 比那个物件脚下的地面高 0.35 米以上 —— 地面、草不会被挖；
 *   4) 不在小人 / 小猫身边（保护半径内一律不挖，哪怕材质是共用的）。
 * 小人、小猫的模型（chars-v3 的根节点下面）不打补丁。
 * 每个物件的透明度慢慢变（0.25 秒），进出管子不会「啪」地一下。
 */
var WorldSeeThrough = (function () {
  var MAX = 8;
  var T = window.THREE;
  var U = {
    uStA: { value: new T.Vector3() },          // 管子起点：看的那个点（小人）
    uStB: { value: new T.Vector3() },          // 管子终点：镜头
    uStR: { value: 1.45 },                    // 小人那头的半径（米）：盖住脚到头
    uStN: { value: 0 },                        // 这一帧有几个体积
    uStV: { value: [] },                       // (x, z, 圆半径 或 -1 表示盒子, 顶高)
    uStQ: { value: [] },                       // 盒子：(半宽, 半深, cos, sin)
    uStE: { value: [] },                       // (透明度 0~1, 底高)
    uStP: { value: [new T.Vector4(0, -99, 0, 0), new T.Vector4(0, -99, 0, 0)] }  // 保护点 (x, 头顶高度, z, 半径)
  };
  for (var i = 0; i < MAX; i++) {
    U.uStV.value.push(new T.Vector4()); U.uStQ.value.push(new T.Vector4()); U.uStE.value.push(new T.Vector2());
  }

  var VS_HEAD = 'varying vec3 vStW;\n';
  var VS_BODY = [
    '{ vec4 stW = vec4(transformed, 1.0);',
    '#ifdef USE_INSTANCING',
    '  stW = instanceMatrix * stW;',
    '#endif',
    '  vStW = (modelMatrix * stW).xyz; }'
  ].join('\n');
  var FS_HEAD = [
    'varying vec3 vStW;',
    'uniform vec3 uStA; uniform vec3 uStB; uniform float uStR; uniform int uStN;',
    'uniform vec4 uStV[' + MAX + ']; uniform vec4 uStQ[' + MAX + ']; uniform vec2 uStE[' + MAX + ']; uniform vec4 uStP[2];',
    'float stBayer2(vec2 a){ a = floor(a); return fract(a.x / 2.0 + a.y * a.y * 0.75); }',
    'float stBayer4(vec2 a){ return stBayer2(0.5 * a) * 0.25 + stBayer2(a); }',
    'float stAmount(){',
    '  vec3 ab = uStB - uStA; float L2 = max(dot(ab, ab), 1e-4);',
    '  float t = clamp(dot(vStW - uStA, ab) / L2, 0.0, 1.0);',
    '  if (t < 0.03) return 0.0;',
    '  float dist = length(vStW - (uStA + ab * t));',
    '  float r = uStR * (1.0 - t) + 0.35;',              // 圆锥：小人那头盖住整个身体，镜头那头收细
    '  if (dist > r) return 0.0;',
    '  for (int k = 0; k < 2; k++) { vec4 p = uStP[k];',
    '    vec2 dp = vStW.xz - p.xz; if (dot(dp, dp) < p.w * p.w && vStW.y < p.y) return 0.0; }',
    '  float best = 0.0;',
    '  for (int i = 0; i < ' + MAX + '; i++) {',
    '    if (i >= uStN) break;',
    '    vec4 v = uStV[i]; vec2 e = uStE[i];',
    '    if (vStW.y > v.w || vStW.y < e.y) continue;',
    '    vec2 d = vStW.xz - v.xy; bool inside;',
    '    if (v.z > 0.0) inside = dot(d, d) < v.z * v.z;',
    '    else { vec4 b = uStQ[i]; vec2 l = vec2(d.x * b.z + d.y * b.w, -d.x * b.w + d.y * b.z);',
    '      inside = abs(l.x) < b.x && abs(l.y) < b.y; }',
    '    if (inside) best = max(best, e.x);',
    '  }',
    '  return best * smoothstep(r, r * 0.6, dist);',
    '}'
  ].join('\n');
  var FS_BODY = 'if (uStN > 0) { float stA_ = stAmount(); if (stA_ > 0.0 && stBayer4(gl_FragCoord.xy) < stA_ * 0.86) discard; }';

  var OK_TYPES = { MeshStandardMaterial: 1, MeshToonMaterial: 1, MeshLambertMaterial: 1, MeshPhongMaterial: 1, MeshPhysicalMaterial: 1 };
  var patched = 0;

  function patch(m) {
    if (!m || m.__st || !OK_TYPES[m.type]) return;
    m.__st = true;
    var orig = m.onBeforeCompile;
    m.onBeforeCompile = function (sh, r) {
      if (orig) orig.call(this, sh, r);
      for (var k in U) sh.uniforms[k] = U[k];
      sh.vertexShader = VS_HEAD + sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n' + VS_BODY);
      sh.fragmentShader = FS_HEAD + '\n' + sh.fragmentShader.replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\n' + FS_BODY);
    };
    var ok = m.customProgramCacheKey;
    m.customProgramCacheKey = function () { return (ok ? ok.call(m) : '') + '|st1'; };
    m.needsUpdate = true;
    patched++;
  }

  // 小人、小猫（和它们身上的东西）不打补丁
  function isChar(o, skip) {
    for (var p = o; p; p = p.parent) {
      if (skip.indexOf(p) >= 0) return true;
      if (p.userData && (p.userData.who || p.userData.noSee)) return true;
    }
    return false;
  }
  function scan(scene) {
    if (!scene) return;
    var skip = [];
    if (window.CharsV3) {
      if (CharsV3.personRoot) { var a = CharsV3.personRoot(); if (a) skip.push(a); }
      if (CharsV3.catRoot) { var b = CharsV3.catRoot(); if (b) skip.push(b); }
    }
    scene.traverse(function (o) {
      if (!o.isMesh || !o.material || o.__stSeen) return;
      if (isChar(o, skip)) { o.__stSeen = true; return; }
      o.__stSeen = true;
      if (Array.isArray(o.material)) o.material.forEach(patch); else patch(o.material);
    });
  }

  // 每个体积的透明度慢慢变；key = 位置
  var fades = {};   // key → { v, s, a }
  var groundAt = null;
  function setGround(fn) { groundAt = fn; }

  /* focusPt（可选）：管子的起点。镜头平移走开之后，管子要跟着「看的那个点」走，
     不是一直跟着小人 —— 不然平移之后镂空的位置就错了。 */
  function update(focus, camPos, dt, protect, extra, focusPt) {
    // 圆锥的尖在镜头，底在小人身体中间（有小人位置就用小人，没有就用镜头看的点）
    var pp = protect && protect[0];
    if (focusPt) U.uStA.value.set(focusPt[0], focusPt[1], focusPt[2]);
    else if (pp) U.uStA.value.set(pp.x, (pp.y || 0) + .9, pp.z); else U.uStA.value.set(focus[0], focus[1], focus[2]);
    U.uStB.value.copy(camPos);
    var want = (window.WorldCollide && WorldCollide.seeList) ? WorldCollide.seeList(U.uStA.value.x, U.uStA.value.z, camPos.x, camPos.z, MAX) : [];
    if (extra && extra.length) want = extra.concat(want).slice(0, MAX);
    var seen = {};
    for (var i = 0; i < want.length; i++) {
      var w = want[i], key = w.x.toFixed(2) + ',' + w.z.toFixed(2);
      seen[key] = 1;
      if (!fades[key]) fades[key] = { s: w, a: 0 };
      fades[key].s = w;
    }
    var step = Math.min(1, (dt || .016) / .25);
    var n = 0;
    for (var k in fades) {
      var f = fades[k];
      f.a += ((seen[k] ? 1 : 0) - f.a) * Math.min(1, step * 2.2);
      if (!seen[k] && f.a < .02) { delete fades[k]; continue; }
      if (n >= MAX) continue;
      var s = f.s, base = (groundAt ? groundAt(s.x, s.z) : 0) + .35;
      if (s.r > 0) {
        U.uStV.value[n].set(s.x, s.z, s.r, s.top);
      } else {
        U.uStV.value[n].set(s.x, s.z, -1, s.top);
        U.uStQ.value[n].set(s.hw, s.hd, s.c, s.s);
      }
      U.uStE.value[n].set(f.a, base);
      n++;
    }
    U.uStN.value = n;
    var P = U.uStP.value;
    P[0].set(0, -99, 0, 0); P[1].set(0, -99, 0, 0);
    if (protect) for (var j = 0; j < Math.min(2, protect.length); j++) {
      var q = protect[j]; if (q) P[j].set(q.x, (q.y || 0) + (q.h || 1.9), q.z, q.r || .75);
    }
  }
  function stats() { return { patched: patched, active: U.uStN.value }; }
  function off() { U.uStN.value = 0; fades = {}; }

  return { scan: scan, update: update, setGround: setGround, stats: stats, off: off, U: U };
})();
