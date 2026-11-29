/*
 * 风格试验：温馨美式农场小镇（风格化写实 PBR）
 *
 * 这是独立的试验页（style-test.html），不改动正式的 index.html，只做一小块场景看效果：
 *   - 我的小木屋（保留原来的蓝屋顶造型）+ 门前小院、篱笆、信箱、自行车
 *   - 一小块农田（小麦）+ 红色谷仓
 *   - 一个小广场：喷泉、长椅、路灯、花坛
 *   - 三栋美式小镇房子（窗格、门廊、烟囱）
 *   - 树、灌木、石板小路
 *   - 人物和小猫沿用现有的 chibi.js / characters.js，不改造型
 *
 * 画风：
 *   - 材质全部用 MeshStandardMaterial（PBR），没有三渲二
 *   - 暖色太阳 + HemisphereLight 环境光，PCFSoft 阴影
 *   - 窗户 / 路灯 / 串灯用自发光材质，配合 UnrealBloomPass，只让灯发光
 *   - 末端一道 ShaderPass 做 ACES 色调映射 + sRGB 输出；远处有雾
 *   - 相机是高角度俯视的小视角（FOV 30°），可以拖动、双指缩放
 *   - 三套光照：午后 / 黄昏 / 雪夜（雪夜有飘雪、积雪、灯全亮）
 *   - 三档画质：高 / 中 / 低（低档关辉光和阴影，手机更流畅）
 */
var StyleTest = (function () {
  'use strict';
  var T = THREE;

  /* ==================== 小工具 ==================== */
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function ease(t) { return t < .5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2; }
  function makeRng(s) { return function () { s = (s * 16807) % 2147483647; return s / 2147483647; }; }
  var rnd = makeRng(20261129); // 布局用（固定种子，每次打开一样，方便对照截图）
  var rt = makeRng(77123);     // 纹理用
  function rr(a, b) { return a + rnd() * (b - a); }
  function rrT(a, b) { return a + rt() * (b - a); }
  // 十六进制颜色 → 线性空间（材质、灯光、雾、天空都按线性算，最后统一做 sRGB 输出）
  function col(hex) { return new T.Color(hex).convertSRGBToLinear(); }
  function shade(hex, amt) { // 调亮/调暗一个 sRGB 十六进制颜色
    var c = new T.Color(hex), r = clamp(c.r + amt, 0, 1), g = clamp(c.g + amt, 0, 1), b = clamp(c.b + amt, 0, 1);
    return '#' + [r, g, b].map(function (v) { return Math.round(v * 255).toString(16).padStart(2, '0'); }).join('');
  }

  /* ==================== 程序纹理（全部自绘，不加载外部资源） ==================== */
  function cvs(w, h) { var c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
  function mkTex(canvas, rx, ry, srgb) {
    var t = new T.CanvasTexture(canvas);
    t.wrapS = t.wrapT = T.RepeatWrapping;
    t.repeat.set(rx || 1, ry || 1);
    t.anisotropy = 4;
    if (srgb !== false) t.encoding = T.sRGBEncoding;
    return t;
  }
  function blotch(g, w, h, colors, n, alpha) {
    for (var i = 0; i < n; i++) {
      g.globalAlpha = rrT(alpha[0], alpha[1]);
      g.fillStyle = colors[Math.floor(rt() * colors.length)];
      var r = rrT(3, 18);
      g.beginPath();
      g.ellipse(rrT(0, w), rrT(0, h), r, r * rrT(.5, 1.5), rrT(0, 6.28), 0, 6.28);
      g.fill();
    }
    g.globalAlpha = 1;
  }

  // 草地：低饱和的暖绿，带一点点枯黄的斑
  function texGrass() {
    var S = 256, c = cvs(S, S), g = c.getContext('2d');
    g.fillStyle = '#616e44'; g.fillRect(0, 0, S, S);
    blotch(g, S, S, ['#566440', '#6c7849', '#5a6743', '#767c52', '#646d46'], 200, [.1, .32]);
    g.globalAlpha = .45;
    for (var i = 0; i < 900; i++) {
      g.strokeStyle = rt() > .5 ? '#515e3c' : '#7d8459';
      g.lineWidth = 1;
      var x = rrT(0, S), y = rrT(0, S);
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + rrT(-2, 2), y - rrT(2, 6)); g.stroke();
    }
    g.globalAlpha = 1;
    return c;
  }
  // 泥土 / 田土
  function texSoil() {
    var S = 256, c = cvs(S, S), g = c.getContext('2d');
    g.fillStyle = '#96795a'; g.fillRect(0, 0, S, S);
    blotch(g, S, S, ['#8a6e51', '#a18564', '#7e6449'], 120, [.14, .4]);
    g.globalAlpha = .35;
    for (var i = 0; i < 260; i++) {
      g.fillStyle = rt() > .6 ? '#b6a184' : '#6f5a42';
      g.beginPath(); g.arc(rrT(0, S), rrT(0, S), rrT(.6, 2.4), 0, 6.28); g.fill();
    }
    g.globalAlpha = 1;
    return c;
  }
  // 木板：竖向板条 + 木纹（贴到圆柱上时 v 方向就是木头长度方向）
  function texPlank(base, dark, rows) {
    var S = 256, c = cvs(S, S), g = c.getContext('2d');
    g.fillStyle = base; g.fillRect(0, 0, S, S);
    var step = S / rows;
    for (var i = 0; i < rows; i++) {
      g.fillStyle = shade(base, (i % 2 ? .035 : -.035));
      g.fillRect(i * step, 0, step, S);
      g.globalAlpha = .16; g.strokeStyle = dark; g.lineWidth = 1;
      for (var k = 0; k < 7; k++) {
        var x = i * step + rrT(2, step - 2);
        g.beginPath(); g.moveTo(x, 0);
        g.bezierCurveTo(x + rrT(-3, 3), S * .3, x + rrT(-3, 3), S * .7, x + rrT(-2, 2), S);
        g.stroke();
      }
      g.globalAlpha = 1;
      g.strokeStyle = 'rgba(56,38,24,.5)'; g.lineWidth = 2;
      g.beginPath(); g.moveTo(i * step, 0); g.lineTo(i * step, S); g.stroke();
    }
    return c;
  }
  // 原木：横着贴（v 方向绕圈），木纹横走
  function texLog() {
    var S = 256, c = cvs(S, S), g = c.getContext('2d');
    g.fillStyle = '#c9a87c'; g.fillRect(0, 0, S, S);
    g.globalAlpha = .2; g.strokeStyle = '#8d6b46';
    for (var i = 0; i < 46; i++) {
      var y = rrT(0, S);
      g.lineWidth = rrT(.8, 2.6);
      g.beginPath(); g.moveTo(0, y);
      g.bezierCurveTo(S * .3, y + rrT(-6, 6), S * .7, y + rrT(-6, 6), S, y + rrT(-4, 4));
      g.stroke();
    }
    g.globalAlpha = 1;
    blotch(g, S, S, ['#b9956a', '#d6b78d', '#a8835c'], 60, [.1, .3]);
    // 木节
    for (var k = 0; k < 3; k++) {
      var cx = rrT(20, S - 20), cy = rrT(20, S - 20);
      g.globalAlpha = .3; g.strokeStyle = '#8d6b46';
      for (var r = 3; r < 11; r += 3) { g.beginPath(); g.ellipse(cx, cy, r * 1.6, r, 0, 0, 6.28); g.stroke(); }
      g.globalAlpha = 1;
    }
    return c;
  }
  // 瓦片屋顶
  function texShingle(base, dark) {
    var S = 256, c = cvs(S, S), g = c.getContext('2d');
    g.fillStyle = dark; g.fillRect(0, 0, S, S);
    var rows = 8, rh = S / rows, w = S / 8;
    for (var r = 0; r < rows; r++) {
      var off = (r % 2) * w / 2;
      for (var i = -1; i < 9; i++) {
        var x = i * w + off, y = r * rh;
        g.fillStyle = shade(base, rrT(-.035, .045));
        g.beginPath();
        g.moveTo(x + 1, y); g.lineTo(x + w - 1, y);
        g.lineTo(x + w - 1, y + rh * 1.5); g.quadraticCurveTo(x + w / 2, y + rh * 1.85, x + 1, y + rh * 1.5);
        g.closePath(); g.fill();
        g.globalAlpha = .25; g.strokeStyle = dark; g.lineWidth = 1; g.stroke(); g.globalAlpha = 1;
      }
    }
    blotch(g, S, S, [shade(base, -.05), shade(base, .05)], 50, [.06, .18]);
    return c;
  }
  // 砖墙
  function texBrick(base) {
    var S = 256, c = cvs(S, S), g = c.getContext('2d');
    g.fillStyle = '#b3a793'; g.fillRect(0, 0, S, S);
    var rows = 10, rh = S / rows, bw = S / 4;
    for (var r = 0; r < rows; r++) {
      var off = (r % 2) * bw / 2;
      for (var i = -1; i < 5; i++) {
        var x = i * bw + off, y = r * rh;
        g.fillStyle = shade(base, rrT(-.05, .05));
        g.fillRect(x + 1.5, y + 1.5, bw - 3, rh - 3);
      }
    }
    blotch(g, S, S, [shade(base, -.08), shade(base, .07)], 70, [.08, .22]);
    return c;
  }
  // 石板：不规则的石块
  function texStone() {
    var S = 256, c = cvs(S, S), g = c.getContext('2d');
    g.fillStyle = '#7d766a'; g.fillRect(0, 0, S, S);
    for (var i = 0; i < 46; i++) {
      var cx = rrT(0, S), cy = rrT(0, S), rad = rrT(12, 26);
      g.fillStyle = shade('#9a9488', rrT(-.08, .06));
      g.beginPath();
      var n = 6 + Math.floor(rt() * 3);
      for (var k = 0; k <= n; k++) {
        var a = k / n * 6.28, r = rad * rrT(.78, 1.12);
        var x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r * .8;
        if (k === 0) g.moveTo(x, y); else g.lineTo(x, y);
      }
      g.closePath(); g.fill();
      g.globalAlpha = .26; g.strokeStyle = '#615a50'; g.lineWidth = 1.4; g.stroke(); g.globalAlpha = 1;
    }
    blotch(g, S, S, ['#a29b8e', '#6f695e'], 70, [.08, .2]);
    return c;
  }
  // 抹灰墙面
  function texPlaster(base) {
    var S = 256, c = cvs(S, S), g = c.getContext('2d');
    g.fillStyle = base; g.fillRect(0, 0, S, S);
    blotch(g, S, S, [shade(base, -.04), shade(base, .04)], 140, [.06, .18]);
    g.globalAlpha = .1;
    for (var i = 0; i < 900; i++) {
      g.fillStyle = rt() > .5 ? '#ffffff' : '#6b5f52';
      g.fillRect(rrT(0, S), rrT(0, S), 1.4, 1.4);
    }
    g.globalAlpha = 1;
    return c;
  }
  // 雪：白色带一点点冷灰的斑
  function texSnow() {
    var S = 256, c = cvs(S, S), g = c.getContext('2d');
    g.fillStyle = '#eef3f9'; g.fillRect(0, 0, S, S);
    blotch(g, S, S, ['#e4ebf4', '#ffffff', '#dde5ef'], 90, [.1, .3]);
    return c;
  }
  // 树叶：深浅交错的绿，避免大面积死板的纯色
  function texLeaf(base, dark, light) {
    var S = 128, c = cvs(S, S), g = c.getContext('2d');
    g.fillStyle = base; g.fillRect(0, 0, S, S);
    blotch(g, S, S, [dark, light, base, dark], 150, [.18, .45]);
    g.globalAlpha = .3;
    for (var i = 0; i < 300; i++) {
      g.fillStyle = rt() > .5 ? dark : light;
      g.beginPath(); g.ellipse(rrT(0, S), rrT(0, S), rrT(1, 3.6), rrT(1, 3), rrT(0, 3), 0, 6.28); g.fill();
    }
    g.globalAlpha = 1;
    return c;
  }
  // 小麦（带透明通道）
  function texWheat() {
    var S = 128, c = cvs(S, S), g = c.getContext('2d');
    g.clearRect(0, 0, S, S);
    for (var i = 0; i < 26; i++) {
      var x = rrT(6, S - 6), h = rrT(S * .55, S * .95), lean = rrT(-9, 9);
      var grd = g.createLinearGradient(x, S, x + lean, S - h);
      grd.addColorStop(0, '#b79a52'); grd.addColorStop(.6, '#cbb063'); grd.addColorStop(1, '#e0c882');
      g.strokeStyle = grd; g.lineWidth = rrT(1.2, 2.4); g.lineCap = 'round';
      g.beginPath(); g.moveTo(x, S); g.quadraticCurveTo(x + lean * .4, S - h * .6, x + lean, S - h); g.stroke();
      // 麦穗
      g.fillStyle = '#d9bd76';
      for (var k = 0; k < 5; k++) {
        var t = k / 5;
        g.beginPath();
        g.ellipse(x + lean * t, S - h * (.62 + t * .3), 2.2, 4.4, lean * .02, 0, 6.28);
        g.fill();
      }
    }
    return c;
  }
  // 草丛（带透明通道）
  function texTuft() {
    var S = 64, c = cvs(S, S), g = c.getContext('2d');
    g.clearRect(0, 0, S, S);
    for (var i = 0; i < 16; i++) {
      var x = rrT(8, S - 8), h = rrT(S * .4, S * .92), lean = rrT(-10, 10);
      g.strokeStyle = ['#6f8349', '#7d9052', '#8b9a5c'][Math.floor(rt() * 3)];
      g.lineWidth = rrT(1.4, 2.6); g.lineCap = 'round';
      g.beginPath(); g.moveTo(x, S); g.quadraticCurveTo(x + lean * .4, S - h * .6, x + lean, S - h); g.stroke();
    }
    return c;
  }
  // 雪花 / 柔光点
  function texDot() {
    var S = 64, c = cvs(S, S), g = c.getContext('2d');
    var gr = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
    gr.addColorStop(0, 'rgba(255,255,255,1)');
    gr.addColorStop(.35, 'rgba(255,255,255,.85)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, S, S);
    return c;
  }
  // 凹凸用的灰度噪声
  function texBump() {
    var S = 128, c = cvs(S, S), g = c.getContext('2d');
    g.fillStyle = '#808080'; g.fillRect(0, 0, S, S);
    blotch(g, S, S, ['#6a6a6a', '#9a9a9a'], 220, [.1, .35]);
    return c;
  }

  /* ==================== 三套光照 ==================== */
  var PRESETS = {
    afternoon: {
      sun: { color: 0xffeed2, intensity: 3.1, pos: [24, 27, 15] },
      hemi: { sky: 0x9dc0e8, ground: 0x5e5240, intensity: .5 },
      sky: { top: 0x4e86c8, mid: 0xa3c6e6, bot: 0xe7dcbe },
      fog: { color: 0xd2cbb2, near: 42, far: 168 },
      exposure: .96, bloom: .12, lamps: .06, snow: false, stars: 0, chibi: 1
    },
    dusk: {
      sun: { color: 0xffa55e, intensity: 2.4, pos: [-31, 7.5, 11] },
      hemi: { sky: 0x51648f, ground: 0x453628, intensity: .45 },
      sky: { top: 0x253761, mid: 0xbe7048, bot: 0xeeae6d },
      fog: { color: 0x9c6a48, near: 30, far: 132 },
      exposure: 1.02, bloom: .34, lamps: .66, snow: false, stars: .4, chibi: .86
    },
    night: {
      sun: { color: 0x9ab8ee, intensity: .3, pos: [-18, 26, -13] },
      hemi: { sky: 0x24355c, ground: 0x151b2a, intensity: .17 },
      sky: { top: 0x050912, mid: 0x0d1730, bot: 0x1f2d4a },
      fog: { color: 0x16203a, near: 14, far: 92 },
      exposure: 1.05, bloom: .5, lamps: 1, snow: true, stars: 1, chibi: .62
    }
  };
  var QUAL = {
    high: { pr: 2, shadow: 2048, bloom: true, shadows: true, snow: 1400 },
    mid: { pr: 1.35, shadow: 1024, bloom: true, shadows: true, snow: 800 },
    low: { pr: 1, shadow: 512, bloom: false, shadows: false, snow: 320 }
  };

  /* ==================== 全局状态 ==================== */
  var cv, renderer, scene, cam, composer, bloomPass, outPass, renderPass;
  var sun, hemi, skyMat, starMat, fog;
  var snowPoints = null, snowPos = null, snowFall = null;
  var person = null, cat = null, catFrames = null, catState = { name: 'sit', until: 0 };
  var lamps = [];        // 自发光材质：夜晚点亮
  var lampLights = [];   // 路灯的点光源：夜晚点亮
  var snowMeshes = [];   // 积雪（只在雪夜出现）
  var waterMesh = null;
  var VW = 1, VH = 1;
  var theta = .32, phi = .8, dist = 46;
  var tgt = new T.Vector3(0, .8, .5);
  var curPreset = 'afternoon', curQual = 'high';
  var lastErr = null;
  var CUR = null, FROMC = null, TOC = null, transT = 1;

  function targetOf(p) {
    return {
      sunColor: col(p.sun.color), sunI: p.sun.intensity, sunPos: new T.Vector3().fromArray(p.sun.pos),
      hemiSky: col(p.hemi.sky), hemiGround: col(p.hemi.ground), hemiI: p.hemi.intensity,
      skyTop: col(p.sky.top), skyMid: col(p.sky.mid), skyBot: col(p.sky.bot),
      fogColor: col(p.fog.color), fogNear: p.fog.near, fogFar: p.fog.far,
      exposure: p.exposure, bloom: p.bloom, lamps: p.lamps, chibi: p.chibi
    };
  }
  function copyC(a, b) {
    a.sunColor.copy(b.sunColor); a.sunI = b.sunI; a.sunPos.copy(b.sunPos);
    a.hemiSky.copy(b.hemiSky); a.hemiGround.copy(b.hemiGround); a.hemiI = b.hemiI;
    a.skyTop.copy(b.skyTop); a.skyMid.copy(b.skyMid); a.skyBot.copy(b.skyBot);
    a.fogColor.copy(b.fogColor); a.fogNear = b.fogNear; a.fogFar = b.fogFar;
    a.exposure = b.exposure; a.bloom = b.bloom; a.lamps = b.lamps;
  }
  function mixC(a, b, c, t) { // a = from, b = to, c = 结果
    c.sunColor.copy(a.sunColor).lerp(b.sunColor, t); c.sunI = lerp(a.sunI, b.sunI, t); c.sunPos.copy(a.sunPos).lerp(b.sunPos, t);
    c.hemiSky.copy(a.hemiSky).lerp(b.hemiSky, t); c.hemiGround.copy(a.hemiGround).lerp(b.hemiGround, t); c.hemiI = lerp(a.hemiI, b.hemiI, t);
    c.skyTop.copy(a.skyTop).lerp(b.skyTop, t); c.skyMid.copy(a.skyMid).lerp(b.skyMid, t); c.skyBot.copy(a.skyBot).lerp(b.skyBot, t);
    c.fogColor.copy(a.fogColor).lerp(b.fogColor, t); c.fogNear = lerp(a.fogNear, b.fogNear, t); c.fogFar = lerp(a.fogFar, b.fogFar, t);
    c.exposure = lerp(a.exposure, b.exposure, t); c.bloom = lerp(a.bloom, b.bloom, t); c.lamps = lerp(a.lamps, b.lamps, t);
  }
  function pushC(c) {
    sun.color.copy(c.sunColor); sun.intensity = c.sunI; sun.position.copy(c.sunPos);
    hemi.color.copy(c.hemiSky); hemi.groundColor.copy(c.hemiGround); hemi.intensity = c.hemiI;
    skyMat.uniforms.top.value.copy(c.skyTop);
    skyMat.uniforms.mid.value.copy(c.skyMid);
    skyMat.uniforms.bot.value.copy(c.skyBot);
    fog.color.copy(c.fogColor); fog.near = c.fogNear; fog.far = c.fogFar;
    outPass.uniforms.exposure.value = c.exposure;
    if (bloomPass) bloomPass.strength = c.bloom;
    for (var i = 0; i < lamps.length; i++) lamps[i].m.emissiveIntensity = lamps[i].k * c.lamps;
    if (person) Chibi.setBrightness(c.chibi);
    if (cat) cat.mat.color.setScalar(.35 + .65 * c.chibi);
  }

  /* ==================== 材质 ==================== */
  var MT = {};
  function stdMat(hexColor, o) {
    o = o || {};
    var m = new T.MeshStandardMaterial({
      color: hexColor == null ? col(0xffffff) : col(hexColor),
      roughness: o.rough == null ? .88 : o.rough,
      metalness: o.metal == null ? 0 : o.metal
    });
    if (o.map) m.map = o.map;
    if (o.bump) { m.bumpMap = o.bump; m.bumpScale = o.bumpScale == null ? .025 : o.bumpScale; }
    if (o.emissive != null) { m.emissive = col(o.emissive); m.emissiveIntensity = o.ei == null ? 1 : o.ei; }
    if (o.transparent) { m.transparent = true; m.opacity = o.opacity == null ? 1 : o.opacity; }
    if (o.side) m.side = o.side;
    if (o.flat) m.flatShading = true;
    if (o.alphaTest) { m.alphaTest = o.alphaTest; m.transparent = false; }
    return m;
  }
  function lampMat(o) {
    var m = stdMat(0x2b3446, { rough: .22, metal: .1, emissive: 0xffb56a, ei: 0 });
    lamps.push({ m: m, k: o == null ? 2.8 : o });
    return m;
  }

  /* ==================== 几何小工具 ==================== */
  function xform(geo, x, y, z, rx, ry, rz, sx, sy, sz) {
    var m = new T.Matrix4().compose(
      new T.Vector3(x || 0, y || 0, z || 0),
      new T.Quaternion().setFromEuler(new T.Euler(rx || 0, ry || 0, rz || 0)),
      new T.Vector3(sx == null ? 1 : sx, sy == null ? 1 : sy, sz == null ? 1 : sz));
    geo.applyMatrix4(m);
    return geo;
  }
  function mergeMesh(geos, material, o) {
    o = o || {};
    var g = T.BufferGeometryUtils.mergeBufferGeometries(geos, false);
    for (var i = 0; i < geos.length; i++) geos[i].dispose();
    var m = new T.Mesh(g, material);
    m.castShadow = o.cast !== false; m.receiveShadow = o.receive !== false;
    return m;
  }
  function addMesh(parent, geo, material, x, y, z, o) {
    var m = new T.Mesh(geo, material);
    m.position.set(x || 0, y || 0, z || 0);
    m.castShadow = !(o && o.cast === false); m.receiveShadow = !(o && o.receive === false);
    parent.add(m); return m;
  }
  // 一块斜屋顶（顺便在顶上盖一层雪）
  function roofSlab(parent, w, len, matRoof, x, y, z, rotX, thick) {
    var t = thick || .16;
    var m = addMesh(parent, new T.BoxGeometry(w, t, len), matRoof, x, y, z);
    m.rotation.x = rotX;
    var s = addMesh(m, new T.BoxGeometry(w * 1.01, .07, len * .95), MT.snow, 0, t / 2 + .04, 0, { cast: false });
    snowMeshes.push(s);
    return m;
  }
  // 山墙三角
  function gable(parent, w, rise, matWood, x, y, z, rotY) {
    var sh = new T.Shape();
    sh.moveTo(-w / 2, 0); sh.lineTo(w / 2, 0); sh.lineTo(0, rise); sh.closePath();
    var g = new T.ExtrudeGeometry(sh, { depth: .1, bevelEnabled: false });
    var m = addMesh(parent, g, matWood, x, y, z);
    m.rotation.y = rotY;
    return m;
  }
  // 窗户：外框 + 窗格 + 自发光玻璃
  function addWindow(parent, o) {
    var g = new T.Group();
    g.position.set(o.x, o.y, o.z);
    if (o.rotY) g.rotation.y = o.rotY;
    parent.add(g);
    var w = o.w, h = o.h, fr = o.frame || .055;
    addMesh(g, new T.BoxGeometry(w + fr * 2, fr, .1), o.frameMat, 0, h / 2 + fr / 2, 0);
    addMesh(g, new T.BoxGeometry(w + fr * 2, fr, .16), o.frameMat, 0, -h / 2 - fr / 2, .02);
    addMesh(g, new T.BoxGeometry(fr, h + fr * 2, .1), o.frameMat, -w / 2 - fr / 2, 0, 0);
    addMesh(g, new T.BoxGeometry(fr, h + fr * 2, .1), o.frameMat, w / 2 + fr / 2, 0, 0);
    if (o.mullions !== false) {
      addMesh(g, new T.BoxGeometry(.035, h, .05), o.frameMat, 0, 0, .03);
      if (h > .7) addMesh(g, new T.BoxGeometry(w, .035, .05), o.frameMat, 0, h * .12, .03);
    }
    var glass = addMesh(g, new T.PlaneGeometry(w, h), o.glassMat, 0, 0, .012, { cast: false });
    glass.receiveShadow = false;
    // 窗台
    addMesh(g, new T.BoxGeometry(w + fr * 3, .05, .16), o.frameMat, 0, -h / 2 - fr, .03);
    if (o.shutters) {
      [-1, 1].forEach(function (s) {
        addMesh(g, new T.BoxGeometry(w * .48, h * .96, .05), o.shutterMat, s * (w / 2 + w * .28), 0, -.02);
      });
    }
    return g;
  }

  /* ==================== 场景：地面 / 路 / 广场 ==================== */
  function buildGround() {
    var g = new T.Group(); scene.add(g);
    var grassFar = stdMat(null, { map: mkTex(texGrass(), 60, 60), rough: .96 });
    grassFar.color.set(0xd8d8c8); // 远处压暗一点
    var far = addMesh(g, new T.PlaneGeometry(190, 190), grassFar, 0, -.06, 0, { cast: false });
    far.rotation.x = -Math.PI / 2;
    var grass = stdMat(null, { map: mkTex(texGrass(), 16, 16), bump: mkTex(texBump(), 16, 16, false), bumpScale: .03, rough: .95 });
    var main = addMesh(g, new T.CircleGeometry(31, 72), grass, 0, 0, 0, { cast: false });
    main.rotation.x = -Math.PI / 2;
    main.receiveShadow = true;
    // 积雪
    var sn = addMesh(g, new T.CircleGeometry(86, 64), stdMat(0xffffff, { map: mkTex(texSnow(), 26, 26), rough: .95 }), 0, .035, 0, { cast: false });
    sn.rotation.x = -Math.PI / 2; sn.visible = false; snowMeshes.push(sn);
    return g;
  }
  function buildPaths() {
    var g = new T.Group(); scene.add(g);
    var stone = stdMat(null, { map: mkTex(texStone(), 3, 3), bump: mkTex(texBump(), 3, 3, false), bumpScale: .02, rough: .93 });
    var soil = stdMat(null, { map: mkTex(texSoil(), 4, 4), rough: .95 });
    function seg(x1, z1, x2, z2, w) {
      var dx = x2 - x1, dz = z2 - z1, len = Math.hypot(dx, dz);
      var cx = (x1 + x2) / 2, cz = (z1 + z2) / 2, ang = Math.atan2(dx, dz);
      var b = addMesh(g, new T.BoxGeometry(w, .06, len), stone, cx, .03, cz, { cast: false });
      b.rotation.y = ang; b.receiveShadow = true;
      // 路边的碎石
      var rocks = [];
      var n = Math.floor(len * 1.1);
      for (var i = 0; i < n; i++) {
        var t = (i + .5) / n, px = lerp(x1, x2, t), pz = lerp(z1, z2, t);
        var side = (i % 2 ? 1 : -1) * (w / 2 + rr(.05, .28));
        var ox = px + Math.cos(ang) * side, oz = pz - Math.sin(ang) * side;
        rocks.push(xform(new T.SphereGeometry(rr(.07, .16), 6, 4), ox, .04, oz, 0, rr(0, 3), 0, 1, .5, 1));
      }
      if (rocks.length) { var rm = mergeMesh(rocks, MT.rock); rm.receiveShadow = true; g.add(rm); }
    }
    seg(0, 3.4, 0, 7.2, 2.2);      // 广场 → 南边路口
    seg(-.6, 7.2, -8.2, 8.2, 1.9); // 往西 → 小木屋
    seg(.6, 7.2, 8.8, 5.8, 1.9);   // 往东 → 谷仓
    seg(0, -3.6, 0, -8.4, 2.2);    // 往北 → 小镇房子
    seg(-5.4, -7.2, -6.6, -9.2, 1.7);
    seg(5.6, -7.0, 6.8, -9.0, 1.7);
    // 广场石板
    var plaza = addMesh(g, new T.CircleGeometry(4.3, 56), stdMat(0xf3ead9, { map: mkTex(texStone(), 5, 5), rough: .92 }), 0, .05, 0, { cast: false });
    plaza.rotation.x = -Math.PI / 2; plaza.receiveShadow = true;
    var ring = addMesh(g, new T.TorusGeometry(4.3, .09, 6, 64), MT.rock, 0, .07, 0, { cast: false });
    ring.rotation.x = -Math.PI / 2;
    // 广场上的雪
    var ps = addMesh(g, new T.CircleGeometry(4.34, 48), stdMat(0xffffff, { map: mkTex(texSnow(), 6, 6), rough: .95, transparent: true, opacity: .8 }), 0, .085, 0, { cast: false });
    ps.rotation.x = -Math.PI / 2; ps.visible = false; snowMeshes.push(ps);
    // 田土
    var field = addMesh(g, new T.BoxGeometry(9, .06, 7), soil, 12.2, .03, 11.2, { cast: false });
    field.receiveShadow = true;
    // 广场到农场的土路
    seg(9.6, 6.0, 10.8, 8.4, 1.4);
    return g;
  }

  /* ==================== 场景：小木屋（保留蓝屋顶造型） ==================== */
  function buildCabin() {
    var g = new T.Group(); g.position.set(-9.6, 0, 7.6); g.rotation.y = -.16; scene.add(g);
    var W = 3.5, D = 3.0, LR = .095, ROWS = 11, STEP = .19, FY = .16;
    var RISE = 1.08;
    // 地台
    addMesh(g, new T.BoxGeometry(W + .5, .18, D + .5), MT.stone, 0, .09, 0);
    // 原木墙（门窗留空）
    var logs = [];
    function wall(len, axis, fixed, holes) {
      for (var i = 0; i < ROWS; i++) {
        var y = FY + LR + i * STEP;
        var segs = [[-len / 2 - .13, len / 2 + .13]];
        holes.forEach(function (o) {
          if (y + LR * .6 < o.y0 || y - LR * .6 > o.y1) return;
          var out = [];
          segs.forEach(function (s) {
            if (o.b <= s[0] || o.a >= s[1]) out.push(s);
            else { if (o.a > s[0]) out.push([s[0], o.a]); if (o.b < s[1]) out.push([o.b, s[1]]); }
          });
          segs = out;
        });
        segs.forEach(function (s) {
          if (s[1] - s[0] < .07) return;
          var L = s[1] - s[0], mid = (s[0] + s[1]) / 2;
          var cg = new T.CylinderGeometry(LR, LR, L, 12, 1);
          if (axis === 'x') xform(cg, mid, y, fixed, 0, 0, Math.PI / 2);
          else xform(cg, fixed, y, mid, Math.PI / 2, 0, 0);
          logs.push(cg);
        });
      }
    }
    wall(W, 'x', D / 2, [{ a: -1.35, b: -.65, y0: 0, y1: 1.5 }, { a: .3, b: 1.4, y0: .5, y1: 1.5 }]);
    wall(W, 'x', -D / 2, [{ a: -.5, b: .6, y0: .6, y1: 1.5 }]);
    wall(D, 'z', W / 2, [{ a: -.95, b: .35, y0: .5, y1: 1.5 }]);
    wall(D, 'z', -W / 2, [{ a: -.6, b: .5, y0: .6, y1: 1.5 }]);
    var logMesh = mergeMesh(logs, MT.log); g.add(logMesh);
    var WALLTOP = FY + LR + (ROWS - 1) * STEP + LR;
    // 山墙 + 蓝屋顶（和原来一样的造型）
    gable(g, D + .16, RISE, MT.logTrim, W / 2 - .05, WALLTOP, 0, Math.PI / 2);
    gable(g, D + .16, RISE, MT.logTrim, -W / 2 + .05, WALLTOP, 0, Math.PI / 2);
    var slope = Math.atan2(RISE, D / 2 + .12), roofLen = Math.hypot(RISE, D / 2 + .12) + .44;
    [1, -1].forEach(function (s) {
      roofSlab(g, W + .78, roofLen, MT.roofBlue, 0, WALLTOP + RISE / 2 + .06, s * (D / 4 + .06), s * slope, .14);
      addMesh(g, new T.BoxGeometry(W + .82, .1, .07), MT.trim, 0, WALLTOP - .1, s * (D / 2 + .46));
    });
    addMesh(g, new T.BoxGeometry(W + .84, .11, .2), MT.roofBlueDark, 0, WALLTOP + RISE + .12, 0);
    // 烟囱
    var chim = new T.Group(); chim.position.set(.95, 0, -.62); g.add(chim);
    addMesh(chim, new T.BoxGeometry(.38, 1.25, .38), MT.stone, 0, WALLTOP + RISE - .05, 0);
    addMesh(chim, new T.BoxGeometry(.48, .09, .48), MT.stoneDark, 0, WALLTOP + RISE + .6, 0);
    // 门 + 门廊台阶
    addMesh(g, new T.BoxGeometry(.62, 1.24, .08), MT.door, -1.0, FY + .62, D / 2 + .02);
    addMesh(g, new T.BoxGeometry(.5, .38, .03), MT.doorTrim, -1.0, FY + .3, D / 2 + .07);
    addMesh(g, new T.BoxGeometry(.5, .38, .03), MT.doorTrim, -1.0, FY + .92, D / 2 + .07);
    addMesh(g, new T.SphereGeometry(.035, 10, 8), MT.brass, -.74, FY + .64, D / 2 + .09);
    [-1.36, -.64].forEach(function (x) { addMesh(g, new T.BoxGeometry(.09, 1.34, .16), MT.trim, x, FY + .67, D / 2 + .02); });
    addMesh(g, new T.BoxGeometry(.82, .09, .16), MT.trim, -1.0, FY + 1.33, D / 2 + .02);
    // 门廊
    addMesh(g, new T.BoxGeometry(W + .3, .1, .62), MT.deck, 0, .13, D / 2 + .46);
    addMesh(g, new T.BoxGeometry(.9, .07, .34), MT.stoneDark, -1.0, .05, D / 2 + .92);
    // 窗
    addWindow(g, { x: .85, y: 1.0, z: D / 2 + .03, w: 1.1, h: .95, frameMat: MT.trim, glassMat: MT.glass });
    addWindow(g, { x: 0, y: 1.05, z: -D / 2 - .03, rotY: Math.PI, w: 1.1, h: .9, frameMat: MT.trim, glassMat: MT.glass });
    addWindow(g, { x: W / 2 + .03, y: 1.0, z: -.3, rotY: Math.PI / 2, w: 1.1, h: .9, frameMat: MT.trim, glassMat: MT.glass });
    addWindow(g, { x: -W / 2 - .03, y: 1.0, z: -.05, rotY: -Math.PI / 2, w: 1.1, h: .9, frameMat: MT.trim, glassMat: MT.glass });
    return g;
  }
  // 门前小院：篱笆、信箱、自行车、花坛
  function buildYard() {
    var g = new T.Group(); scene.add(g);
    var cx = -9.6, cz = 7.6;
    function fenceRun(x1, z1, x2, z2) {
      var dx = x2 - x1, dz = z2 - z1, len = Math.hypot(dx, dz);
      var n = Math.max(2, Math.round(len / .82));
      var ang = Math.atan2(dx, dz);
      var posts = [], rails = [];
      for (var i = 0; i <= n; i++) {
        var t = i / n, px = lerp(x1, x2, t), pz = lerp(z1, z2, t);
        posts.push(xform(new T.BoxGeometry(.11, .95, .11), px, .475, pz, 0, ang, 0));
        if (i < n) {
          var t2 = (i + 1) / n, qx = lerp(x1, x2, t2), qz = lerp(z1, z2, t2);
          var mx = (px + qx) / 2, mz = (pz + qz) / 2, l = Math.hypot(qx - px, qz - pz);
          [ .34, .68 ].forEach(function (y) {
            rails.push(xform(new T.BoxGeometry(.05, .09, l), mx, y, mz, 0, ang, 0));
          });
        }
      }
      g.add(mergeMesh(posts, MT.fence));
      g.add(mergeMesh(rails, MT.fence));
      // 栏杆上的雪
      var caps = [];
      for (var j = 0; j < n; j++) {
        var tj = (j + .5) / n, qx2 = lerp(x1, x2, tj), qz2 = lerp(z1, z2, tj);
        var l2 = Math.hypot(x2 - x1, z2 - z1) / n;
        caps.push(xform(new T.BoxGeometry(.07, .04, l2 * .95), qx2, .745, qz2, 0, ang, 0));
      }
      var capMesh = mergeMesh(caps, MT.snow, { cast: false }); capMesh.visible = false; snowMeshes.push(capMesh); g.add(capMesh);
    }
    fenceRun(cx - 3.1, cz + 4.0, cx + 3.1, cz + 4.0);
    fenceRun(cx - 3.1, cz + 4.0, cx - 3.1, cz + 1.7);
    fenceRun(cx + 3.1, cz + 4.0, cx + 3.1, cz + 1.7);
    // 信箱
    var mb = new T.Group(); mb.position.set(cx + 3.6, 0, cz + 3.5); g.add(mb);
    addMesh(mb, new T.BoxGeometry(.1, 1.0, .1), MT.wood, 0, .5, 0);
    addMesh(mb, new T.BoxGeometry(.44, .32, .56), MT.mailbox, 0, 1.12, 0);
    addMesh(mb, new T.CylinderGeometry(.22, .22, .56, 10, 1, false, 0, Math.PI), MT.mailbox, 0, 1.28, 0)
      .rotation.set(0, -Math.PI / 2, Math.PI / 2);
    addMesh(mb, new T.BoxGeometry(.05, .22, .05), MT.mailbox, .26, 1.34, 0);
    // 自行车
    var bike = new T.Group(); bike.position.set(cx - 2.2, 0, cz + 3.4); bike.rotation.y = .5; g.add(bike);
    var wheelG = new T.TorusGeometry(.33, .022, 6, 22);
    [-.46, .46].forEach(function (x) {
      addMesh(bike, wheelG, MT.metal, x, .35, 0);
      var spokes = [];
      for (var s = 0; s < 6; s++) {
        var a = s / 6 * Math.PI;
        spokes.push(xform(new T.BoxGeometry(.012, .62, .012), x, .35, 0, 0, 0, a));
      }
      bike.add(mergeMesh(spokes, MT.metal, { cast: false }));
    });
    var frame = [];
    frame.push(xform(new T.CylinderGeometry(.026, .026, .72, 8), -.46, .35, 0, 0, 0, 1.1));
    frame.push(xform(new T.CylinderGeometry(.026, .026, .62, 8), .46, .35, 0, 0, 0, -1.35));
    frame.push(xform(new T.CylinderGeometry(.026, .026, .58, 8), 0, .56, 0, 0, 0, .2));
    frame.push(xform(new T.CylinderGeometry(.026, .026, .5, 8), -.2, .6, 0, 0, 0, 1.6));
    frame.push(xform(new T.CylinderGeometry(.022, .022, .34, 8), .46, .68, 0, Math.PI / 2, 0, 0));
    bike.add(mergeMesh(frame, MT.bikeFrame));
    addMesh(bike, new T.BoxGeometry(.24, .06, .1), MT.metal, -.2, .82, 0);
    addMesh(bike, new T.BoxGeometry(.5, .04, .04), MT.metal, .48, .82, 0);
    // 门口花坛
    var bed = new T.Group(); bed.position.set(cx + 1.9, 0, cz + 2.6); g.add(bed);
    addMesh(bed, new T.BoxGeometry(1.3, .22, .8), MT.stone, 0, .11, 0);
    addMesh(bed, new T.BoxGeometry(1.1, .06, .62), MT.soil, 0, .2, 0);
    var blooms = [];
    for (var f = 0; f < 22; f++) {
      blooms.push(xform(new T.SphereGeometry(.055, 6, 5), rr(-.45, .45), .29, rr(-.2, .2), 0, 0, 0, 1, .8, 1));
    }
    bed.add(mergeMesh(blooms, MT.flower));
    return g;
  }

  /* ==================== 场景：红色谷仓 + 麦田 ==================== */
  function buildBarn() {
    var g = new T.Group(); g.position.set(10.8, 0, 4.8); g.rotation.y = -.26; scene.add(g);
    var W = 5.4, D = 4.2, H = 3.4;
    addMesh(g, new T.BoxGeometry(W + .3, .2, D + .3), MT.stone, 0, .1, 0);
    addMesh(g, new T.BoxGeometry(W, H, D), MT.barn, 0, H / 2 + .2, 0);
    // 双开门
    addMesh(g, new T.BoxGeometry(2.5, 2.2, .1), MT.barnTrim, 0, 1.3, D / 2 + .04);
    addMesh(g, new T.BoxGeometry(.07, 2.2, .12), MT.barnTrim, 0, 1.3, D / 2 + .08);
    [-1, 1].forEach(function (s) {
      addMesh(g, new T.BoxGeometry(2.5, .07, .12), MT.barnTrim, 0, 1.3 + s * .55, D / 2 + .08);
    });
    // 阁楼小门
    addMesh(g, new T.BoxGeometry(.8, .7, .08), MT.barnTrim, 0, 2.85, D / 2 + .04);
    // 谷仓的小窗（晚上会亮起来）
    addWindow(g, { x: -1.85, y: 2.15, z: D / 2 + .04, w: .66, h: .58, frameMat: MT.barnTrim, glassMat: MT.glass });
    addWindow(g, { x: 1.85, y: 2.15, z: D / 2 + .04, w: .66, h: .58, frameMat: MT.barnTrim, glassMat: MT.glass });
    // 屋顶（双折：下坡陡、上坡缓）
    var EAVE = 3.6, RISE1 = 1.15, RISE2 = .62;
    var slope1 = Math.atan2(RISE1, D / 4), len1 = Math.hypot(RISE1, D / 4) + .34;
    var slope2 = Math.atan2(RISE2, D / 4), len2 = Math.hypot(RISE2, D / 4) + .28;
    [1, -1].forEach(function (s) {
      roofSlab(g, W + .34, len1, MT.barnRoof, 0, EAVE + RISE1 / 2, s * (D / 4 + D / 8), s * slope1, .16);
      roofSlab(g, W + .34, len2, MT.barnRoof, 0, EAVE + RISE1 + RISE2 / 2, s * (D / 8), s * slope2, .16);
      addMesh(g, new T.BoxGeometry(W + .38, .12, .16), MT.barnTrim, 0, EAVE + RISE1 + .02, s * (D / 4 + .04));
    });
    addMesh(g, new T.BoxGeometry(W + .38, .12, .28), MT.barnRoof, 0, EAVE + RISE1 + RISE2 + .1, 0);
    // 通风口
    addMesh(g, new T.BoxGeometry(.5, .5, .5), MT.barnTrim, -1.7, 5.05, -.8);
    // 筒仓
    var silo = new T.Group(); silo.position.set(3.2, 0, -1.6); g.add(silo);
    addMesh(silo, new T.CylinderGeometry(.82, .82, 4.6, 20), MT.silo, 0, 2.3, 0);
    addMesh(silo, new T.SphereGeometry(.85, 20, 10, 0, 6.28, 0, Math.PI / 2), MT.siloRoof, 0, 4.6, 0);
    addMesh(silo, new T.CylinderGeometry(.88, .88, .18, 20), MT.barnTrim, 0, .09, 0);
    return g;
  }
  function buildWheat() {
    var g = new T.Group(); scene.add(g);
    var mat = stdMat(null, { map: mkTex(texWheat(), 1, 1), side: T.DoubleSide, alphaTest: .4, rough: .9 });
    mat.map.wrapS = mat.map.wrapT = T.ClampToEdgeWrapping;
    var geos = [];
    for (var i = 0; i < 460; i++) {
      var x = 12.2 + rr(-4.2, 4.2), z = 11.2 + rr(-3.2, 3.2);
      var h = rr(.75, 1.05), a = rr(0, 6.28);
      var p = new T.PlaneGeometry(.62, h);
      p.translate(0, h / 2, 0);
      xform(p, x, .05, z, 0, a, 0);
      geos.push(p);
      var p2 = new T.PlaneGeometry(.62, h);
      p2.translate(0, h / 2, 0);
      xform(p2, x, .05, z, 0, a + Math.PI / 2, 0);
      geos.push(p2);
    }
    var m = mergeMesh(geos, mat, { cast: true, receive: false });
    g.add(m);
    return g;
  }

  /* ==================== 场景：广场设施 ==================== */
  function buildPlaza() {
    var g = new T.Group(); scene.add(g);
    // 喷泉
    var f = new T.Group(); f.position.set(0, 0, 0); g.add(f);
    addMesh(f, new T.CylinderGeometry(1.2, 1.28, .42, 28), MT.fountainStone, 0, .21, 0);
    addMesh(f, new T.TorusGeometry(1.21, .06, 8, 30), MT.stoneDark, 0, .42, 0).rotation.x = Math.PI / 2;
    var water = addMesh(f, new T.CircleGeometry(1.12, 28), MT.water, 0, .36, 0, { cast: false });
    water.rotation.x = -Math.PI / 2;
    waterMesh = water;
    addMesh(f, new T.CylinderGeometry(.15, .24, .9, 16), MT.fountainStone, 0, .9, 0);
    addMesh(f, new T.CylinderGeometry(.46, .26, .16, 20), MT.fountainStone, 0, 1.38, 0);
    addMesh(f, new T.SphereGeometry(.12, 14, 10), MT.brass, 0, 1.55, 0);
    var jet = addMesh(f, new T.CylinderGeometry(.02, .05, .42, 10), MT.jet, 0, 1.45, 0, { cast: false });
    jet.material.transparent = true;
    // 长椅
    function bench(x, z, rot) {
      var b = new T.Group(); b.position.set(x, 0, z); b.rotation.y = rot; g.add(b);
      var wood = [];
      for (var i = 0; i < 4; i++) wood.push(xform(new T.BoxGeometry(1.5, .06, .13), 0, .45, -.22 + i * .14, 0, 0, 0));
      for (var j = 0; j < 3; j++) wood.push(xform(new T.BoxGeometry(1.5, .12, .05), 0, .62 + j * .15, .24, -.18, 0, 0));
      b.add(mergeMesh(wood, MT.deck));
      var iron = [];
      [-.62, .62].forEach(function (sx) {
        iron.push(xform(new T.BoxGeometry(.06, .45, .5), sx, .22, 0));
        iron.push(xform(new T.BoxGeometry(.05, .55, .05), sx, .72, .22, -.18, 0, 0));
      });
      b.add(mergeMesh(iron, MT.metal));
      return b;
    }
    bench(-2.7, 1.9, .5); bench(2.7, 1.9, -.5);
    bench(-2.9, -1.7, 2.6); bench(2.9, -1.7, -2.6);
    // 路灯
    function lampPost(x, z) {
      var p = new T.Group(); p.position.set(x, 0, z); g.add(p);
      addMesh(p, new T.CylinderGeometry(.13, .18, .22, 12), MT.stoneDark, 0, .11, 0);
      addMesh(p, new T.CylinderGeometry(.06, .085, 2.5, 10), MT.metal, 0, 1.35, 0);
      addMesh(p, new T.CylinderGeometry(.2, .24, .46, 8), MT.metal, 0, 2.82, 0);
      addMesh(p, new T.CylinderGeometry(.15, .18, .34, 8), MT.lampGlass, 0, 2.82, 0);
      addMesh(p, new T.ConeGeometry(.3, .26, 8), MT.metal, 0, 3.16, 0);
      addMesh(p, new T.SphereGeometry(.06, 8, 6), MT.brass, 0, 3.32, 0);
      var pl = new T.PointLight(0xffb46b, 0, 7.5, 2);
      pl.position.set(0, 2.75, 0); p.add(pl);
      lampLights.push(pl);
      return p;
    }
    lampPost(-3.7, -3.2); lampPost(3.7, -3.2); lampPost(-3.7, 3.3); lampPost(3.7, 3.3);
    // 串灯杆 + 串灯
    function pole(x, z) {
      var p = new T.Group(); p.position.set(x, 0, z); g.add(p);
      addMesh(p, new T.CylinderGeometry(.09, .12, .3, 10), MT.stoneDark, 0, .15, 0);
      addMesh(p, new T.CylinderGeometry(.06, .06, 4.0, 8), MT.wood, 0, 2.2, 0);
      addMesh(p, new T.SphereGeometry(.09, 10, 8), MT.brass, 0, 4.2, 0);
      return p;
    }
    pole(-5.2, 3.6); pole(5.2, 3.6);
    var a = new T.Vector3(-5.2, 4.05, 3.6), b = new T.Vector3(5.2, 4.05, 3.6);
    var curve = new T.QuadraticBezierCurve3(a, new T.Vector3(0, 2.9, 3.6), b);
    addMesh(g, new T.TubeGeometry(curve, 40, .016, 5), MT.metal, 0, 0, 0, { cast: false });
    var bulbs = [];
    for (var i = 0; i <= 12; i++) {
      var pt = curve.getPoint(i / 12);
      bulbs.push(xform(new T.SphereGeometry(.07, 8, 6), pt.x, pt.y - .08, pt.z));
    }
    var bulbMesh = mergeMesh(bulbs, MT.bulb, { cast: false }); g.add(bulbMesh);
    // 花坛
    function flowerBed(x, z, r) {
      var b = new T.Group(); b.position.set(x, 0, z); g.add(b);
      var stones = [];
      var n = 20;
      for (var i = 0; i < n; i++) {
        var a2 = i / n * 6.28;
        stones.push(xform(new T.SphereGeometry(.15, 6, 5), Math.cos(a2) * r, .1, Math.sin(a2) * r, 0, 0, 0, 1, .75, 1));
      }
      b.add(mergeMesh(stones, MT.stone));
      addMesh(b, new T.CylinderGeometry(r * .88, r * .88, .12, 20), MT.soil, 0, .07, 0);
      var fl = [], fl2 = [], leaves = [];
      for (var j = 0; j < 64; j++) {
        var a3 = rr(0, 6.28), rad = rr(0, r * .82);
        var px = Math.cos(a3) * rad, pz = Math.sin(a3) * rad;
        leaves.push(xform(new T.CylinderGeometry(.013, .017, rr(.16, .3), 4), px, .2, pz));
        var s = rr(.06, .085);
        var target = (j % 3 === 0) ? fl2 : fl;
        target.push(xform(new T.SphereGeometry(s, 6, 5), px, rr(.3, .4), pz, 0, 0, 0, 1, .85, 1));
      }
      b.add(mergeMesh(leaves, MT.leaf));
      b.add(mergeMesh(fl, MT.flower));
      b.add(mergeMesh(fl2, MT.flower2));
    }
    flowerBed(-2.4, -2.9, .85); flowerBed(2.4, -2.9, .85);
    // 广场边的矮花坛石 + 台阶
    return { g: g, lampLights: lampLights };
  }

  /* ==================== 场景：美式小镇房子 ==================== */
  function buildHouses() {
    var g = new T.Group(); scene.add(g);
    function house(o) {
      var h = new T.Group(); h.position.set(o.x, 0, o.z); h.rotation.y = o.rot || 0; g.add(h);
      var W = o.w, D = o.d, H = o.h;
      addMesh(h, new T.BoxGeometry(W + .24, .26, D + .24), MT.stone, 0, .13, 0);
      addMesh(h, new T.BoxGeometry(W, H, D), o.wall, 0, H / 2 + .26, 0);
      // 屋顶
      var RISE = o.rise;
      var slope = Math.atan2(RISE, D / 2 + .18), len = Math.hypot(RISE, D / 2 + .18) + .38;
      [1, -1].forEach(function (s) {
        roofSlab(h, W + .6, len, o.roof, 0, H + .26 + RISE / 2 + .05, s * (D / 4 + .08), s * slope, .18);
        addMesh(h, new T.BoxGeometry(W + .64, .12, .08), o.trim, 0, H + .16, s * (D / 2 + .4));
      });
      addMesh(h, new T.BoxGeometry(W + .66, .14, .26), o.roof, 0, H + .26 + RISE + .08, 0);
      gable(h, D + .12, RISE, o.wall, W / 2 - .04, H + .26, 0, Math.PI / 2);
      gable(h, D + .12, RISE, o.wall, -W / 2 + .04, H + .26, 0, Math.PI / 2);
      // 烟囱
      addMesh(h, new T.BoxGeometry(.44, 1.5, .44), MT.brick, W / 2 - .55, H + .26 + RISE * .55, -.4);
      addMesh(h, new T.BoxGeometry(.56, .12, .56), MT.stoneDark, W / 2 - .55, H + 1.05 + RISE * .55, -.4);
      // 门
      addMesh(h, new T.BoxGeometry(.86, 1.95, .09), o.door, 0, .26 + .98, D / 2 + .04);
      addMesh(h, new T.BoxGeometry(1.0, .1, .14), o.trim, 0, .26 + 2.0, D / 2 + .05);
      [-.5, .5].forEach(function (sx) { addMesh(h, new T.BoxGeometry(.1, 2.05, .13), o.trim, sx * .5, .26 + 1.02, D / 2 + .05); });
      addMesh(h, new T.SphereGeometry(.04, 10, 8), MT.brass, .32, .26 + 1.0, D / 2 + .11);
      // 门廊
      if (o.porch !== false) {
        var pw = o.porchW || 2.4, pd = 1.15;
        addMesh(h, new T.BoxGeometry(pw, .14, pd), o.deck, 0, .26 + .07, D / 2 + pd / 2);
        addMesh(h, new T.BoxGeometry(pw + .2, .12, pd + .2), o.trim, 0, .26 + 2.15, D / 2 + pd / 2);
        var pposts = [];
        [-1, 1].forEach(function (sx) {
          pposts.push(xform(new T.BoxGeometry(.12, 1.95, .12), sx * (pw / 2 - .12), .26 + 1.05, D / 2 + pd - .14));
        });
        h.add(mergeMesh(pposts, o.trim));
        addMesh(h, new T.BoxGeometry(pw * .5, .1, .28), o.stone, 0, .13, D / 2 + pd + .16);
      }
      // 窗
      var wg = [];
      var rows = o.rows || [1.45];
      rows.forEach(function (y) {
        var n = Math.max(2, Math.round(W / 1.7));
        for (var i = 0; i < n; i++) {
          var x = (i - (n - 1) / 2) * (W / n) * .88;
          if (Math.abs(x) < .8 && y < 2.2) continue; // 让开门的位置
          addWindow(h, { x: x, y: y, z: D / 2 + .04, w: .78, h: 1.0, frameMat: o.trim, glassMat: MT.glass, shutters: o.shutters, shutterMat: o.shutter });
          wg.push(1);
        }
      });
      // 侧窗
      addWindow(h, { x: W / 2 + .04, y: 1.5, z: 0, rotY: Math.PI / 2, w: .8, h: 1.0, frameMat: o.trim, glassMat: MT.glass });
      return h;
    }
    // A：白木板 + 绿百叶 + 深灰瓦
    house({
      x: -6.6, z: -10.4, rot: .05, w: 4.6, d: 3.8, h: 3.2, rise: 1.25,
      wall: MT.houseWhite, roof: MT.roofSlate, trim: MT.trimWhite, door: MT.doorGreen,
      deck: MT.deck, stone: MT.stone, porchW: 2.4, rows: [1.5, 2.85],
      shutters: true, shutter: MT.shutterGreen
    });
    // B：奶油色抹灰 + 棕瓦
    house({
      x: .6, z: -11.2, rot: -.04, w: 5.0, d: 4.0, h: 3.4, rise: 1.35,
      wall: MT.houseCream, roof: MT.roofBrown, trim: MT.trimWhite, door: MT.doorRed,
      deck: MT.deck, stone: MT.stone, porchW: 2.8, rows: [1.55, 3.0]
    });
    // C：砖房 + 石板瓦
    house({
      x: 7.2, z: -10.2, rot: .08, w: 4.4, d: 3.8, h: 3.3, rise: 1.2,
      wall: MT.houseBrick, roof: MT.roofSlate, trim: MT.trimWhite, door: MT.doorBlue,
      deck: MT.deck, stone: MT.stone, porchW: 2.2, rows: [1.5, 2.9]
    });
    return g;
  }

  /* ==================== 场景：树和灌木 ==================== */
  function buildTrees() {
    var g = new T.Group(); scene.add(g);
    function roundTree(x, z, s, mat) {
      var t = new T.Group(); t.position.set(x, 0, z); t.rotation.y = rr(0, 6.28); g.add(t);
      var bark = [], leaves = [];
      var th = rr(1.5, 2.2) * s;
      bark.push(xform(new T.CylinderGeometry(.13 * s, .24 * s, th, 9), 0, th / 2, 0));
      // 树冠：大小不一的一堆叶球，堆成一头圆锥
      for (var i = 0; i < 11; i++) {
        var a = rr(0, 6.28), rad = rr(.1, .9) * s;
        var hh = (i / 11) * 1.35 * s;
        var r = rr(.44, .8) * s * (1 - hh / (2.7 * s));
        leaves.push(xform(new T.IcosahedronGeometry(r, 1),
          Math.cos(a) * rad, th - .12 * s + hh, Math.sin(a) * rad, 0, 0, 0, 1, .84, 1));
      }
      t.add(mergeMesh(bark, MT.bark));
      t.add(mergeMesh(leaves, mat || MT.leafRound));
      // 树顶的雪
      var caps = [];
      for (var j = 0; j < 4; j++) {
        caps.push(xform(new T.SphereGeometry(rr(.3, .46) * s, 8, 6), rr(-.5, .5) * s, th + rr(.45, .9) * s, rr(-.5, .5) * s, 0, 0, 0, 1, .38, 1));
      }
      var cm = mergeMesh(caps, MT.snow, { cast: false }); cm.visible = false; snowMeshes.push(cm); t.add(cm);
    }
    function pineTree(x, z, s, mat) {
      var t = new T.Group(); t.position.set(x, 0, z); t.rotation.y = rr(0, 6.28); g.add(t);
      var trunk = [], leaves = [];
      var th = 1.2 * s;
      trunk.push(xform(new T.CylinderGeometry(.1 * s, .16 * s, th, 8), 0, th / 2, 0));
      var y = th * .8;
      for (var i = 0; i < 4; i++) {
        var r = (1.05 - i * .2) * s, h = (1.5 - i * .2) * s;
        leaves.push(xform(new T.ConeGeometry(r, h, 9), 0, y + h / 2, 0));
        y += h * .55;
      }
      t.add(mergeMesh(trunk, MT.bark));
      t.add(mergeMesh(leaves, mat || MT.leafPine));
      var caps = [];
      for (var j = 0; j < 4; j++) {
        var yy = th * .8 + j * .6 * s;
        caps.push(xform(new T.ConeGeometry((1.0 - j * .2) * s * .82, .12, 9), 0, yy + .3 * s, 0));
      }
      var cm = mergeMesh(caps, MT.snow, { cast: false }); cm.visible = false; snowMeshes.push(cm); t.add(cm);
    }
    function bush(x, z, s) {
      var b = new T.Group(); b.position.set(x, 0, z); g.add(b);
      var parts = [];
      for (var i = 0; i < 4; i++) {
        var a = rr(0, 6.28), rad = rr(.05, .34);
        parts.push(xform(new T.IcosahedronGeometry(rr(.2, .36) * s, 1), Math.cos(a) * rad, rr(.12, .3) * s, Math.sin(a) * rad, 0, 0, 0, 1, .78, 1));
      }
      b.add(mergeMesh(parts, MT.leafRound));
      var caps = [];
      for (var j = 0; j < 2; j++) caps.push(xform(new T.SphereGeometry(.2 * s, 8, 6), rr(-.2, .2), .38 * s, rr(-.2, .2), 0, 0, 0, 1, .35, 1));
      var cm = mergeMesh(caps, MT.snow, { cast: false }); cm.visible = false; snowMeshes.push(cm); b.add(cm);
    }
    // 北边的小镇树林
    pineTree(-12.6, -11.4, 1.15); pineTree(-14.4, -7.6, .95); pineTree(12.4, -12.4, 1.2);
    pineTree(14.6, -7.4, 1.0); pineTree(-16.2, -2.6, 1.1); pineTree(16.4, -2.2, 1.05);
    roundTree(-13.2, -4.6, 1.15); roundTree(13.6, -5.4, 1.1); roundTree(-4.6, -14.4, 1.2);
    roundTree(3.8, -14.6, 1.05); roundTree(-16.4, 3.4, 1.0); roundTree(16.2, 3.8, 1.05);
    roundTree(-6.4, 12.6, 1.1); roundTree(4.6, 12.8, 1.0);
    bush(-8.2, 4.4, 1.1); bush(-5.6, 5.0, .9); bush(5.2, 4.2, 1.0); bush(8.0, 3.2, .9);
    bush(-2.8, -6.2, .95); bush(2.6, -6.4, 1.05); bush(-13.6, .6, .9); bush(13.2, .2, 1.0);
    bush(-4.4, 9.6, .85); bush(6.6, 9.2, .95);
    // 远处的林线：把地平线填起来，不要一大片空草地
    for (var i = 0; i < 34; i++) {
      var a = i / 34 * 6.28 + rr(-.07, .07), rad = rr(21, 30);
      var bx = Math.cos(a) * rad, bz = Math.sin(a) * rad;
      if (i % 3 === 0) pineTree(bx, bz, rr(1.2, 1.8), MT.leafBack);
      else roundTree(bx, bz, rr(1.1, 1.6), MT.leafBack);
    }
    return g;
  }
  function buildTufts() {
    var g = new T.Group(); scene.add(g);
    var mat = stdMat(null, { map: mkTex(texTuft(), 1, 1), side: T.DoubleSide, alphaTest: .4, rough: .95 });
    mat.map.wrapS = mat.map.wrapT = T.ClampToEdgeWrapping;
    var geos = [];
    for (var i = 0; i < 260; i++) {
      var a = rr(0, 6.28), rad = rr(5, 19);
      var x = Math.cos(a) * rad, z = Math.sin(a) * rad;
      if (Math.abs(x) < 5.5 && Math.abs(z) < 9) continue; // 让开路和广场
      var p = new T.PlaneGeometry(.4, .36);
      p.translate(0, .18, 0);
      xform(p, x, 0, z, 0, rr(0, 6.28), 0);
      geos.push(p);
    }
    var m = mergeMesh(geos, mat, { cast: false, receive: false });
    g.add(m);
    return g;
  }

  /* ==================== 角色：人物和小猫（原样使用） ==================== */
  function buildPeople() {
    // 小人：沿用 js/scene/chibi.js，不改造型
    if (window.Chibi) {
      person = Chibi.create({ glasses: true });
      person.root.scale.setScalar(1.45);
      person.root.position.set(-1.9, 0, 2.5);
      person.root.rotation.y = .5;
      scene.add(person.root);
    }
    // 小猫：沿用 js/scene/characters.js 的 2D 立牌
    if (window.Characters) {
      Characters.load(function (frames) {
        catFrames = frames.cat;
        makeCat();
      });
    }
  }
  function makeCat() {
    if (!catFrames) return;
    var catG = new T.Group(); catG.position.set(-7.2, 0, 9.9); scene.add(catG);
    var card = new T.Group(); catG.add(card);
    var geo = new T.PlaneGeometry(1, 1); geo.translate(0, .5, 0);
    var m = new T.MeshBasicMaterial({ transparent: true, alphaTest: .35, side: T.DoubleSide });
    var plane = new T.Mesh(geo, m); card.add(plane);
    var blob = new T.Mesh(new T.CircleGeometry(1, 20), new T.MeshBasicMaterial({ color: 0x1b2133, transparent: true, opacity: .22, depthWrite: false }));
    blob.rotation.x = -Math.PI / 2; blob.position.y = .02; blob.scale.set(.3, .22, 1); catG.add(blob);
    var texs = {};
    Object.keys(catFrames).forEach(function (k) {
      var t = new T.CanvasTexture(catFrames[k].image);
      t.encoding = T.sRGBEncoding; t.anisotropy = 4;
      texs[k] = t;
    });
    cat = { g: catG, card: card, plane: plane, mat: m, blob: blob, texs: texs, h: .7, face: 1 };
    setCatFrame('sit');
  }
  function setCatFrame(name) {
    if (!cat || !cat.texs[name]) return;
    var img = catFrames[name].image;
    var asp = (img.width || 1) / (img.height || 1);
    cat.mat.map = cat.texs[name]; cat.mat.needsUpdate = true;
    cat.plane.scale.set(cat.h * asp, cat.h, 1);
  }

  /* ==================== 飘雪 ==================== */
  function buildSnowfall(count) {
    if (snowPoints) { scene.remove(snowPoints); snowPoints.geometry.dispose(); snowPoints.material.dispose(); snowPoints = null; }
    var pos = new Float32Array(count * 3), fall = new Float32Array(count);
    for (var i = 0; i < count; i++) {
      pos[i * 3] = rr(-26, 26); pos[i * 3 + 1] = rr(0, 26); pos[i * 3 + 2] = rr(-26, 26);
      fall[i] = rr(.7, 2.1);
    }
    var g = new T.BufferGeometry();
    g.setAttribute('position', new T.BufferAttribute(pos, 3));
    var m = new T.PointsMaterial({
      size: .17, map: mkTex(texDot(), 1, 1), transparent: true, opacity: .95,
      depthWrite: false, sizeAttenuation: true, fog: false
    });
    m.map.wrapS = m.map.wrapT = T.ClampToEdgeWrapping;
    snowPoints = new T.Points(g, m);
    snowPoints.frustumCulled = false;
    snowPoints.visible = false;
    scene.add(snowPoints);
    snowPos = g.attributes.position; snowFall = fall;
  }

  /* ==================== 星星（雪夜的天空） ==================== */
  function buildStars() {
    var n = 380, pos = new Float32Array(n * 3);
    for (var i = 0; i < n; i++) {
      var a = rr(0, 6.28), e = rr(.06, 1.35), r = 120;
      pos[i * 3] = Math.cos(a) * Math.cos(e) * r;
      pos[i * 3 + 1] = Math.sin(e) * r;
      pos[i * 3 + 2] = Math.sin(a) * Math.cos(e) * r;
    }
    var g = new T.BufferGeometry();
    g.setAttribute('position', new T.BufferAttribute(pos, 3));
    starMat = new T.PointsMaterial({ color: 0xdce8ff, size: 1.5, sizeAttenuation: false, transparent: true, opacity: 0, depthWrite: false, fog: false });
    var p = new T.Points(g, starMat);
    p.frustumCulled = false;
    scene.add(p);
  }

  /* ==================== 天空 ==================== */
  function buildSky() {
    var geo = new T.SphereGeometry(150, 32, 20);
    skyMat = new T.ShaderMaterial({
      uniforms: {
        top: { value: col(0x5d90cd) }, mid: { value: col(0xa9cbe8) }, bot: { value: col(0xe9dfc4) }
      },
      vertexShader: 'varying vec3 vW; void main(){ vW = (modelMatrix * vec4(position,1.0)).xyz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: [
        'uniform vec3 top; uniform vec3 mid; uniform vec3 bot; varying vec3 vW;',
        'void main(){',
        '  float h = normalize(vW).y;',
        '  vec3 c = mix(bot, mid, smoothstep(-0.06, 0.16, h));',
        '  c = mix(c, top, smoothstep(0.10, 0.62, h));',
        '  gl_FragColor = vec4(c, 1.0);',
        '}'
      ].join('\n'),
      side: T.BackSide, depthWrite: false, fog: false
    });
    var sky = new T.Mesh(geo, skyMat);
    sky.frustumCulled = false;
    scene.add(sky);
  }

  /* ==================== 后期：HDR → 泛光 → ACES + sRGB ==================== */
  function buildComposer() {
    var gl = renderer.getContext();
    var canHalf = renderer.capabilities.isWebGL2 ||
      (gl.getExtension('OES_texture_half_float') && gl.getExtension('EXT_color_buffer_half_float'));
    var type = canHalf ? T.HalfFloatType : T.UnsignedByteType;
    var rt = new T.WebGLRenderTarget(2, 2, {
      minFilter: T.LinearFilter, magFilter: T.LinearFilter,
      format: T.RGBAFormat, type: type
    });
    composer = new T.EffectComposer(renderer, rt);
    renderPass = new T.RenderPass(scene, cam);
    composer.addPass(renderPass);
    bloomPass = new T.UnrealBloomPass(new T.Vector2(256, 256), .2, .38, .9);
    composer.addPass(bloomPass);
    outPass = new T.ShaderPass({
      uniforms: { tDiffuse: { value: null }, exposure: { value: 1 } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: [
        'uniform sampler2D tDiffuse; uniform float exposure; varying vec2 vUv;',
        'vec3 aces(vec3 x){ const float a=2.51,b=0.03,c=2.43,d=0.59,e=0.14; return clamp((x*(a*x+b))/(x*(c*x+d)+e),0.0,1.0); }',
        'vec3 toSRGB(vec3 c){ return mix(c*12.92, 1.055*pow(max(c,vec3(0.0)),vec3(0.4166667))-0.055, step(vec3(0.0031308),c)); }',
        'void main(){',
        '  vec3 c = aces(texture2D(tDiffuse, vUv).rgb * exposure);',
        '  float l = dot(c, vec3(0.2126,0.7152,0.0722));',
        '  c = mix(vec3(l), c, 1.16);',   // ACES 会让颜色偏灰，稍微补一点饱和度
        '  gl_FragColor = vec4(toSRGB(c), 1.0);',
        '}'
      ].join('\n')
    });
    composer.addPass(outPass);
  }

  /* ==================== 相机 ==================== */
  function updateCam() {
    var sp = Math.sin(phi), cp = Math.cos(phi);
    cam.position.set(
      tgt.x + Math.sin(theta) * cp * dist,
      tgt.y + sp * dist,
      tgt.z + Math.cos(theta) * cp * dist
    );
    cam.lookAt(tgt);
  }
  function frameScene() {
    var a = VW / VH;
    if (a < .8) { dist = 64; phi = .74; tgt.set(0, 1.4, 1.0); theta = .24; }
    else if (a < 1.2) { dist = 52; phi = .78; tgt.set(0, 1.0, .8); theta = .28; }
    else { dist = 46; phi = .8; tgt.set(0, .8, .5); theta = .32; }
    updateCam();
  }

  /* ==================== 交互 ==================== */
  function bindControls() {
    var ptrs = new Map(), downAt = null, dragging = false, panning = false, pinch0 = 0, dist0 = dist, mid0 = null;
    function mid() { var v = [...ptrs.values()]; return { x: (v[0].x + v[1].x) / 2, y: (v[0].y + v[1].y) / 2, d: Math.hypot(v[0].x - v[1].x, v[0].y - v[1].y) }; }
    cv.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    cv.addEventListener('pointerdown', function (e) {
      try { cv.setPointerCapture(e.pointerId); } catch (err) {}
      ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (ptrs.size === 1) { downAt = { x: e.clientX, y: e.clientY }; dragging = false; panning = e.button === 2 || e.shiftKey; }
      if (ptrs.size === 2) { var m = mid(); pinch0 = m.d; mid0 = m; dist0 = dist; downAt = null; }
    });
    cv.addEventListener('pointermove', function (e) {
      if (!ptrs.has(e.pointerId)) return;
      var prev = ptrs.get(e.pointerId);
      ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (ptrs.size === 2) {
        var m = mid();
        dist = clamp(dist0 * pinch0 / Math.max(1, m.d), 16, 95);
        panCam(m.x - mid0.x, m.y - mid0.y);
        mid0 = m; updateCam(); return;
      }
      if (downAt && Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 6) { dragging = true; cv.classList.add('is-drag'); }
      if (!dragging) return;
      if (panning) panCam(e.clientX - prev.x, e.clientY - prev.y);
      else {
        theta -= (e.clientX - prev.x) * .006;
        phi = clamp(phi + (e.clientY - prev.y) * .005, .12, 1.35);
      }
      updateCam();
    });
    function panCam(dx, dy) {
      var scale = dist * .0016;
      var right = new T.Vector3(Math.cos(theta), 0, -Math.sin(theta));
      var fwd = new T.Vector3(Math.sin(theta), 0, Math.cos(theta));
      tgt.addScaledVector(right, -dx * scale);
      tgt.addScaledVector(fwd, -dy * scale / Math.max(.35, Math.sin(phi)));
      tgt.x = clamp(tgt.x, -22, 22); tgt.z = clamp(tgt.z, -22, 22);
    }
    function endPtr(e) {
      ptrs.delete(e.pointerId); cv.classList.remove('is-drag');
      if (!ptrs.size) { downAt = null; dragging = false; panning = false; }
    }
    cv.addEventListener('pointerup', endPtr);
    cv.addEventListener('pointercancel', endPtr);
    cv.addEventListener('wheel', function (e) {
      e.preventDefault();
      dist = clamp(dist * (1 + clamp(e.deltaY, -80, 80) * .0016), 16, 95);
      updateCam();
    }, { passive: false });
  }

  /* ==================== 画质 / 预设 ==================== */
  function applyQuality(q) {
    curQual = q;
    var Q = QUAL[q];
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, Q.pr));
    renderer.shadowMap.enabled = Q.shadows;
    sun.castShadow = Q.shadows;
    sun.shadow.mapSize.set(Q.shadow, Q.shadow);
    if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
    if (bloomPass) bloomPass.enabled = Q.bloom;
    scene.traverse(function (o) { if (o.isMesh && o.material) { var ms = o.material; if (ms.length) { for (var i = 0; i < ms.length; i++) ms[i].needsUpdate = true; } else ms.needsUpdate = true; } });
    buildSnowfall(Q.snow);
    snowPoints.visible = snowOn;
    resize();
  }
  function setPreset(name, instant) {
    if (!PRESETS[name]) return;
    curPreset = name;
    var p = PRESETS[name];
    FROMC = copyOf(CUR); TOC = targetOf(p);
    transT = instant ? 1 : 0;
    if (instant) { copyC(CUR, TOC); CUR.chibi = TOC.chibi; pushC(CUR); }   // 直接切换时要马上生效
    snowOn = p.snow;
    snowPoints.visible = p.snow;
    for (var i = 0; i < snowMeshes.length; i++) snowMeshes[i].visible = p.snow;
    if (starMat) starMat.opacity = p.stars;
    if (person) Chibi.setBrightness(p.chibi);
    document.querySelectorAll('[data-preset]').forEach(function (b) {
      b.classList.toggle('is-on', b.dataset.preset === name);
    });
    var note = document.getElementById('st-note');
    if (note) { note.setAttribute('data-i18n', 'st.note.' + name); note.textContent = I18n.t('st.note.' + name); }
  }
  function copyOf(c) {
    return {
      sunColor: c.sunColor.clone(), sunI: c.sunI, sunPos: c.sunPos.clone(),
      hemiSky: c.hemiSky.clone(), hemiGround: c.hemiGround.clone(), hemiI: c.hemiI,
      skyTop: c.skyTop.clone(), skyMid: c.skyMid.clone(), skyBot: c.skyBot.clone(),
      fogColor: c.fogColor.clone(), fogNear: c.fogNear, fogFar: c.fogFar,
      exposure: c.exposure, bloom: c.bloom, lamps: c.lamps, chibi: c.chibi
    };
  }

  /* ==================== 尺寸 ==================== */
  var snowOn = false;
  function resize() {
    VW = cv.clientWidth || innerWidth; VH = cv.clientHeight || innerHeight;
    renderer.setSize(VW, VH, false);
    cam.aspect = VW / VH;
    cam.updateProjectionMatrix();
    if (composer) { composer.setPixelRatio(renderer.getPixelRatio()); composer.setSize(VW, VH); }
    updateCam();
  }

  /* ==================== 初始化 ==================== */
  function init() {
    cv = document.getElementById('st-cv');
    renderer = new T.WebGLRenderer({ canvas: cv, antialias: true, powerPreference: 'high-performance' });
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = T.PCFSoftShadowMap;
    renderer.toneMapping = T.NoToneMapping;      // 色调映射在最后一道 pass 里做
    renderer.outputEncoding = T.LinearEncoding;   // 场景保持线性 HDR，辉光才有层次
    renderer.setClearColor(0x1b2534, 1);

    scene = new T.Scene();
    fog = new T.Fog(0xd7d1bb, 30, 118);
    scene.fog = fog;

    cam = new T.PerspectiveCamera(30, 1, .5, 400);
    hemi = new T.HemisphereLight(0xffffff, 0x444444, .9);
    scene.add(hemi);
    sun = new T.DirectionalLight(0xffffff, 2.6);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -26, right: 26, top: 26, bottom: -26, near: 1, far: 120 });
    sun.shadow.bias = -.0006; sun.shadow.normalBias = .035;
    scene.add(sun); scene.add(sun.target);

    // 材质
    var bump = mkTex(texBump(), 2, 2, false);
    MT.log = stdMat(null, { map: mkTex(texLog(), 1, 2), rough: .92 });
    MT.logTrim = stdMat(null, { map: mkTex(texLog(), 1, 1), rough: .9 });
    MT.roofBlue = stdMat(null, { map: mkTex(texShingle('#4a6a8c', '#31465e'), 2, 2), rough: .82 });
    MT.roofBlueDark = stdMat(0x2f4660, { rough: .7 });
    MT.trim = stdMat(0x8a6a4c, { rough: .8 });
    MT.door = stdMat(0x8b5a3c, { rough: .68 });
    MT.doorTrim = stdMat(0x6f4630, { rough: .75 });
    MT.brass = stdMat(0xb08d4e, { rough: .3, metal: .8 });
    MT.stone = stdMat(null, { map: mkTex(texStone(), 2, 2), bump: bump, bumpScale: .02, rough: .94 });
    MT.stoneDark = stdMat(0x8a8377, { rough: .9 });
    MT.rock = stdMat(0x9d9689, { rough: .95 });
    MT.deck = stdMat(null, { map: mkTex(texPlank('#b08a5e', '#7d5c3c', 5), 2, 1), rough: .85 });
    MT.wood = stdMat(null, { map: mkTex(texPlank('#a8845a', '#6f5335', 4), 1, 2), rough: .88 });
    MT.fence = stdMat(null, { map: mkTex(texPlank('#c6b79c', '#8e7f66', 3), 3, 1), rough: .9 });
    MT.mailbox = stdMat(0x9c4f42, { rough: .55, metal: .25 });
    MT.metal = stdMat(0x3f434a, { rough: .42, metal: .65 });
    MT.bikeFrame = stdMat(0x5d7f8c, { rough: .35, metal: .55 });
    MT.soil = stdMat(null, { map: mkTex(texSoil(), 3, 3), rough: .95 });
    MT.flower = stdMat(0xd28a95, { rough: .85 });
    MT.flower2 = stdMat(0xe8ddc4, { rough: .85 });
    MT.leaf = stdMat(0x6f8a4c, { rough: .9 });
    MT.leafRound = stdMat(null, { map: mkTex(texLeaf('#5e7943', '#445d31', '#7b9256'), 2, 2), rough: .93 });
    MT.leafPine = stdMat(null, { map: mkTex(texLeaf('#415c39', '#2f4529', '#597348'), 2, 2), rough: .95 });
    MT.leafBack = stdMat(null, { map: mkTex(texLeaf('#54703e', '#3c5230', '#6d8550'), 2, 2), rough: .94 });
    MT.bark = stdMat(0x6b543d, { rough: .95 });
    MT.barn = stdMat(null, { map: mkTex(texPlank('#9d4b3e', '#6d3129', 12), 3, 2), rough: .85 });
    MT.barnTrim = stdMat(0xe6ded0, { rough: .8 });
    MT.barnRoof = stdMat(0x4a4a52, { rough: .78 });
    MT.silo = stdMat(null, { map: mkTex(texPlank('#b8b2a4', '#8d887c', 14), 4, 2), rough: .7, metal: .3 });
    MT.siloRoof = stdMat(0x666b70, { rough: .72, metal: .25 });
    MT.houseWhite = stdMat(null, { map: mkTex(texPlank('#e3ded1', '#b9b2a3', 10), 3, 2), rough: .82 });
    MT.houseCream = stdMat(null, { map: mkTex(texPlaster('#e0cda6'), 2, 2), bump: bump, bumpScale: .015, rough: .88 });
    MT.houseBrick = stdMat(null, { map: mkTex(texBrick('#a2664f'), 2, 2), bump: bump, bumpScale: .02, rough: .92 });
    MT.trimWhite = stdMat(0xeee8dc, { rough: .75 });
    MT.doorGreen = stdMat(0x4f6b58, { rough: .6 });
    MT.doorRed = stdMat(0x9a4a3e, { rough: .6 });
    MT.doorBlue = stdMat(0x46607a, { rough: .6 });
    MT.shutterGreen = stdMat(0x4e6b5a, { rough: .7 });
    MT.roofSlate = stdMat(null, { map: mkTex(texShingle('#565c63', '#383c41'), 3, 3), rough: .8 });
    MT.roofBrown = stdMat(null, { map: mkTex(texShingle('#7a5540', '#4d3627'), 3, 3), rough: .82 });
    MT.fountainStone = stdMat(null, { map: mkTex(texStone(), 1, 1), rough: .88 });
    MT.water = stdMat(0x5f93ae, { rough: .2, metal: .1, transparent: true, opacity: .9 });
    MT.jet = stdMat(0xdff0f7, { rough: .1, transparent: true, opacity: .4 });
    MT.snow = stdMat(0xf2f6fb, { map: mkTex(texSnow(), 2, 2), rough: .93 });
    MT.glass = lampMat(2.8);
    MT.lampGlass = lampMat(3.4);
    MT.bulb = lampMat(3.6);

    // 场景
    buildSky();
    buildStars();
    buildGround();
    buildPaths();
    buildCabin();
    buildYard();
    buildBarn();
    buildWheat();
    buildPlaza();
    buildHouses();
    buildTrees();
    buildTufts();
    buildPeople();

    buildComposer();
    buildSnowfall(QUAL.high.snow);

    // 预设初值
    CUR = targetOf(PRESETS.afternoon);
    CUR.chibi = 1;
    pushC(CUR);
    setPreset('afternoon', true);
    applyQuality('high');
    resize();
    frameScene();

    bindControls();

    // 界面
    var q = new URLSearchParams(location.search);
    var p0 = q.get('preset') || 'afternoon', q0 = q.get('q') || 'high';
    if (PRESETS[p0]) setPreset(p0, true);
    if (QUAL[q0]) applyQuality(q0);

    document.querySelectorAll('[data-preset]').forEach(function (b) {
      b.addEventListener('click', function () { setPreset(b.dataset.preset); });
    });
    document.querySelectorAll('[data-q]').forEach(function (b) {
      b.addEventListener('click', function () {
        applyQuality(b.dataset.q);
        document.querySelectorAll('[data-q]').forEach(function (x) { x.classList.toggle('is-on', x === b); });
      });
    });
    var langBtn = document.getElementById('st-lang');
    if (langBtn) langBtn.addEventListener('click', function () { I18n.set(I18n.isEn() ? 'zh' : 'en'); });

    addEventListener('resize', resize);
    if (window.ResizeObserver) new ResizeObserver(resize).observe(cv);
    addEventListener('orientationchange', function () { setTimeout(frameScene, 260); });

    // 循环
    var last = performance.now();
    function tick() {
      requestAnimationFrame(tick);
      try {
        var now = performance.now(), dt = Math.min(.05, (now - last) / 1000); last = now;
        // 光照过渡
        if (transT < 1 && FROMC && TOC) {
          transT = Math.min(1, transT + dt / .9);
          mixC(FROMC, TOC, CUR, ease(transT));
          CUR.chibi = lerp(FROMC.chibi, TOC.chibi, ease(transT));
          pushC(CUR);
        }
        // 人物
        if (person) person.update({ state: 'stand', now: now, dt: dt });
        // 小猫
        if (cat) {
          if (now > catState.until) {
            var order = ['sit', 'sit', 'walk1', 'walk2', 'walk3', 'stretch'];
            catState.name = order[Math.floor(Math.random() * order.length)];
            catState.until = now + 2200 + Math.random() * 2600;
            setCatFrame(catState.name);
          }
          cat.card.rotation.y = Math.atan2(cam.position.x - cat.g.position.x, cam.position.z - cat.g.position.z);
        }
        // 飘雪
        if (snowPoints && snowPoints.visible) {
          var p = snowPos.array;
          for (var i = 0; i < snowFall.length; i++) {
            p[i * 3 + 1] -= snowFall[i] * dt;
            p[i * 3] += Math.sin(now * .0009 + i) * dt * .3;
            p[i * 3 + 2] += Math.cos(now * .0007 + i * 1.7) * dt * .22;
            if (p[i * 3 + 1] < 0) { p[i * 3 + 1] = 25; p[i * 3] = rr(-25, 25); p[i * 3 + 2] = rr(-25, 25); }
          }
          snowPos.needsUpdate = true;
        }
        // 水面轻微起伏
        if (waterMesh) waterMesh.position.y = .42 + Math.sin(now * .0016) * .006;
        // 路灯的光（夜晚才亮）
        var lampV = CUR.lamps;
        if (lampLights) lampLights.forEach(function (l) { l.intensity = lampV * 1.7; });
        composer.render();
      } catch (err) {
        if (!lastErr) { lastErr = err; if (window.console) console.warn('[style-test] ' + (err && err.stack || err)); }
      }
    }
    tick();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  return { get preset() { return curPreset; }, get quality() { return curQual; } };
})();
