/*
 * 风格试验：温馨美式农场小镇（风格化写实 PBR）
 *
 * 这是独立的试验页（style-test.html），不改动正式的 index.html，只做一小块场景看效果：
 *   - 我的小木屋（保留原来的蓝屋顶造型）+ 门前小院、篱笆、信箱、自行车
 *   - 一小块农田（小麦）+ 红色谷仓
 *   - 一个小广场：喷泉、长椅、路灯、花坛
 *   - 美式小镇房子（面包店、乳品厂、两栋民居），带院子、门廊、老虎窗、烟囱
 *   - 树、灌木、石板小路、干草堆、木桶、水井、路牌……
 *   - 人物和小猫沿用现有的 chibi.js / characters.js，不改造型
 *
 * 画风：
 *   - 材质全部用 MeshStandardMaterial（PBR），没有三渲二
 *   - 暖色太阳 + HemisphereLight 环境光，PCFSoft 阴影（影子带一点蓝紫）
 *   - 窗户 / 路灯 / 串灯 / 门口灯用自发光材质，配合 UnrealBloomPass，只让灯发光
 *   - 末端一道 ShaderPass 做 ACES 色调映射 + sRGB 输出；再叠一层很轻的移轴景深
 *   - 相机是高角度俯视的小视角（FOV 30），可以拖动、双指缩放
 *   - 三套光照：午后 / 黄昏 / 雪夜（雪夜有飘雪、积雪、灯全亮）
 *   - 三档画质：高 / 中 / 低（低档关辉光、阴影和景深，手机更流畅）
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
  // 颜色 → CSS 颜色串。Canvas 的 fillStyle 只认字符串，喂数字会静默变黑（贴图整张废掉）
  function css(c) {
    if (typeof c === 'string') return c;
    var n = new T.Color(c);
    return '#' + [n.r, n.g, n.b].map(function (v) { return Math.round(v * 255).toString(16).padStart(2, '0'); }).join('');
  }
  function mixHex(a, b, t) {
    var x = new T.Color(a), y = new T.Color(b);
    return '#' + [x.r + (y.r - x.r) * t, x.g + (y.g - x.g) * t, x.b + (y.b - x.b) * t]
      .map(function (v) { return Math.round(clamp(v, 0, 1) * 255).toString(16).padStart(2, '0'); }).join('');
  }

  /* ==================== 配色板 ====================
   * 小镇屋顶只用这三个颜色（同一色系，饱和度明暗统一）；
   * 蓝色屋顶只留给我的小木屋，它是主角。
   */
  var PAL = {
    roofClay: 0xb8735c,      // 陶土红
    roofBrown: 0x8a6450,     // 暖棕
    roofDeep: 0x6f4f3e,      // 灰绿
    roofMine: 0x4f6e98,      // 我的小木屋：唯一的蓝
    barnWall: 0x9e4a3c,
    barnRoof: 0x5a5a60,
    wallCream: 0xf0e2c6,     // 奶油白
    wallBeige: 0xe2d2b6,     // 浅米
    wallBlue: 0xc8d0d6,      // 浅灰蓝
    wallBrick: 0xa86a55,     // 红砖
    trim: 0xf6f1e6,          // 白色饰边
    stone: 0x9a938a,
    wood: 0xb08a5e,
    woodDark: 0x7d5c3c,
    grass: 0x6b7a42,
    grassLight: 0x808d4d,
    grassDark: 0x59663a,
    leaf: 0x6b8660,
    leafDark: 0x536a48,
    leafLight: 0x879c70,
    pine: 0x4c6a42,
    autumn: 0xc07c3a,
    autumnDeep: 0x9c5230,
    metal: 0x3f434a,
    water: 0x5f93ae
  };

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
      var r = rrT(4, 22);
      g.beginPath();
      g.ellipse(rrT(0, w), rrT(0, h), r, r * rrT(.5, 1.5), rrT(0, 6.28), 0, 6.28);
      g.fill();
    }
    g.globalAlpha = 1;
  }
  // 草地：偏暖的黄绿色，深浅不匀（不要一整片橄榄绿）
  function texGrass() {
    var S = 512, c = cvs(S, S), g = c.getContext('2d');
    g.fillStyle = '#7d9463'; g.fillRect(0, 0, S, S);
    blotch(g, S, S, ['#95aa78', '#8aa073', '#9bb082', '#829a6a', '#8fa676'], 240, [.14, .34]);
    // 暖黄的枯斑
    blotch(g, S, S, ['#a1ad80', '#9aa577'], 80, [.1, .2]);
    // 浅浅的草纹（对比度低，避免远处变成小黑点）
    g.globalAlpha = .11;
    for (var i = 0; i < 520; i++) {
      g.strokeStyle = rt() > .5 ? '#5b6839' : '#7f8750';
      g.lineWidth = 1.6;
      var x = rrT(0, S), y = rrT(0, S);
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + rrT(-3, 3), y - rrT(3, 8)); g.stroke();
    }
    g.globalAlpha = 1;
    return c;
  }
  // 泥土 / 田土
  function texSoil() {
    var S = 256, c = cvs(S, S), g = c.getContext('2d');
    g.fillStyle = '#96795a'; g.fillRect(0, 0, S, S);
    blotch(g, S, S, ['#8a6e51', '#a18564', '#7e6449'], 120, [.14, .4]);
    g.globalAlpha = .3;
    for (var i = 0; i < 240; i++) {
      g.fillStyle = rt() > .6 ? '#b6a184' : '#6f5a42';
      g.beginPath(); g.arc(rrT(0, S), rrT(0, S), rrT(.8, 2.6), 0, 6.28); g.fill();
    }
    g.globalAlpha = 1;
    return c;
  }
  // 木板：竖向板条 + 木纹
  function texPlank(base, dark, rows) {
    var S = 256, c = cvs(S, S), g = c.getContext('2d');
    base = css(base); dark = css(dark);
    g.fillStyle = base; g.fillRect(0, 0, S, S);
    var step = S / rows;
    for (var i = 0; i < rows; i++) {
      g.fillStyle = shade(base, (i % 2 ? .03 : -.03));
      g.fillRect(i * step, 0, step, S);
      g.globalAlpha = .14; g.strokeStyle = dark; g.lineWidth = 1;
      for (var k = 0; k < 6; k++) {
        var x = i * step + rrT(2, step - 2);
        g.beginPath(); g.moveTo(x, 0);
        g.bezierCurveTo(x + rrT(-3, 3), S * .3, x + rrT(-3, 3), S * .7, x + rrT(-2, 2), S);
        g.stroke();
      }
      g.globalAlpha = 1;
      g.strokeStyle = 'rgba(56,38,24,.45)'; g.lineWidth = 2;
      g.beginPath(); g.moveTo(i * step, 0); g.lineTo(i * step, S); g.stroke();
    }
    return c;
  }
  // 原木：横着贴（v 方向绕圈），木纹横走
  function texLog() {
    var S = 256, c = cvs(S, S), g = c.getContext('2d');
    g.fillStyle = '#c9a87c'; g.fillRect(0, 0, S, S);
    g.globalAlpha = .18; g.strokeStyle = '#8d6b46';
    for (var i = 0; i < 46; i++) {
      var y = rrT(0, S);
      g.lineWidth = rrT(.8, 2.6);
      g.beginPath(); g.moveTo(0, y);
      g.bezierCurveTo(S * .3, y + rrT(-6, 6), S * .7, y + rrT(-6, 6), S, y + rrT(-4, 4));
      g.stroke();
    }
    g.globalAlpha = 1;
    blotch(g, S, S, ['#b9956a', '#d6b78d', '#a8835c'], 60, [.1, .3]);
    for (var k = 0; k < 3; k++) {
      var cx = rrT(20, S - 20), cy = rrT(20, S - 20);
      g.globalAlpha = .28; g.strokeStyle = '#8d6b46';
      for (var r = 3; r < 11; r += 3) { g.beginPath(); g.ellipse(cx, cy, r * 1.6, r, 0, 0, 6.28); g.stroke(); }
      g.globalAlpha = 1;
    }
    return c;
  }
  // 瓦片屋顶
  function texShingle(base, dark) {
    var S = 256, c = cvs(S, S), g = c.getContext('2d');
    base = css(base); dark = css(dark);
    g.fillStyle = dark; g.fillRect(0, 0, S, S);
    var rows = 8, rh = S / rows, w = S / 8;
    for (var r = 0; r < rows; r++) {
      var off = (r % 2) * w / 2;
      for (var i = -1; i < 9; i++) {
        var x = i * w + off, y = r * rh;
        g.fillStyle = shade(base, rrT(-.03, .04));
        g.beginPath();
        g.moveTo(x + 1, y); g.lineTo(x + w - 1, y);
        g.lineTo(x + w - 1, y + rh * 1.5); g.quadraticCurveTo(x + w / 2, y + rh * 1.85, x + 1, y + rh * 1.5);
        g.closePath(); g.fill();
        g.globalAlpha = .2; g.strokeStyle = dark; g.lineWidth = 1; g.stroke(); g.globalAlpha = 1;
      }
    }
    blotch(g, S, S, [shade(base, -.04), shade(base, .04)], 40, [.05, .14]);
    return c;
  }
  // 砖墙
  function texBrick(base) {
    var S = 256, c = cvs(S, S), g = c.getContext('2d');
    base = css(base);
    g.fillStyle = '#b3a793'; g.fillRect(0, 0, S, S);
    var rows = 10, rh = S / rows, bw = S / 4;
    for (var r = 0; r < rows; r++) {
      var off = (r % 2) * bw / 2;
      for (var i = -1; i < 5; i++) {
        var x = i * bw + off, y = r * rh;
        g.fillStyle = shade(base, rrT(-.04, .04));
        g.fillRect(x + 1.5, y + 1.5, bw - 3, rh - 3);
      }
    }
    blotch(g, S, S, [shade(base, -.07), shade(base, .06)], 60, [.07, .18]);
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
    base = css(base);
    g.fillStyle = base; g.fillRect(0, 0, S, S);
    blotch(g, S, S, [shade(base, -.03), shade(base, .03)], 140, [.05, .15]);
    g.globalAlpha = .08;
    for (var i = 0; i < 700; i++) {
      g.fillStyle = rt() > .5 ? '#ffffff' : '#6b5f52';
      g.fillRect(rrT(0, S), rrT(0, S), 1.6, 1.6);
    }
    g.globalAlpha = 1;
    return c;
  }
  // 树叶：深浅交错的绿
  function texLeaf(base, dark, light) {
    var S = 128, c = cvs(S, S), g = c.getContext('2d');
    base = css(base); dark = css(dark); light = css(light);
    g.fillStyle = base; g.fillRect(0, 0, S, S);
    blotch(g, S, S, [dark, light, base, light], 150, [.12, .3]);
    g.globalAlpha = .2;
    for (var i = 0; i < 300; i++) {
      g.fillStyle = rt() > .5 ? dark : light;
      g.beginPath(); g.ellipse(rrT(0, S), rrT(0, S), rrT(1, 3.6), rrT(1, 3), rrT(0, 3), 0, 6.28); g.fill();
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
  // 柔光点（接触阴影 / 雪 / 人物脚下的光圈）
  function texSoft(shadow) {
    var S = 128, c = cvs(S, S), g = c.getContext('2d');
    if (shadow) { g.fillStyle = '#ffffff'; g.fillRect(0, 0, S, S); }   // 圆外要是白的，不然乘算混合会变成黑块
    var gr = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
    if (shadow) {
      gr.addColorStop(0, 'rgb(190,190,190)');
      gr.addColorStop(.45, 'rgb(224,224,224)');
      gr.addColorStop(1, 'rgb(255,255,255)');
    } else {
      gr.addColorStop(0, 'rgba(255,255,255,1)');
      gr.addColorStop(.35, 'rgba(255,255,255,.85)');
      gr.addColorStop(1, 'rgba(255,255,255,0)');
    }
    g.fillStyle = gr; g.fillRect(0, 0, S, S);
    return c;
  }
  // 柔光圈（人物脚下的光晕，中间空、边缘亮）
  function texRing() {
    var S = 128, c = cvs(S, S), g = c.getContext('2d');
    var gr = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
    gr.addColorStop(0, 'rgba(255,255,255,0)');
    gr.addColorStop(.45, 'rgba(255,255,255,.08)');
    gr.addColorStop(.72, 'rgba(255,255,255,.5)');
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
  // 圆锥形的小花丛（草地上的花）
  function texTuft() {
    var S = 64, c = cvs(S, S), g = c.getContext('2d');
    g.clearRect(0, 0, S, S);
    for (var i = 0; i < 14; i++) {
      var x = rrT(8, S - 8), h = rrT(S * .4, S * .92), lean = rrT(-10, 10);
      g.strokeStyle = ['#6f8349', '#7d9052', '#8b9a5c'][Math.floor(rt() * 3)];
      g.lineWidth = rrT(1.4, 2.6); g.lineCap = 'round';
      g.beginPath(); g.moveTo(x, S); g.quadraticCurveTo(x + lean * .4, S - h * .6, x + lean, S - h); g.stroke();
    }
    return c;
  }

  /* ==================== 三套光照 ==================== */
  var PRESETS = {
    afternoon: {
      sun: { color: 0xfff1dc, intensity: 1.95, pos: [19, 40, 13] },
      hemi: { sky: 0xcfe2f2, ground: 0xbfae90, intensity: .55 },
      sky: { top: 0x5b93d4, mid: 0xa9c9e4, bot: 0xcfd9df },
      fog: { color: 0xc2ced9, near: 70, far: 230 },
      exposure: .74, bloom: .12, lamps: .06, snow: false, stars: 0, chibi: 1
    },
    dusk: {
      sun: { color: 0xffa55e, intensity: 1.95, pos: [-31, 7.5, 11] },
      hemi: { sky: 0x6b7fa8, ground: 0x6a5340, intensity: .45 },
      sky: { top: 0x2b3f6b, mid: 0xbe7048, bot: 0xdcbc90 },
      fog: { color: 0xa8835e, near: 52, far: 200 },
      exposure: .9, bloom: .34, lamps: .66, snow: false, stars: .4, chibi: .86
    },
    night: {
      sun: { color: 0x9ab8ee, intensity: .32, pos: [-18, 26, -13] },
      hemi: { sky: 0x2e4478, ground: 0x1b2333, intensity: .26 },
      sky: { top: 0x050912, mid: 0x0d1730, bot: 0x1f2d4a },
      fog: { color: 0x1b2740, near: 18, far: 112 },
      exposure: .96, bloom: .5, lamps: 1, snow: true, stars: 1, chibi: .62
    }
  };
  var QUAL = {
    high: { pr: 2, shadow: 2048, bloom: true, shadows: true, snow: 1400, dof: true },
    mid: { pr: 1.35, shadow: 1024, bloom: true, shadows: true, snow: 800, dof: true },
    low: { pr: 1, shadow: 512, bloom: false, shadows: false, snow: 320, dof: false }
  };

  /* ==================== 全局状态 ==================== */
  var cv, renderer, scene, cam, composer, bloomPass, dofPass, outPass;
  var sun, hemi, skyMat, starMat, fog;
  var snowPoints = null, snowPos = null, snowFall = null;
  var person = null, cat = null, catFrames = null, catState = { name: 'sit', until: 0 };
  var villagers = [], puffs = [], drops = [], cows = [], hens = [];
  var lamps = [];        // 自发光材质：夜晚点亮
  var lampLights = [];   // 路灯的点光源：夜晚点亮
  var snowMeshes = [];   // 积雪（只在雪夜出现）
  var waterMesh = null;
  var VW = 1, VH = 1;
  var theta = .3, phi = .52, dist = 44;
  var tgt = new T.Vector3(0, 1.1, .8);
  var curPreset = 'afternoon', curQual = 'high';
  var CUR = null, FROMC = null, TOC = null, transT = 1, snowOn = false, lastErr = null;

  function targetOf(p) {
    return {
      sunColor: col(p.sun.color), sunI: p.sun.intensity, sunPos: new T.Vector3().fromArray(p.sun.pos),
      hemiSky: col(p.hemi.sky), hemiGround: col(p.hemi.ground), hemiI: p.hemi.intensity,
      skyTop: col(p.sky.top), skyMid: col(p.sky.mid), skyBot: col(p.sky.bot),
      fogColor: col(p.fog.color), fogNear: p.fog.near, fogFar: p.fog.far,
      exposure: p.exposure, bloom: p.bloom, lamps: p.lamps, chibi: p.chibi
    };
  }
  function copyC(target, src) { // target 抄 src
    target.sunColor.copy(src.sunColor); target.sunI = src.sunI; target.sunPos.copy(src.sunPos);
    target.hemiSky.copy(src.hemiSky); target.hemiGround.copy(src.hemiGround); target.hemiI = src.hemiI;
    target.skyTop.copy(src.skyTop); target.skyMid.copy(src.skyMid); target.skyBot.copy(src.skyBot);
    target.fogColor.copy(src.fogColor); target.fogNear = src.fogNear; target.fogFar = src.fogFar;
    target.exposure = src.exposure; target.bloom = src.bloom; target.lamps = src.lamps; target.chibi = src.chibi;
  }
  function mixC(a, b, c, t) { // a=起点 b=终点 c=结果
    c.sunColor.copy(a.sunColor).lerp(b.sunColor, t); c.sunI = lerp(a.sunI, b.sunI, t); c.sunPos.copy(a.sunPos).lerp(b.sunPos, t);
    c.hemiSky.copy(a.hemiSky).lerp(b.hemiSky, t); c.hemiGround.copy(a.hemiGround).lerp(b.hemiGround, t); c.hemiI = lerp(a.hemiI, b.hemiI, t);
    c.skyTop.copy(a.skyTop).lerp(b.skyTop, t); c.skyMid.copy(a.skyMid).lerp(b.skyMid, t); c.skyBot.copy(a.skyBot).lerp(b.skyBot, t);
    c.fogColor.copy(a.fogColor).lerp(b.fogColor, t); c.fogNear = lerp(a.fogNear, b.fogNear, t); c.fogFar = lerp(a.fogFar, b.fogFar, t);
    c.exposure = lerp(a.exposure, b.exposure, t); c.bloom = lerp(a.bloom, b.bloom, t); c.lamps = lerp(a.lamps, b.lamps, t);
    c.chibi = lerp(a.chibi, b.chibi, t);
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
    for (var gi = 0; gi < glows.length; gi++) glows[gi].opacity = glows[gi].userData.baseOpacity * (1 - c.lamps * .72);
    if (person) Chibi.setBrightness(c.chibi);
    if (cat) cat.mat.color.setScalar(.35 + .65 * c.chibi);
    for (var v = 0; v < villagers.length; v++) Chibi.setBrightness(c.chibi);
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
  function lampMat(k) {
    var m = stdMat(0x2b3446, { rough: .22, metal: .1, emissive: 0xffb56a, ei: 0 });
    lamps.push({ m: m, k: k == null ? 2.8 : k });
    return m;
  }
  function roofMat(hex) { // 小镇屋顶只有三个颜色，同一色系
    return stdMat(null, { map: mkTex(texShingle(hex, shade(hex, -.16)), 3, 3), rough: .82 });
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
  // 接触阴影（软软的一圈，让东西落地，不浮着）
  var shadowTex = null;
  function contactShadow(parent, x, z, r, o) {
    o = o || {};
    if (!shadowTex) shadowTex = mkTex(texSoft(true), 1, 1);
    var m = new T.Mesh(new T.PlaneGeometry(r * 2, r * 2), new T.MeshBasicMaterial({
      map: shadowTex, transparent: true, opacity: o.opacity == null ? .55 : o.opacity,
      depthWrite: false, blending: T.MultiplyBlending
    }));
    m.rotation.x = -Math.PI / 2;
    m.position.set(x, o.y == null ? .075 : o.y, z);
    m.raycast = function () {};
    (o.parent || parent).add(m);
    return m;
  }
  // 脚下的一圈柔光（让人物在大地图上一眼能找到）
  var glows = [];
  function footGlow(parent, x, z, r, color) {
    var tex = mkTex(texRing(), 1, 1);
    tex.wrapS = tex.wrapT = T.ClampToEdgeWrapping;
    var m = new T.Mesh(new T.PlaneGeometry(r * 2, r * 2), new T.MeshBasicMaterial({
      map: tex, transparent: true, opacity: .2, depthWrite: false,
      blending: T.AdditiveBlending, color: new T.Color(color || 0xffb968)
    }));
    m.material.userData.baseOpacity = .2;
    glows.push(m.material);
    m.rotation.x = -Math.PI / 2;
    m.position.set(x, .09, z);
    m.raycast = function () {};
    parent.add(m);
    return m;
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
  // 窗户：窗框 + 窗格 + 百叶窗 + 窗台 + 窗下花箱
  function addWindow(parent, o) {
    var g = new T.Group();
    g.position.set(o.x, o.y, o.z);
    if (o.rotY) g.rotation.y = o.rotY;
    parent.add(g);
    var w = o.w, h = o.h, fr = o.frame || .075;
    var fm = o.frameMat || MT.trim;
    addMesh(g, new T.BoxGeometry(w + fr * 2, fr, .1), fm, 0, h / 2 + fr / 2, 0);
    addMesh(g, new T.BoxGeometry(w + fr * 2, fr, .16), fm, 0, -h / 2 - fr / 2, .02);
    addMesh(g, new T.BoxGeometry(fr, h + fr * 2, .1), fm, -w / 2 - fr / 2, 0, 0);
    addMesh(g, new T.BoxGeometry(fr, h + fr * 2, .1), fm, w / 2 + fr / 2, 0, 0);
    if (o.mullions !== false) {
      addMesh(g, new T.BoxGeometry(.042, h, .05), fm, 0, 0, .03);
      if (h > .7) addMesh(g, new T.BoxGeometry(w, .042, .05), fm, 0, h * .12, .03);
    }
    var glass = addMesh(g, new T.PlaneGeometry(w, h), o.glassMat || MT.glass, 0, 0, .012, { cast: false });
    glass.receiveShadow = false;
    addMesh(g, new T.BoxGeometry(w + fr * 3, .05, .18), fm, 0, -h / 2 - fr, .04);
    if (o.shutters) {
      [-1, 1].forEach(function (s) {
        addMesh(g, new T.BoxGeometry(w * .46, h * .96, .05), o.shutterMat || MT.shutter, s * (w / 2 + w * .27), 0, -.03);
      });
    }
    if (o.box) { // 窗下花箱
      var b = addMesh(g, new T.BoxGeometry(w * .9, .16, .2), o.boxMat || MT.deck, 0, -h / 2 - .17, .08);
      var fl = [];
      for (var i = 0; i < 8; i++) {
        fl.push(xform(new T.SphereGeometry(.05, 6, 5), (i / 7 - .5) * w * .8, -h / 2 - .07, .08, 0, 0, 0, 1, .8, 1));
      }
      g.add(mergeMesh(fl, MT.flower, { cast: false }));
    }
    return g;
  }
  // 门：门板 + 门框 + 门口的灯
  function addDoor(parent, o) {
    var g = new T.Group();
    g.position.set(o.x, o.y || 0, o.z);
    if (o.rotY) g.rotation.y = o.rotY;
    parent.add(g);
    var w = o.w || .9, h = o.h || 2;
    addMesh(g, new T.BoxGeometry(w, h, .09), o.doorMat || MT.door, 0, h / 2, 0);
    addMesh(g, new T.BoxGeometry(w * .74, h * .28, .03), o.trimMat || MT.trim, 0, h * .26, .06);
    addMesh(g, new T.BoxGeometry(w * .74, h * .28, .03), o.trimMat || MT.trim, 0, h * .72, .06);
    addMesh(g, new T.SphereGeometry(.04, 10, 8), MT.brass, w * .34, h * .48, .09);
    // 门框
    [-1, 1].forEach(function (s) { addMesh(g, new T.BoxGeometry(.1, h + .12, .14), o.trimMat || MT.trim, s * (w / 2 + .06), h / 2, .02); });
    addMesh(g, new T.BoxGeometry(w + .3, .12, .14), o.trimMat || MT.trim, 0, h + .08, .02);
    // 门口的灯：一个小灯笼挂在门楣上
    if (o.lamp !== false) {
      var lg = new T.Group(); lg.position.set(w / 2 + .18, h + .02, .12); g.add(lg);
      addMesh(lg, new T.BoxGeometry(.05, .05, .26), MT.metal, 0, 0, .12);
      addMesh(lg, new T.CylinderGeometry(.055, .075, .17, 8), MT.metal, 0, -.12, .24);
      addMesh(lg, new T.SphereGeometry(.065, 10, 8), MT.doorLamp, 0, -.2, .24);
      addMesh(lg, new T.ConeGeometry(.1, .1, 8), MT.metal, 0, -.3, .24);
    }
    return g;
  }
  // 门廊：地台 + 柱子 + 栏杆 + 台阶 + 顶棚
  function addPorch(parent, o) {
    var g = new T.Group();
    g.position.set(o.x, 0, o.z);
    if (o.rotY) g.rotation.y = o.rotY;
    parent.add(g);
    var pw = o.w || 2.4, pd = o.d || 1.2, ph = o.h || 2.2;
    addMesh(g, new T.BoxGeometry(pw, .14, pd), o.deckMat || MT.deck, 0, .34, pd / 2);
    addMesh(g, new T.BoxGeometry(pw + .24, .12, pd + .2), o.trimMat || MT.trim, 0, .34 + ph, pd / 2);
    var posts = [];
    [-1, 1].forEach(function (sx) {
      posts.push(xform(new T.BoxGeometry(.13, ph - .12, .13), sx * (pw / 2 - .1), .34 + (ph - .12) / 2, pd - .12));
    });
    g.add(mergeMesh(posts, o.trimMat || MT.trim));
    // 栏杆
    var rail = [];
    rail.push(xform(new T.BoxGeometry(pw - .1, .07, .07), 0, .34 + .82, pd - .06));
    rail.push(xform(new T.BoxGeometry(pw - .1, .05, .05), 0, .34 + .48, pd - .06));
    for (var i = 0; i < 7; i++) {
      rail.push(xform(new T.BoxGeometry(.045, .55, .045), (i / 6 - .5) * (pw - .3), .34 + .5, pd - .06));
    }
    g.add(mergeMesh(rail, o.trimMat || MT.trim));
    // 台阶
    addMesh(g, new T.BoxGeometry(pw * .55, .1, .3), o.stoneMat || MT.stone, 0, .16, pd + .28);
    addMesh(g, new T.BoxGeometry(pw * .62, .1, .26), o.stoneMat || MT.stone, 0, .05, pd + .56);
    return g;
  }
  // 烟囱（会冒烟）
  function addChimney(parent, x, y, z, w) {
    var w = w || .42;
    var g = new T.Group(); g.position.set(x, y, z); parent.add(g);
    addMesh(g, new T.BoxGeometry(w, 1.4, w), MT.brick, 0, .7, 0);
    addMesh(g, new T.BoxGeometry(w + .14, .12, w + .14), MT.stoneDark, 0, 1.44, 0);
    // 冒烟的几缕：小而淡，往上飘散
    for (var i = 0; i < 6; i++) {
      var mat = new T.MeshBasicMaterial({ color: 0xdfe3e6, transparent: true, opacity: 0, depthWrite: false });
      var puff = addMesh(g, new T.SphereGeometry(.15, 7, 5), mat, 0, 1.5, 0, { cast: false });
      puffs.push({ mesh: puff, mat: mat, phase: i / 6, x: x, y: y + 1.5, z: z, h: 1.4 });
    }
    return g;
  }
  // 老虎窗
  function addDormer(parent, o) {
    var g = new T.Group(); g.position.set(o.x, o.y, o.z); parent.add(g);
    var w = o.w || .9, h = o.h || .8, d = o.d || .7;
    addMesh(g, new T.BoxGeometry(w, h, d), o.wallMat || MT.wallCream, 0, h / 2, 0);
    var sh = new T.Shape();
    sh.moveTo(-w / 2 - .07, 0); sh.lineTo(w / 2 + .07, 0); sh.lineTo(0, .42); sh.closePath();
    var gg = new T.ExtrudeGeometry(sh, { depth: d + .1, bevelEnabled: false });
    var roof = addMesh(g, gg, o.roofMat || MT.roofClay, 0, h, -d / 2 - .05);
    roof.rotation.y = 0;
    var s = addMesh(g, new T.BoxGeometry(w + .12, .06, d + .12), MT.snow, 0, h + .44, 0, { cast: false });
    snowMeshes.push(s);
    addWindow(g, { x: 0, y: h * .55, z: d / 2 + .02, w: .46, h: .48, frameMat: o.trimMat || MT.trim, glassMat: MT.glass, mullions: true });
    return g;
  }

  /* ==================== 场景：地面 / 路 / 广场 ==================== */
  // 草地的大面积深浅色斑：用顶点色乘在贴图上（贴图管细节，顶点色管大块冷暖变化）
  function tintGround(geo, warm, cool, freq) {
    var pos = geo.attributes.position;
    var arr = new Float32Array(pos.count * 3);
    for (var i = 0; i < pos.count; i++) {
      var x = pos.getX(i), y = pos.getY(i);
      var n = Math.sin(x * freq + 1.3) * Math.cos(y * freq * .83 - .6)
            + Math.sin(x * freq * .47 - 2.1) * Math.cos(y * freq * .61 + 1.7) * .8
            + Math.sin(x * freq * .23 + .4) * Math.sin(y * freq * .29 - 1.1) * .5;
      n = clamp(n / 2.3 * .5 + .5, 0, 1);
      arr[i * 3] = lerp(cool[0], warm[0], n);
      arr[i * 3 + 1] = lerp(cool[1], warm[1], n);
      arr[i * 3 + 2] = lerp(cool[2], warm[2], n);
    }
    geo.setAttribute('color', new T.BufferAttribute(arr, 3));
  }
  var GRASS_WARM = [1.04, 1.05, .96], GRASS_COOL = [.92, .94, .94];
  function buildGround() {
    var g = new T.Group(); scene.add(g);
    var farGeo = new T.PlaneGeometry(190, 190, 40, 40);
    tintGround(farGeo, GRASS_WARM, GRASS_COOL, .19);
    var grassFar = stdMat(null, { map: mkTex(texGrass(), 46, 46), rough: .96 });
    grassFar.color.copy(col(0xcdd0bd));
    grassFar.vertexColors = true;
    var far = addMesh(g, farGeo, grassFar, 0, -.06, 0, { cast: false });
    far.rotation.x = -Math.PI / 2;
    var mainGeo = new T.RingGeometry(0, 31, 72, 16);
    tintGround(mainGeo, GRASS_WARM, GRASS_COOL, .19);
    var grass = stdMat(null, { map: mkTex(texGrass(), 11, 11), bump: mkTex(texBump(), 11, 11, false), bumpScale: .03, rough: .95 });
    grass.vertexColors = true;
    var main = addMesh(g, mainGeo, grass, 0, 0, 0, { cast: false });
    main.rotation.x = -Math.PI / 2;
    main.receiveShadow = true;
    // 积雪
    var sn = addMesh(g, new T.CircleGeometry(86, 64), stdMat(0xf4f7fb, { map: mkTex(texSnow(), 26, 26), rough: .95 }), 0, .035, 0, { cast: false });
    sn.rotation.x = -Math.PI / 2; sn.visible = false; snowMeshes.push(sn);
    // 草地上的小花丛
    var tuftMat = stdMat(null, { map: mkTex(texTuft(), 1, 1), side: T.DoubleSide, alphaTest: .45, rough: .95, emissive: 0x53683c, ei: .42 });
    tuftMat.map.wrapS = tuftMat.map.wrapT = T.ClampToEdgeWrapping;
    var tufts = [], blooms = [];
    for (var i = 0; i < 90; i++) {
      var a = rr(0, 6.28), rad = rr(5.5, 22);
      var x = Math.cos(a) * rad, z = Math.sin(a) * rad;
      if (Math.abs(x) < 5.5 && Math.abs(z) < 9) continue;   // 让开广场和路
      var p = new T.PlaneGeometry(.38, .34);
      p.translate(0, .17, 0);
      xform(p, x, 0, z, 0, rr(0, 6.28), 0);
      tufts.push(p);
      var p2 = new T.PlaneGeometry(.38, .34);
      p2.translate(0, .17, 0);
      xform(p2, x, 0, z, 0, rr(0, 6.28) + 1.2, 0);
      tufts.push(p2);
    }
    if (tufts.length) g.add(mergeMesh(tufts, tuftMat, { cast: false, receive: false }));
    // 花（小小的点，暖色系；不要用接近白的颜色，否则远看像白噪点）
    var fc = [[0xc9a45e, 0], [0xc7a0a6, 1], [0xb9ab7f, 2]];
    for (var f = 0; f < fc.length; f++) {
      var list = [];
      for (var j = 0; j < 26; j++) {
        var a2 = rr(0, 6.28), rad2 = rr(6, 21);
        var x2 = Math.cos(a2) * rad2, z2 = Math.sin(a2) * rad2;
        if (Math.abs(x2) < 5.5 && Math.abs(z2) < 9) continue;
        list.push(xform(new T.SphereGeometry(rr(.022, .034), 5, 4), x2, rr(.07, .14), z2, 0, 0, 0, 1, .7, 1));
      }
      if (list.length) g.add(mergeMesh(list, MT.flowerPetal[f], { cast: false }));
    }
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
      // 路边的石块（不规则的磨损感）
      var rocks = [], n = Math.floor(len * .85);
      for (var i = 0; i < n; i++) {
        var t = (i + .5) / n, px = lerp(x1, x2, t), pz = lerp(z1, z2, t);
        var side = (i % 2 ? 1 : -1) * (w / 2 + rr(.02, .3));
        var ox = px + Math.cos(ang) * side, oz = pz - Math.sin(ang) * side;
        rocks.push(xform(new T.SphereGeometry(rr(.07, .17), 6, 4), ox, .04, oz, 0, rr(0, 3), 0, 1, .5, 1));
      }
      if (rocks.length) { var rm = mergeMesh(rocks, MT.rock); rm.receiveShadow = true; g.add(rm); }
    }
    seg(0, 3.4, 0, 7.2, 2.2);      // 广场 → 南边路口
    seg(-.6, 7.2, -8.2, 8.2, 1.9); // 往西 → 小木屋
    seg(.6, 7.2, 8.8, 5.8, 1.9);   // 往东 → 谷仓
    seg(0, -3.6, 0, -7.4, 2.2);    // 往北 → 小镇房子
    seg(-5.2, -6.8, -8.2, -9.2, 1.6);
    seg(0, -6.8, .2, -9.4, 1.6);
    seg(5.4, -6.8, 5.6, -9.4, 1.6);
    seg(9.4, -6.8, 11.2, -9.2, 1.6);
    // 广场石板
    var plaza = addMesh(g, new T.CircleGeometry(4.3, 56), stdMat(0xf3ead9, { map: mkTex(texStone(), 5, 5), rough: .92 }), 0, .05, 0, { cast: false });
    plaza.rotation.x = -Math.PI / 2; plaza.receiveShadow = true;
    var ring = addMesh(g, new T.TorusGeometry(4.3, .09, 6, 64), MT.rock, 0, .07, 0, { cast: false });
    ring.rotation.x = -Math.PI / 2;
    var ps = addMesh(g, new T.CircleGeometry(4.34, 48), stdMat(0xffffff, { map: mkTex(texSnow(), 6, 6), rough: .95, transparent: true, opacity: .8 }), 0, .085, 0, { cast: false });
    ps.rotation.x = -Math.PI / 2; ps.visible = false; snowMeshes.push(ps);
    // 田土
    var field = addMesh(g, new T.BoxGeometry(9, .06, 7), soil, 12.2, .03, 11.2, { cast: false });
    field.receiveShadow = true;
    seg(9.6, 6.0, 10.8, 8.4, 1.4);
    return g;
  }

  /* ==================== 场景：小木屋（唯一蓝屋顶，主角） ==================== */
  function buildCabin() {
    var g = new T.Group(); g.position.set(-9.6, 0, 7.6); g.rotation.y = -.16; scene.add(g);
    var W = 3.5, D = 3.0, LR = .095, ROWS = 11, STEP = .19, FY = .16;
    var RISE = 1.08;
    addMesh(g, new T.BoxGeometry(W + .5, .2, D + .5), MT.stone, 0, .1, 0);
    contactShadow(scene, g.position.x, g.position.z, 3.4, { opacity: .5 });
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
    g.add(mergeMesh(logs, MT.log));
    var WALLTOP = FY + LR + (ROWS - 1) * STEP + LR;
    gable(g, D + .16, RISE, MT.logTrim, W / 2 - .05, WALLTOP, 0, Math.PI / 2);
    gable(g, D + .16, RISE, MT.logTrim, -W / 2 + .05, WALLTOP, 0, Math.PI / 2);
    var slope = Math.atan2(RISE, D / 2 + .12), roofLen = Math.hypot(RISE, D / 2 + .12) + .44;
    [1, -1].forEach(function (s) {
      roofSlab(g, W + .78, roofLen, MT.roofMine, 0, WALLTOP + RISE / 2 + .06, s * (D / 4 + .06), s * slope, .14);
      addMesh(g, new T.BoxGeometry(W + .82, .1, .07), MT.trim, 0, WALLTOP - .1, s * (D / 2 + .46));
    });
    addMesh(g, new T.BoxGeometry(W + .84, .11, .2), MT.roofMineDark, 0, WALLTOP + RISE + .12, 0);
    addChimney(g, .95, WALLTOP + RISE - .55, -.62, .38);
    // 门 + 门廊台阶
    addDoor(g, { x: -1.0, y: FY, z: D / 2 + .03, w: .64, h: 1.26, doorMat: MT.door, trimMat: MT.trim });
    addMesh(g, new T.BoxGeometry(W + .3, .1, .62), MT.deck, 0, .13, D / 2 + .46);
    addMesh(g, new T.BoxGeometry(.9, .07, .34), MT.stoneDark, -1.0, .05, D / 2 + .92);
    // 窗（带窗格、百叶、窗下花箱）
    addWindow(g, { x: .85, y: 1.0, z: D / 2 + .03, w: 1.1, h: .95, frameMat: MT.trim, glassMat: MT.glass, box: true });
    addWindow(g, { x: 0, y: 1.05, z: -D / 2 - .03, rotY: Math.PI, w: 1.1, h: .9, frameMat: MT.trim, glassMat: MT.glass });
    addWindow(g, { x: W / 2 + .03, y: 1.0, z: -.3, rotY: Math.PI / 2, w: 1.1, h: .9, frameMat: MT.trim, glassMat: MT.glass });
    addWindow(g, { x: -W / 2 - .03, y: 1.0, z: -.05, rotY: -Math.PI / 2, w: 1.1, h: .9, frameMat: MT.trim, glassMat: MT.glass });
    return g;
  }
  // 门前小院：木栅栏、信箱、自行车、花坛、晾衣绳、小菜圃
  function buildYard() {
    var g = new T.Group(); scene.add(g);
    var cx = -9.6, cz = 7.6;
    // 白木栅栏
    function picketFence(x1, z1, x2, z2, gap) {
      var dx = x2 - x1, dz = z2 - z1, len = Math.hypot(dx, dz);
      var n = Math.max(2, Math.round(len / .26));
      var ang = Math.atan2(dx, dz);
      var posts = [], rails = [];
      for (var i = 0; i <= n; i++) {
        var t = i / n, px = lerp(x1, x2, t), pz = lerp(z1, z2, t);
        if (gap && Math.abs(px - gap[0]) < gap[1] && Math.abs(pz - gap[2]) < gap[3]) continue;
        posts.push(xform(new T.BoxGeometry(.07, .62, .07), px, .31, pz, 0, ang, 0));
        if (i < n) {
          var t2 = (i + 1) / n, qx = lerp(x1, x2, t2), qz = lerp(z1, z2, t2);
          var mx = (px + qx) / 2, mz = (pz + qz) / 2, l = Math.hypot(qx - px, qz - pz);
          rails.push(xform(new T.BoxGeometry(.04, .08, l), mx, .42, mz, 0, ang, 0));
          rails.push(xform(new T.BoxGeometry(.04, .08, l), mx, .16, mz, 0, ang, 0));
        }
      }
      g.add(mergeMesh(posts, MT.fenceWhite));
      g.add(mergeMesh(rails, MT.fenceWhite));
    }
    picketFence(cx - 3.1, cz + 4.0, cx + 3.1, cz + 4.0);
    picketFence(cx - 3.1, cz + 4.0, cx - 3.1, cz + 1.7);
    picketFence(cx + 3.1, cz + 4.0, cx + 3.1, cz + 1.7, [cx + 3.1, .7, cz + 3.5, .7]);
    // 信箱
    var mb = new T.Group(); mb.position.set(cx + 3.6, 0, cz + 3.5); g.add(mb);
    addMesh(mb, new T.BoxGeometry(.1, 1.0, .1), MT.wood, 0, .5, 0);
    addMesh(mb, new T.BoxGeometry(.44, .32, .56), MT.mailbox, 0, 1.12, 0);
    addMesh(mb, new T.CylinderGeometry(.22, .22, .56, 10, 1, false, 0, Math.PI), MT.mailbox, 0, 1.28, 0)
      .rotation.set(0, -Math.PI / 2, Math.PI / 2);
    addMesh(mb, new T.BoxGeometry(.05, .22, .05), MT.mailbox, .26, 1.34, 0);
    contactShadow(g, mb.position.x, mb.position.z, .5);
    // 自行车
    var bike = new T.Group(); bike.position.set(cx - 2.2, 0, cz + 3.4); bike.rotation.y = .5; g.add(bike);
    var wheelG = new T.TorusGeometry(.33, .022, 6, 22);
    [-.46, .46].forEach(function (x) {
      addMesh(bike, wheelG, MT.metal, x, .35, 0);
      var spokes = [];
      for (var s = 0; s < 6; s++) spokes.push(xform(new T.BoxGeometry(.012, .62, .012), x, .35, 0, 0, 0, s / 6 * Math.PI));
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
    contactShadow(g, bike.position.x, bike.position.z, .8);
    // 门口花坛
    var bed = new T.Group(); bed.position.set(cx + 1.9, 0, cz + 2.6); g.add(bed);
    addMesh(bed, new T.BoxGeometry(1.3, .22, .8), MT.stone, 0, .11, 0);
    addMesh(bed, new T.BoxGeometry(1.1, .06, .62), MT.soil, 0, .2, 0);
    var blooms = [];
    for (var f = 0; f < 24; f++) blooms.push(xform(new T.SphereGeometry(.06, 6, 5), rr(-.45, .45), .3, rr(-.2, .2), 0, 0, 0, 1, .8, 1));
    bed.add(mergeMesh(blooms, MT.flower));
    contactShadow(g, bed.position.x, bed.position.z, .9);
    // 小菜圃
    var veg = new T.Group(); veg.position.set(cx - 2.4, 0, cz + 2.3); g.add(veg);
    addMesh(veg, new T.BoxGeometry(1.5, .12, 1.0), MT.soil, 0, .06, 0);
    var rows = [];
    for (var i = 0; i < 4; i++) {
      for (var j = 0; j < 3; j++) {
        rows.push(xform(new T.SphereGeometry(.1, 6, 5), -.5 + i * .34, .18, -.3 + j * .3, 0, 0, 0, 1, .7, 1));
      }
    }
    veg.add(mergeMesh(rows, MT.veg));
    // 晾衣绳
    var line = new T.Group(); line.position.set(cx - 3.0, 0, cz + 1.9); g.add(line);
    addMesh(line, new T.CylinderGeometry(.04, .05, 1.5, 8), MT.wood, 0, .75, 0);
    var cloth = [];
    cloth.push(xform(new T.BoxGeometry(.04, .04, 1.6), 0, 1.42, .8, Math.PI / 2, 0, 0));
    g.add(mergeMesh(cloth, MT.wood));
    var laundry = [];
    laundry.push(xform(new T.PlaneGeometry(.3, .4), .0, 1.2, .4, 0, .2, 0));
    laundry.push(xform(new T.PlaneGeometry(.26, .34), .0, 1.22, .95, 0, -.3, 0));
    line.add(mergeMesh(laundry, MT.laundry, { cast: false }));
    // 狗屋
    var dog = new T.Group(); dog.position.set(cx + 2.6, 0, cz + 3.4); g.add(dog);
    addMesh(dog, new T.BoxGeometry(.7, .5, .6), MT.wood, 0, .25, 0);
    var dg = addMesh(dog, new T.ConeGeometry(.55, .35, 4), MT.roofBrown, 0, .66, 0);
    dg.rotation.y = Math.PI / 4;
    addMesh(dog, new T.CircleGeometry(.16, 12), MT.doorDark, 0, .18, .31);
    contactShadow(g, dog.position.x, dog.position.z, .6);
    return g;
  }

  /* ==================== 场景：红色谷仓 + 麦田 ==================== */
  function buildBarn() {
    var g = new T.Group(); g.position.set(10.8, 0, 4.8); g.rotation.y = -.26; scene.add(g);
    var W = 5.4, D = 4.2, H = 3.4;
    contactShadow(scene, g.position.x, g.position.z, 4.2, { opacity: .5 });
    addMesh(g, new T.BoxGeometry(W + .3, .2, D + .3), MT.stone, 0, .1, 0);
    addMesh(g, new T.BoxGeometry(W, H, D), MT.barn, 0, H / 2 + .2, 0);
    // 白色饰边（墙角）
    var corner = [];
    [[-1, -1], [-1, 1], [1, -1], [1, 1]].forEach(function (s) {
      corner.push(xform(new T.BoxGeometry(.18, H, .18), s[0] * (W / 2 - .04), H / 2 + .2, s[1] * (D / 2 - .04)));
    });
    g.add(mergeMesh(corner, MT.trim));
    // 双开门
    addMesh(g, new T.BoxGeometry(2.5, 2.2, .1), MT.barnTrim, 0, 1.3, D / 2 + .04);
    addMesh(g, new T.BoxGeometry(.07, 2.2, .12), MT.barnTrim, 0, 1.3, D / 2 + .08);
    [-1, 1].forEach(function (s) { addMesh(g, new T.BoxGeometry(2.5, .07, .12), MT.barnTrim, 0, 1.3 + s * .55, D / 2 + .08); });
    addMesh(g, new T.BoxGeometry(.8, .7, .08), MT.barnTrim, 0, 2.85, D / 2 + .04);
    addWindow(g, { x: -1.85, y: 2.15, z: D / 2 + .04, w: .66, h: .58, frameMat: MT.barnTrim, glassMat: MT.glass });
    addWindow(g, { x: 1.85, y: 2.15, z: D / 2 + .04, w: .66, h: .58, frameMat: MT.barnTrim, glassMat: MT.glass });
    // 屋顶（双折）
    var EAVE = 3.6, RISE1 = 1.15, RISE2 = .62;
    var slope1 = Math.atan2(RISE1, D / 4), len1 = Math.hypot(RISE1, D / 4) + .34;
    var slope2 = Math.atan2(RISE2, D / 4), len2 = Math.hypot(RISE2, D / 4) + .28;
    [1, -1].forEach(function (s) {
      roofSlab(g, W + .34, len1, MT.barnRoof, 0, EAVE + RISE1 / 2, s * (D / 4 + D / 8), s * slope1, .16);
      roofSlab(g, W + .34, len2, MT.barnRoof, 0, EAVE + RISE1 + RISE2 / 2, s * (D / 8), s * slope2, .16);
      addMesh(g, new T.BoxGeometry(W + .38, .12, .16), MT.barnTrim, 0, EAVE + RISE1 + .02, s * (D / 4 + .04));
    });
    addMesh(g, new T.BoxGeometry(W + .38, .12, .28), MT.barnRoof, 0, EAVE + RISE1 + RISE2 + .1, 0);
    addChimney(g, -1.7, 4.4, -.8, .4);
    // 筒仓
    var silo = new T.Group(); silo.position.set(3.2, 0, -1.6); g.add(silo);
    addMesh(silo, new T.CylinderGeometry(.82, .82, 4.6, 20), MT.silo, 0, 2.3, 0);
    addMesh(silo, new T.SphereGeometry(.85, 20, 10, 0, 6.28, 0, Math.PI / 2), MT.siloRoof, 0, 4.6, 0);
    addMesh(silo, new T.CylinderGeometry(.88, .88, .18, 20), MT.barnTrim, 0, .09, 0);
    contactShadow(scene, g.position.x + 3.2, g.position.z - 1.6, 1.6);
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
      var p = new T.PlaneGeometry(.62, h); p.translate(0, h / 2, 0);
      xform(p, x, .05, z, 0, a, 0); geos.push(p);
      var p2 = new T.PlaneGeometry(.62, h); p2.translate(0, h / 2, 0);
      xform(p2, x, .05, z, 0, a + Math.PI / 2, 0); geos.push(p2);
    }
    g.add(mergeMesh(geos, mat, { cast: true, receive: false }));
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
    contactShadow(scene, 0, 0, 2.1, { opacity: .35 });
    // 流水（水滴循环）
    for (var i = 0; i < 14; i++) {
      var dm = new T.MeshBasicMaterial({ color: 0xe8f4fa, transparent: true, opacity: .75, depthWrite: false });
      var d = addMesh(f, new T.SphereGeometry(.035, 6, 5), dm, 0, 0, 0, { cast: false });
      drops.push({ mesh: d, mat: dm, phase: i / 14, ang: rr(0, 6.28), rad: rr(.1, .85) });
    }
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
      contactShadow(scene, x, z, 1, { opacity: .4 });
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
      contactShadow(scene, x, z, .55, { opacity: .45 });
      return p;
    }
    lampPost(-3.7, -3.2); lampPost(3.7, -3.2); lampPost(-3.7, 3.3); lampPost(3.7, 3.3);
    // 串灯杆 + 串灯
    function pole(x, z) {
      var p = new T.Group(); p.position.set(x, 0, z); g.add(p);
      addMesh(p, new T.CylinderGeometry(.09, .12, .3, 10), MT.stoneDark, 0, .15, 0);
      addMesh(p, new T.CylinderGeometry(.06, .06, 4.0, 8), MT.wood, 0, 2.2, 0);
      addMesh(p, new T.SphereGeometry(.09, 10, 8), MT.brass, 0, 4.2, 0);
      contactShadow(scene, x, z, .5, { opacity: .45 });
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
    g.add(mergeMesh(bulbs, MT.bulb, { cast: false }));
    // 花坛
    function flowerBed(x, z, r) {
      var b = new T.Group(); b.position.set(x, 0, z); g.add(b);
      var stones = [], n = 20;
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
        ((j % 3 === 0) ? fl2 : fl).push(xform(new T.SphereGeometry(s, 6, 5), px, rr(.3, .4), pz, 0, 0, 0, 1, .85, 1));
      }
      b.add(mergeMesh(leaves, MT.leaf));
      b.add(mergeMesh(fl, MT.flower));
      b.add(mergeMesh(fl2, MT.flower2));
      contactShadow(scene, x, z, r * 1.3, { opacity: .4 });
    }
    flowerBed(-2.4, -2.9, .85); flowerBed(2.4, -2.9, .85);
    return g;
  }

  /* ==================== 场景：小镇房子 ==================== */
  function buildHouses() {
    var g = new T.Group(); scene.add(g);
    function house(o) {
      var h = new T.Group(); h.position.set(o.x, 0, o.z); h.rotation.y = o.rot || 0; g.add(h);
      var W = o.w, D = o.d, H = o.h;
      contactShadow(scene, o.x, o.z, Math.max(W, D) * .78, { opacity: .55 });
      // 石头地基
      addMesh(h, new T.BoxGeometry(W + .22, .3, D + .22), MT.stone, 0, .15, 0);
      addMesh(h, new T.BoxGeometry(W, H, D), o.wall, 0, H / 2 + .3, 0);
      // 墙角的白色饰边
      var trim = [];
      [[-1, -1], [-1, 1], [1, -1], [1, 1]].forEach(function (s) {
        trim.push(xform(new T.BoxGeometry(.15, H, .15), s[0] * (W / 2 - .03), H / 2 + .3, s[1] * (D / 2 - .03)));
      });
      h.add(mergeMesh(trim, MT.trim));
      // 屋顶（有厚度和出檐）
      var RISE = o.rise;
      var slope = Math.atan2(RISE, D / 2 + .2), len = Math.hypot(RISE, D / 2 + .2) + .42;
      [1, -1].forEach(function (s) {
        roofSlab(h, W + .58, len, o.roof, 0, H + .3 + RISE / 2 + .05, s * (D / 4 + .1), s * slope, .18);
        addMesh(h, new T.BoxGeometry(W + .62, .13, .09), MT.trim, 0, H + .2, s * (D / 2 + .44));
      });
      addMesh(h, new T.BoxGeometry(W + .62, .14, .26), o.roof, 0, H + .3 + RISE + .08, 0);
      gable(h, D + .14, RISE, o.wall, W / 2 - .04, H + .3, 0, Math.PI / 2);
      gable(h, D + .14, RISE, o.wall, -W / 2 + .04, H + .3, 0, Math.PI / 2);
      // 老虎窗
      if (o.dormer) {
        addDormer(h, { x: o.dormerX || 0, y: H + .3 + RISE * .45, z: D / 4 + .05, w: .95, h: .85, d: .8, wallMat: o.wall, roofMat: o.roof });
      }
      // 烟囱
      addChimney(h, W / 2 - .6, H + .3 + RISE * .5, -.5, .42);
      // 门 + 门口的灯
      addDoor(h, { x: 0, y: .3, z: D / 2 + .03, w: .88, h: 2.0, doorMat: o.door, trimMat: MT.trim });
      // 门廊
      if (o.porch !== false) addPorch(h, { x: 0, z: D / 2, w: o.porchW || 2.6, d: 1.25, h: 2.2 });
      // 窗（窗框 + 窗格 + 百叶 + 窗下花箱）
      var rows = o.rows || [1.6];
      rows.forEach(function (y) {
        var n = Math.max(2, Math.round(W / 1.8));
        for (var i = 0; i < n; i++) {
          var x = (i - (n - 1) / 2) * (W / n) * .9;
          if (Math.abs(x) < .85 && y < 2.4) continue;
          addWindow(h, {
            x: x, y: y, z: D / 2 + .04, w: .8, h: 1.02, frameMat: MT.trim, glassMat: MT.glass,
            shutters: o.shutters, shutterMat: o.shutter, box: o.windowBox
          });
        }
      });
      // 侧窗
      addWindow(h, { x: W / 2 + .04, y: 1.6, z: 0, rotY: Math.PI / 2, w: .82, h: 1.02, frameMat: MT.trim, glassMat: MT.glass, box: o.windowBox });
      return h;
    }
    // A：面包店 —— 奶油白墙 + 陶土红屋顶 + 遮阳棚 + 面包招牌
    var bakery = house({
      x: -8.2, z: -11.4, rot: .04, w: 4.8, d: 4.0, h: 3.1, rise: 1.3,
      wall: MT.wallCream, roof: MT.roofClay, door: MT.doorRed, porchW: 3.0, rows: [1.6, 2.95],
      dormer: true, dormerX: -1.3, windowBox: true, shutters: true, shutter: MT.shutter
    });
    // 遮阳棚（红白条纹）
    var aw = new T.Group(); aw.position.set(0, 0, 2.05); bakery.add(aw);
    for (var i = 0; i < 6; i++) {
      var st = addMesh(aw, new T.BoxGeometry(.42, .08, 1.5), i % 2 ? MT.trim : MT.doorRed, -1.05 + i * .42, 2.62, .55);
      st.rotation.x = .32;
    }
    addMesh(aw, new T.BoxGeometry(2.6, .1, .1), MT.wood, 0, 2.3, 1.25);
    // 面包招牌
    var bs = new T.Group(); bs.position.set(1.9, 2.45, 2.1); bakery.add(bs);
    addMesh(bs, new T.BoxGeometry(.06, .06, .5), MT.metal, 0, 0, -.25);
    addMesh(bs, new T.CylinderGeometry(.42, .42, .08, 18), MT.breadSign, 0, -.35, 0);
    addMesh(bs, new T.CylinderGeometry(.3, .3, .1, 16), MT.bread, 0, -.35, .03);
    // B：乳品厂 —— 浅米墙 + 灰绿屋顶 + 奶罐
    var dairy = house({
      x: -.6, z: -12.2, rot: -.03, w: 5.0, d: 4.2, h: 3.5, rise: 1.4,
      wall: MT.wallBeige, roof: MT.roofBrown, door: MT.doorGreen, porchW: 2.8, rows: [1.65, 3.05],
      dormer: true, dormerX: 1.4, windowBox: true, shutters: true, shutter: MT.shutterSage
    });
    // 奶罐
    var milk = new T.Group(); milk.position.set(2.9, 0, 2.6); dairy.add(milk);
    for (var m = 0; m < 3; m++) {
      var mg = new T.Group(); mg.position.set(rr(-.35, .35), 0, rr(-.3, .3)); mg.rotation.y = rr(0, 3); milk.add(mg);
      addMesh(mg, new T.CylinderGeometry(.19, .21, .5, 14), MT.milkCan, 0, .25, 0);
      addMesh(mg, new T.CylinderGeometry(.1, .13, .1, 14), MT.milkCan, 0, .55, 0);
      addMesh(mg, new T.TorusGeometry(.2, .015, 6, 14), MT.metal, 0, .42, 0).rotation.x = Math.PI / 2;
    }
    contactShadow(scene, dairy.position.x + 2.9, dairy.position.z + 2.6, .8, { opacity: .4 });
    // C：两层砖房 —— 红砖墙 + 暖棕屋顶 + 老虎窗
    house({
      x: 6.0, z: -11.4, rot: .05, w: 4.6, d: 3.9, h: 4.3, rise: 1.5,
      wall: MT.wallBrick, roof: MT.roofDeep, door: MT.doorBlue, porchW: 2.4, rows: [1.7, 3.5],
      dormer: true, dormerX: -1.2, windowBox: true, shutters: true, shutter: MT.shutterSage
    });
    // D：小民居（一层半）—— 浅灰蓝墙 + 陶土红屋顶
    house({
      x: 11.6, z: -10.8, rot: -.06, w: 4.0, d: 3.6, h: 2.7, rise: 1.25,
      wall: MT.wallBlue, roof: MT.roofClay, door: MT.doorGreen, porchW: 2.0, rows: [1.55],
      windowBox: true
    });
    // 每栋房子的院子
    buildHouseYard(-8.2, -8.4, 5.0, 'picket');
    buildHouseYard(-.6, -9.0, 5.2, 'hedge');
    buildHouseYard(6.0, -8.4, 4.8, 'picket');
    buildHouseYard(11.6, -8.0, 4.2, 'hedge');
    return g;
  }
  // 房子的院子：栅栏或树篱 + 信箱 + 花坛（+ 晾衣绳 / 菜圃）
  function buildHouseYard(cx, cz, w, kind) {
    var g = new T.Group(); scene.add(g);
    var half = w / 2, depth = 2.4;
    if (kind === 'picket') {
      var posts = [], rails = [];
      var n = Math.round(w / .26);
      for (var i = 0; i <= n; i++) {
        var x = cx - half + i / n * w;
        posts.push(xform(new T.BoxGeometry(.07, .58, .07), x, .29, cz + depth));
        if (i < n) {
          var mx = x + w / n / 2;
          rails.push(xform(new T.BoxGeometry(.04, .08, w / n), mx, .38, cz + depth));
          rails.push(xform(new T.BoxGeometry(.04, .08, w / n), mx, .15, cz + depth));
        }
      }
      g.add(mergeMesh(posts, MT.fenceWhite));
      g.add(mergeMesh(rails, MT.fenceWhite));
    } else {
      var hedge = [];
      for (var h = 0; h < Math.round(w / .5); h++) {
        var hx = cx - half + .25 + h * .5;
        hedge.push(xform(new T.SphereGeometry(.34, 7, 6), hx, .26, cz + depth, 0, 0, 0, 1, .85, .8));
      }
      g.add(mergeMesh(hedge, MT.leaf));
    }
    // 信箱
    var mb = new T.Group(); mb.position.set(cx + half - .3, 0, cz + depth + .9); g.add(mb);
    addMesh(mb, new T.BoxGeometry(.08, .8, .08), MT.wood, 0, .4, 0);
    addMesh(mb, new T.BoxGeometry(.34, .26, .44), MT.mailbox, 0, .92, 0);
    addMesh(mb, new T.CylinderGeometry(.17, .17, .44, 10, 1, false, 0, Math.PI), MT.mailbox, 0, 1.05, 0)
      .rotation.set(0, -Math.PI / 2, Math.PI / 2);
    contactShadow(g, mb.position.x, mb.position.z, .4, { opacity: .4 });
    // 花坛
    var bed = new T.Group(); bed.position.set(cx - half + .8, 0, cz + depth - .5); g.add(bed);
    addMesh(bed, new T.BoxGeometry(1.0, .2, .6), MT.stone, 0, .1, 0);
    addMesh(bed, new T.BoxGeometry(.84, .06, .46), MT.soil, 0, .18, 0);
    var blooms = [];
    for (var f = 0; f < 20; f++) blooms.push(xform(new T.SphereGeometry(.055, 6, 5), rr(-.34, .34), .27, rr(-.16, .16), 0, 0, 0, 1, .8, 1));
    bed.add(mergeMesh(blooms, MT.flower));
    contactShadow(g, bed.position.x, bed.position.z, .7, { opacity: .4 });
  }

  /* ==================== 场景：零碎物件 ==================== */
  function buildProps() {
    var g = new T.Group(); scene.add(g);
    // 干草堆
    var hay = new T.Group(); hay.position.set(8.4, 0, 8.6); g.add(hay);
    addMesh(hay, new T.CylinderGeometry(1.05, 1.25, .9, 14), MT.hay, 0, .45, 0);
    addMesh(hay, new T.ConeGeometry(1.2, 1.5, 14), MT.hay, 0, 1.6, 0);
    contactShadow(scene, hay.position.x, hay.position.z, 1.7, { opacity: .45 });
    // 木桶
    function barrel(x, z, rot) {
      var b = new T.Group(); b.position.set(x, 0, z); b.rotation.y = rot || 0; g.add(b);
      addMesh(b, new T.CylinderGeometry(.3, .27, .6, 14), MT.barrel, 0, .3, 0);
      addMesh(b, new T.TorusGeometry(.31, .022, 6, 16), MT.metal, 0, .12, 0).rotation.x = Math.PI / 2;
      addMesh(b, new T.TorusGeometry(.31, .022, 6, 16), MT.metal, 0, .48, 0).rotation.x = Math.PI / 2;
      contactShadow(scene, x, z, .55, { opacity: .45 });
      return b;
    }
    barrel(-6.4, -6.6, .3); barrel(-5.8, -6.2, 1.1); barrel(8.2, 2.4, .2);
    // 木箱
    function crate(x, z, rot, s) {
      var c = new T.Group(); c.position.set(x, 0, z); c.rotation.y = rot || 0; c.scale.setScalar(s || 1); g.add(c);
      addMesh(c, new T.BoxGeometry(.6, .5, .6), MT.crate, 0, .25, 0);
      addMesh(c, new T.BoxGeometry(.64, .06, .64), MT.woodDark, 0, .5, 0);
      addMesh(c, new T.BoxGeometry(.64, .06, .64), MT.woodDark, 0, .08, 0);
      contactShadow(scene, x, z, .5 * (s || 1), { opacity: .45 });
      return c;
    }
    crate(8.9, 2.9, .4, 1); crate(9.5, 2.4, -.7, .75); crate(-6.9, -6.1, .9, .85);
    // 手推车
    var cart = new T.Group(); cart.position.set(9.9, 0, 9.6); cart.rotation.y = -.6; g.add(cart);
    addMesh(cart, new T.BoxGeometry(.9, .42, .55), MT.wood, 0, .5, 0);
    addMesh(cart, new T.BoxGeometry(.94, .06, .6), MT.woodDark, 0, .72, 0);
    var cw = new T.TorusGeometry(.28, .035, 6, 16);
    [-.36, .36].forEach(function (x) { addMesh(cart, cw, MT.metal, x, .3, .28).rotation.y = Math.PI / 2; });
    addMesh(cart, new T.BoxGeometry(.05, .05, .7), MT.wood, -.28, .62, -.5);
    addMesh(cart, new T.BoxGeometry(.05, .05, .7), MT.wood, .28, .62, -.5);
    contactShadow(scene, cart.position.x, cart.position.z, .9, { opacity: .45 });
    // 水井
    var well = new T.Group(); well.position.set(-6.2, 0, -3.4); g.add(well);
    addMesh(well, new T.CylinderGeometry(.55, .6, .6, 16), MT.stone, 0, .3, 0);
    addMesh(well, new T.TorusGeometry(.56, .05, 6, 18), MT.stoneDark, 0, .6, 0).rotation.x = Math.PI / 2;
    addMesh(well, new T.CylinderGeometry(.045, .045, 1.3, 8), MT.wood, -.45, 1.1, 0);
    addMesh(well, new T.CylinderGeometry(.045, .045, 1.3, 8), MT.wood, .45, 1.1, 0);
    var wroof = addMesh(well, new T.BoxGeometry(1.35, .1, .9), MT.roofBrown, 0, 1.78, 0);
    wroof.rotation.x = .12;
    addMesh(well, new T.CylinderGeometry(.02, .02, .5, 6), MT.metal, 0, 1.5, 0);
    addMesh(well, new T.CylinderGeometry(.13, .11, .16, 10), MT.barrel, 0, 1.14, 0);
    contactShadow(scene, well.position.x, well.position.z, 1.1, { opacity: .45 });
    // 路牌
    var sign = new T.Group(); sign.position.set(2.6, 0, 5.4); g.add(sign);
    addMesh(sign, new T.CylinderGeometry(.07, .09, 1.5, 8), MT.wood, 0, .75, 0);
    var sb = addMesh(sign, new T.BoxGeometry(1.0, .26, .07), MT.signBoard, .42, 1.4, 0);
    sb.rotation.y = .1;
    addMesh(sign, new T.BoxGeometry(.05, .05, .6), MT.wood, .42, 1.4, 0).rotation.x = Math.PI / 2;
    contactShadow(scene, sign.position.x, sign.position.z, .5, { opacity: .45 });
    // 牛奶箱（门口）
    var mb2 = new T.Group(); mb2.position.set(-11.8, 0, 11.2); g.add(mb2);
    addMesh(mb2, new T.BoxGeometry(.5, .42, .42), MT.crate, 0, .21, 0);
    contactShadow(scene, mb2.position.x, mb2.position.z, .45, { opacity: .45 });
    return g;
  }

  /* ==================== 场景：树和灌木 ==================== */
  function buildTrees() {
    var g = new T.Group(); scene.add(g);
    function roundTree(x, z, s, mat, season) {
      var t = new T.Group(); t.position.set(x, 0, z); t.rotation.y = rr(0, 6.28); g.add(t);
      var bark = [], leaves = [];
      var th = rr(1.5, 2.2) * s;
      bark.push(xform(new T.CylinderGeometry(.13 * s, .24 * s, th, 9), 0, th / 2, 0));
      for (var i = 0; i < 11; i++) {
        var a = rr(0, 6.28), rad = rr(.1, .9) * s;
        var hh = (i / 11) * 1.35 * s;
        var r = rr(.44, .8) * s * (1 - hh / (2.7 * s));
        leaves.push(xform(new T.IcosahedronGeometry(r, 1),
          Math.cos(a) * rad, th - .12 * s + hh, Math.sin(a) * rad, 0, 0, 0, 1, .84, 1));
      }
      t.add(mergeMesh(bark, MT.bark));
      t.add(mergeMesh(leaves, mat || MT.leafRound));
      contactShadow(scene, x, z, 1.5 * s, { opacity: .42 });
      var caps = [];
      for (var j = 0; j < 4; j++) {
        caps.push(xform(new T.SphereGeometry(rr(.3, .46) * s, 8, 6), rr(-.5, .5) * s, th + rr(.45, .9) * s, rr(-.5, .5) * s, 0, 0, 0, 1, .38, 1));
      }
      var cm = mergeMesh(caps, MT.snow, { cast: false }); cm.visible = false; snowMeshes.push(cm); t.add(cm);
      return t;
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
      contactShadow(scene, x, z, 1.1 * s, { opacity: .42 });
      var caps = [];
      for (var j = 0; j < 4; j++) {
        var yy = th * .8 + j * .6 * s;
        caps.push(xform(new T.ConeGeometry((1.0 - j * .2) * s * .82, .12, 9), 0, yy + .3 * s, 0));
      }
      var cm = mergeMesh(caps, MT.snow, { cast: false }); cm.visible = false; snowMeshes.push(cm); t.add(cm);
      return t;
    }
    function bush(x, z, s, mat) {
      var b = new T.Group(); b.position.set(x, 0, z); g.add(b);
      var parts = [];
      for (var i = 0; i < 4; i++) {
        var a = rr(0, 6.28), rad = rr(.05, .34);
        parts.push(xform(new T.IcosahedronGeometry(rr(.2, .36) * s, 1), Math.cos(a) * rad, rr(.12, .3) * s, Math.sin(a) * rad, 0, 0, 0, 1, .78, 1));
      }
      b.add(mergeMesh(parts, mat || MT.leafRound));
      contactShadow(scene, x, z, .7 * s, { opacity: .35 });
      var caps = [];
      for (var j = 0; j < 2; j++) caps.push(xform(new T.SphereGeometry(.2 * s, 8, 6), rr(-.2, .2), .38 * s, rr(-.2, .2), 0, 0, 0, 1, .35, 1));
      var cm = mergeMesh(caps, MT.snow, { cast: false }); cm.visible = false; snowMeshes.push(cm); b.add(cm);
    }
    // 密林：西北、东北两片
    [[-15.5, -13.5], [-17.4, -10.4], [-14.6, -8.4], [-17.0, -5.6], [-13.4, -4.0], [-18.2, -2.4], [-16.0, -15.8], [-12.4, -16.6],
     [15.8, -13.2], [17.6, -9.8], [14.8, -8.2], [17.8, -5.8], [14.2, -4.2], [18.2, -1.8], [16.4, -16.2], [13.6, -15.4]].forEach(function (p, i) {
      if (i % 3 === 0) pineTree(p[0], p[1], rr(1.1, 1.7), MT.leafPine);
      else roundTree(p[0], p[1], rr(1.0, 1.5), MT.leafRound);
    });
    // 草地上零星几棵
    [[-14.6, 3.4], [-16.8, 7.6], [6.2, 14.4], [2.6, 15.8], [-5.6, 13.8], [16.4, 8.6], [17.6, 12.8], [-18.0, 10.4]].forEach(function (p) {
      roundTree(p[0], p[1], rr(.9, 1.3), MT.leafRound);
    });
    // 几棵秋天的树
    [[-11.6, -9.6], [8.8, -13.6], [-13.8, 11.2], [13.4, 0.8], [-3.2, -15.4]].forEach(function (p) {
      roundTree(p[0], p[1], rr(1.0, 1.35), MT.leafAutumn);
    });
    // 灌木
    [[-8.2, 4.4], [-5.6, 5.0], [5.2, 4.2], [8.0, 3.2], [-2.8, -6.2], [2.6, -6.4], [-13.6, .6], [13.2, .2],
     [-4.4, 9.6], [6.6, 9.2], [-7.4, -9.4], [1.6, -9.6], [-10.4, -8.0], [4.2, -9.4], [-2.2, 6.4]].forEach(function (p, i) {
      bush(p[0], p[1], rr(.85, 1.15), i % 4 === 0 ? MT.leafAutumn : MT.leafRound);
    });
    return g;
  }

  /* ==================== 场景：围栏里的牛和鸡 ==================== */
  function buildFarm() {
    var g = new T.Group(); scene.add(g);
    // 牧场（在广场西边）
    var px = -13.2, pz = -1.6, pw = 6.4, pd = 5.2;
    var posts = [], rails = [];
    function fence(x1, z1, x2, z2) {
      var len = Math.hypot(x2 - x1, z2 - z1), n = Math.max(2, Math.round(len / 1.1));
      var ang = Math.atan2(x2 - x1, z2 - z1);
      for (var i = 0; i <= n; i++) {
        var t = i / n, px2 = lerp(x1, x2, t), pz2 = lerp(z1, z2, t);
        posts.push(xform(new T.BoxGeometry(.09, 1.0, .09), px2, .5, pz2, 0, ang, 0));
        if (i < n) {
          var mx = lerp(x1, x2, (i + .5) / n), mz = lerp(z1, z2, (i + .5) / n);
          rails.push(xform(new T.BoxGeometry(.06, .08, len / n), mx, .78, mz, 0, ang, 0));
          rails.push(xform(new T.BoxGeometry(.06, .08, len / n), mx, .42, mz, 0, ang, 0));
        }
      }
    }
    fence(px - pw / 2, pz - pd / 2, px + pw / 2, pz - pd / 2);
    fence(px - pw / 2, pz - pd / 2, px - pw / 2, pz + pd / 2);
    fence(px + pw / 2, pz - pd / 2, px + pw / 2, pz + pd / 2);
    fence(px - pw / 2, pz + pd / 2, px - 1.1, pz + pd / 2);
    g.add(mergeMesh(posts, MT.fenceWood));
    g.add(mergeMesh(rails, MT.fenceWood));
    // 牛
    var cow = new T.Group(); cow.position.set(px - .6, 0, pz + .3); cow.rotation.y = .6; cow.scale.setScalar(.82); g.add(cow);
    addMesh(cow, new T.BoxGeometry(1.15, .8, .62), MT.cow, 0, .95, 0);
    addMesh(cow, new T.BoxGeometry(.5, .55, .5), MT.cow, .72, 1.15, 0);
    addMesh(cow, new T.BoxGeometry(.3, .26, .36), MT.cowDark, .95, 1.02, 0);
    [-1, 1].forEach(function (s) {
      addMesh(cow, new T.CylinderGeometry(.09, .1, .62, 8), MT.cow, -.4, .31, s * .2);
      addMesh(cow, new T.CylinderGeometry(.09, .1, .62, 8), MT.cow, .38, .31, s * .2);
      addMesh(cow, new T.ConeGeometry(.07, .16, 6), MT.cowDark, .72, 1.45, s * .16);
    });
    var tail = addMesh(cow, new T.CylinderGeometry(.03, .02, .6, 6), MT.cowDark, -.62, .9, 0);
    tail.rotation.x = .4;
    contactShadow(scene, cow.position.x, cow.position.z, 1.2, { opacity: .4 });
    cows.push({ g: cow, x: cow.position.x, z: cow.position.z, t: 0, dir: .6 });
    // 鸡
    for (var i = 0; i < 4; i++) {
      var h = new T.Group();
      var hx = px + rr(-2, 2), hz = pz + rr(-1.6, 1.6);
      h.position.set(hx, 0, hz); g.add(h);
      addMesh(h, new T.SphereGeometry(.17, 8, 6), MT.hen, 0, .3, 0);
      addMesh(h, new T.SphereGeometry(.1, 8, 6), MT.hen, .15, .44, 0);
      addMesh(h, new T.ConeGeometry(.04, .1, 5), MT.beak, .25, .42, 0).rotation.z = -Math.PI / 2;
      addMesh(h, new T.SphereGeometry(.045, 6, 5), MT.comb, .13, .52, 0);
      addMesh(h, new T.CylinderGeometry(.015, .015, .18, 5), MT.beak, .03, .12, .06);
      addMesh(h, new T.CylinderGeometry(.015, .015, .18, 5), MT.beak, .03, .12, -.06);
      contactShadow(scene, hx, hz, .3, { opacity: .35 });
      hens.push({ g: h, x: hx, z: hz, t: rr(0, 6), dir: rr(0, 6.28), sp: rr(.25, .45) });
    }
    return g;
  }

  /* ==================== 角色：人物、岛民、小猫 ==================== */
  var VILLAGER_PAL = [
    { tee: '#5c7fa8', teeDark: '#43607f', rib: '#52739a', shorts: '#3f4756', shoe: '#5b4a3e', hair: '#4a3428', hairDark: '#33241c', hairShine: '#8f6f52', glasses: '#eeeae2', print: '#dce6f2' },
    { tee: '#b2543c', teeDark: '#8f3f2d', rib: '#a04a35', shorts: '#4a4a44', shoe: '#5e4c3e', hair: '#6b4526', hairDark: '#4a2f19', hairShine: '#a8794f', glasses: '#eeeae2', print: '#f4e2d4' },
    { tee: '#c79a3c', teeDark: '#a37e2b', rib: '#b78d34', shorts: '#4f4a44', shoe: '#6b5a48', hair: '#2f2a26', hairDark: '#201c19', hairShine: '#7a6a5a', glasses: '#eeeae2', print: '#f2e6cc' }
  ];
  function buildPeople() {
    if (window.Chibi) {
      // 我的人物：原样使用，不改造型
      person = Chibi.create({ glasses: true });
      person.root.scale.setScalar(1.9);
      person.root.position.set(-1.9, 0, 2.4);
      person.root.rotation.y = .5;
      scene.add(person.root);
      contactShadow(scene, -1.9, 2.4, 1.1, { opacity: .5 });
      footGlow(scene, -1.9, 2.4, 1.05, 0xffbe78);
      // 岛民：同样的画风（同一套 chibi），衣服换成低饱和色板
      var routes = [
        [[0, 6.6], [0, -6.8], [-8.2, -9.2], [0, -6.8], [8.8, 5.8], [0, 6.6]],
        [[-6.2, 7.8], [0, 6.6], [0, -2], [-2.7, 1.9], [0, 4.4], [-6.2, 7.8]],
        [[8.8, 5.8], [4.2, 4.6], [0, 3.4], [2.7, 1.9], [0, -1], [8.8, 5.8]]
      ];
      for (var i = 0; i < 3; i++) {
        var av = Chibi.create({ glasses: true, palette: VILLAGER_PAL[i] });
        av.root.scale.setScalar(1.75);
        scene.add(av.root);
        var r = routes[i];
        var v = { av: av, route: r, idx: 0, t: 0, sp: .62 + i * .06 };
        v.x = r[0][0]; v.z = r[0][1];
        av.root.position.set(v.x, 0, v.z);
        contactShadow(scene, v.x, v.z, .9, { opacity: .45 });
        villagers.push(v);
      }
    }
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
    blob.rotation.x = -Math.PI / 2; blob.position.y = .02; blob.scale.set(.34, .26, 1); catG.add(blob);
    var texs = {};
    Object.keys(catFrames).forEach(function (k) {
      var t = new T.CanvasTexture(catFrames[k].image);
      t.encoding = T.sRGBEncoding; t.anisotropy = 4;
      texs[k] = t;
    });
    cat = { g: catG, card: card, plane: plane, mat: m, blob: blob, texs: texs, h: .7 };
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
      size: .17, map: mkTex(texSoft(false), 1, 1), transparent: true, opacity: .95,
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
      uniforms: { top: { value: col(0x4e86c8) }, mid: { value: col(0xa3c6e6) }, bot: { value: col(0xe7dcbe) } },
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

  /* ==================== 后期：HDR → 泛光 → 移轴景深 → ACES + sRGB ==================== */
  function buildComposer() {
    var gl = renderer.getContext();
    var canHalf = renderer.capabilities.isWebGL2 ||
      (gl.getExtension('OES_texture_half_float') && gl.getExtension('EXT_color_buffer_half_float'));
    var type = canHalf ? T.HalfFloatType : T.UnsignedByteType;
    var rt = new T.WebGLRenderTarget(2, 2, {
      minFilter: T.LinearFilter, magFilter: T.LinearFilter, format: T.RGBAFormat, type: type
    });
    composer = new T.EffectComposer(renderer, rt);
    composer.addPass(new T.RenderPass(scene, cam));
    bloomPass = new T.UnrealBloomPass(new T.Vector2(256, 256), .2, .38, .9);
    composer.addPass(bloomPass);
    // 移轴景深：上下两端轻微模糊，中间清楚，做出微缩模型的感觉
    dofPass = new T.ShaderPass({
      uniforms: { tDiffuse: { value: null }, focus: { value: .5 }, amount: { value: .55 } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: [
        'uniform sampler2D tDiffuse; uniform float focus; uniform float amount; varying vec2 vUv;',
        'void main(){',
        '  float d = abs(vUv.y - focus);',
        '  float k = smoothstep(0.30, 0.64, d) * amount;',
        '  vec4 c = texture2D(tDiffuse, vUv);',
        '  if (k > 0.002) {',
        '    vec4 sum = vec4(0.0);',
        '    for (int i = -3; i <= 3; i++) {',
        '      float o = float(i) * k * 1.1 / 128.0;',
        '      sum += texture2D(tDiffuse, vUv + vec2(o, 0.0));',
        '    }',
        '    c = mix(c, sum / 7.0, min(k, 1.0));',
        '  }',
        '  gl_FragColor = c;',
        '}'
      ].join('\n')
    });
    composer.addPass(dofPass);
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
        '  c = mix(vec3(l), c, 1.16);',
        '  gl_FragColor = vec4(toSRGB(c), 1.0);',
        '}'
      ].join('\n')
    });
    composer.addPass(outPass);
  }

  /* ==================== 相机 ==================== */
  function updateCam() {
    var sp = Math.sin(phi), cp = Math.cos(phi);
    cam.position.set(tgt.x + Math.sin(theta) * cp * dist, tgt.y + sp * dist, tgt.z + Math.cos(theta) * cp * dist);
    cam.lookAt(tgt);
  }
  function frameScene() {
    var a = VW / VH;
    if (a < .8) { dist = 56; phi = .46; tgt.set(0, 1.6, 1.4); theta = .22; }
    else if (a < 1.2) { dist = 50; phi = .5; tgt.set(0, 1.3, 1.0); theta = .27; }
    else { dist = 46; phi = .52; tgt.set(0, 1.3, -1.2); theta = .3; }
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
        phi = clamp(phi + (e.clientY - prev.y) * .005, .12, 1.25);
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
    if (dofPass) dofPass.enabled = Q.dof;
    scene.traverse(function (o) {
      if (o.isMesh && o.material) {
        var ms = o.material;
        if (ms.length) { for (var i = 0; i < ms.length; i++) ms[i].needsUpdate = true; }
        else ms.needsUpdate = true;
      }
    });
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
    if (instant) { copyC(CUR, TOC); pushC(CUR); }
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

  /* ==================== 尺寸 ==================== */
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
    renderer.toneMapping = T.NoToneMapping;
    renderer.outputEncoding = T.LinearEncoding;
    renderer.setClearColor(0x1b2534, 1);

    scene = new T.Scene();
    fog = new T.Fog(0xd2cbb2, 42, 168);
    scene.fog = fog;

    cam = new T.PerspectiveCamera(30, 1, .5, 400);
    hemi = new T.HemisphereLight(0xffffff, 0x444444, .62);
    scene.add(hemi);
    sun = new T.DirectionalLight(0xffffff, 3);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -26, right: 26, top: 26, bottom: -26, near: 1, far: 140 });
    sun.shadow.bias = -.0006; sun.shadow.normalBias = .035;
    scene.add(sun); scene.add(sun.target);

    // ---- 材质（颜色都从色板来）----
    var bump = mkTex(texBump(), 2, 2, false);
    MT.log = stdMat(null, { map: mkTex(texLog(), 1, 2), rough: .92 });
    MT.logTrim = stdMat(null, { map: mkTex(texLog(), 1, 1), rough: .9 });
    MT.roofMine = stdMat(null, { map: mkTex(texShingle(PAL.roofMine, shade(PAL.roofMine, -.18)), 2, 2), rough: .82 });
    MT.roofMineDark = stdMat(shade(PAL.roofMine, -.22), { rough: .7 });
    MT.roofClay = roofMat(PAL.roofClay);
    MT.roofBrown = roofMat(PAL.roofBrown);
    MT.roofDeep = roofMat(PAL.roofDeep);
    MT.trim = stdMat(PAL.trim, { rough: .78 });
    MT.door = stdMat(0x8b5a3c, { rough: .68 });
    MT.doorRed = stdMat(0xa8564a, { rough: .62 });
    MT.doorGreen = stdMat(0x5d7a63, { rough: .62 });
    MT.doorBlue = stdMat(0x556f8c, { rough: .62 });
    MT.doorDark = stdMat(0x3a322c, { rough: .8 });
    MT.brass = stdMat(0xb08d4e, { rough: .3, metal: .8 });
    MT.stone = stdMat(null, { map: mkTex(texStone(), 2, 2), bump: bump, bumpScale: .02, rough: .94 });
    MT.stoneDark = stdMat(0x8a8377, { rough: .9 });
    MT.rock = stdMat(0x8d8679, { rough: .95 });
    MT.fountainStone = stdMat(null, { map: mkTex(texStone(), 1, 1), rough: .88 });
    MT.deck = stdMat(null, { map: mkTex(texPlank('#b08a5e', '#7d5c3c', 5), 2, 1), rough: .85 });
    MT.wood = stdMat(null, { map: mkTex(texPlank('#a8845a', '#6f5335', 4), 1, 2), rough: .88 });
    MT.woodDark = stdMat(0x6f5335, { rough: .85 });
    MT.crate = stdMat(null, { map: mkTex(texPlank('#c2a377', '#8a6c48', 3), 1, 1), rough: .86 });
    MT.fenceWood = stdMat(null, { map: mkTex(texPlank('#b9a887', '#877a5f', 3), 3, 1), rough: .9 });
    MT.fenceWhite = stdMat(0xe8e2d4, { rough: .8 });
    MT.mailbox = stdMat(0x9c5a48, { rough: .55, metal: .25 });
    MT.metal = stdMat(PAL.metal, { rough: .42, metal: .65 });
    MT.bikeFrame = stdMat(0x5d7f8c, { rough: .35, metal: .55 });
    MT.soil = stdMat(null, { map: mkTex(texSoil(), 3, 3), rough: .95 });
    MT.flower = stdMat(0xd28a95, { rough: .85 });
    MT.flower2 = stdMat(0xd8c9a6, { rough: .85 });
    MT.flowerPetal = [stdMat(0xc9a45e, { rough: .85, emissive: 0x7a5a28, ei: .4 }), stdMat(0xc7a0a6, { rough: .85, emissive: 0x6e4a50, ei: .4 }), stdMat(0xb9ab7f, { rough: .85, emissive: 0x5f5734, ei: .4 })];
    MT.leaf = stdMat(PAL.leaf, { rough: .9 });
    MT.leafRound = stdMat(null, { map: mkTex(texLeaf(PAL.leaf, PAL.leafDark, PAL.leafLight), 2, 2), rough: .93 });
    MT.leafPine = stdMat(null, { map: mkTex(texLeaf(PAL.pine, '#2f4529', '#597348'), 2, 2), rough: .95 });
    MT.leafAutumn = stdMat(null, { map: mkTex(texLeaf(PAL.autumn, PAL.autumnDeep, '#dcb06a'), 2, 2), rough: .93 });
    MT.bark = stdMat(0x6b543d, { rough: .95 });
    MT.brick = stdMat(null, { map: mkTex(texBrick('#a2664f'), 1, 1), rough: .92 });
    MT.barn = stdMat(null, { map: mkTex(texPlank('#9e4a3c', '#6d3129', 12), 3, 2), rough: .85 });
    MT.barnTrim = stdMat(0xe6ded0, { rough: .8 });
    MT.barnRoof = stdMat(PAL.barnRoof, { rough: .78 });
    MT.silo = stdMat(null, { map: mkTex(texPlank('#b8b2a4', '#8d887c', 14), 4, 2), rough: .7, metal: .3 });
    MT.siloRoof = stdMat(0x666b70, { rough: .72, metal: .25 });
    MT.wallCream = stdMat(null, { map: mkTex(texPlank(PAL.wallCream, '#bfb7a6', 10), 3, 2), rough: .82 });
    MT.wallBeige = stdMat(null, { map: mkTex(texPlaster(PAL.wallBeige), 2, 2), bump: bump, bumpScale: .015, rough: .88 });
    MT.wallBlue = stdMat(null, { map: mkTex(texPlaster(PAL.wallBlue), 2, 2), bump: bump, bumpScale: .015, rough: .88 });
    MT.wallBrick = stdMat(null, { map: mkTex(texBrick(PAL.wallBrick), 2, 2), bump: bump, bumpScale: .02, rough: .92 });
    MT.shutter = stdMat(0x5d7361, { rough: .7 });
    MT.shutterSage = stdMat(0x7f9468, { rough: .7 });
    MT.milkCan = stdMat(0xb9bdc0, { rough: .32, metal: .7 });
    MT.bread = stdMat(0xc79a5e, { rough: .9 });
    MT.breadSign = stdMat(0xf0e6d2, { rough: .75 });
    MT.hay = stdMat(null, { map: mkTex(texPlank('#c9ad72', '#a0864f', 14), 2, 2), rough: .95 });
    MT.barrel = stdMat(null, { map: mkTex(texPlank('#9a7448', '#6b4f2e', 8), 1, 1), rough: .82 });
    MT.signBoard = stdMat(0xd9cdb6, { rough: .8 });
    MT.veg = stdMat(0x74914e, { rough: .9 });
    MT.laundry = stdMat(0xe4ddd0, { rough: .95, side: T.DoubleSide });
    MT.cow = stdMat(0xe8e4dc, { rough: .8 });
    MT.cowDark = stdMat(0x4a4640, { rough: .8 });
    MT.hen = stdMat(0xf0ebe0, { rough: .85 });
    MT.beak = stdMat(0xd8a452, { rough: .7 });
    MT.comb = stdMat(0xb5503f, { rough: .7 });
    MT.water = stdMat(PAL.water, { rough: .38, metal: .05, transparent: true, opacity: .92 });
    MT.snow = stdMat(0xf2f6fb, { map: mkTex(texSnow(), 2, 2), rough: .93 });
    MT.glass = lampMat(2.8);
    MT.lampGlass = lampMat(3.4);
    MT.bulb = lampMat(3.6);
    MT.doorLamp = lampMat(3.0);

    // ---- 场景 ----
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
    buildProps();
    buildTrees();
    buildFarm();
    buildPeople();

    buildComposer();
    buildSnowfall(QUAL.high.snow);

    CUR = targetOf(PRESETS.afternoon);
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
          pushC(CUR);
        }
        // 我的小人
        if (person) person.update({ state: 'stand', now: now, dt: dt });
        // 岛民散步
        for (var v = 0; v < villagers.length; v++) {
          var vil = villagers[v], r = vil.route;
          var goal = r[vil.idx % r.length];
          var dx = goal[0] - vil.x, dz = goal[1] - vil.z;
          var d = Math.hypot(dx, dz);
          if (d < .25) { vil.idx++; }
          else {
            vil.x += dx / d * vil.sp * dt; vil.z += dz / d * vil.sp * dt;
            vil.av.root.position.set(vil.x, 0, vil.z);
            vil.av.root.rotation.y = Math.atan2(dx, dz);
            vil.av.update({ state: 'walk', now: now, dt: dt });
          }
        }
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
        // 牛在牧场里慢慢走
        for (var c = 0; c < cows.length; c++) {
          var cw = cows[c]; cw.t += dt * .25;
          cw.g.position.x = cw.x + Math.sin(cw.t) * 1.6;
          cw.g.position.z = cw.z + Math.cos(cw.t * .8) * 1.1;
          cw.g.rotation.y = cw.t;
          cw.g.position.y = Math.abs(Math.sin(cw.t * 2)) * .03;
        }
        // 鸡在牧场里啄食
        for (var hh = 0; hh < hens.length; hh++) {
          var hen = hens[hh]; hen.t += dt * hen.sp;
          var hx = hen.x + Math.sin(hen.t) * .8, hz = hen.z + Math.cos(hen.t * 1.3) * .6;
          hen.g.position.set(hx, 0, hz);
          hen.g.rotation.y = hen.t;
          hen.g.position.y = Math.abs(Math.sin(hen.t * 6)) * .02;
        }
        // 烟囱冒烟
        for (var pf = 0; pf < puffs.length; pf++) {
          var p = puffs[pf];
          p.phase += dt * .28;
          if (p.phase > 1) p.phase -= 1;
          var life = p.phase;
          p.mesh.position.y = life * 2.1;
          p.mesh.position.x = Math.sin(life * 3 + pf) * life * .28 + life * .3;
          p.mesh.position.z = Math.cos(life * 2.2 + pf) * life * .2;
          p.mesh.scale.set(.55 + life * .9, 1.15 + life * 1.1, .55 + life * .9);
          p.mat.opacity = Math.sin(Math.PI * Math.min(1, life * 1.25)) * .26 * (life < .12 ? life / .12 : 1);
        }
        // 喷泉流水
        for (var dp = 0; dp < drops.length; dp++) {
          var dr = drops[dp];
          dr.phase += dt * .55;
          if (dr.phase > 1) dr.phase -= 1;
          var t2 = dr.phase;
          var yy = 1.5 - 4.9 * t2 * t2;
          dr.mesh.position.set(Math.cos(dr.ang) * dr.rad * t2, yy, Math.sin(dr.ang) * dr.rad * t2);
          dr.mesh.visible = yy > .38;
          dr.mat.opacity = .8 * (1 - t2 * .7);
        }
        if (waterMesh) waterMesh.position.y = .36 + Math.sin(now * .0016) * .006;
        // 飘雪
        if (snowPoints && snowPoints.visible) {
          var p2 = snowPos.array;
          for (var i = 0; i < snowFall.length; i++) {
            p2[i * 3 + 1] -= snowFall[i] * dt;
            p2[i * 3] += Math.sin(now * .0009 + i) * dt * .3;
            p2[i * 3 + 2] += Math.cos(now * .0007 + i * 1.7) * dt * .22;
            if (p2[i * 3 + 1] < 0) { p2[i * 3 + 1] = 25; p2[i * 3] = rr(-25, 25); p2[i * 3 + 2] = rr(-25, 25); }
          }
          snowPos.needsUpdate = true;
        }
        // 路灯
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
