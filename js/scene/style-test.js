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
  function sstep(e0, e1, x) { var t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); }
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
    // 屋顶底色：按“午后渲染色落在 #8a6450 附近”倒推的（阳光偏暖，渲染色比底色更红更亮）
    roofClay: 0x827363,      // 陶土红
    roofBrown: 0x6b4f4c,    // 暖棕
    roofDeep: 0x57403c,     // 灰绿棕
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
    t.anisotropy = 8;
    if (srgb !== false) t.encoding = T.sRGBEncoding;
    return t;
  }
  function blotch(g, w, h, colors, n, alpha, rad) {
    var r0 = (rad && rad[0]) || 4, r1 = (rad && rad[1]) || 22;
    for (var i = 0; i < n; i++) {
      g.globalAlpha = rrT(alpha[0], alpha[1]);
      g.fillStyle = colors[Math.floor(rt() * colors.length)];
      var r = rrT(r0, r1);
      g.beginPath();
      g.ellipse(rrT(0, w), rrT(0, h), r, r * rrT(.5, 1.5), rrT(0, 6.28), 0, 6.28);
      g.fill();
    }
    g.globalAlpha = 1;
  }
  // 草地：偏冷的淡绿（别偏黄），深浅成大块 —— 像第一版那样一眼能看出斑驳，不能是一整片纯色
  function texGrass() {
    var S = 512, c = cvs(S, S), g = c.getContext('2d');
    g.fillStyle = '#8fa583'; g.fillRect(0, 0, S, S);
    // 大块的深浅斑驳：一半压深一半提亮，才不会看着是一整块
    blotch(g, S, S, ['#7e9271', '#84987a', '#728868', '#9db087', '#a6b88f'], 130, [.16, .4], [16, 56]);
    // 中号的过渡斑
    blotch(g, S, S, ['#8ba072', '#98ab7d', '#a3b68c'], 170, [.1, .28], [7, 24]);
    // 草纹：比之前明显一点（但别变成黑点）
    g.globalAlpha = .26;
    for (var i = 0; i < 760; i++) {
      g.strokeStyle = rt() > .5 ? '#76895f' : '#a3b381';
      g.lineWidth = 1.5;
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
    g.fillStyle = '#8b8a85'; g.fillRect(0, 0, S, S);      // 石缝
    for (var i = 0; i < 70; i++) {
      var cx = rrT(0, S), cy = rrT(0, S), rad = rrT(9, 17);
      g.fillStyle = shade('#b6b3ac', rrT(-.1, .08));
      g.beginPath();
      var n = 6 + Math.floor(rt() * 3);
      for (var k = 0; k <= n; k++) {
        var a = k / n * 6.28, r = rad * rrT(.8, 1.15);
        var x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r * .85;
        if (k === 0) g.moveTo(x, y); else g.lineTo(x, y);
      }
      g.closePath(); g.fill();
      g.globalAlpha = .3; g.strokeStyle = '#5f594f'; g.lineWidth = 1.6; g.stroke(); g.globalAlpha = 1;
    }
    blotch(g, S, S, ['#b2ab9e', '#7c766c'], 26, [.03, .09]);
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
  // 雪地：大块的软斑（别用小碎花贴图 —— 高重复的小纹理会挤成一条条横条纹）
  function texSnowGround() {
    var S = 512, c = cvs(S, S), g = c.getContext('2d');
    g.fillStyle = '#eef2f8'; g.fillRect(0, 0, S, S);
    blotch(g, S, S, ['#e4ebf5', '#ffffff', '#e9eff8', '#dbe4f1'], 120, [.12, .3], [18, 62]);
    return c;
  }
  // 烟：竖着的一条软羽，三缕细丝扭在一起往上散开（贴在 Sprite 上用）
  function texSmoke() {
    var W = 128, H = 256, c = cvs(W, H), g = c.getContext('2d');
    g.clearRect(0, 0, W, H);
    for (var s = 0; s < 3; s++) {
      var seed = s * 2.1;
      for (var i = 0; i < 26; i++) {
        var t = i / 25;
        var y = H - 6 - t * (H - 16);
        var x = W / 2 + Math.sin(t * 3.6 + seed) * (6 + t * 15) + (s - 1) * (4 + t * 10);
        var r = (8 + t * 13) * (.78 + .22 * Math.sin(i * 1.9 + seed));
        var a = (.46 + t * .22) * (1 - Math.pow(t, 2.4)) * (.66 + .34 * Math.sin(t * 9 + seed));
        if (a <= .01) continue;
        var grd = g.createRadialGradient(x, y, 0, x, y, r);
        grd.addColorStop(0, 'rgba(255,255,255,' + Math.min(1, a).toFixed(3) + ')');
        grd.addColorStop(.45, 'rgba(255,255,255,' + (a * .55).toFixed(3) + ')');
        grd.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = grd; g.beginPath(); g.arc(x, y, r, 0, 6.2832); g.fill();
      }
    }
    return c;
  }
  // 麦田地面：熟透的金黄色，一垄一垄
  function texWheatGround() {
    var S = 256, c = cvs(S, S), g = c.getContext('2d');
    g.fillStyle = '#c8a75c'; g.fillRect(0, 0, S, S);
    for (var i = 0; i < 16; i++) {
      var y = i * S / 16;
      g.fillStyle = i % 2 ? 'rgba(205,172,96,.55)' : 'rgba(176,140,72,.5)';
      g.fillRect(0, y, S, S / 16);
    }
    blotch(g, S, S, ['#d8b870', '#b1914f'], 90, [.1, .28]);
    g.globalAlpha = .22;
    for (var k = 0; k < 420; k++) {
      g.fillStyle = rt() > .5 ? '#e6cd8c' : '#9c7d42';
      g.fillRect(rrT(0, S), rrT(0, S), rrT(1, 2.4), rrT(2, 5));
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

  // 沙滩
  function texSand() {
    var S = 256, c = cvs(S, S), g = c.getContext('2d');
    g.fillStyle = '#d5c6a8'; g.fillRect(0, 0, S, S);
    blotch(g, S, S, ['#ded2b6', '#c9b795', '#e2d8bf'], 120, [.1, .26]);
    g.globalAlpha = .24;
    for (var i = 0; i < 900; i++) {
      g.fillStyle = rt() > .5 ? '#c0ab83' : '#eee3cd';
      g.beginPath(); g.arc(rrT(0, S), rrT(0, S), rrT(.6, 1.8), 0, 6.28); g.fill();
    }
    g.globalAlpha = 1;
    return c;
  }
  // 海面：深浅蓝的波纹（远看只是微微起伏，不能像碎花布）
  function texWater() {
    var S = 256, c = cvs(S, S), g = c.getContext('2d');
    g.fillStyle = '#4d7f96'; g.fillRect(0, 0, S, S);
    blotch(g, S, S, ['#5b8ea4', '#4a7d93', '#6799ac'], 26, [.05, .1]);
    g.globalAlpha = .07; g.strokeStyle = '#bcdde6'; g.lineWidth = 1.1;
    for (var i = 0; i < 110; i++) {
      var y = rrT(0, S), x = rrT(0, S), w = rrT(8, 26);
      g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + w / 2, y - 1.8, x + w, y); g.stroke();
    }
    g.globalAlpha = 1;
    return c;
  }
  // 云雾（待解锁区盖着的白雾）
  function texCloud() {
    var S = 128, c = cvs(S, S), g = c.getContext('2d');
    g.clearRect(0, 0, S, S);
    for (var i = 0; i < 24; i++) {
      var a = rrT(0, 6.28), rad = rrT(0, S * .24);
      var x = S / 2 + Math.cos(a) * rad, y = S / 2 + Math.sin(a) * rad * .8, r = rrT(S * .13, S * .27);
      var gr = g.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, 'rgba(255,255,255,.8)');
      gr.addColorStop(.6, 'rgba(255,255,255,.35)');
      gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr; g.beginPath(); g.arc(x, y, r, 0, 6.28); g.fill();
    }
    return c;
  }
  // 一整片柔纱：边缘化开，没有硬边
  function texVeil() {
    var S = 256, c = cvs(S, S), g = c.getContext('2d');
    g.clearRect(0, 0, S, S);
    var gr = g.createRadialGradient(S / 2, S / 2, S * .12, S / 2, S / 2, S * .5);
    gr.addColorStop(0, 'rgba(255,255,255,.85)');
    gr.addColorStop(.45, 'rgba(255,255,255,.55)');
    gr.addColorStop(.8, 'rgba(255,255,255,.16)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, S, S);
    return c;
  }
  // 文字牌子（画在 canvas 上当贴图用）
  function texSign(lines, bg, fg, w, h) {
    var c = cvs(w, h), g = c.getContext('2d');
    g.fillStyle = bg; g.fillRect(0, 0, w, h);
    g.strokeStyle = fg; g.lineWidth = 7; g.strokeRect(4, 4, w - 8, h - 8);
    g.fillStyle = fg;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    var fs = Math.max(14, Math.floor(h / (lines.length * 1.55 + .9)));
    g.font = 'bold ' + fs + 'px "Microsoft YaHei","PingFang SC","Hiragino Sans GB",sans-serif';
    lines.forEach(function (t, i) {
      g.fillText(t, w / 2, h / 2 + (i - (lines.length - 1) / 2) * fs * 1.3);
    });
    return c;
  }

  /* ==================== 三套光照 ==================== */
  var PRESETS = {
    // 午后：保持原样不动
    afternoon: {
      sun: { color: 0xfff1dc, intensity: 1.8, pos: [19, 24, 13] },
      hemi: { sky: 0xcfe2f2, ground: 0xbfae90, intensity: .42 },
      sky: { top: 0x5b93d4, mid: 0xa9c9e4, bot: 0xbdd3e1 },
      fog: {
        color: 0xc2ced9, near: 70, far: 230,
        // 三层雾：近处清 → 中景一层薄雾 → 远景浓雾把海和天吃掉
        // 每层的 far 是「这一层吃满」的距离，所以三层的 far 要拉开，
        // 不然远处的雾会糊成一坨，看不出层次
        // near/far 是「离岛心多远（以岛半径为单位）」：
        // 第一层薄雾盖住岛的远半边，第二层压在岛缘和近岸的海上，第三层才是远处的海天
        layers: [
          { near: -.35, far: .6, amt: .15, col: 0xdde8ef },
          { near: .55, far: 1.4, amt: .4, col: 0xc2ced9 },
          { near: 1.25, far: 4.6, amt: .8, col: 0xb9cbd8 }
        ]
      },
      exposure: .7, bloom: .12, lamps: .06, snow: false, stars: 0, chibi: 1, smoke: 0xfff2e2, dew: false, mist: .32
    },
    // 清晨：整体偏冷，太阳压得很低（影子拉长），跟午后拉得开
    morning: {
      sun: { color: 0xf4e0ea, intensity: 1.5, pos: [-34, 11, 26] },
      hemi: { sky: 0xc4dcf7, ground: 0xacb0ba, intensity: .56 },
      sky: { top: 0x679ad6, mid: 0xb7d2ea, bot: 0xc9d9ea },
      fog: {
        color: 0xbbd0e6, near: 70, far: 230,
        layers: [
          { near: -.38, far: .56, amt: .19, col: 0xd7e9f8 },
          { near: .52, far: 1.35, amt: .38, col: 0xbbd0e6 },
          { near: 1.2, far: 4.4, amt: .76, col: 0xb0c8de }
        ]
      },
      exposure: .75, bloom: .14, lamps: .02, snow: false, stars: 0, chibi: 1, smoke: 0xe6edf8, dew: true, mist: .3
    },
    // 黄昏：天空是暖粉橙的，但地面看得清、草还是绿的，
    // 阴影用偏紫蓝的补光填，别变成黑棕，整体别发黄
    dusk: {
      sun: { color: 0xffc088, intensity: 1.88, pos: [-31, 8, 11] },
      hemi: { sky: 0x9bb0e6, ground: 0x7a79b6, intensity: .86 },
      sky: { top: 0x2c4079, mid: 0xe07f63, bot: 0xffc98d },
      fog: {
        color: 0xc4836a, near: 52, far: 200,
        layers: [
          { near: -.33, far: .62, amt: .18, col: 0xf9b28c },
          { near: .56, far: 1.42, amt: .42, col: 0xc4836a },
          { near: 1.26, far: 4.6, amt: .82, col: 0xe2946f }
        ]
      },
      exposure: .8, bloom: .3, lamps: 1.3, snow: false, stars: .22, chibi: .9, smoke: 0xffc79a, dew: false, mist: .26
    },
    // 雪夜：深蓝到靛蓝的夜。环境光压得很低，靠月光把雪面拉出体积，
    // 窗灯和路灯用暖黄，远景也看得到一点暖色。
    night: {
      sun: { color: 0xc3d3f0, intensity: .62, pos: [-30, 17, 16] },
      hemi: { sky: 0x4d5e86, ground: 0x262e42, intensity: .52 },
      sky: { top: 0x050916, mid: 0x0e1731, bot: 0x1d2949 },
      fog: {
        color: 0x2a3a5e, near: 45, far: 300,
        layers: [
          { near: -.35, far: .6, amt: .16, col: 0x3d5280 },
          { near: .55, far: 1.4, amt: .38, col: 0x2a3a5e },
          { near: 1.25, far: 4.6, amt: .78, col: 0x33456b }
        ]
      },
      exposure: .92, bloom: .5, lamps: 2.0, snow: true, stars: 1, chibi: .78, smoke: 0x8fa6cc, dew: false, mist: .05
    }
  };
  var QUAL = {
    high: { pr: 2, shadow: 2048, bloom: true, shadows: true, snow: 3400, dof: true },
    mid: { pr: 1.35, shadow: 1024, bloom: true, shadows: true, snow: 1800, dof: true },
    low: { pr: 1, shadow: 512, bloom: false, shadows: false, snow: 400, dof: false }
  };

  /* ==================== 全局状态 ==================== */
  var cv, renderer, scene, cam, composer, bloomPass, dofPass, outPass;
  var sun, hemi, skyMat, starMat, fog;
  var snowPoints = null, snowPos = null, snowFall = null;
  var person = null, cat = null, catFrames = null, catState = { name: 'sit', until: 0 };
  var catHome = { x: -33, z: -19 };      // 小猫在镇子里溜达的窝
  var villagers = [], puffs = [], drops = [], cows = [], hens = [];
  var smokeTex = null;                          // 烟的贴图（共用一张）
  var smokeCol = new T.Color(0xffffff), smokeTarget = new T.Color(0xffffff);
  var lamps = [];        // 自发光材质：夜晚点亮
  var mistMats = [];     // 待解锁区的雾团（要跟着当天的雾色走）
  var MIST_WHITE = new T.Color(1, 1, 1);
  var lampLights = [];   // 路灯的点光源：夜晚点亮
  var snowMeshes = [];   // 积雪（只在雪夜出现）
  var waterMesh = null, seaMesh = null, skyMesh = null, starPoints = null;
  var shadowBatch = [];
  var sunDir = new T.Vector3(0, 1, 0);
  var VW = 1, VH = 1;
  var theta = .3, phi = PHI_DEF, dist = 115;
  // 俯角锁 55°–65°（phi 是仰角，所以 90°-phi 才是俯角）
  // phi 是相机的仰角（不是俯角）：0.12 ≈ 7°，几乎平视着站在街上；
  // 0.62 ≈ 35° 才是俯瞰。镇子机位要能压到很低，所以下限放开了。
  var PHI_MIN = .12, PHI_MAX = .62, PHI_DEF = .55;
  var THETA_MIN = .08, THETA_MAX = .52;                 // 水平只留一点点余量
  // 最远只能拉到「整座岛占满屏宽 80%」，再远就看不见岛了
  // 镜头：竖屏必须用广角。竖着 + 24° 长焦 = 只能看到窄窄一条，
  // 镇子摆不下、地面全是空白。24° 是给「俯瞰整座岛」用的。
  function fovFor() {
    var a = VW / VH;
    return a < .8 ? 50 : (a < 1.2 ? 44 : 38);
  }
  var FOV_DEG = 24;
  function maxDist() {
    var a = VW / VH;
    var tanH = Math.tan(fovFor() * Math.PI / 360) * a;
    return (ISLAND_R * 1.12) / (0.8 * Math.max(.02, tanH));
  }
  var DIST_MIN = 38;      // 最近：看得清人物和作物
  var tgt = new T.Vector3(0, 1.4, 0);
  var curPreset = 'afternoon', curQual = 'high';
  var ready = false;      // init() 全部跑完（最后一步 frameScene 会摆相机，得等它结束）
  var frameNo = 0;        // 画了几帧（截图脚本靠它等新画面）
  var CUR = null, FROMC = null, TOC = null, transT = 1, snowOn = false, lastErr = null;
  // 调试开关：用来做「关掉某一层雾」的对照实验
  var DBG = { fog: [1, 1, 1], bloom: 1, mist: 1 };

  function targetOf(p) {
    return {
      sunColor: col(p.sun.color), sunI: p.sun.intensity, sunPos: new T.Vector3().fromArray(p.sun.pos),
      hemiSky: col(p.hemi.sky), hemiGround: col(p.hemi.ground), hemiI: p.hemi.intensity,
      skyTop: col(p.sky.top), skyMid: col(p.sky.mid), skyBot: col(p.sky.bot),
      fogColor: col(p.fog.color), fogNear: p.fog.near, fogFar: p.fog.far,
      fog3: p.fog.layers.map(function (L) { return { c: col(L.col), n: L.near, f: L.far, a: L.amt }; }),
      exposure: p.exposure, bloom: p.bloom, lamps: p.lamps, chibi: p.chibi, dew: !!p.dew,
      mist: p.mist == null ? .32 : p.mist
    };
  }
  function copyC(target, src) { // target 抄 src
    target.sunColor.copy(src.sunColor); target.sunI = src.sunI; target.sunPos.copy(src.sunPos);
    target.hemiSky.copy(src.hemiSky); target.hemiGround.copy(src.hemiGround); target.hemiI = src.hemiI;
    target.skyTop.copy(src.skyTop); target.skyMid.copy(src.skyMid); target.skyBot.copy(src.skyBot);
    target.fogColor.copy(src.fogColor); target.fogNear = src.fogNear; target.fogFar = src.fogFar;
    for (var fi = 0; fi < 3; fi++) {
      target.fog3[fi].c.copy(src.fog3[fi].c);
      target.fog3[fi].n = src.fog3[fi].n; target.fog3[fi].f = src.fog3[fi].f; target.fog3[fi].a = src.fog3[fi].a;
    }
    target.exposure = src.exposure; target.bloom = src.bloom; target.lamps = src.lamps; target.chibi = src.chibi; target.dew = src.dew;
    target.mist = src.mist;
  }
  function mixC(a, b, c, t) { // a=起点 b=终点 c=结果
    c.sunColor.copy(a.sunColor).lerp(b.sunColor, t); c.sunI = lerp(a.sunI, b.sunI, t); c.sunPos.copy(a.sunPos).lerp(b.sunPos, t);
    c.hemiSky.copy(a.hemiSky).lerp(b.hemiSky, t); c.hemiGround.copy(a.hemiGround).lerp(b.hemiGround, t); c.hemiI = lerp(a.hemiI, b.hemiI, t);
    c.skyTop.copy(a.skyTop).lerp(b.skyTop, t); c.skyMid.copy(a.skyMid).lerp(b.skyMid, t); c.skyBot.copy(a.skyBot).lerp(b.skyBot, t);
    c.fogColor.copy(a.fogColor).lerp(b.fogColor, t); c.fogNear = lerp(a.fogNear, b.fogNear, t); c.fogFar = lerp(a.fogFar, b.fogFar, t);
    for (var fj = 0; fj < 3; fj++) {
      c.fog3[fj].c.copy(a.fog3[fj].c).lerp(b.fog3[fj].c, t);
      c.fog3[fj].n = lerp(a.fog3[fj].n, b.fog3[fj].n, t);
      c.fog3[fj].f = lerp(a.fog3[fj].f, b.fog3[fj].f, t);
      c.fog3[fj].a = lerp(a.fog3[fj].a, b.fog3[fj].a, t);
    }
    c.exposure = lerp(a.exposure, b.exposure, t); c.bloom = lerp(a.bloom, b.bloom, t); c.lamps = lerp(a.lamps, b.lamps, t);
    c.chibi = lerp(a.chibi, b.chibi, t); c.dew = t < .5 ? a.dew : b.dew;
    c.mist = lerp(a.mist, b.mist, t);
  }
  function copyOf(c) {
    return {
      sunColor: c.sunColor.clone(), sunI: c.sunI, sunPos: c.sunPos.clone(),
      hemiSky: c.hemiSky.clone(), hemiGround: c.hemiGround.clone(), hemiI: c.hemiI,
      skyTop: c.skyTop.clone(), skyMid: c.skyMid.clone(), skyBot: c.skyBot.clone(),
      fogColor: c.fogColor.clone(), fogNear: c.fogNear, fogFar: c.fogFar,
      fog3: c.fog3.map(function (L) { return { c: L.c.clone(), n: L.n, f: L.f, a: L.a }; }),
      exposure: c.exposure, bloom: c.bloom, lamps: c.lamps, chibi: c.chibi, dew: c.dew, mist: c.mist
    };
  }
  function pushC(c) {
    sun.color.copy(c.sunColor); sun.intensity = c.sunI; sunDir.copy(c.sunPos).normalize();
    hemi.color.copy(c.hemiSky); hemi.groundColor.copy(c.hemiGround); hemi.intensity = c.hemiI;
    skyMat.uniforms.top.value.copy(c.skyTop);
    skyMat.uniforms.mid.value.copy(c.skyMid);
    skyMat.uniforms.bot.value.copy(c.skyBot);
    fog.color.copy(c.fogColor); fog.near = c.fogNear; fog.far = c.fogFar;
    outPass.uniforms.exposure.value = c.exposure;
    if (bloomPass) bloomPass.strength = c.bloom * DBG.bloom;
    for (var i = 0; i < lamps.length; i++) lamps[i].m.emissiveIntensity = lamps[i].k * c.lamps;
    for (var gi = 0; gi < glows.length; gi++) glows[gi].opacity = glows[gi].userData.baseOpacity * Math.max(0, 1 - c.lamps * .72);
    // 清晨的露水：草地反一点光，像刚浇过
    if (MT.grass) { MT.grass.roughness = c.dew ? .74 : .95; MT.grass.metalness = c.dew ? .04 : 0; }
    // 待解锁区的雾团：跟着当天的雾色走，别永远是一坨脏白
    for (var mi = 0; mi < mistMats.length; mi++) {
      mistMats[mi].color.copy(c.fogColor).lerp(MIST_WHITE, c.mist);
      mistMats[mi].opacity = mistMats[mi].userData.baseOpacity * DBG.mist;
    }
    if (person) Chibi.setBrightness(c.chibi);
    if (cat) cat.mat.color.setScalar(.35 + .65 * c.chibi);
    for (var cli = 0; cli < cloudMats.length; cli++) {
      cloudMats[cli].color.copy(c.fogColor).lerp(MIST_WHITE, c.mist > .2 ? .82 : .6);
    }
    for (var v = 0; v < villagers.length; v++) Chibi.setBrightness(c.chibi);
  }

  /* ==================== 地面高度场 + 三层雾（材质补丁） ==================== */
  // 岛心是平的；外圈缓缓隆起成一片草坡，坡脚再落回海面。
  // 站在地上的东西都得跟着坡走 —— 这里用「材质里的世界空间抬升」一次搞定：
  // 顶点算出自己的世界坐标，再按高度场抬一下 y，房子、树、栅栏、田地、路全都自动贴坡。
  // 用局部坐标不行：房子、门窗、屋顶都有旋转，局部 y 会被带歪。
  //
  // 高度场烘成一张贴图：CPU（摆物件、造网格）和 GPU（材质里抬顶点）读同一份数据，
  // 两边保证一模一样 —— 否则房子会一半陷进地里、一半浮着。
  var ISLAND_R = 150;        // 岛的基础半径
  var HEXTENT = 200;         // 高度图覆盖 [-200, 200]
  var HGRID = 256;           // 高度图分辨率
  var HRANGE = 46;           // 高度范围（米），8 位精度约 0.18 米
  var heightTex = null, heightBytes = null;
  function angDiff(a, b) {
    var d = (a - b) % 6.283185307;
    if (d > 3.14159265) d -= 6.283185307;
    if (d < -3.14159265) d += 6.283185307;
    return d;
  }
  // 海岸线：随角度起伏，有凸出去的半岛，也有凹进来的海湾
  function coastR(a) {
    var r = 1;
    r += .1 * Math.sin(a * 2 + .7);
    r += .07 * Math.sin(a * 3 - 1.2);
    r += .045 * Math.sin(a * 5 + 2.4);
    r += .022 * Math.sin(a * 8 - .4);
    r += .23 * Math.exp(-Math.pow(angDiff(a, 2.15) / .38, 2));    // 凸出去的半岛
    r -= .22 * Math.exp(-Math.pow(angDiff(a, 4.55) / .42, 2));    // 凹进去的海湾
    r -= .17 * Math.exp(-Math.pow(angDiff(a, .5) / .40, 2));      // 另一个海湾
    r -= .13 * Math.exp(-Math.pow(angDiff(a, 3.4) / .34, 2));     // 小水湾
    return ISLAND_R * r;
  }
  // 地形：几座山坡 + 一条通往海的小河谷 + 一个小池塘
  // 山只留在北边远山和岛缘。主岛主体必须近乎平坦（坡度 < 2°），
  // 镇子、广场、农田才摆得平 —— 原来那座西北大坡（h=26）正压在镇子底下，
  // 房子底面跟着坡扭成弧形，就是「被挤歪」的元凶。
  var HILLS = [
    { x: -34, z: -152, r: 58, h: 20 },   // 北边远山（镇子的背景）
    { x: 62, z: -146, r: 52, h: 17 },
    { x: -168, z: -96, r: 50, h: 15 },
    { x: 168, z: -44, r: 46, h: 12 },     // 东侧岛缘
    { x: -132, z: 122, r: 44, h: 10 },   // 西南岛缘
    { x: 2, z: 4, r: 30, h: .8 }         // 岛心几乎平，广场摆得下
  ];
  // 每栋建筑、每块农田底下都要一块「平台」。
  // 平台内部完全水平（一点斜都没有），到边缘用一段陡坎收口 ——
  // 那道坎就是台阶 / 矮挡土墙该出现的位置，不该慢慢塌成一个坡。
  // 原来的 PADS 是圆形 + 平滑过渡，平台核心只有半径的 45%，
  // 十四米一栋的房子大半都骑在过渡带上，底面自然被拧成弧形。
  var PLATFORMS = [
    { key: 'town',  x: -49, z: -40, rx: 29, rz: 22, edge: 3.4 },   // 小镇（整块街区的台地）
    { key: 'plaza', x: 0, z: 0, rx: 22, rz: 22, edge: 3.0, link: 'town' },  // 广场 + 市场（跟小镇同高）
    { key: 'farm',  x: 88, z: -30, rx: 26, rz: 19, edge: 3.0 },    // 农田
    { key: 'past',  x: 92, z: 26, rx: 20, rz: 18, edge: 3.0 },     // 牧场
    { key: 'cabin', x: -38, z: 52, rx: 15, rz: 15, edge: 2.6, link: 'town' },  // 小屋
    { key: 'barn',  x: 24, z: -62, rx: 15, rz: 15, edge: 2.6 },    // 谷仓
    { key: 'fact',  x: 66, z: -92, rx: 22, rz: 20, edge: 3.0 },    // 工厂
    { key: 'mist',  x: -100, z: 34, rx: 19, rz: 19, edge: 2.8 },   // 云雾居民区
    { key: 'orch',  x: -110, z: -14, rx: 17, rz: 17, edge: 2.8 },  // 果园
    { key: 'dock',  x: 16, z: 108, rx: 19, rz: 19, edge: 2.6 }     // 码头
  ];
  // 小池塘：南边一块地上的水塘。
  // 池底是平的，四周是一圈斜坡岸，水面正好压在岸坡上。
  // 岸坡的高度和宽度都是按公式算出来的，不是拿地形碰运气 ——
  // 这样水面那一圈永远是一条干净的等高线，
  // 不会出现「地面高度和水面一样高」贴脸打架的横带/彩噪。
  var POND = { x: -16, z: 76, r: 13, floor: 1.4, waterY: 4.0, bank: .55, lift: .22 };
  // 岸顶半径随角度微微变化：手挖的池子不会是正圆
  function pondRimR(a) {
    return POND.r * (1 + .09 * Math.sin(a * 3 + 1.2) + .06 * Math.sin(a * 5 - .6));
  }
  // 岸坡的坡度（池底到岸顶，每单位半径涨多少）
  function pondSlope(a) {
    var rim = pondRimR(a);
    return (POND.waterY + POND.bank - POND.floor) / (rim - rim * .45);
  }
  // 水面边缘（也就是岸线）离池心多远
  function pondEdgeR(a) {
    var rim = pondRimR(a), fr = rim * .45;
    return fr + (POND.waterY - POND.floor) / pondSlope(a);
  }
  // 水面圆盘画到哪儿：
  // 岛面高度贴图是 8 位的，每格有 0.09 米的量化误差；
  // 如果水面正好压在等高线上，误差就会把草皮顶出水面，成一条横带。
  // 所以水面比岸线往里收一点（收掉的量 = 湿沙高出地面的那点），
  // 让「湿沙」刚好在水边冒出来挡住这条缝。
  function pondWaterR(a) {
    var rim = pondRimR(a), fr = rim * .45;
    return fr + (POND.waterY - POND.lift - POND.floor) / pondSlope(a);
  }
  // 锁和牌子：建在待解锁组自己的坐标里（组整体搬走时会跟着走）
  var LOCK_X = -64, LOCK_Z = 39, SIGN_X = -40, SIGN_Z = 43;
  var LOCK_WX = -100, LOCK_WZ = 34, SIGN_WX = -76, SIGN_WZ = 38;   // 搬完之后的最终位置
  // 小河的走向：从北边的丘陵下来，沿着岛东侧往东南入海
  var RIVER2 = [
    [-44, -98], [-26, -74], [-8, -52], [12, -32], [30, -14],
    [48, 2], [62, 22], [72, 44], [80, 68], [86, 94], [90, 120]
  ];
  function riverDist(x, z) {
    var best = 1e9;
    for (var i = 0; i < RIVER2.length - 1; i++) {
      var ax = RIVER2[i][0], az = RIVER2[i][1], bx = RIVER2[i + 1][0], bz = RIVER2[i + 1][1];
      var dx = bx - ax, dz = bz - az;
      var t = clamp(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz), 0, 1);
      var px = ax + dx * t, pz = az + dz * t;
      var d = Math.hypot(x - px, z - pz);
      if (d < best) best = d;
    }
    return best;
  }
  // 只有山和起伏的原始地形（算分区平地的高度时用它）
  function baseHeight(x, z) {
    var h = 0, i;
    for (i = 0; i < HILLS.length; i++) {
      var H = HILLS[i], dx = x - H.x, dz = z - H.z;
      h += H.h * Math.exp(-(dx * dx + dz * dz) / (2 * H.r * H.r));
    }
    // 主体的起伏压到 2° 以内：原来这两项叠加能到 5°，任何放在上面的东西都会歪
    h += 0.42 * Math.sin(x * .019 + 1.1) * Math.cos(z * .017 - .4);
    h += 0.18 * Math.sin(x * .043 - .7) * Math.sin(z * .037 + 2.2);
    return h;
  }
  // 6 块田的世界坐标（fields 组最后搬到 88,-30，这里直接写世界坐标）
  var FIELD_W = [
    { x: 72, z: -39 }, { x: 88, z: -39 }, { x: 104, z: -39 },
    { x: 72, z: -21 }, { x: 88, z: -21 }, { x: 104, z: -21 }
  ];
  var FIELD_HALF = 6.2;     // 田面半宽（和 buildFields 里的 W/2 一致）
  var FIELD_DIG = .22;      // 草皮在田底下沉多少
  var FIELD_TOP = .12;      // 田面比「四周草地」低多少（相对挖下去后的地面）
  // 草皮往田那一块沉下去，田面才能真的比草地低 —— 不是浮在草上的一块板。
  // 挖出来的坡正好被四周的土埂挡住，从外面看只是一圈微微下凹的地。
  function fieldDig(x, z) {
    var d = 0;
    for (var i = 0; i < FIELD_W.length; i++) {
      var F = FIELD_W[i];
      var qx = Math.abs(x - F.x) - FIELD_HALF, qz = Math.abs(z - F.z) - FIELD_HALF;
      var out = Math.max(qx, qz);
      if (out <= 0) return FIELD_DIG;
      if (out < 3.2) { var v = FIELD_DIG * (1 - sstep(0, 3.2, out)); if (v > d) d = v; }
    }
    return d;
  }
  function terrainJS(x, z) {
    var h = baseHeight(x, z);
    // 小河：从丘陵下来，沿着谷往海里走
    h -= 4.6 * Math.exp(-Math.pow(riverDist(x, z), 2) / (2 * 8.5 * 8.5)) * (x * .009 + .55);
    // 各分区的平地：把那块地压平，房子不会歪
    for (var pd = 0; pd < 0; pd++) { }
    // 小池塘：平底 → 一圈斜坡岸 → 岸顶比水面高一点 → 再接回原地形
    // 池子范围内完全由「池子自己」决定（对称、半径上只有一条高度曲线），
    // 所以水面那一圈是一条干净的等高线，不会出现地面和水面等高的横带
    var pdx = x - POND.x, pdz = z - POND.z;
    var pr = Math.hypot(pdx, pdz);
    if (pr < POND.r * 2.4) {
      var pRim = pondRimR(Math.atan2(pdz, pdx));
      var pfr = pRim * .45;
      var u = clamp((pr - pfr) / (pRim - pfr), 0, 1);
      var bowl = lerp(POND.floor, POND.waterY + POND.bank, u);
      h = lerp(h, bowl, 1 - sstep(pRim, pRim * 1.85, pr));
    }
    // 平台：内部完全水平，边缘一段陡坎收口（台阶 / 矮挡土墙的位置）
    // 第一遍：只要被任何一个平台完全盖住，就直接用那个平台的高度（不再看别的平台的过渡带）
    var inside = null;
    for (var pa = 0; pa < PLATFORMS.length; pa++) {
      var PA = PLATFORMS[pa];
      if (Math.abs(x - PA.x) <= PA.rx && Math.abs(z - PA.z) <= PA.rz) { inside = PA; break; }
    }
    if (inside) {
      h = inside.level;
    } else {
      // 第二遍：平台外侧那一圈过渡带（这里是台阶 / 矮挡土墙该出现的地方）
      for (var pfi = 0; pfi < PLATFORMS.length; pfi++) {
        var PF = PLATFORMS[pfi];
        var qx = Math.abs(x - PF.x) - PF.rx, qz = Math.abs(z - PF.z) - PF.rz;
        var dOut = Math.max(qx, qz);
        if (dOut < PF.edge) {
          var tt = sstep(.18, 1, dOut / PF.edge);
          h = lerp(PF.level, h, tt);
        }
      }
    }
    // 靠海岸：从山脚一路降到岸边，然后是一圈平的沙滩（高度归 0）
    var a = Math.atan2(z, x), rr = Math.hypot(x, z), cr = coastR(a);
    var k = 1 - sstep(cr * .74, cr * .94, rr);
    // 农田那一块草皮往里沉 —— 田面才真的低于草地
    return h * k - fieldDig(x, z);
  }
  // 各分区平地的海拔，在建高度场之前先算好
  function initPads() {
    // 平台高度 = 平台中心的原始地形高度（山已经挪远了，这几个高度彼此很接近）
    var byKey = {};
    for (var i = 0; i < PLATFORMS.length; i++) {
      var P = PLATFORMS[i];
      P.level = baseHeight(P.x, P.z);
      byKey[P.key] = P;
    }
    // 连在一起的地方必须是同一个高度，否则路中间会多出一道坎
    for (var j = 0; j < PLATFORMS.length; j++) {
      var P2 = PLATFORMS[j];
      if (P2.link && byKey[P2.link]) P2.level = byKey[P2.link].level;
    }
  }
  // 地面的真实高度：岛上 = 地形；岸外 = 崖壁 + 水下缓坡
  // 岛有「厚度」就是这么来的：草坡到岸线之后不是直接消失，而是一面土石断崖落进海里
  function groundY(x, z) {
    var rr = Math.hypot(x, z), a = Math.atan2(z, x), cr = coastR(a);
    if (rr <= cr) return terrainJS(x, z);
    var d = rr - cr;
    if (d < 3.2) return -d * 1.05;         // 崖壁：几乎垂直地落进海里
    return -3.4 - (d - 3.2) * .28;        // 水下缓坡
  }
  function buildHeightField() {
    heightBytes = new Uint8Array(HGRID * HGRID * 4);
    for (var j = 0; j < HGRID; j++) {
      var z = -HEXTENT + (j + .5) / HGRID * HEXTENT * 2;
      for (var i = 0; i < HGRID; i++) {
        var x = -HEXTENT + (i + .5) / HGRID * HEXTENT * 2;
        var v = Math.round(clamp(terrainJS(x, z) / HRANGE, 0, 1) * 255);
        var o = (j * HGRID + i) * 4;
        heightBytes[o] = v; heightBytes[o + 1] = v; heightBytes[o + 2] = v; heightBytes[o + 3] = 255;
      }
    }
    heightTex = new T.DataTexture(heightBytes, HGRID, HGRID, T.RGBAFormat);
    heightTex.minFilter = T.LinearFilter;
    heightTex.magFilter = T.LinearFilter;
    heightTex.wrapS = heightTex.wrapT = T.ClampToEdgeWrapping;
    heightTex.needsUpdate = true;
  }
  // 双线性插值读高度（和 GPU 采样同一份数据）
  function heightAt(x, z) {
    if (!heightBytes) return 0;
    var u = (x + HEXTENT) / (HEXTENT * 2) * HGRID - .5;
    var v = (z + HEXTENT) / (HEXTENT * 2) * HGRID - .5;
    var i0 = Math.floor(u), j0 = Math.floor(v);
    var fx = u - i0, fz = v - j0;
    function px(i, j) {
      i = clamp(i, 0, HGRID - 1); j = clamp(j, 0, HGRID - 1);
      return heightBytes[(j * HGRID + i) * 4] / 255 * HRANGE;
    }
    var a = lerp(px(i0, j0), px(i0 + 1, j0), fx);
    var b = lerp(px(i0, j0 + 1), px(i0 + 1, j0 + 1), fx);
    return lerp(a, b, fz);
  }
  // GLSL：查同一张高度图
  var GLSL_GH = [
    'uniform sampler2D wlHeight;',
    'uniform float wlHRange;',
    'float wl_gH(vec2 p){',
    '  vec2 uv = (p + vec2(' + HEXTENT.toFixed(1) + ')) / ' + (HEXTENT * 2).toFixed(1) + ';',
    '  return texture2D(wlHeight, uv).r * wlHRange;',
    '}'
  ].join('\n');
  // 顶点：在世界空间把顶点抬到坡面上
  var GROUND_PROJECT = [
    'vec4 mvPosition = vec4( transformed, 1.0 );',
    '#ifdef USE_INSTANCING',
    '  mvPosition = instanceMatrix * mvPosition;',
    '#endif',
    'vec4 wlWP = modelMatrix * mvPosition;',
    'wlWP.y += wl_gH(wlWP.xz);',
    'mvPosition = viewMatrix * wlWP;',
    'gl_Position = projectionMatrix * mvPosition;'
  ].join('\n');
  // 阴影贴图采样用的世界坐标也要抬一下，否则影子会和物体错开
  var GROUND_WORLDPOS = [
    '#if defined( USE_ENVMAP ) || defined( DISTANCE ) || defined ( USE_SHADOWMAP )',
    '  worldPosition.y += wl_gH(worldPosition.xz);',
    '#endif'
  ].join('\n');
  // 三层雾：近处清 → 中景薄 → 远景浓，每层颜色还不一样，层次就出来了
  var FOG3_FRAG = [
    '#ifdef USE_FOG',
    '  vec3 wlC = gl_FragColor.rgb;',
    '  float wlD = fogDepth;',
    '  wlC = mix(wlC, wlFogC0, smoothstep(wlFogP0.x, wlFogP0.y, wlD) * wlFogP0.z);',
    '  wlC = mix(wlC, wlFogC1, smoothstep(wlFogP1.x, wlFogP1.y, wlD) * wlFogP1.z);',
    '  wlC = mix(wlC, wlFogC2, smoothstep(wlFogP2.x, wlFogP2.y, wlD) * wlFogP2.z);',
    '  gl_FragColor.rgb = wlC;',
    '#endif'
  ].join('\n');
  var fogU = [];       // 需要每帧刷雾参数的材质
  var FOG3 = [];       // 三层雾的当前状态
  for (var _fi = 0; _fi < 3; _fi++) FOG3.push({ c: new T.Vector3(), n: 0, f: 1, a: 0 });
  // 阴影贴图是用深度材质单独渲染的，那边也得跟着坡抬，
  // 否则影子会和物体错开一道缝。
  // 每个源材质配一个深度材质：three.js 每次渲染前会把 depth.side 设成源材质的
  // shadowSide，共享一个实例的话 side 会在不同物体之间跳，着色器里的 FLIP_SIDED 就对不上了。
  var groundDepthMats = [];
  function getGroundDepthMat(material) {
    for (var i = 0; i < groundDepthMats.length; i++) {
      if (groundDepthMats[i].src === material) return groundDepthMats[i].mat;
    }
    var d = new T.MeshDepthMaterial({ depthPacking: T.RGBADepthPacking });
    patchMat(d, { noFog: true });
    groundDepthMats.push({ src: material, mat: d });
    return d;
  }
  function pushFogUniforms() {
    for (var i = 0; i < fogU.length; i++) {
      var u = fogU[i];
      u.wlFogC0.value.copy(FOG3[0].c);
      u.wlFogC1.value.copy(FOG3[1].c);
      u.wlFogC2.value.copy(FOG3[2].c);
      u.wlFogP0.value.set(FOG3[0].n, FOG3[0].f, FOG3[0].a, 0);
      u.wlFogP1.value.set(FOG3[1].n, FOG3[1].f, FOG3[1].a, 0);
      u.wlFogP2.value.set(FOG3[2].n, FOG3[2].f, FOG3[2].a, 0);
    }
  }
  // 给材质挂上补丁。o.noGround = 地面自己不动（草地要自己算光照，用 CPU 改顶点）；
  // o.noFog = 不要三层雾。
  var windU = [], windT = 0;
  function patchMat(mat, o) {
    o = o || {};
    var tag = (o.noGround ? 'G' : 'N') + (o.noFog ? 'F' : 'V');
    // 同一批材质共用一个编译好的 program，所以缓存键要自己区分变体
    mat.customProgramCacheKey = function () { return 'wl-' + tag; };
    mat.userData.wlPatch = tag;
    mat.onBeforeCompile = function (sh) {
      if (!o.noGround && sh.vertexShader.indexOf('#include <project_vertex>') >= 0) {
        sh.vertexShader = sh.vertexShader.replace('#include <project_vertex>', GROUND_PROJECT);
        if (sh.vertexShader.indexOf('#include <worldpos_vertex>') >= 0) {
          sh.vertexShader = sh.vertexShader.replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\n' + GROUND_WORLDPOS);
        }
        sh.vertexShader = GLSL_GH + '\n' + sh.vertexShader;
        sh.uniforms.wlHeight = { value: heightTex };
        sh.uniforms.wlHRange = { value: HRANGE };
      }
      if (o.wind && sh.vertexShader.indexOf('#include <begin_vertex>') >= 0) {
        // 风吹：越往上摆得越多，每根麦子相位还不一样
        sh.vertexShader = 'uniform float uWindT;\n' + sh.vertexShader;
        sh.vertexShader = sh.vertexShader.replace('#include <begin_vertex>',
          '#include <begin_vertex>\n' +
          'float wlW = sin(uWindT * 1.6 + position.x * 0.62 + position.z * 0.44) * 0.055 +\n' +
          '            sin(uWindT * 2.7 + position.x * 0.23 - position.z * 0.19) * 0.03;\n' +
          'transformed.x += wlW * position.y;\n' +
          'transformed.z += wlW * 0.65 * position.y;');
        sh.uniforms.uWindT = { value: 0 };
        windU.push(sh.uniforms);
      }
      if (!o.noFog && sh.fragmentShader.indexOf('#include <fog_fragment>') >= 0) {
        sh.fragmentShader = sh.fragmentShader.replace('#include <fog_fragment>', FOG3_FRAG);
        sh.fragmentShader = 'uniform vec3 wlFogC0;\nuniform vec3 wlFogC1;\nuniform vec3 wlFogC2;\n' +
          'uniform vec4 wlFogP0;\nuniform vec4 wlFogP1;\nuniform vec4 wlFogP2;\n' + sh.fragmentShader;
        sh.uniforms.wlFogC0 = { value: new T.Vector3() };
        sh.uniforms.wlFogC1 = { value: new T.Vector3() };
        sh.uniforms.wlFogC2 = { value: new T.Vector3() };
        sh.uniforms.wlFogP0 = { value: new T.Vector4() };
        sh.uniforms.wlFogP1 = { value: new T.Vector4() };
        sh.uniforms.wlFogP2 = { value: new T.Vector4() };
        if (fogU.indexOf(sh.uniforms) < 0) fogU.push(sh.uniforms);
      }
    };
    return mat;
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
    // 每个材质都挂上补丁：自动贴坡 + 三层雾
    patchMat(m, { noGround: o.noGround, wind: o.wind });
    return m;
  }
  function lampMat(k) {
    var m = stdMat(0x2b3446, { rough: .22, metal: .1, emissive: 0xffb454, ei: 0 });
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
    if (material && material.userData.wlPatch && m.castShadow) m.customDepthMaterial = getGroundDepthMat(material);
    return m;
  }
  function addMesh(parent, geo, material, x, y, z, o) {
    var m = new T.Mesh(geo, material);
    m.position.set(x || 0, y || 0, z || 0);
    m.castShadow = !(o && o.cast === false); m.receiveShadow = !(o && o.receive === false);
    if (material && material.userData.wlPatch && m.castShadow) m.customDepthMaterial = getGroundDepthMat(material);
    parent.add(m); return m;
  }
  // 接触阴影（软软的一圈，让东西落地，不浮着）
  var shadowTex = null;
  function contactShadow(parent, x, z, r, o) {
    o = o || {};
    if (!shadowTex) shadowTex = mkTex(texSoft(true), 1, 1);
    if (o.batch) {   // 远处的影子合并成一张，省掉大量 draw call
      var bg = new T.PlaneGeometry(r * 2, r * 2);
      bg.rotateX(-Math.PI / 2);
      bg.translate(x, .075, z);
      shadowBatch.push(bg);
      return null;
    }
    var m = new T.Mesh(new T.PlaneGeometry(r * 2, r * 2), patchMat(new T.MeshBasicMaterial({
      map: shadowTex, transparent: true, opacity: o.opacity == null ? .55 : o.opacity,
      depthWrite: false, blending: T.MultiplyBlending
    })));
    m.rotation.x = -Math.PI / 2;
    m.position.set(x, o.y == null ? .075 : o.y, z);
    m.raycast = function () {};
    (o.parent || parent).add(m);
    return m;
  }
  // 把攒下来的影子合成一个网格
  function flushShadows() {
    if (!shadowBatch.length) return;
    if (!shadowTex) shadowTex = mkTex(texSoft(true), 1, 1);
    var geo = T.BufferGeometryUtils.mergeBufferGeometries(shadowBatch, false);
    for (var i = 0; i < shadowBatch.length; i++) shadowBatch[i].dispose();
    shadowBatch.length = 0;
    var m = new T.Mesh(geo, patchMat(new T.MeshBasicMaterial({
      map: shadowTex, transparent: true, opacity: .45, depthWrite: false, blending: T.MultiplyBlending
    })));
    m.raycast = function () {};
    m.renderOrder = 1;
    scene.add(m);
  }
  // 脚下的一圈柔光（让人物在大地图上一眼能找到）
  var glows = [];
  function footGlow(parent, x, z, r, color) {
    var tex = mkTex(texRing(), 1, 1);
    tex.wrapS = tex.wrapT = T.ClampToEdgeWrapping;
    var m = new T.Mesh(new T.PlaneGeometry(r * 2, r * 2), patchMat(new T.MeshBasicMaterial({
      map: tex, transparent: true, opacity: .2, depthWrite: false,
      blending: T.AdditiveBlending, color: new T.Color(color || 0xfff1d8)
    })));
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
    // 窗框 + 窗格合成一个网格（省 draw call）
    var frame = [];
    frame.push(xform(new T.BoxGeometry(w + fr * 2, fr, .1), 0, h / 2 + fr / 2, 0));
    frame.push(xform(new T.BoxGeometry(w + fr * 2, fr, .16), 0, -h / 2 - fr / 2, .02));
    frame.push(xform(new T.BoxGeometry(fr, h + fr * 2, .1), -w / 2 - fr / 2, 0, 0));
    frame.push(xform(new T.BoxGeometry(fr, h + fr * 2, .1), w / 2 + fr / 2, 0, 0));
    if (o.mullions !== false) {
      frame.push(xform(new T.BoxGeometry(.042, h, .05), 0, 0, .03));
      if (h > .7) frame.push(xform(new T.BoxGeometry(w, .042, .05), 0, h * .12, .03));
    }
    g.add(mergeMesh(frame, fm, { cast: false }));
    var glass = addMesh(g, new T.PlaneGeometry(w, h), o.glassMat || MT.glass, 0, 0, .012, { cast: false });
    glass.receiveShadow = false;
    addMesh(g, new T.BoxGeometry(w + fr * 3, .05, .18), fm, 0, -h / 2 - fr, .04, { cast: false });
    if (o.shutters) {
      var sh = [];
      [-1, 1].forEach(function (s) {
        sh.push(xform(new T.BoxGeometry(w * .46, h * .96, .05), s * (w / 2 + w * .27), 0, -.03));
      });
      g.add(mergeMesh(sh, o.shutterMat || MT.shutter, { cast: false }));
    }
    if (o.box) { // 窗下花箱
      var b = addMesh(g, new T.BoxGeometry(w * .9, .16, .2), o.boxMat || MT.deck, 0, -h / 2 - .17, .08, { cast: false });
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
    addMesh(g, new T.BoxGeometry(w * .74, h * .28, .03), o.trimMat || MT.trim, 0, h * .26, .06, { cast: false });
    addMesh(g, new T.BoxGeometry(w * .74, h * .28, .03), o.trimMat || MT.trim, 0, h * .72, .06, { cast: false });
    addMesh(g, new T.SphereGeometry(.04, 10, 8), MT.brass, w * .34, h * .48, .09, { cast: false });
    // 门框（合成一个网格）
    var df = [];
    [-1, 1].forEach(function (s) { df.push(xform(new T.BoxGeometry(.1, h + .12, .14), s * (w / 2 + .06), h / 2, .02)); });
    df.push(xform(new T.BoxGeometry(w + .3, .12, .14), 0, h + .08, .02));
    g.add(mergeMesh(df, o.trimMat || MT.trim, { cast: false }));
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
    // 烟是 Sprite，不会跟着材质的贴坡补丁走，得自己算出脚下这块地有多高
    parent.updateWorldMatrix(true, false);
    var wv = new T.Vector3(x, 0, z).applyMatrix4(parent.matrixWorld);
    var gy = heightAt(wv.x, wv.z);
    // 冒的烟：一缕一缕往上飘（Sprite 永远正对镜头，不会看出是贴片）
    if (!smokeTex) smokeTex = mkTex(texSmoke(), 1, 1);
    for (var i = 0; i < 5; i++) {
      var mat = new T.SpriteMaterial({
        map: smokeTex, color: 0xffffff, transparent: true, opacity: 0, depthWrite: false
      });
      var wisp = new T.Sprite(mat);
      wisp.center.set(.5, 0);          // 从烟囱口往上长
      wisp.position.set(0, 1.5 + gy, 0);
      wisp.renderOrder = 4;
      g.add(wisp);
      puffs.push({ sp: wisp, mat: mat, phase: i / 5, off: i / 5, seed: i * 1.37, gy: gy });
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

  /* ==================== 建筑底面测量（倾角 / 缝隙） ====================
     「房子被挤歪」到底歪在哪：不是模型歪了（模型一直是水平的），
     是它脚下的地在斜 —— 底面跟着地形一起被拧成弧形，墙也跟着歪。
     所以这里量两件事：
       1) 底面最大倾角：房子四角底下那片地的最大坡度（度）
       2) 与地面的最大缝隙：四角地形高差 —— 如果房子是刚体的，
          最高的那个角会浮起来、最低的会埋进去，差多少
     ================================================================ */
  var BLDG = [];
  function planeTiltDeg(hs, hw, hd) {
    // 四角高度拟合一个平面，取最大坡度（度）
    var a = (hs[0] + hs[3] - hs[1] - hs[2]) / (4 * Math.max(.01, hw));   // x 方向坡度
    var b = (hs[1] + hs[3] - hs[0] - hs[2]) / (4 * Math.max(.01, hd));   // z 方向坡度
    return Math.atan(Math.hypot(a, b)) * 180 / Math.PI;
  }
  function tiltReport() {
    var rows = [];
    for (var i = 0; i < BLDG.length; i++) {
      var b = BLDG[i];
      var x = b.x, z = b.z, c = Math.cos(b.rot), s = Math.sin(b.rot);
      var hw = b.w / 2, hd = b.d / 2;
      var cs = [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]];
      var hs = [];
      for (var k = 0; k < 4; k++) {
        hs.push(heightAt(x + cs[k][0] * c + cs[k][1] * s, z - cs[k][0] * s + cs[k][1] * c));
      }
      var mx = Math.max.apply(null, hs), mn = Math.min.apply(null, hs);
      var avg = (mx + mn) / 2;
      rows.push({
        name: b.name, x: +x.toFixed(1), z: +z.toFixed(1),
        tilt: +planeTiltDeg(hs, hw, hd).toFixed(2),          // 底面最大倾角（度）
        gap: +Math.max(mx - avg, avg - mn).toFixed(3),      // 与地面的最大缝隙（米）
        drop: +(mx - mn).toFixed(3)                          // 四角地形高差（米）
      });
    }
    var mxT = 0, mxG = 0;
    for (var j = 0; j < rows.length; j++) { mxT = Math.max(mxT, rows[j].tilt); mxG = Math.max(mxG, rows[j].gap); }
    return { rows: rows, maxTilt: +mxT.toFixed(2), maxGap: +mxG.toFixed(3), count: rows.length };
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
  var GRASS_WARM = [1.03, 1.04, .99], GRASS_COOL = [.93, .95, .97];
  // 岛面的顶点色：越靠岸越暖（沙色），内陆偏冷，再叠一点随机斑驳
  function tintIsland(geo) {
    var pos = geo.attributes.position;
    var arr = new Float32Array(pos.count * 3);
    for (var i = 0; i < pos.count; i++) {
      var x = pos.getX(i), z = pos.getZ(i);
      var r = Math.hypot(x, z), a = Math.atan2(z, x);
      var cr = coastR(a);
      var t = sstep(cr * .7, cr * .96, r);
      var n = .5 + .5 * Math.sin(x * .063 + 1.3) * Math.cos(z * .058 - .6);
      var w = lerp(.78, 1.05, t) * lerp(.93, 1.07, n);
      // 坡度：陡的地方露土石，缓的地方才是草 —— 岛才有「崖壁和草坡」的区别
      var e = 3.4;
      var gx = (heightAt(x + e, z) - heightAt(x - e, z)) / (2 * e);
      var gz = (heightAt(x, z + e) - heightAt(x, z - e)) / (2 * e);
      var rock = sstep(.6, 1.2, Math.hypot(gx, gz));
      // 按高度再调一档明暗：山顶提亮一点、谷底压暗一点，山形才立得住
      var hh = heightAt(x, z);
      var hl = sstep(-2, 20, hh);
      w *= lerp(.74, 1.2, hl);
      arr[i * 3] = lerp(w * 1.03, w * .95, rock);
      arr[i * 3 + 1] = lerp(w, w * .75, rock);
      arr[i * 3 + 2] = lerp(w * .96, w * .55, rock);
    }
    geo.setAttribute('color', new T.BufferAttribute(arr, 3));
  }
  // 把一片平网格按高度场撑成坡面（世界 xz -> 高度）
  function shapeToSlope(geo, lift) {
    var pos = geo.attributes.position;
    for (var i = 0; i < pos.count; i++) {
      pos.setY(i, heightAt(pos.getX(i), pos.getZ(i)) + (lift || 0));
    }
    pos.needsUpdate = true;
    geo.computeVertexNormals();
  }
  var BEACH_W = 13;        // 沙滩带宽度
  var CLIFF_H = 13;        // 岛的水下基座（露出水面的那截是「岛的厚度」）
  var SEA_Y = -3.4;        // 海平面
  // 这个点还在岛上吗（留一点余量）
  function insideIsland(x, z, margin) {
    var a = Math.atan2(z, x);
    return Math.hypot(x, z) < coastR(a) - (margin || 0);
  }
  function buildGround() {
    var g = new T.Group(); scene.add(g);
    // ---- 岛面：极坐标网格，轮廓随角度变（有半岛也有海湾）----
    var NA = 192, NR = 44;
    var vtx = [], uv = [], idx = [];
    for (var j = 0; j <= NR; j++) {
      var t = j / NR;
      for (var i = 0; i <= NA; i++) {
        var a = i / NA * Math.PI * 2;
        var cr = coastR(a);
        var r = t * cr;
        var x = Math.cos(a) * r, z = Math.sin(a) * r;
        vtx.push(x, heightAt(x, z), z);
        uv.push(x / 3.7, z / 3.7);
      }
    }
    function vi(j, i) { return j * (NA + 1) + i; }
    for (var jj = 0; jj < NR; jj++) {
      for (var ii = 0; ii < NA; ii++) {
        var a0 = vi(jj, ii), b0 = vi(jj, ii + 1), c0 = vi(jj + 1, ii), d0 = vi(jj + 1, ii + 1);
        idx.push(a0, b0, c0, b0, d0, c0);
      }
    }
    var mainGeo = new T.BufferGeometry();
    mainGeo.setAttribute('position', new T.BufferAttribute(new Float32Array(vtx), 3));
    mainGeo.setAttribute('uv', new T.BufferAttribute(new Float32Array(uv), 2));
    mainGeo.setIndex(idx);
    tintIsland(mainGeo);
    mainGeo.computeVertexNormals();
    var grass = stdMat(null, { map: mkTex(texGrass(), 1, 1), bump: mkTex(texBump(), 1, 1, false), bumpScale: .03, rough: .95, noGround: true });
    grass.map.wrapS = grass.map.wrapT = T.RepeatWrapping;
    grass.bumpMap.wrapS = grass.bumpMap.wrapT = T.RepeatWrapping;
    grass.vertexColors = true;
    MT.grass = grass;
    var main = addMesh(g, mainGeo, grass, 0, 0, 0, { cast: false });
    main.receiveShadow = true;

    // ---- 岛侧壁：土层 + 岩石，一圈竖直的断面，岛才有「厚度」----
    // 每行除了高度，还往外挪一点（dr）：崖壁是微微外倾的，不是笔直一根柱
    var wall = [], wcol = [], wuv = [], widx = [];
    var wallRows = [
      { y: 0, dr: 0, col: [.76, .62, .44] },      // 草土交界
      { y: -1.6, dr: 1.5, col: [.68, .53, .37] },  // 土
      { y: -3.4, dr: 3.3, col: [.58, .53, .48] },  // 石头（正好到水面）
      { y: -4.1, dr: 6.0, col: [.47, .47, .48] },  // 深岩
      { y: -5.3, dr: 10.5, col: [.36, .37, .40] },
      { y: -7.0, dr: 16.0, col: [.27, .29, .33] }
    ];
    for (var wi = 0; wi <= NA; wi++) {
      var wa = wi / NA * Math.PI * 2;
      var wcr = coastR(wa);
      var wx = Math.cos(wa) * wcr, wz = Math.sin(wa) * wcr;
      for (var wr = 0; wr < wallRows.length; wr++) {
        var row = wallRows[wr];
        var rr3 = wcr + row.dr;
        wall.push(Math.cos(wa) * rr3, heightAt(wx, wz) + row.y, Math.sin(wa) * rr3);
        wcol.push(row.col[0], row.col[1], row.col[2]);
        wuv.push(wi / NA * 26, wr * .6);
      }
    }
    for (var wj = 0; wj < wallRows.length - 1; wj++) {
      for (var wii = 0; wii < NA; wii++) {
        var p0 = wii * wallRows.length + wj, p1 = (wii + 1) * wallRows.length + wj;
        var p2 = p0 + 1, p3 = p1 + 1;
        widx.push(p0, p2, p1, p1, p2, p3);
      }
    }
    var wallGeo = new T.BufferGeometry();
    wallGeo.setAttribute('position', new T.BufferAttribute(new Float32Array(wall), 3));
    wallGeo.setAttribute('color', new T.BufferAttribute(new Float32Array(wcol), 3));
    wallGeo.setAttribute('uv', new T.BufferAttribute(new Float32Array(wuv), 2));
    wallGeo.setIndex(widx);
    wallGeo.computeVertexNormals();
    var wallMat = stdMat(null, { map: mkTex(texSoil(), 8, 2), rough: .96, noGround: true, side: T.DoubleSide });
    wallMat.map.wrapS = wallMat.map.wrapT = T.RepeatWrapping;
    wallMat.vertexColors = true;
    var wallMesh = addMesh(g, wallGeo, wallMat, 0, 0, 0, { cast: false });
    wallMesh.receiveShadow = true;

    // ---- 沙滩：沿着真正的水线铺一圈 ----
    // 缓的地方（海湾）自然铺出一片沙滩，陡的地方（岬角）自然收成崖。
    // 沙地的颜色带 alpha：靠草地那头淡出，靠海里那头也淡出，两头都不留硬边。
    var bv = [], bu = [], bcol = [], bi = [];
    var BR = 2;   // 沙滩径向分段（3 行：内侧淡出 → 岸线最实）
    for (var bj = 0; bj <= BR; bj++) {
      for (var bi2 = 0; bi2 <= NA; bi2++) {
        var ba = bi2 / NA * Math.PI * 2;
        var bcr = coastR(ba);
        // 从岸线往岛里找地面升过 +1.4 的地方，但最多只往里找 10 个单位。
        // （以前是往里找 28% 的半径，平地一带会一直找不到，
        //   沙滩网格就被拉成两块长长的三角形糊在草地上）
        var rA = bcr;
        for (var s2 = 1; s2 <= 20; s2++) {
          var rr2 = bcr - s2 * .5;
          var h2 = terrainJS(Math.cos(ba) * rr2, Math.sin(ba) * rr2);
          if (h2 >= 1.4) { rA = rr2; break; }
        }
        var rowR, rowA;
        if (bj === 0) { rowR = rA; rowA = 0; }
        else if (bj === 1) { rowR = lerp(rA, bcr, .55); rowA = .45; }
        else { rowR = bcr; rowA = .95; }
        var bx = Math.cos(ba) * rowR, bz = Math.sin(ba) * rowR;
        bv.push(bx, groundY(bx, bz) + .07, bz);
        bu.push(bi2 / NA * 30, bj * 3);
        bcol.push(1, 1, 1, rowA);
      }
    }
    for (var bjj = 0; bjj < BR; bjj++) {
      for (var biii = 0; biii < NA; biii++) {
        var q0 = biii * (BR + 1) + bjj, q1 = biii * (BR + 1) + bjj + 1;
        var q2 = (biii + 1) * (BR + 1) + bjj, q3 = (biii + 1) * (BR + 1) + bjj + 1;
        bi.push(q0, q2, q1, q1, q2, q3);   // 绕向要朝上，否则会被背面剔除掉
      }
    }
    var beachGeo = new T.BufferGeometry();
    beachGeo.setAttribute('position', new T.BufferAttribute(new Float32Array(bv), 3));
    beachGeo.setAttribute('uv', new T.BufferAttribute(new Float32Array(bu), 2));
    beachGeo.setAttribute('color', new T.BufferAttribute(new Float32Array(bcol), 4));
    beachGeo.setIndex(bi);
    beachGeo.computeVertexNormals();
    var beach = stdMat(null, { map: mkTex(texSand(), 1, 1), rough: .95, noGround: true, transparent: true });
    beach.map.wrapS = beach.map.wrapT = T.RepeatWrapping;
    beach.vertexColors = true;
    var bm = addMesh(g, beachGeo, beach, 0, 0, 0, { cast: false });
    bm.receiveShadow = true;
    bm.renderOrder = 2;   // 沙滩压在水面之上

    // ---- 海：只在岛周围一圈窄窄的海，往外淡出到雾里 ----
    var sv = [], su = [], scol = [], si = [];
    var SW = 34;   // 海带宽
    var SR = 30;
    for (var sj = 0; sj <= SR; sj++) {
      var st = sj / SR;
      for (var si2 = 0; si2 <= NA; si2++) {
        var sa = si2 / NA * Math.PI * 2;
        var scr = coastR(sa);
        var srr = scr + 3.3 + st * SW;
        sv.push(Math.cos(sa) * srr, SEA_Y, Math.sin(sa) * srr);
        su.push(si2 / NA * 20, st * 1.1);
        var al = Math.pow(1 - st, 2);        // 外圈慢慢淡掉（要平滑，不然一圈圈台阶）
        var sh = 1 - st * .16;               // 靠岸深一点，往外浅一点
        scol.push(sh * .93, sh, sh * 1.04, al);   // 四个分量，alpha 才会生效
      }
    }
    for (var sjj = 0; sjj < SR; sjj++) {
      for (var siii = 0; siii < NA; siii++) {
        var r0 = siii * (SR + 1) + sjj, r1 = siii * (SR + 1) + sjj + 1;
        var r2 = (siii + 1) * (SR + 1) + sjj, r3 = (siii + 1) * (SR + 1) + sjj + 1;
        si.push(r0, r2, r1, r1, r2, r3);   // 绕向要朝上
      }
    }
    var seaGeo = new T.BufferGeometry();
    seaGeo.setAttribute('position', new T.BufferAttribute(new Float32Array(sv), 3));
    seaGeo.setAttribute('uv', new T.BufferAttribute(new Float32Array(su), 2));
    seaGeo.setAttribute('color', new T.BufferAttribute(new Float32Array(scol), 4));
    seaGeo.setIndex(si);
    seaGeo.computeVertexNormals();
    // 海面不贴图：贴图在这种又大又斜的角度会被压成一条条放射状的条纹。
    // 改成纯色 + 顶点色渐变，干净，也不会闪。
    var sea = stdMat(0x5d8b9b, { rough: .34, metal: .1, transparent: true, opacity: 1, noGround: true });
    sea.vertexColors = true;
    // 法线直接朝上，别让 computeVertexNormals 在这个大圆环上算出乱七八糟的方向
    var sNrm = new Float32Array(seaGeo.attributes.position.count * 3);
    for (var sni = 0; sni < sNrm.length; sni += 3) { sNrm[sni] = 0; sNrm[sni + 1] = 1; sNrm[sni + 2] = 0; }
    seaGeo.setAttribute('normal', new T.BufferAttribute(sNrm, 3));
    var sm = addMesh(g, seaGeo, sea, 0, 0, 0, { cast: false });
    sm.renderOrder = 1;   // 海先画，沙滩后画
    // ---- 大海：岛往四周看，先看到海，再看到天 ----
    // 以前地面往下看全是天空球的「地平线以下」那一段，颜色是一块平灰，
    // 岛就浮在一片灰里。现在铺一张一直延伸到天边的海，
    // 远海被三层雾吃掉，就成了「海天一线」。
    var OR = 1500, ON = 72, ORING = 10;
    var ov = [], oc = [], oi = [];
    for (var oj = 0; oj <= ORING; oj++) {
      var ot = oj / ORING, orr = Math.pow(ot, 2.4) * OR;
      for (var oi2 = 0; oi2 <= ON; oi2++) {
        var oa = oi2 / ON * Math.PI * 2;
        ov.push(Math.cos(oa) * orr, SEA_Y - .08, Math.sin(oa) * orr);
        var ok2 = clamp(orr / 820, 0, 1);
        oc.push(lerp(.30, .07, ok2), lerp(.52, .17, ok2), lerp(.58, .28, ok2));
      }
    }
    function ovi(j, i) { return j * (ON + 1) + i; }
    for (var oj2 = 0; oj2 < ORING; oj2++) {
      for (var oi3 = 0; oi3 < ON; oi3++) {
        var o0 = ovi(oj2, oi3), o1 = ovi(oj2, oi3 + 1), o2 = ovi(oj2 + 1, oi3), o3 = ovi(oj2 + 1, oi3 + 1);
        oi.push(o0, o1, o2, o1, o3, o2);
      }
    }
    var oceanGeo = new T.BufferGeometry();
    oceanGeo.setAttribute('position', new T.BufferAttribute(new Float32Array(ov), 3));
    oceanGeo.setAttribute('color', new T.BufferAttribute(new Float32Array(oc), 3));
    oceanGeo.setIndex(oi);
    oceanGeo.computeVertexNormals();
    var oceanMat = stdMat(null, { rough: .3, metal: .06, noGround: true });
    oceanMat.vertexColors = true;
    var ocean = addMesh(g, oceanGeo, oceanMat, 0, 0, 0, { cast: false });
    ocean.renderOrder = 0;
    ocean.receiveShadow = false;
    oceanMat.depthWrite = false;
    sea.depthWrite = false;
    sm.receiveShadow = false;   // 海面是平面，接阴影会出现放射条纹
    seaMesh = sm;

    // ---- 浪花：贴着岸边一圈细细的白浪 ----
    // 以前沙滩有一圈透明渐变糊在水面上，远远看着毛茸茸的；
    // 现在沙滩只到岸线为止，水面上的浪花单独一圈，边缘整整齐齐。
    var fw = [], fu = [], fc = [], fi = [];
    var FR = 3;
    for (var fj = 0; fj <= FR; fj++) {
      var ft = fj / FR;
      for (var fk = 0; fk <= NA; fk++) {
        var fa = fk / NA * Math.PI * 2;
        var fcr = coastR(fa);
        // 每一圈的宽窄和位置都带点噪声，浪才不像机器画的圈
        var wob = 1 + .17 * Math.sin(fa * 7 + 1.3) + .1 * Math.sin(fa * 13 - .7);
        var wr3 = lerp(fcr + .4, fcr + 3.6 * wob, ft);
        fw.push(Math.cos(fa) * wr3, SEA_Y + .07, Math.sin(fa) * wr3);
        fu.push(fk / NA * 26, ft);
        var fal = (1 - ft) * .62 * (.55 + .45 * Math.sin(fa * 5 + .8));
        fc.push(1, 1, 1, fal);
      }
    }
    for (var fjj = 0; fjj < FR; fjj++) {
      for (var fii = 0; fii < NA; fii++) {
        var f0 = fii * (FR + 1) + fjj, f1 = f0 + 1;
        var f2 = (fii + 1) * (FR + 1) + fjj, f3 = f2 + 1;
        fi.push(f0, f2, f1, f1, f2, f3);   // 绕向要朝上
      }
    }
    var foamGeo = new T.BufferGeometry();
    foamGeo.setAttribute('position', new T.BufferAttribute(new Float32Array(fw), 3));
    foamGeo.setAttribute('uv', new T.BufferAttribute(new Float32Array(fu), 2));
    foamGeo.setAttribute('color', new T.BufferAttribute(new Float32Array(fc), 4));
    foamGeo.setIndex(fi);
    foamGeo.computeVertexNormals();
    var foam = stdMat(0xeef4fa, { rough: .9, noGround: true, transparent: true });
    foam.vertexColors = true;
    var fm = addMesh(g, foamGeo, foam, 0, 0, 0, { cast: false });
    fm.renderOrder = 3;   // 压在海面之上
    fm.receiveShadow = false;
    // 礁石：几块石头戳在浅水里
    // 礁石：以前是几个灰不溜秋的多面体球，看着像掉在海上的塑料块。
    // 现在压扁、磨圆、加暖色，顶上盖一点苔藓色。
    var reef = [], reefCol = [];
    for (var rf = 0; rf < 13; rf++) {
      var ra2 = rr(0, 6.28), rr2 = coastR(ra2) + rr(3, 17);
      var rgeo = xform(new T.IcosahedronGeometry(rr(1.1, 3.0), 1),
        Math.cos(ra2) * rr2, SEA_Y + rr(.2, 1.1), Math.sin(ra2) * rr2,
        rr(0, 3), rr(0, 3), rr(0, 3), 1, rr(.45, .68), rr(.8, 1.1));
      var n3 = rgeo.attributes.position.count;
      var cs = new Float32Array(n3 * 3);
      for (var rc = 0; rc < n3; rc++) {
        var yy = rgeo.attributes.position.getY(rc);
        var up = clamp((yy - SEA_Y) / 2.2, 0, 1);
        var tone = rr(.86, 1.08);
        cs[rc * 3] = lerp(.62, .40, up) * tone;
        cs[rc * 3 + 1] = lerp(.58, .46, up) * tone;
        cs[rc * 3 + 2] = lerp(.50, .33, up) * tone;
      }
      rgeo.setAttribute('color', new T.BufferAttribute(cs, 3));
      reef.push(rgeo);
    }
    if (reef.length) {
      var reefMat = stdMat(null, { map: mkTex(texStone(), 2, 2), rough: .95, noGround: true });
      reefMat.vertexColors = true;
      var rm = mergeMesh(reef, reefMat, { cast: false });
      rm.position.y = 0;
      g.add(rm);
    }

    // ---- 积雪：跟岛面同形，浮在草地上一点点 ----
    var snowGeo = new T.BufferGeometry();
    var sPos = new Float32Array(vtx);
    for (var svi = 1; svi < sPos.length; svi += 3) sPos[svi] += .62;
    snowGeo.setAttribute('position', new T.BufferAttribute(sPos, 3));
    snowGeo.setAttribute('uv', new T.BufferAttribute(new Float32Array(uv), 2));
    snowGeo.setIndex(idx);
    snowGeo.computeVertexNormals();
    var snowMat = stdMat(0xd2dcec, { map: mkTex(texSnowGround(), 1, 1), rough: .95, noGround: true });
    snowMat.map.wrapS = snowMat.map.wrapT = T.RepeatWrapping;
    var sn = addMesh(g, snowGeo, snowMat, 0, 0, 0, { cast: false });
    sn.visible = false; snowMeshes.push(sn);
    // 草地上的小花丛
    var tuftMat = stdMat(null, { map: mkTex(texTuft(), 1, 1), side: T.DoubleSide, alphaTest: .45, rough: .95, emissive: 0x53683c, ei: .42 });
    tuftMat.map.wrapS = tuftMat.map.wrapT = T.ClampToEdgeWrapping;
    var tufts = [], blooms = [];
    for (var i = 0; i < 1900; i++) {
      var a = rr(0, 6.28), rad = rr(9, coastR(a) - 8);
      var x = Math.cos(a) * rad, z = Math.sin(a) * rad;
      if (Math.hypot(x, z) < 11) continue;            // 让开广场
      var p = new T.PlaneGeometry(.8, .7);
      p.translate(0, .35, 0);
      xform(p, x, 0, z, 0, rr(0, 6.28), 0);
      tufts.push(p);
      var p2 = new T.PlaneGeometry(.8, .7);
      p2.translate(0, .35, 0);
      xform(p2, x, 0, z, 0, rr(0, 6.28) + 1.2, 0);
      tufts.push(p2);
    }
    if (tufts.length) g.add(mergeMesh(tufts, tuftMat, { cast: false, receive: false }));
    // 草坡上的草丛更密一些，坡面才有草的感觉
    for (var si = 0; si < 980; si++) {
      var sa = rr(0, 6.28), srad = rr(60, coastR(sa) - 6);
      var sx = Math.cos(sa) * srad, sz = Math.sin(sa) * srad;
      var sp = new T.PlaneGeometry(.9, .8);
      sp.translate(0, .4, 0);
      xform(sp, sx, 0, sz, 0, rr(0, 6.28), 0);
      tufts.push(sp);
      var sp2 = new T.PlaneGeometry(.9, .8);
      sp2.translate(0, .4, 0);
      xform(sp2, sx, 0, sz, 0, rr(0, 6.28) + 1.2, 0);
      tufts.push(sp2);
    }
    if (tufts.length) g.add(mergeMesh(tufts, tuftMat, { cast: false, receive: false }));
    // 花（小小的点，暖色系；不要用接近白的颜色，否则远看像白噪点）
    var fc = [[0xc9a45e, 0], [0xc7a0a6, 1], [0xb9ab7f, 2]];
    for (var f = 0; f < fc.length; f++) {
      var list = [];
      for (var j = 0; j < 190; j++) {
        var a2 = rr(0, 6.28), rad2 = rr(10, coastR(a2) - 10);
        var x2 = Math.cos(a2) * rad2, z2 = Math.sin(a2) * rad2;
        if (Math.hypot(x2, z2) < 11) continue;
        list.push(xform(new T.SphereGeometry(rr(.055, .085), 5, 4), x2, rr(.08, .15), z2, 0, 0, 0, 1, .7, 1));
      }
      if (list.length) g.add(mergeMesh(list, MT.flowerPetal[f], { cast: false }));
    }
    return g;
  }
  /* ==================== 岛上的路网 ==================== */
  // 小河：从东北角下来，穿过农场地块东边，流入东南的海
  var RIVER_PTS = [[56, -70], [57, -52], [55, -34], [58, -14], [62, 11], [70, 31], [82, 52], [92, 70]];
  function buildPaths() {
    var g = new T.Group(); scene.add(g);
    var stone = stdMat(0xcfc8b8, { map: mkTex(texStone(), 1, 1), bump: mkTex(texBump(), 1, 1, false), bumpScale: .02, rough: .93 });
    function seg(x1, z1, x2, z2, w, parent) {
      parent = parent || g;
      var dx = x2 - x1, dz = z2 - z1, len = Math.hypot(dx, dz);
      var cx = (x1 + x2) / 2, cz = (z1 + z2) / 2, ang = Math.atan2(dx, dz);
      var geo = new T.BoxGeometry(w, .06, len, 1, 1, 8);   // 沿长度切几段，路才跟得住坡
      // 石板按真实尺寸铺（每 9 单位一块），不然会被拉成长条
      var uv = geo.attributes.uv;
      for (var ui = 0; ui < uv.count; ui++) uv.setXY(ui, uv.getX(ui) * (w / 9), uv.getY(ui) * (len / 9));
      uv.needsUpdate = true;
      var b = addMesh(g, geo, stone, cx, .03, cz, { cast: false });
      b.rotation.y = ang; b.receiveShadow = true;
      // 路面积雪（只在雪夜出现）：贴图按真实尺寸铺，别拉成长条
      var rgeo = new T.BoxGeometry(w * .9, .05, len, 1, 1, 8);
      var ruv = rgeo.attributes.uv;
      for (var ri = 0; ri < ruv.count; ri++) ruv.setXY(ri, ruv.getX(ri) * (w / 7), ruv.getY(ri) * (len / 7));
      ruv.needsUpdate = true;
      var rs = addMesh(g, rgeo, MT.snowGround, cx, .08, cz, { cast: false });
      rs.rotation.y = ang; rs.visible = false; snowMeshes.push(rs);
      // 路边的石块（不规则的磨损感）
      var rocks = [], n = Math.min(90, Math.floor(len * .8));
      for (var i = 0; i < n; i++) {
        var t = (i + .5) / n, px = lerp(x1, x2, t), pz = lerp(z1, z2, t);
        var side = (i % 2 ? 1 : -1) * (w / 2 + rr(.02, .34));
        var ox = px + Math.cos(ang) * side, oz = pz - Math.sin(ang) * side;
        rocks.push(xform(new T.SphereGeometry(rr(.08, .2), 6, 4), ox, .04, oz, 0, rr(0, 3), 0, 1, .5, 1));
      }
      if (rocks.length) { var rm = mergeMesh(rocks, MT.rock); rm.receiveShadow = true; g.add(rm); }
    }
    // —— 广场环道：围着中心转一圈，各区都从环道上分出去 ——
    seg(0, -26, 19, -19, 3.2);
    seg(19, -19, 26, 0, 3.2);
    seg(26, 0, 19, 19, 3.2);
    seg(19, 19, 0, 26, 3.2);
    seg(0, 26, -19, 19, 3.2);
    seg(-19, 19, -26, 0, 3.2);
    seg(-26, 0, -19, -19, 3.2);
    seg(-19, -19, 0, -26, 3.2);
    // —— 北：谷仓 → 一排工厂 ——
    seg(0, -26, 4, -46, 3.2);
    seg(4, -46, 16, -54, 3.0);
    seg(16, -54, 24, -62, 3.0);
    seg(24, -62, 46, -76, 3.4);
    seg(46, -76, 66, -92, 3.4);
    seg(24, -62, 48, -68, 3.2);
    seg(48, -68, 82, -84, 3.0);
    // —— 东：农田 + 农场 ——
    seg(26, 0, 56, -4, 3.2);
    seg(56, -4, 88, -30, 3.0);
    seg(26, 8, 58, 14, 3.2);
    seg(58, 14, 92, 26, 3.0);
    // —— 东南：市场 ——
    seg(19, 19, 28, 22, 2.6);
    seg(28, 22, 42, 26, 2.6);
    // —— 南：码头 ——
    seg(0, 26, 8, 76, 3.2);
    seg(8, 76, 16, 126, 3.2);
    seg(8, 74, 2, 67, 2.2);           // 去池塘的小岔路（停在岸边，不进水）
    // —— 西南：小屋（我的家）——
    seg(-19, 19, -30, 38, 2.8);
    seg(-30, 38, -38, 52, 2.8);
    // —— 西：云雾罩着的居民区 + 果园 + 池塘 ——
    seg(-26, 0, -64, 6, 3.0);
    seg(-64, 6, -100, 34, 2.8);
    seg(-64, 6, -110, -14, 2.8);
    seg(-64, 6, -60, -8, 2.4);
    // —— 西北：小镇（镇子搬到广场西边，路短一截）——
    seg(-19, -19, -14, -19, 3.0);
    // —— 小镇内部街道（跟着小镇一起搬走）——
    var gTown = new T.Group(); g.add(gTown);
    seg(-84, -39, -22, -39, 2.4, gTown);
    seg(-84, -25, -22, -25, 2.4, gTown);
    seg(-84, -11, -22, -11, 2.4, gTown);
    seg(-22, -54, -22, -11, 3.2, gTown);
    g.userData.town = gTown;
    // 广场石板
    var plaza = addMesh(g, new T.CircleGeometry(5.4, 64), stdMat(0xf3ead9, { map: mkTex(texStone(), 1.3, 1.3), rough: .92 }), 0, .05, 0, { cast: false });
    plaza.rotation.x = -Math.PI / 2; plaza.receiveShadow = true;
    var ring = addMesh(g, new T.TorusGeometry(5.4, .1, 6, 64), MT.rock, 0, .07, 0, { cast: false });
    ring.rotation.x = -Math.PI / 2;
    var ps = addMesh(g, new T.CircleGeometry(5.44, 48), stdMat(0xffffff, { map: mkTex(texSnowGround(), 2, 2), rough: .95, transparent: true, opacity: .8 }), 0, .085, 0, { cast: false });
    ps.rotation.x = -Math.PI / 2; ps.visible = false; snowMeshes.push(ps);
    return g;
  }

  /* ==================== 场景：小木屋（唯一蓝屋顶，主角） ==================== */
  function buildCabin() {
    var g = new T.Group(); g.position.set(-16, 0, 24); g.rotation.y = 2.4; g.scale.setScalar(1.4); scene.add(g);
    var W = 3.5, D = 3.0, LR = .095, ROWS = 11, STEP = .19, FY = .16;
    var RISE = 1.08;
    addMesh(g, new T.BoxGeometry(W + .5, .2, D + .5), MT.stone, 0, .1, 0);
    contactShadow(g, 0, 0, 6.6, { opacity: .5 });   // 房子放大 1.4，影子也放大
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
  // 门前小院：木栅栏、信箱、自行车、花坛、晾衣绳、小菜圃（围着房子围一圈）
  function buildYard() {
    var g = new T.Group();
    g.position.set(-16, 0, 24); g.rotation.y = 2.4; g.scale.setScalar(1.4); scene.add(g);
    var cx = 0, cz = 0;
    // 白木栅栏（整圈围住，门朝着屋前）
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
    picketFence(-3.7, 4.3, 3.7, 4.3);
    picketFence(-3.7, 4.3, -3.7, -3.4);
    picketFence(-3.7, -3.4, 3.7, -3.4);
    picketFence(3.7, -3.4, 3.7, 4.3, [3.7, .8, 3.3, .8]);
    // 信箱
    var mb = new T.Group(); mb.position.set(4.2, 0, 3.4); g.add(mb);
    addMesh(mb, new T.BoxGeometry(.1, 1.0, .1), MT.wood, 0, .5, 0);
    addMesh(mb, new T.BoxGeometry(.44, .32, .56), MT.mailbox, 0, 1.12, 0);
    addMesh(mb, new T.CylinderGeometry(.22, .22, .56, 10, 1, false, 0, Math.PI), MT.mailbox, 0, 1.28, 0)
      .rotation.set(0, -Math.PI / 2, Math.PI / 2);
    addMesh(mb, new T.BoxGeometry(.05, .22, .05), MT.mailbox, .26, 1.34, 0);
    contactShadow(g, mb.position.x, mb.position.z, .5);
    // 自行车
    var bike = new T.Group(); bike.position.set(-2.3, 0, 3.1); bike.rotation.y = .5; g.add(bike);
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
    var bed = new T.Group(); bed.position.set(2.0, 0, 2.5); g.add(bed);
    addMesh(bed, new T.BoxGeometry(1.3, .22, .8), MT.stone, 0, .11, 0);
    addMesh(bed, new T.BoxGeometry(1.1, .06, .62), MT.soil, 0, .2, 0);
    var blooms = [];
    for (var f = 0; f < 24; f++) blooms.push(xform(new T.SphereGeometry(.06, 6, 5), rr(-.45, .45), .3, rr(-.2, .2), 0, 0, 0, 1, .8, 1));
    bed.add(mergeMesh(blooms, MT.flower));
    contactShadow(g, bed.position.x, bed.position.z, .9);
    // 小菜圃
    var veg = new T.Group(); veg.position.set(-2.5, 0, 2.2); g.add(veg);
    addMesh(veg, new T.BoxGeometry(1.5, .12, 1.0), MT.soil, 0, .06, 0);
    var rows = [];
    for (var i = 0; i < 4; i++) {
      for (var j = 0; j < 3; j++) {
        rows.push(xform(new T.SphereGeometry(.1, 6, 5), -.5 + i * .34, .18, -.3 + j * .3, 0, 0, 0, 1, .7, 1));
      }
    }
    veg.add(mergeMesh(rows, MT.veg));
    // 晾衣绳
    var line = new T.Group(); line.position.set(-3.2, 0, 1.4); g.add(line);
    addMesh(line, new T.CylinderGeometry(.04, .05, 1.5, 8), MT.wood, 0, .75, 0);
    var cloth = [];
    cloth.push(xform(new T.BoxGeometry(.04, .04, 1.6), 0, 1.42, .8, Math.PI / 2, 0, 0));
    g.add(mergeMesh(cloth, MT.wood));
    var laundry = [];
    laundry.push(xform(new T.PlaneGeometry(.3, .4), .0, 1.2, .4, 0, .2, 0));
    laundry.push(xform(new T.PlaneGeometry(.26, .34), .0, 1.22, .95, 0, -.3, 0));
    line.add(mergeMesh(laundry, MT.laundry, { cast: false }));
    // 狗屋
    var dog = new T.Group(); dog.position.set(2.9, 0, 3.2); g.add(dog);
    addMesh(dog, new T.BoxGeometry(.7, .5, .6), MT.wood, 0, .25, 0);
    var dg = addMesh(dog, new T.ConeGeometry(.55, .35, 4), MT.roofBrown, 0, .66, 0);
    dg.rotation.y = Math.PI / 4;
    addMesh(dog, new T.CircleGeometry(.16, 12), MT.doorDark, 0, .18, .31);
    contactShadow(g, dog.position.x, dog.position.z, .6);
    return g;
  }

  /* ==================== 场景：红色谷仓 + 麦田 ==================== */
  function buildBarn() {
    var g = new T.Group(); g.position.set(28, 0, -24); g.rotation.y = -.12; g.scale.setScalar(1.4); scene.add(g);
    var W = 5.4, D = 4.2, H = 3.4;
    contactShadow(g, 0, 0, 8.2, { opacity: .5 });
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
    contactShadow(g, 4.48, -2.24, 3.2);
    return g;
  }
  /* ==================== 场景：农田（3×2：小麦 / 棉花 / 胡萝卜） ==================== */
  function buildFields() {
    var g = new T.Group(); scene.add(g);
    var FIELDS = [
      { x: 12, z: -64, type: 'wheat' }, { x: 28, z: -64, type: 'cotton' }, { x: 44, z: -64, type: 'carrot' },
      { x: 12, z: -46, type: 'carrot' }, { x: 28, z: -46, type: 'wheat' }, { x: 44, z: -46, type: 'cotton' }
    ];
    var W = 12.4, D = 12.4;
    var wheatGround = stdMat(null, { map: mkTex(texWheatGround(), 3, 3), rough: .93 });
    FIELDS.forEach(function (f) {
      // 田面比四周的草地低一点（草皮在田底下沉过），作物从土里长出来 ——
      // 不是浮在草上的一块板，也不是半截埋在土里。
      // 这些 y 都是「相对该处地面」的偏移：顶点着色器会自动把物体抬到坡面高度。
      var TOP = FIELD_TOP;
      var soil = addMesh(g, new T.BoxGeometry(W, .09, D), f.type === 'wheat' ? wheatGround : MT.soil, f.x, TOP - .045, f.z, { cast: false });
      soil.receiveShadow = true;
      // 木框 + 土埂：围着田的四边，把田和草皮分开
      var berm = [];
      var fx0 = f.x - W / 2 - .5, fx1 = f.x + W / 2 + .5, fz0 = f.z - D / 2 - .5, fz1 = f.z + D / 2 + .5;
      [[fx0, fz0, fx1, fz0], [fx0, fz1, fx1, fz1], [fx0, fz0, fx0, fz1], [fx1, fz0, fx1, fz1]].forEach(function (e) {
        var len = Math.hypot(e[2] - e[0], e[3] - e[1]);
        var ang = Math.atan2(e[2] - e[0], e[3] - e[1]);
        // 土埂：下端埋进挖下去的土里，上端比四周草地高 0.2
        berm.push(xform(new T.BoxGeometry(.34, .70, len), (e[0] + e[2]) / 2, .05, (e[1] + e[3]) / 2, 0, ang, 0));
      });
      g.add(mergeMesh(berm, MT.soil));
      if (f.type === 'wheat') {
        // 麦秆是竖着的片，正午光照下来本来就暗，给一点自发光才看得出是麦子
        var mat = stdMat(null, { map: mkTex(texWheat(), 1, 1), side: T.DoubleSide, alphaTest: .4, rough: .9, emissive: 0xa29572, ei: .26, wind: true });
        mat.map.wrapS = mat.map.wrapT = T.ClampToEdgeWrapping;
        var geos = [];
        for (var r = 0; r < 15; r++) {
          for (var c2 = 0; c2 < 15; c2++) {
            var x = f.x - W / 2 + .6 + c2 * (W - 1.2) / 14 + rr(-.16, .16);
            var z = f.z - D / 2 + .6 + r * (D - 1.2) / 14 + rr(-.16, .16);
            var h = rr(1.2, 1.75), a = rr(-.16, .16);
            var p = new T.PlaneGeometry(.72, h); p.translate(0, h / 2, 0);
            xform(p, x, TOP - .01, z, 0, a, 0); geos.push(p);
            var p2 = new T.PlaneGeometry(.72, h); p2.translate(0, h / 2, 0);
            xform(p2, x, TOP - .01, z, 0, a + Math.PI / 2, 0); geos.push(p2);
          }
        }
        g.add(mergeMesh(geos, mat, { cast: true, receive: false }));
      } else if (f.type === 'cotton') {
        var stems = [], buds = [];
        for (var i2 = 0; i2 < 54; i2++) {
          var x2 = f.x + rr(-W / 2 + .5, W / 2 - .5), z2 = f.z + rr(-D / 2 + .5, D / 2 - .5);
          var hh = rr(.7, 1.1);
          stems.push(xform(new T.CylinderGeometry(.035, .05, hh, 5), x2, hh / 2 + TOP - .01, z2));
          if (i2 % 2 === 0) buds.push(xform(new T.SphereGeometry(.22, 7, 6), x2, hh + TOP + .01, z2, 0, 0, 0, 1, 1.15, .95));
        }
        g.add(mergeMesh(stems, MT.veg));
        g.add(mergeMesh(buds, MT.cotton));
      } else {
        var leaves = [], roots = [];
        for (var i3 = 0; i3 < 150; i3++) {
          var x3 = f.x + rr(-W / 2 + .4, W / 2 - .4), z3 = f.z + rr(-D / 2 + .4, D / 2 - .4);
          leaves.push(xform(new T.ConeGeometry(.13, .36, 5), x3, .26 + TOP - .01, z3));
          roots.push(xform(new T.CylinderGeometry(.05, .07, .17, 6), x3, .16 + TOP - .01, z3));
        }
        g.add(mergeMesh(leaves, MT.veg));
        g.add(mergeMesh(roots, MT.carrot));
      }
    });
    return g;
  }

  // 镇子和广场之间那块空地：补一个小绿地 —— 一棵树丛、几张长椅、花丛。
  // 以前这里是「什么都没有的草」，第一屏看着就是一大片空。
  function buildTownGreen() {
    var g = new T.Group(); scene.add(g);
    var CX = -26, CZ = -6;
    var BARK = [], LEAF = [], FLOW = [[], [], []];
    function rnd2() { return rr(-1, 1); }
    // 一小片果树林：高低胖瘦都不一样，不是一排一样的球
    var spots = [[-8, -4], [-4, 2], [1, -3], [6, 3], [-2, 8], [9, -7], [-11, 5], [4, -10]];
    for (var i = 0; i < spots.length; i++) {
      var x = CX + spots[i][0] + rnd2(), z = CZ + spots[i][1] + rnd2();
      var s = rr(.85, 1.45);
      var th = 1.8 * s;
      BARK.push(xform(new T.CylinderGeometry(.12 * s, .22 * s, th, 7), x, th / 2, z));
      var nb = 9 + Math.floor(rr(0, 5));
      for (var k = 0; k < nb; k++) {
        var a = rr(0, 6.28), rad = rr(.1, .8) * s;
        var hh = (k / nb) * 1.4 * s;
        var r = rr(.38, .72) * s * (1 - hh / (3 * s));
        LEAF.push(xform(new T.IcosahedronGeometry(r, 1),
          x + Math.cos(a) * rad, th - .1 * s + hh, z + Math.sin(a) * rad, 0, 0, 0, 1, .84, 1));
      }
    }
    g.add(mergeMesh(BARK, MT.bark));
    g.add(mergeMesh(LEAF, MT.leafRound));
    // 花丛：成团，不均匀撒
    for (var f = 0; f < 7; f++) {
      var fx = CX + rr(-13, 13), fz = CZ + rr(-11, 11);
      for (var q = 0; q < 5 + Math.floor(rr(0, 6)); q++) {
        var gx = fx + rr(-1.1, 1.1), gz = fz + rr(-1.1, 1.1);
        var t3 = FLOW[q % 3];
        t3.push(xform(new T.IcosahedronGeometry(rr(.1, .17), 0), gx, .22 + rr(0, .12), gz, 0, 0, 0, 1, .8, 1));
      }
    }
    g.add(mergeMesh(FLOW[0], MT.flowerPetal[2], { cast: false }));
    g.add(mergeMesh(FLOW[1], MT.flowerPetal[1], { cast: false }));
    g.add(mergeMesh(FLOW[2], MT.flowerPetal[0], { cast: false }));
    // 长椅 + 灯柱 + 矮树篱，围着绿地一圈
    var benches = [], lamps = [], hedge = [];
    var bl = [[CX - 9, CZ + 6, 0], [CX + 7, CZ - 5, 1.2], [CX - 3, CZ + 10, .4]];
    for (var bi = 0; bi < bl.length; bi++) {
      var bx = bl[bi][0], bz = bl[bi][1], ba = bl[bi][2];
      var bx2 = Math.cos(ba) * .95, bz2 = -Math.sin(ba) * .95;
      benches.push(xform(new T.BoxGeometry(1.9, .12, .5), bx, .62, bz, 0, ba, 0));
      benches.push(xform(new T.BoxGeometry(.12, .5, .45), bx - bx2, .3, bz - bz2, 0, ba, 0));
      benches.push(xform(new T.BoxGeometry(.12, .5, .45), bx + bx2, .3, bz + bz2, 0, ba, 0));
      contactShadow(g, bx, bz, 1.1, { opacity: .45 });
    }
    for (var li = 0; li < 3; li++) {
      var lx = CX + [-12, 3, 11][li], lz = CZ + [1, 11, -11][li];
      lamps.push(xform(new T.CylinderGeometry(.07, .09, 3.4, 7), lx, 1.7, lz));
      lamps.push(xform(new T.SphereGeometry(.26, 8, 6), lx, 3.5, lz));
      contactShadow(g, lx, lz, .5, { opacity: .4 });
    }
    for (var hi = 0; hi < 26; hi++) {
      var hx = CX + rr(-14, 14), hz = CZ + rr(-12, 12);
      if (Math.hypot(hx - CX, hz - CZ) < 4.5) continue;
      hedge.push(xform(new T.SphereGeometry(rr(.3, .46), 7, 6), hx, .3, hz, 0, 0, 0, 1, .8, .8));
    }
    g.add(mergeMesh(benches, MT.deck));
    g.add(mergeMesh(lamps, MT.metal));
    g.add(mergeMesh(hedge, MT.leafRound));
    return g;
  }

  /* ==================== 场景：广场设施 ==================== */
  function buildPlaza() {
    var g = new T.Group(); g.scale.setScalar(1.4); scene.add(g);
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
    contactShadow(g, 0, 0, 2.1, { opacity: .35 });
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
      contactShadow(g, x, z, 1, { opacity: .4 });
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
      contactShadow(g, x, z, .55, { opacity: .45 });   // 广场整体放大 1.4，影子跟着组走
      return p;
    }
    lampPost(-3.7, -3.2); lampPost(3.7, -3.2); lampPost(-3.7, 3.3); lampPost(3.7, 3.3);
    // 串灯杆 + 串灯
    function pole(x, z) {
      var p = new T.Group(); p.position.set(x, 0, z); g.add(p);
      addMesh(p, new T.CylinderGeometry(.09, .12, .3, 10), MT.stoneDark, 0, .15, 0);
      addMesh(p, new T.CylinderGeometry(.06, .06, 4.0, 8), MT.wood, 0, 2.2, 0);
      addMesh(p, new T.SphereGeometry(.09, 10, 8), MT.brass, 0, 4.2, 0);
      contactShadow(g, x, z, .5, { opacity: .45 });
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
        var s = rr(.09, .12);
        ((j % 3 === 0) ? fl2 : fl).push(xform(new T.SphereGeometry(s, 6, 5), px, rr(.3, .4), pz, 0, 0, 0, 1, .85, 1));
      }
      b.add(mergeMesh(leaves, MT.leaf));
      b.add(mergeMesh(fl, MT.flower));
      b.add(mergeMesh(fl2, MT.flower2));
      contactShadow(g, x, z, r * 1.3, { opacity: .4 });
    }
    flowerBed(-2.4, -2.9, .85); flowerBed(2.4, -2.9, .85);
    return g;
  }

  /* ==================== 场景：小镇房子 ==================== */
  function buildHouses() {
    var g = new T.Group(); scene.add(g);
    var HS = 1.4;   // 小镇房子整体放大一点，和大岛的比例才协调
    function house(o) {
      var h = new T.Group(); h.position.set(o.x, 0, o.z); h.rotation.y = o.rot || 0; g.add(h);
      var W = o.w, D = o.d, H = o.h;
      contactShadow(g, o.x, o.z, Math.max(W, D) * .78 * HS, { opacity: .55 });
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
      // 老虎窗（只给部分房子，而且做小一点）
      if (o.dormer) {
        addDormer(h, { x: o.dormerX || 0, y: H + .3 + RISE * .45, z: D / 4 + .05, w: .7, h: .58, d: .58, wallMat: o.wall, roofMat: o.roof });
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
      h.scale.setScalar(HS);
      return h;
    }
    // —— 小镇区：8 栋房子 + 面包店 + 咖啡馆 + 小电影院 ——
    // 街区网格：列 x = -76 / -62 / -48 / -34，行 z = -46 / -32 / -18
    // 间距 14：院子 10.4 宽 + 3.6 空隙（房子 6.7 宽，空隙约半栋到一栋，符合间距标准）
    // 影院占 (-34,-46)，旁边 (-48,-46) 留空做小绿地
    var PLOTS = [
      { x: -76, z: -46, k: 'h', s: 'S' }, { x: -62, z: -46, k: 'bakery', s: 'S' }, { x: -34, z: -46, k: 'cinema', s: 'S' },
      { x: -76, z: -32, k: 'h', s: 'S' }, { x: -62, z: -32, k: 'cafe', s: 'S' }, { x: -48, z: -32, k: 'h', s: 'S' }, { x: -34, z: -32, k: 'h', s: 'S' },
      { x: -76, z: -18, k: 'h', s: 'S' }, { x: -62, z: -18, k: 'h', s: 'S' }, { x: -48, z: -18, k: 'h', s: 'S' }, { x: -34, z: -18, k: 'h', s: 'S' }
    ];
    var WALLS = [MT.wallCream, MT.wallBeige, MT.wallBlue, MT.wallBrick];
    var ROOFS = [MT.roofClay, MT.roofBrown, MT.roofDeep];
    var DOORS = [MT.doorRed, MT.doorGreen, MT.doorBlue, MT.door];
    var n = 0;
    PLOTS.forEach(function (p, i) {
      BLDG.push({ x: p.x, z: p.z, rot: p.s === 'N' ? Math.PI : 0, w: 0, d: 0, kind: 'house' });
      var kind = p.k, rot = p.s === 'N' ? Math.PI : 0;
      var wall = WALLS[i % WALLS.length], roof = ROOFS[i % ROOFS.length];
      // 细节分层：离镜头远的房子不堆小零件（老虎窗、窗下花箱、百叶），
      // 近的房子零件齐全 —— 这样一眼能看出前后层次，而不是整片复制粘贴
      var dl = detailLevel(p.x, p.z);
      var o = {
        x: p.x, z: p.z, rot: rot,   // 朝向严格跟着街道走，不再随机歪
        w: kind === 'cinema' ? 6.6 : 4.8, d: kind === 'cinema' ? 4.6 : 4.0,
        h: kind === 'cinema' ? 4.4 : 3.0 + (i % 3) * .55, rise: 1.3,
        wall: wall, roof: roof, door: DOORS[i % DOORS.length],
        porchW: kind === 'cinema' ? 3.4 : 2.6, rows: kind === 'cinema' ? [1.8, 3.8] : [1.6],
        dormer: kind !== 'cinema' && dl >= 1 && i % 3 === 0, dormerX: rr(-1, 1),
        windowBox: dl >= 1 && i % 2 === 0, shutters: dl >= 2 && i % 3 === 1, shutter: i % 2 ? MT.shutter : MT.shutterSage
      };
      var b = house(o);
      BLDG[BLDG.length - 1].w = (kind === 'cinema' ? 6.6 : 4.8) * HS;
      BLDG[BLDG.length - 1].d = (kind === 'cinema' ? 4.6 : 4.0) * HS;
      BLDG[BLDG.length - 1].name = '小屋#' + n + '(' + kind + ')';
      n++;
      if (kind === 'bakery') {
        // 遮阳棚（红白条纹）
        var aw = new T.Group(); aw.position.set(0, 0, 2.05); b.add(aw);
        for (var k = 0; k < 6; k++) {
          var st = addMesh(aw, new T.BoxGeometry(.42, .08, 1.5), k % 2 ? MT.trim : MT.doorRed, -1.05 + k * .42, 2.62, .55);
          st.rotation.x = .32;
        }
        addMesh(aw, new T.BoxGeometry(2.6, .1, .1), MT.wood, 0, 2.3, 1.25);
        // 面包招牌
        var bs = new T.Group(); bs.position.set(1.9, 2.45, 2.1); b.add(bs);
        addMesh(bs, new T.BoxGeometry(.06, .06, .5), MT.metal, 0, 0, -.25);
        addMesh(bs, new T.CylinderGeometry(.42, .42, .08, 18), MT.breadSign, 0, -.35, 0);
        addMesh(bs, new T.CylinderGeometry(.3, .3, .1, 16), MT.bread, 0, -.35, .03);
        addMesh(b, new T.PlaneGeometry(2.6, .8), stdMat(null, { map: mkTex(texSign(['面包房'], '#f3ead9', '#8a5a3c', 384, 128), 1, 1), rough: .8 }), 0, 3.5, 2.14);
      } else if (kind === 'cafe') {
        // 咖啡馆：遮阳棚 + 招牌 + 门口的桌椅
        var aw2 = new T.Group(); aw2.position.set(0, 0, 2.05); b.add(aw2);
        for (var k2 = 0; k2 < 6; k2++) {
          var st2 = addMesh(aw2, new T.BoxGeometry(.42, .08, 1.6), k2 % 2 ? MT.doorGreen : MT.trim, -1.05 + k2 * .42, 2.62, .6);
          st2.rotation.x = .32;
        }
        addMesh(aw2, new T.BoxGeometry(2.6, .1, .1), MT.wood, 0, 2.3, 1.3);
        addMesh(b, new T.PlaneGeometry(2.6, .8), stdMat(null, { map: mkTex(texSign(['咖啡馆'], '#f3ead9', '#4a5c48', 384, 128), 1, 1), rough: .8 }), 0, 3.5, 2.14);
        [-1.5, 1.5].forEach(function (tx) {
          var tb = new T.Group(); tb.position.set(tx, 0, 4.2); b.add(tb);
          addMesh(tb, new T.CylinderGeometry(.52, .52, .08, 12), MT.deck, 0, .7, 0);
          addMesh(tb, new T.CylinderGeometry(.07, .07, .7, 8), MT.metal, 0, .35, 0);
          [-.6, .6].forEach(function (s2) {
            var ch = new T.Group(); ch.position.set(s2, 0, .8); tb.add(ch);
            addMesh(ch, new T.BoxGeometry(.42, .06, .42), MT.deck, 0, .42, 0);
            addMesh(ch, new T.BoxGeometry(.42, .5, .06), MT.deck, 0, .68, .2);
          });
        });
      } else if (kind === 'cinema') {
        // 小电影院：大门 + 灯箱 + 海报板
        addMesh(b, new T.PlaneGeometry(5.2, 1.2), stdMat(null, { map: mkTex(texSign(['小影院'], '#4a3a52', '#f3ead9', 512, 128), 1, 1), rough: .8 }), 0, 4.5, 2.36);
        var mr = new T.Group(); mr.position.set(0, 0, 2.6); b.add(mr);
        addMesh(mr, new T.BoxGeometry(6.4, .22, 1.5), MT.doorRed, 0, 3.5, .5);
        addMesh(mr, new T.BoxGeometry(6.6, .18, .2), MT.brass, 0, 3.5, 1.2);
        var bl = [];
        for (var q = 0; q < 9; q++) bl.push(xform(new T.SphereGeometry(.13, 8, 6), -2.8 + q * .7, 3.28, 1.22));
        mr.add(mergeMesh(bl, MT.bulb, { cast: false }));
        [-2.6, 2.6].forEach(function (px2) {
          addMesh(b, new T.PlaneGeometry(1.1, 1.6), stdMat(null, { map: mkTex(texSign(['今晚开演'], '#f0e6d2', '#a8564a', 256, 320), 1, 1), rough: .85 }), px2, 1.7, 2.36);
        });
      }
      buildHouseYard(p.x, p.z, kind === 'cinema' ? 9.8 : 7.4, i % 2 ? 'hedge' : 'picket', p.s, HS, i, detailLevel(p.x, p.z));
    });
    // 留空的那一格做成小绿地：树、长椅、路灯，别再堆零碎物件
    [[-48, -46]].forEach(function (p, gi) {
      var pk = new T.Group(); pk.position.set(p[0], 0, p[1]); scene.add(pk);
      [[-2.4, -1.6, 1.35], [2.1, 1.9, 1.15], [.6, -2.6, 1.25]].forEach(function (t) {
        var tr = new T.Group(); tr.position.set(t[0], 0, t[1]); tr.scale.setScalar(t[2]); pk.add(tr);
        var bark = [xform(new T.CylinderGeometry(.12, .2, 1.8, 9), 0, .9, 0)], lv = [];
        for (var i2 = 0; i2 < 9; i2++) {
          var a = rr(0, 6.28), rad = rr(.1, .8), hh = (i2 / 9) * 1.2;
          lv.push(xform(new T.IcosahedronGeometry(rr(.42, .68), 0), Math.cos(a) * rad, 1.7 + hh, Math.sin(a) * rad, 0, 0, 0, 1, .84, 1));
        }
        tr.add(mergeMesh(bark, MT.bark));
        tr.add(mergeMesh(lv, gi ? MT.leafAutumn : MT.leafRound));
      });
      // 长椅 + 路灯（集中在绿地边上）
      var bd = new T.Group(); bd.position.set(0, 0, 3.6); pk.add(bd);
      var w2 = [];
      for (var j = 0; j < 4; j++) w2.push(xform(new T.BoxGeometry(1.5, .06, .13), 0, .45, -.22 + j * .14));
      for (var j2 = 0; j2 < 3; j2++) w2.push(xform(new T.BoxGeometry(1.5, .12, .05), 0, .62 + j2 * .15, .24, -.18, 0, 0));
      bd.add(mergeMesh(w2, MT.deck));
      var ir = [];
      [-.62, .62].forEach(function (sx) {
        ir.push(xform(new T.BoxGeometry(.06, .45, .5), sx, .22, 0));
        ir.push(xform(new T.BoxGeometry(.05, .55, .05), sx, .72, .22, -.18, 0, 0));
      });
      bd.add(mergeMesh(ir, MT.metal));
      contactShadow(pk, 0, 3.6, 1, { opacity: .4 });
      var lp = new T.Group(); lp.position.set(-4.2, 0, -1.2); pk.add(lp);
      addMesh(lp, new T.CylinderGeometry(.13, .18, .22, 12), MT.stoneDark, 0, .11, 0);
      addMesh(lp, new T.CylinderGeometry(.06, .085, 2.5, 10), MT.metal, 0, 1.35, 0);
      addMesh(lp, new T.CylinderGeometry(.2, .24, .46, 8), MT.metal, 0, 2.82, 0);
      addMesh(lp, new T.CylinderGeometry(.15, .18, .34, 8), MT.lampGlass, 0, 2.82, 0);
      addMesh(lp, new T.ConeGeometry(.3, .26, 8), MT.metal, 0, 3.16, 0);
      var pl2 = new T.PointLight(0xffb46b, 0, 7.5, 2); pl2.position.set(0, 2.75, 0); lp.add(pl2); lampLights.push(pl2);
      contactShadow(pk, -4.2, -1.2, .55, { opacity: .45 });
    });
    return g;
  }
  // 房子的院子：栅栏或树篱 + 信箱 + 花坛（+ 晾衣绳 / 菜圃）
  // 房子的院子：整圈围住（栅栏或树篱），对着街的那边留一个门
  function buildHouseYard(cx, cz, w, kind, side, S, seed, detail) {
    var g = new T.Group();
    g.position.set(cx, 0, cz); g.scale.setScalar(S || 1); scene.add(g);
    var half = w / 2, dep = w / 2;   // 院子是正方形：宽 = 房子占地 ×1.5~2
    var hw = (w > 9 ? 3.3 : 2.4), hd = (w > 9 ? 2.3 : 2.0);   // 房子占地的一半
    var z0 = -dep, z1 = dep;
    var gateZ = side === 'N' ? z0 : z1;
    var posts = [], rails = [], hedge = [];
    function line(x1, za, x2, zb, withGate) {
      var len = Math.hypot(x2 - x1, zb - za), ang = Math.atan2(x2 - x1, zb - za);
      var n = Math.max(2, Math.round(len / .45));
      for (var i = 0; i <= n; i++) {
        var t = i / n, px = lerp(x1, x2, t), pz = lerp(za, zb, t);
        var isGate = withGate && Math.abs(pz - gateZ) < 1.2 && Math.abs(px) < 1.5;
        if (isGate) continue;
        if (kind === 'hedge') {
          hedge.push(xform(new T.SphereGeometry(.36, 7, 6), px, .3, pz, 0, 0, 0, 1, .85, .8));
        } else {
          posts.push(xform(new T.BoxGeometry(.08, .6, .08), px, .3, pz, 0, ang, 0));
          if (i < n) {
            var t2 = (i + 1) / n, qx = lerp(x1, x2, t2), qz = lerp(za, zb, t2);
            if (withGate && Math.abs(qz - gateZ) < 1.2 && Math.abs((qx + px) / 2) < 1.5) continue;
            var mx = (px + qx) / 2, mz = (pz + qz) / 2, l = Math.hypot(qx - px, qz - pz);
            rails.push(xform(new T.BoxGeometry(.045, .085, l), mx, .4, mz, 0, ang, 0));
            rails.push(xform(new T.BoxGeometry(.045, .085, l), mx, .16, mz, 0, ang, 0));
          }
        }
      }
    }
    line(-half, z0, half, z0, side === 'N');
    line(-half, z1, half, z1, side !== 'N');
    line(-half, z0, -half, z1, false);
    line(half, z0, half, z1, false);
    if (kind === 'hedge') g.add(mergeMesh(hedge, MT.leaf));
    else { g.add(mergeMesh(posts, MT.fenceWhite)); g.add(mergeMesh(rails, MT.fenceWhite)); }
    // —— 院子里的生活细节 ——
    // 每家摆的东西不一样（不然一眼就看出是复制粘贴）；
    // 离默认机位越远的房子东西越少，画面因此有前中后三层
    seed = seed || 0;
    detail = detail == null ? 2 : detail;
    var POOL = ['barrel', 'bench', 'swing', 'laundry', 'pump', 'firewood', 'pots', 'tree', 'mailbox', 'bed', 'ladder', 'crates', 'birdhouse'];
    var chosen = [];
    for (var q = 0; q <= detail + 1; q++) {
      var key = POOL[(seed * 3 + q * 4) % POOL.length];
      if (chosen.indexOf(key) < 0) chosen.push(key);
    }
    // 摆放位置：房子四周的窄带（避开房子本体，也避开大门正中间）
    var sx = hw + .68, sz = hd + .58;
    var SLOTS = [
      [-sx, -sz], [sx, -sz], [-sx, 0], [sx, 0],
      [-sx, sz * 1.05], [sx, sz * 1.05], [-1.55, -sz], [1.55, -sz]
    ];
    for (var ci = 0; ci < chosen.length; ci++) {
      var sl = SLOTS[(seed * 2 + ci * 3) % SLOTS.length];
      var px = sl[0], pz = sl[1];
      var ang = seed * 1.9 + ci * 2.3;
      var prop = chosen[ci];
      if (prop === 'barrel') {
        var pb = new T.Group(); pb.position.set(px, 0, pz); pb.rotation.y = ang; g.add(pb);
        addMesh(pb, new T.CylinderGeometry(.34, .3, .62, 12), MT.wood, 0, .31, 0);
        addMesh(pb, new T.TorusGeometry(.345, .035, 5, 14), MT.metal, 0, .47, 0).rotation.x = Math.PI / 2;
        addMesh(pb, new T.BoxGeometry(.44, .36, .44), MT.crate, .45, .18, .1).rotation.y = .42;
        contactShadow(g, px, pz, .75, { opacity: .4 });
      } else if (prop === 'bench') {
        var pbe = new T.Group(); pbe.position.set(px, 0, pz); pbe.rotation.y = ang + .5; g.add(pbe);
        addMesh(pbe, new T.BoxGeometry(1.5, .1, .44), MT.wood, 0, .46, 0);
        addMesh(pbe, new T.BoxGeometry(1.5, .42, .09), MT.wood, 0, .68, -.2);
        addMesh(pbe, new T.BoxGeometry(.1, .46, .4), MT.woodDark, -.62, .23, 0);
        addMesh(pbe, new T.BoxGeometry(.1, .46, .4), MT.woodDark, .62, .23, 0);
        contactShadow(g, px, pz, .85, { opacity: .38 });
      } else if (prop === 'swing') {
        var psw = new T.Group(); psw.position.set(px, 0, pz); psw.rotation.y = ang; g.add(psw);
        addMesh(psw, new T.CylinderGeometry(.07, .07, 1.9, 8), MT.woodDark, -.6, .95, 0);
        addMesh(psw, new T.CylinderGeometry(.07, .07, 1.9, 8), MT.woodDark, .6, .95, 0);
        addMesh(psw, new T.BoxGeometry(1.3, .08, .08), MT.woodDark, 0, 1.85, 0);
        addMesh(psw, new T.BoxGeometry(.44, .07, .16), MT.wood, 0, .62, 0);
        addMesh(psw, new T.CylinderGeometry(.012, .012, .42, 5), MT.metal, -.18, .86, 0);
        addMesh(psw, new T.CylinderGeometry(.012, .012, .42, 5), MT.metal, .18, .86, 0);
        contactShadow(g, px, pz, .8, { opacity: .35 });
      } else if (prop === 'laundry') {
        var pla = new T.Group(); pla.position.set(px, 0, pz); pla.rotation.y = ang; g.add(pla);
        addMesh(pla, new T.CylinderGeometry(.055, .055, 1.7, 7), MT.wood, -.85, .85, 0);
        addMesh(pla, new T.CylinderGeometry(.055, .055, 1.7, 7), MT.wood, .85, .85, 0);
        addMesh(pla, new T.BoxGeometry(1.7, .03, .03), MT.metal, 0, 1.62, 0);
        var cloths = [];
        for (var c3 = 0; c3 < 3; c3++) {
          cloths.push(xform(new T.BoxGeometry(.3, .46, .02), -.5 + c3 * .5, 1.38, 0, 0, 0, 0));
        }
        pla.add(mergeMesh(cloths, MT.trim));
        contactShadow(g, px, pz, .8, { opacity: .32 });
      } else if (prop === 'pump') {
        var ppu = new T.Group(); ppu.position.set(px, 0, pz); ppu.rotation.y = ang; g.add(ppu);
        addMesh(ppu, new T.CylinderGeometry(.16, .2, .95, 10), MT.stoneDark, 0, .47, 0);
        addMesh(ppu, new T.BoxGeometry(.5, .09, .09), MT.metal, .18, .92, 0);
        addMesh(ppu, new T.BoxGeometry(.3, .09, .09), MT.metal, .35, .78, 0);
        addMesh(ppu, new T.BoxGeometry(.44, .3, .44), MT.wood, 0, .15, 0);
        contactShadow(g, px, pz, .5, { opacity: .38 });
      } else if (prop === 'firewood') {
        var pfw = new T.Group(); pfw.position.set(px, 0, pz); pfw.rotation.y = ang; g.add(pfw);
        var logs = [];
        for (var l1 = 0; l1 < 5; l1++) {
          logs.push(xform(new T.CylinderGeometry(.1, .1, .72, 7), -.3 + l1 * .15, .11 + (l1 % 2) * .19, 0, 0, 0, Math.PI / 2));
        }
        logs.push(xform(new T.CylinderGeometry(.1, .1, .72, 7), -.22, .3, .06, 0, 0, Math.PI / 2));
        pfw.add(mergeMesh(logs, MT.bark));
        contactShadow(g, px, pz, .6, { opacity: .4 });
      } else if (prop === 'pots') {
        var ppo = new T.Group(); ppo.position.set(px, 0, pz); g.add(ppo);
        for (var t1 = 0; t1 < 3; t1++) {
          var pot = new T.Group();
          pot.position.set(t1 * .42 - .42, 0, (t1 % 2) * .34 - .17);
          ppo.add(pot);
          addMesh(pot, new T.CylinderGeometry(.19, .14, .3, 10), MT.doorRed, 0, .15, 0);
          addMesh(pot, new T.SphereGeometry(.14, 7, 6), MT.flower, 0, .38, 0);
        }
        contactShadow(g, px, pz, .7, { opacity: .38 });
      } else if (prop === 'tree') {
        var ptr = new T.Group(); ptr.position.set(px, 0, pz); g.add(ptr);
        addMesh(ptr, new T.CylinderGeometry(.13, .17, 1.4, 8), MT.bark, 0, .7, 0);
        var canopy = [];
        canopy.push(xform(new T.SphereGeometry(.78, 9, 7), 0, 1.85, 0, 0, 0, 0, 1, .82, 1));
        canopy.push(xform(new T.SphereGeometry(.55, 8, 6), .44, 1.5, .14, 0, 0, 0));
        canopy.push(xform(new T.SphereGeometry(.5, 8, 6), -.38, 1.58, -.2, 0, 0, 0));
        ptr.add(mergeMesh(canopy, MT.leafRound));
        contactShadow(g, px, pz, 1.15, { opacity: .42 });
      } else if (prop === 'mailbox') {
        var mb = new T.Group(); mb.position.set(px, 0, pz); mb.rotation.y = ang; g.add(mb);
        addMesh(mb, new T.BoxGeometry(.08, .8, .08), MT.wood, 0, .4, 0);
        addMesh(mb, new T.BoxGeometry(.34, .26, .44), MT.mailbox, 0, .92, 0);
        addMesh(mb, new T.CylinderGeometry(.17, .17, .44, 10, 1, false, 0, Math.PI), MT.mailbox, 0, 1.05, 0)
          .rotation.set(0, -Math.PI / 2, Math.PI / 2);
        contactShadow(g, px, pz, .4, { opacity: .4 });
      } else if (prop === 'ladder') {
        var pld = new T.Group(); pld.position.set(px, 0, pz); pld.rotation.y = ang; g.add(pld);
        var rails2 = [];
        rails2.push(xform(new T.BoxGeometry(.07, 2.1, .07), -.22, 1.0, 0, 0, 0, .18));
        rails2.push(xform(new T.BoxGeometry(.07, 2.1, .07), .22, 1.0, 0, 0, 0, -.18));
        for (var r2 = 0; r2 < 6; r2++) {
          rails2.push(xform(new T.BoxGeometry(.46, .05, .05), 0, .35 + r2 * .32, 0, 0, 0, 0));
        }
        pld.add(mergeMesh(rails2, MT.wood));
        contactShadow(g, px, pz, .55, { opacity: .38 });
      } else if (prop === 'crates') {
        var pcr = new T.Group(); pcr.position.set(px, 0, pz); pcr.rotation.y = ang; g.add(pcr);
        addMesh(pcr, new T.BoxGeometry(.52, .42, .52), MT.crate, 0, .21, 0);
        addMesh(pcr, new T.BoxGeometry(.46, .36, .46), MT.crate, .08, .6, .04).rotation.y = .3;
        addMesh(pcr, new T.BoxGeometry(.4, .3, .4), MT.crate, -.06, .93, -.02).rotation.y = -.24;
        contactShadow(g, px, pz, .6, { opacity: .4 });
      } else if (prop === 'birdhouse') {
        var pbh = new T.Group(); pbh.position.set(px, 0, pz); g.add(pbh);
        addMesh(pbh, new T.CylinderGeometry(.05, .05, 1.5, 7), MT.woodDark, 0, .75, 0);
        addMesh(pbh, new T.BoxGeometry(.34, .34, .3), MT.wood, 0, 1.6, 0);
        addMesh(pbh, new T.ConeGeometry(.3, .22, 4), MT.roofDeep, 0, 1.85, 0).rotation.y = .78;
        addMesh(pbh, new T.CylinderGeometry(.06, .06, .08, 8), MT.woodDark, 0, 1.58, .16).rotation.x = Math.PI / 2;
        contactShadow(g, px, pz, .35, { opacity: .35 });
      } else {
        var bed = new T.Group(); bed.position.set(px, 0, pz); g.add(bed);
        addMesh(bed, new T.BoxGeometry(1.0, .2, .6), MT.stone, 0, .1, 0);
        addMesh(bed, new T.BoxGeometry(.84, .06, .46), MT.soil, 0, .18, 0);
        var blooms = [];
        for (var f = 0; f < 20; f++) blooms.push(xform(new T.SphereGeometry(.055, 6, 5), rr(-.34, .34), .27, rr(-.16, .16), 0, 0, 0, 1, .8, 1));
        bed.add(mergeMesh(blooms, MT.flower));
        contactShadow(g, px, pz, .7, { opacity: .4 });
      }
    }
    return g;
  }

  /* ==================== 场景：零碎物件 ==================== */
  // 细节分层：默认机位在岛的东南上方，越靠西北的房子离镜头越远，细节就该越少
  var CAM_HOME = { x: 18, z: 60 };
  function detailLevel(x, z) {
    var d = Math.hypot(x - CAM_HOME.x, z - CAM_HOME.z);
    return d < 102 ? 2 : (d < 122 ? 1 : 0);
  }
  function buildProps() {
    var g = new T.Group(); scene.add(g);
    // 农场那边的杂物单独成组，等下跟着农场地块一起搬
    var gFarmP = new T.Group(); g.add(gFarmP);
    g.userData.farm = gFarmP;
    // 干草堆（谷仓旁边）
    var hay = new T.Group(); hay.position.set(35, 0, -29); gFarmP.add(hay);
    addMesh(hay, new T.CylinderGeometry(1.05, 1.25, .9, 14), MT.hay, 0, .45, 0);
    addMesh(hay, new T.ConeGeometry(1.2, 1.5, 14), MT.hay, 0, 1.6, 0);
    contactShadow(gFarmP, hay.position.x, hay.position.z, 1.7, { opacity: .45 });
    // 木桶
    function barrel(x, z, rot) {
      var b = new T.Group(); b.position.set(x, 0, z); b.rotation.y = rot || 0; gFarmP.add(b);
      addMesh(b, new T.CylinderGeometry(.3, .27, .6, 14), MT.barrel, 0, .3, 0);
      addMesh(b, new T.TorusGeometry(.31, .022, 6, 16), MT.metal, 0, .12, 0).rotation.x = Math.PI / 2;
      addMesh(b, new T.TorusGeometry(.31, .022, 6, 16), MT.metal, 0, .48, 0).rotation.x = Math.PI / 2;
      contactShadow(gFarmP, x, z, .55, { opacity: .45 });
      return b;
    }
    barrel(24, -28.5, .3); barrel(24.7, -29.1, 1.1); barrel(33, -27.5, .2);
    // 木箱
    function crate(x, z, rot, s) {
      var c = new T.Group(); c.position.set(x, 0, z); c.rotation.y = rot || 0; c.scale.setScalar(s || 1); gFarmP.add(c);
      addMesh(c, new T.BoxGeometry(.6, .5, .6), MT.crate, 0, .25, 0);
      addMesh(c, new T.BoxGeometry(.64, .06, .64), MT.woodDark, 0, .5, 0);
      addMesh(c, new T.BoxGeometry(.64, .06, .64), MT.woodDark, 0, .08, 0);
      contactShadow(gFarmP, x, z, .5 * (s || 1), { opacity: .45 });
      return c;
    }
    crate(22.6, -30.2, .4, 1); crate(23.3, -30.7, -.7, .75); crate(31.5, -29.4, .9, .85);
    // 手推车
    var cart = new T.Group(); cart.position.set(20, 0, -33); cart.rotation.y = -.6; gFarmP.add(cart);
    addMesh(cart, new T.BoxGeometry(.9, .42, .55), MT.wood, 0, .5, 0);
    addMesh(cart, new T.BoxGeometry(.94, .06, .6), MT.woodDark, 0, .72, 0);
    var cw = new T.TorusGeometry(.28, .035, 6, 16);
    [-.36, .36].forEach(function (x) { addMesh(cart, cw, MT.metal, x, .3, .28).rotation.y = Math.PI / 2; });
    addMesh(cart, new T.BoxGeometry(.05, .05, .7), MT.wood, -.28, .62, -.5);
    addMesh(cart, new T.BoxGeometry(.05, .05, .7), MT.wood, .28, .62, -.5);
    contactShadow(gFarmP, cart.position.x, cart.position.z, .9, { opacity: .45 });
    // 水井（广场边上）
    var well = new T.Group(); well.position.set(-9.2, 0, 5.6); g.add(well);
    addMesh(well, new T.CylinderGeometry(.55, .6, .6, 16), MT.stone, 0, .3, 0);
    addMesh(well, new T.TorusGeometry(.56, .05, 6, 18), MT.stoneDark, 0, .6, 0).rotation.x = Math.PI / 2;
    addMesh(well, new T.CylinderGeometry(.045, .045, 1.3, 8), MT.wood, -.45, 1.1, 0);
    addMesh(well, new T.CylinderGeometry(.045, .045, 1.3, 8), MT.wood, .45, 1.1, 0);
    var wroof = addMesh(well, new T.BoxGeometry(1.35, .1, .9), MT.roofBrown, 0, 1.78, 0);
    wroof.rotation.x = .12;
    addMesh(well, new T.CylinderGeometry(.02, .02, .5, 6), MT.metal, 0, 1.5, 0);
    addMesh(well, new T.CylinderGeometry(.13, .11, .16, 10), MT.barrel, 0, 1.14, 0);
    contactShadow(g, well.position.x, well.position.z, 1.1, { opacity: .45 });
    // 路牌（广场边上）
    var sign = new T.Group(); sign.position.set(9.2, 0, 5.8); g.add(sign);
    addMesh(sign, new T.CylinderGeometry(.07, .09, 1.5, 8), MT.wood, 0, .75, 0);
    var sb = addMesh(sign, new T.BoxGeometry(1.0, .26, .07), MT.signBoard, .42, 1.4, 0);
    sb.rotation.y = .1;
    addMesh(sign, new T.BoxGeometry(.05, .05, .6), MT.wood, .42, 1.4, 0).rotation.x = Math.PI / 2;
    contactShadow(g, sign.position.x, sign.position.z, .5, { opacity: .45 });
    // 牛奶箱（门口）
    var mb2 = new T.Group(); mb2.position.set(24, 0, -31.4); g.add(mb2);
    addMesh(mb2, new T.BoxGeometry(.5, .42, .42), MT.crate, 0, .21, 0);
    contactShadow(g, mb2.position.x, mb2.position.z, .45, { opacity: .45 });
    return g;
  }

  /* ==================== 场景：树和灌木 ==================== */
  function buildTrees() {
    var g = new T.Group(); scene.add(g);
    // 树和灌木全部按材质合并成几个大网格：远处几百个物体只占几个 draw call，手机才跑得动
    var BARK = [], ROUND = [], PINE = [], AUT = [], SNOWR = [], SNOWP = [], BUSH = [];
    function roundTree(x, z, s, kind) {
      var bark = [], leaves = [];
      var th = rr(1.5, 2.2) * s;
      bark.push(xform(new T.CylinderGeometry(.13 * s, .24 * s, th, 9), x, th / 2, z));
      for (var i = 0; i < 11; i++) {
        var a = rr(0, 6.28), rad = rr(.1, .9) * s;
        var hh = (i / 11) * 1.35 * s;
        var r = rr(.44, .8) * s * (1 - hh / (2.7 * s));
        leaves.push(xform(new T.IcosahedronGeometry(r, 0),
          x + Math.cos(a) * rad, th - .12 * s + hh, z + Math.sin(a) * rad, 0, 0, 0, 1, .84, 1));
      }
      BARK.push.apply(BARK, bark);
      (kind === 'aut' ? AUT : ROUND).push.apply(kind === 'aut' ? AUT : ROUND, leaves);
      contactShadow(scene, x, z, 1.5 * s, { batch: true });
      var caps = [];
      for (var j = 0; j < 4; j++) {
        caps.push(xform(new T.SphereGeometry(rr(.3, .46) * s, 8, 6), x + rr(-.5, .5) * s, th + rr(.45, .9) * s, z + rr(-.5, .5) * s, 0, 0, 0, 1, .38, 1));
      }
      SNOWR.push.apply(SNOWR, caps);
    }
    function pineTree(x, z, s) {
      var trunk = [], leaves = [];
      var th = 1.2 * s;
      trunk.push(xform(new T.CylinderGeometry(.1 * s, .16 * s, th, 8), x, th / 2, z));
      var y = th * .8;
      for (var i = 0; i < 4; i++) {
        var r = (1.05 - i * .2) * s, h = (1.5 - i * .2) * s;
        leaves.push(xform(new T.ConeGeometry(r, h, 9), x, y + h / 2, z));
        y += h * .55;
      }
      BARK.push.apply(BARK, trunk);
      PINE.push.apply(PINE, leaves);
      contactShadow(scene, x, z, 1.1 * s, { batch: true });
      var caps = [];
      for (var j = 0; j < 4; j++) {
        var yy = th * .8 + j * .6 * s;
        caps.push(xform(new T.ConeGeometry((1.0 - j * .2) * s * .82, .12, 9), x, yy + .3 * s, z));
      }
      SNOWP.push.apply(SNOWP, caps);
    }
    function bush(x, z, s, kind) {
      var parts = [];
      for (var i = 0; i < 4; i++) {
        var a = rr(0, 6.28), rad = rr(.05, .34);
        parts.push(xform(new T.IcosahedronGeometry(rr(.2, .36) * s, 0), x + Math.cos(a) * rad, rr(.12, .3) * s, z + Math.sin(a) * rad, 0, 0, 0, 1, .78, 1));
      }
      (kind === 'aut' ? AUT : BUSH).push.apply(kind === 'aut' ? AUT : BUSH, parts);
      contactShadow(scene, x, z, .7 * s, { batch: true });
      var caps = [];
      for (var j = 0; j < 2; j++) caps.push(xform(new T.SphereGeometry(.2 * s, 8, 6), x + rr(-.2, .2), .38 * s, z + rr(-.2, .2), 0, 0, 0, 1, .35, 1));
      SNOWR.push.apply(SNOWR, caps);
    }
    // 各分区留给建筑和路的空地
    function blocked(x, z) {
      if (x > -80 && x < -18 && z > -64 && z < -16) return true;   // 小镇（搬过来之后的街区）
      if (x > 56 && x < 122 && z > -56 && z < -6) return true;       // 农田
      if (x > 0 && x < 48 && z > -86 && z < -44) return true;        // 谷仓
      if (x > 62 && x < 128 && z > 2 && z < 48) return true;         // 鸡舍 + 牛棚
      if (x > 26 && x < 106 && z > -118 && z < -70) return true;      // 工厂
      if (x > -136 && x < -70 && z > 4 && z < 80) return true;       // 云雾居民区
      if (Math.hypot(x - LOCK_WX, z - LOCK_WZ) < 13) return true;   // 锁周围别长树
      if (Math.hypot(x - SIGN_WX, z - SIGN_WZ) < 12) return true;   // 牌子周围别长树
      if (x > -30 && x < 48 && z > -24 && z < 44) return true;       // 广场 + 市场
      if (x > -24 && x < 92 && z > 104 && z < 168) return true;      // 码头 + 灯塔
      if (x > -134 && x < -84 && z > -36 && z < 2) return true;      // 果园
      if (x > -64 && x < -18 && z > 30 && z < 74) return true;       // 小屋
      if (Math.hypot(x - POND.x, z - POND.z) < POND.r + 5) return true;  // 池塘
      if (riverDist(x, z) < 7.5) return true;                       // 河里不长树
      return false;
    }
    // 成片的树（密林和空草地交错）
    var CLUSTERS = [
      // 外圈：沿海的一圈树（远看是岛的天际线）
      [-132, -60, 13], [-128, -18, 12], [-124, 92, 13], [-104, -108, 12], [-88, -126, 12],
      [-60, -126, 12], [-30, -130, 12], [-2, -134, 12], [28, -130, 12], [58, -124, 12],
      [94, -108, 13], [124, -88, 13], [136, -54, 12], [138, -16, 12], [130, 26, 11],
      [136, 62, 12], [120, 98, 12], [94, 130, 12], [58, 134, 12], [24, 138, 12],
      [-10, 134, 12], [-44, 130, 12], [-74, 122, 12], [-100, 114, 12], [-120, 100, 12],
      [-140, 26, 11], [-142, -8, 12], [-140, -44, 11], [-64, 96, 11], [-38, 110, 10],
      [52, 100, 10], [-120, -92, 11], [112, 58, 10], [-8, -118, 10], [46, -116, 10],
      [84, -116, 10], [-46, -116, 10], [16, 122, 10], [-52, 124, 10], [110, 84, 9],
      // 岛内：几片小林子，把空地断开
      [-62, -100, 8], [-40, -102, 7], [-16, -98, 7], [-78, -10, 7], [-56, 16, 7],
      [18, -12, 6], [-14, 24, 6], [46, 54, 7], [22, 68, 7], [-30, -6, 6],
      [-88, -76, 6], [-16, -74, 6], [-92, -34, 6], [-6, -36, 5]
    ];
    CLUSTERS.forEach(function (c) {
      // 岛心保留成片的树林；到了外圈（草坡）就改成灌木丛 ——
      // 远处要开阔，天际线不能被一堵树墙堵死
      var outer = Math.hypot(c[0], c[1]) > 100;
      for (var i = 0; i < c[2]; i++) {
        var x = c[0] + rr(-8, 8), z = c[1] + rr(-8, 8);
        if (blocked(x, z)) continue;
        if (!insideIsland(x, z, 8)) continue;
        if (outer) {
          if (i % 3 === 0) roundTree(x, z, rr(.95, 1.3), 'round');   // 沿海也有树，天际线才不空
          else bush(x, z, rr(1.1, 1.9), i % 3 === 0 ? 'aut' : 'round');
        } else {
          if (i % 4 === 0) pineTree(x, z, rr(1.2, 1.9));
          else roundTree(x, z, rr(1.1, 1.7), 'round');
        }
      }
    });
    // 草地上零星几棵
    [[-46, 14], [-36, -6], [22, 30], [46, 10], [-10, 48], [-50, -8], [66, 12], [-84, 8], [18, -8], [98, -20],
     [-70, -92], [86, -62], [116, 60], [-24, -104], [-128, -104], [46, 104], [-52, 78], [56, -30], [-96, -50]].forEach(function (p) {
      if (blocked(p[0], p[1])) return;
      roundTree(p[0], p[1], rr(1.1, 1.5), 'round');
    });
    // 几棵秋天的树
    [[-62, -126], [-36, 40], [58, 78], [126, -70], [-128, 6], [26, 112], [96, 104]].forEach(function (p) {
      if (blocked(p[0], p[1])) return;
      roundTree(p[0], p[1], rr(1.1, 1.5), 'aut');
    });
    // 灌木
    [[-46, 24], [-30, -18], [18, 18], [40, -2], [-13, 33], [-60, -8], [82, 6], [-112, 4], [13, 40], [-68, -120], [60, -104], [95, -104], [-30, 96], [8, 100]].forEach(function (p, i) {
      if (blocked(p[0], p[1])) return;
      bush(p[0], p[1], rr(1, 1.4), i % 4 === 0 ? 'aut' : 'round');
    });
    // —— 草地上的零碎：整座岛看过去不能是一大片空草 ——
    // 小灌木 / 花丛 / 小石子 / 长椅，都按材质合并，不增加 draw call
    (function () {
      var PEBBLE = [], LEAFY = [], BLOSSOM = [[], [], []];
      // 先撒一批「种子点」，零碎围着这些点长 —— 比满地平铺自然得多
      var SPOTS = [];
      for (var sp = 0; sp < 330; sp++) {
        var sa = rr(0, 6.28), srad = rr(16, coastR(sa) - 13);
        SPOTS.push([Math.cos(sa) * srad, Math.sin(sa) * srad]);
      }
      function spot() {                       // 草地上一个没被房子占掉的位置
        for (var t = 0; t < 30; t++) {
          var p = SPOTS[Math.floor(rr(0, SPOTS.length))];
          var a = rr(0, 6.28), rad = rr(0, 9);
          var x = p[0] + Math.cos(a) * rad, z = p[1] + Math.sin(a) * rad;
          if (!insideIsland(x, z, 10)) continue;
          if (blocked(x, z)) continue;
          return { x: x, z: z };
        }
        return null;
      }
      // 小灌木
      for (var i = 0; i < 1000; i++) {
        var p = spot(); if (!p) continue;
        var s = rr(1, 1.8);
        for (var k = 0; k < 3; k++) {
          var a2 = rr(0, 6.28), rad2 = rr(.04, .24);
          LEAFY.push(xform(new T.IcosahedronGeometry(rr(.2, .34) * s, 0),
            p.x + Math.cos(a2) * rad2, rr(.1, .26) * s, p.z + Math.sin(a2) * rad2, 0, 0, 0, 1, .78, 1));
        }
        contactShadow(scene, p.x, p.z, .6 * s, { batch: true });
        SNOWR.push(xform(new T.SphereGeometry(.2 * s, 8, 6), p.x + rr(-.16, .16), .34 * s, p.z + rr(-.16, .16), 0, 0, 0, 1, .35, 1));
      }
      // 花丛：一小簇绿底 + 两三颗花苞
      for (var f = 0; f < 780; f++) {
        var q = spot(); if (!q) continue;
        var ss = rr(.9, 1.5);
        for (var m = 0; m < 3; m++) {
          var a3 = rr(0, 6.28), rad3 = rr(.04, .2);
          LEAFY.push(xform(new T.IcosahedronGeometry(rr(.14, .22) * ss, 0),
            q.x + Math.cos(a3) * rad3, rr(.08, .18) * ss, q.z + Math.sin(a3) * rad3, 0, 0, 0, 1, .8, 1));
        }
        for (var b = 0; b < 3; b++) {
          var c3 = Math.floor(rr(0, 3));
          BLOSSOM[c3].push(xform(new T.SphereGeometry(rr(.1, .15), 6, 5),
            q.x + rr(-.16, .16), rr(.2, .34) * ss, q.z + rr(-.16, .16), 0, 0, 0, 1, .8, 1));
        }
        contactShadow(scene, q.x, q.z, .34 * ss, { batch: true });
      }
      // 小石子
      for (var r = 0; r < 1550; r++) {
        var w = spot(); if (!w) continue;
        PEBBLE.push(xform(new T.SphereGeometry(rr(.11, .26), 6, 4),
          w.x + rr(-.55, .55), rr(.02, .06), w.z + rr(-.55, .55), 0, rr(0, 3), 0, 1, .55, 1));
      }
      // —— 草坡上再撒一层 ——
      // 外圈是坡，光秃秃一片绿不好看：灌木、野花、碎石都铺上，坡才有层次
      for (var sb = 0; sb < 1150; sb++) {
        var a4 = rr(0, 6.28), rad4 = rr(58, coastR(a4) - 8);
        var sx = Math.cos(a4) * rad4, sz = Math.sin(a4) * rad4;
        if (blocked(sx, sz)) continue;
        var ss2 = rr(.9, 2.1);
        for (var sb2 = 0; sb2 < 3; sb2++) {
          var a5 = rr(0, 6.28), rad5 = rr(.05, .3);
          LEAFY.push(xform(new T.IcosahedronGeometry(rr(.22, .4) * ss2, 0),
            sx + Math.cos(a5) * rad5, rr(.1, .3) * ss2, sz + Math.sin(a5) * rad5, 0, 0, 0, 1, .78, 1));
        }
        contactShadow(scene, sx, sz, .6 * ss2, { batch: true });
        SNOWR.push(xform(new T.SphereGeometry(.2 * ss2, 8, 6), sx + rr(-.16, .16), .36 * ss2, sz + rr(-.16, .16), 0, 0, 0, 1, .35, 1));
      }
      // 坡上的小野花
      for (var sf = 0; sf < 820; sf++) {
        var a6 = rr(0, 6.28), rad6 = rr(58, coastR(a6) - 10);
        var fx = Math.cos(a6) * rad6, fz = Math.sin(a6) * rad6;
        if (blocked(fx, fz)) continue;
        for (var sf2 = 0; sf2 < 3; sf2++) {
          LEAFY.push(xform(new T.IcosahedronGeometry(rr(.14, .22) * 1.5, 0),
            fx + rr(-.2, .2), rr(.08, .18), fz + rr(-.2, .2), 0, 0, 0, 1, .8, 1));
        }
        var cc = Math.floor(rr(0, 3));
        for (var sb3 = 0; sb3 < 3; sb3++) {
          BLOSSOM[cc].push(xform(new T.SphereGeometry(rr(.1, .15), 6, 5),
            fx + rr(-.16, .16), rr(.2, .34), fz + rr(-.16, .16), 0, 0, 0, 1, .8, 1));
        }
        contactShadow(scene, fx, fz, .34, { batch: true });
      }
      put(LEAFY, MT.leafRound);
      put(PEBBLE, MT.pebble);
      for (var c4 = 0; c4 < 3; c4++) put(BLOSSOM[c4], MT.flowerPetal[c4], { cast: false });

      // —— 长椅：路边、广场边、屋前都摆几张，空地就不空得发慌 ——
      var BENCHES = [
        [9, 13, .6], [-10, 15, -.5], [13, -15, 2.4], [-12, -13, .9],
        [-25, 7, 1.2], [25, 5, -1.4], [-33, 45, .4], [-46, 33, 2.1],
        [-63, 3, .2], [-82, 24, 1.6], [41, -22, .8], [53, 13, -2.2],
        [11, 72, .3], [21, 98, 1.1], [87, -35, 2.6], [93, 21, -1.1],
        [-67, -50, .9], [31, -67, 2.3], [-30, 21, -.4], [5, -35, 1.4],
        [-86, -30, 2.0], [60, -70, .5], [-24, 60, 1.8], [16, -46, .2],
        [-41, 71, .5], [-29, 95, 2.2], [4, 87, -.8], [-53, 54, 1.3], [12, 60, 2.5]
      ];
      BENCHES.forEach(function (b) {
        if (blocked(b[0], b[1])) return;
        if (!insideIsland(b[0], b[1], 10)) return;
        var bg = new T.Group(); bg.position.set(b[0], 0, b[1]); bg.rotation.y = b[2]; g.add(bg);
        var seat = xform(new T.BoxGeometry(2.6, .16, .62), 0, .62, 0);
        var back = xform(new T.BoxGeometry(2.6, .52, .12), 0, 1.04, -.26);
        var legs = [];
        [-1.1, 1.1].forEach(function (lx) {
          legs.push(xform(new T.BoxGeometry(.14, .62, .5), lx, .31, 0));
          legs.push(xform(new T.BoxGeometry(.14, .6, .12), lx, .88, -.26));
        });
        bg.add(mergeMesh([seat, back].concat(legs), MT.deck));
        contactShadow(scene, b[0], b[1], 1.7, { batch: true });
      });
    })();
    // —— 合并 ——
    function put(list, mat, o) {
      if (!list.length) return;
      var m = mergeMesh(list, mat, o);
      g.add(m);
      return m;
    }
    put(BARK, MT.bark);
    put(ROUND, MT.leafRound);
    put(PINE, MT.leafPine);
    put(AUT, MT.leafAutumn);
    put(BUSH, MT.leafRound);
    var s1 = put(SNOWR, MT.snow, { cast: false }); if (s1) { s1.visible = false; snowMeshes.push(s1); }
    var s2 = put(SNOWP, MT.snow, { cast: false }); if (s2) { s2.visible = false; snowMeshes.push(s2); }
    return g;
  }

  /* ==================== 新增：市场摊位 / 布告栏 / 云雾里的居民房 ==================== */
  function buildMarket() {
    var g = new T.Group(); scene.add(g);
    var stalls = [
      { x: 26, z: 27, r: .12, c: 0xc25b4a },
      { x: 34.5, z: 24.5, r: -.22, c: 0x4d7fa8 },
      { x: 30, z: 33.5, r: .55, c: 0xd0a34a },
      { x: 38.5, z: 31, r: -.5, c: 0x6d8f5c }
    ];
    var stripeMats = {};
    stalls.forEach(function (st) {
      var s = new T.Group(); s.position.set(st.x, 0, st.z); s.rotation.y = st.r; g.add(s);
      [[-1.15, -.85], [1.15, -.85], [-1.15, .85], [1.15, .85]].forEach(function (p) {
        addMesh(s, new T.BoxGeometry(.11, 2.15, .11), MT.wood, p[0], 1.07, p[1]);
      });
      addMesh(s, new T.BoxGeometry(2.7, .85, 1.05), MT.wood, 0, .42, .35);
      addMesh(s, new T.BoxGeometry(2.9, .12, 1.25), MT.woodDark, 0, .9, .35);
      // 条纹遮阳棚：两色相间，微微前倾
      if (!stripeMats[st.c]) stripeMats[st.c] = stdMat(st.c, { rough: .8, side: T.DoubleSide });
      var white = MT.laundry;
      for (var i = 0; i < 7; i++) {
        var w = new T.BoxGeometry(.42, .06, 2.1);
        var mm = (i % 2 === 0) ? stripeMats[st.c] : white;
        var sl = addMesh(s, w, mm, -1.26 + i * .42, 2.2, -.1);
        sl.rotation.x = .16;
      }
      addMesh(s, new T.BoxGeometry(3.1, .1, .12), MT.woodDark, 0, 2.06, -1.1);
      addMesh(s, new T.BoxGeometry(.7, .5, .6), MT.crate, -.7, 1.2, .3);
      addMesh(s, new T.BoxGeometry(.55, .42, .5), MT.crate, .55, 1.16, .3);
      var fruit = [];
      for (var f = 0; f < 7; f++) {
        fruit.push(xform(new T.SphereGeometry(.13, 7, 6), -.7 + rr(-.2, .2), 1.5, .3 + rr(-.18, .18), 0, 0, 0, 1, .8, 1));
        fruit.push(xform(new T.SphereGeometry(.12, 7, 6), .55 + rr(-.16, .16), 1.44, .3 + rr(-.16, .16), 0, 0, 0, 1, .8, 1));
      }
      if (fruit.length) s.add(mergeMesh(fruit, MT.fruit, { cast: false }));
      contactShadow(g, st.x, st.z, 1.9, { opacity: .5 });
    });
    return g;
  }
  // 布告栏：广场上的告示牌
  function buildNotice() {
    var g = new T.Group(); scene.add(g);
    var b = new T.Group(); b.position.set(3.4, 0, -3.2); b.rotation.y = .35; g.add(b);
    addMesh(b, new T.BoxGeometry(.14, 2.2, .14), MT.woodDark, -.95, 1.1, 0);
    addMesh(b, new T.BoxGeometry(.14, 2.2, .14), MT.woodDark, .95, 1.1, 0);
    addMesh(b, new T.BoxGeometry(2.3, 1.5, .12), MT.wood, 0, 1.55, 0);
    addMesh(b, new T.BoxGeometry(2.5, .13, .3), MT.roofBrown, 0, 2.38, .06);
    var papers = [];
    papers.push(xform(new T.PlaneGeometry(.72, .95), -.42, 1.55, .07, 0, 0, 0));
    papers.push(xform(new T.PlaneGeometry(.62, .8), .35, 1.62, .07, 0, 0, -.06));
    papers.push(xform(new T.PlaneGeometry(.5, .66), .18, 1.2, .07, 0, 0, .04));
    g.add(mergeMesh(papers, stdMat(0xf2ece0, { rough: .9, side: T.DoubleSide }), { cast: false }));
    contactShadow(g, 3.4, -3.2, 1.5, { opacity: .5 });
    return g;
  }
  // 云雾里的一片居民房（先看不全，等解锁）
  function buildMistHouses() {
    var g = new T.Group(); scene.add(g);
    var ps = [[-118, 26], [-108, 46], [-96, 18], [-88, 54], [-76, 34], [-112, 66], [-84, 14]];
    ps.forEach(function (p, i) {
      var h = new T.Group(); h.position.set(p[0], 0, p[1]); h.rotation.y = rr(0, 6.28); g.add(h);
      var W = 3.4, D = 3.0, H = 2.6;
      addMesh(h, new T.BoxGeometry(W + .2, .28, D + .2), MT.stone, 0, .14, 0);
      addMesh(h, new T.BoxGeometry(W, H, D), i % 2 ? MT.wallBeige : MT.wallCream, 0, H / 2 + .28, 0);
      var slope = Math.atan2(1.2, D / 2 + .2), len = Math.hypot(1.2, D / 2 + .2) + .3;
      [1, -1].forEach(function (s2) {
        roofSlab(h, W + .5, len, i % 3 ? MT.roofBrown : MT.roofClay, 0, H + .28 + .6, s2 * (D / 4 + .1), s2 * slope, .15);
      });
      addMesh(h, new T.BoxGeometry(W + .5, .13, .26), MT.roofDeep, 0, H + 1.5, 0);
      addChimney(h, W / 2 - .5, H + 1.2, -.4, .38);
      addDoor(h, { x: 0, y: .28, z: D / 2 + .03, w: .8, h: 1.8, doorMat: MT.doorGreen, trimMat: MT.trim });
      contactShadow(g, p[0], p[1], 2.4, { opacity: .45 });
    });
    return g;
  }
  /* ==================== 场景：农场里的鸡舍和牛棚（带围栏） ==================== */
  function buildFarm() {
    var g = new T.Group(); scene.add(g);
    var posts = [], rails = [];
    function fence(x1, z1, x2, z2, h) {
      var len = Math.hypot(x2 - x1, z2 - z1), n = Math.max(2, Math.round(len / 1.7));
      var ang = Math.atan2(x2 - x1, z2 - z1);
      for (var i = 0; i <= n; i++) {
        var t = i / n, px = lerp(x1, x2, t), pz = lerp(z1, z2, t);
        posts.push(xform(new T.BoxGeometry(.1, h || 1.1, .1), px, (h || 1.1) / 2, pz, 0, ang, 0));
        if (i < n) {
          var mx = lerp(x1, x2, (i + .5) / n), mz = lerp(z1, z2, (i + .5) / n);
          rails.push(xform(new T.BoxGeometry(.07, .09, len / n), mx, (h || 1.1) * .78, mz, 0, ang, 0));
          rails.push(xform(new T.BoxGeometry(.07, .09, len / n), mx, (h || 1.1) * .42, mz, 0, ang, 0));
        }
      }
    }
    // —— 鸡舍 ——
    var coop = new T.Group(); coop.position.set(6, 0, -28); coop.scale.setScalar(1.3); g.add(coop);
    addMesh(coop, new T.BoxGeometry(4.2, 1.8, 3.2), MT.barn, 0, .9, 0);
    addMesh(coop, new T.BoxGeometry(4.7, .22, 3.6), MT.barnRoof, 0, 1.9, 0);
    addMesh(coop, new T.BoxGeometry(1.1, .95, .12), MT.doorDark, 0, .48, 1.62);
    addMesh(coop, new T.BoxGeometry(.8, .7, .1), MT.barnTrim, 1.3, 1.2, 1.62);
    var ramp = addMesh(coop, new T.BoxGeometry(.9, .08, 1.8), MT.deck, 0, .2, 2.2);
    ramp.rotation.x = .5;
    contactShadow(g, 6, -28, 3, { opacity: .45 });
    // 鸡舍围栏
    fence(1.5, -32, 10.5, -32, .9); fence(1.5, -32, 1.5, -24, .9);
    fence(10.5, -32, 10.5, -24, .9); fence(1.5, -24, 10.5, -24, .9);
    // —— 牛棚 ——
    var shed = new T.Group(); shed.position.set(50, 0, -28); shed.scale.setScalar(1.3); g.add(shed);
    addMesh(shed, new T.BoxGeometry(6.4, 2.6, 4.2), MT.barn, 0, 1.3, 0);
    var sr = addMesh(shed, new T.BoxGeometry(7, .22, 4.8), MT.barnRoof, 0, 2.7, 0);
    sr.rotation.x = .06;
    [-1.8, 0, 1.8].forEach(function (px) {
      addMesh(shed, new T.BoxGeometry(.16, 2.2, .16), MT.woodDark, px, 1.1, 2.05);
    });
    addMesh(shed, new T.BoxGeometry(6.4, .16, .16), MT.woodDark, 0, 2.1, 2.05);
    contactShadow(g, 50, -28, 4.5, { opacity: .45 });
    // 牛棚围栏
    fence(44, -32, 56, -32, 1.2); fence(44, -32, 44, -23, 1.2);
    fence(56, -32, 56, -23, 1.2); fence(44, -23, 56, -23, 1.2);
    g.add(mergeMesh(posts, MT.fenceWood));
    g.add(mergeMesh(rails, MT.fenceWood));
    // —— 牛 ——
    var cow = new T.Group(); cow.position.set(48, 0, -26.5); cow.rotation.y = .6; cow.scale.setScalar(1.05); g.add(cow);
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
    contactShadow(g, cow.position.x, cow.position.z, 1.2, { opacity: .4 });
    cows.push({ g: cow, x: cow.position.x, z: cow.position.z, t: 0, dir: .6 });
    // —— 鸡 ——
    for (var i = 0; i < 4; i++) {
      var h = new T.Group();
      var hx = 6 + rr(-3, 3), hz = -28 + rr(-2.4, 2.4);
      h.position.set(hx, 0, hz); h.scale.setScalar(1.25); g.add(h);
      addMesh(h, new T.SphereGeometry(.17, 8, 6), MT.hen, 0, .3, 0);
      addMesh(h, new T.SphereGeometry(.1, 8, 6), MT.hen, .15, .44, 0);
      addMesh(h, new T.ConeGeometry(.04, .1, 5), MT.beak, .25, .42, 0).rotation.z = -Math.PI / 2;
      addMesh(h, new T.SphereGeometry(.045, 6, 5), MT.comb, .13, .52, 0);
      addMesh(h, new T.CylinderGeometry(.015, .015, .18, 5), MT.beak, .03, .12, .06);
      addMesh(h, new T.CylinderGeometry(.015, .015, .18, 5), MT.beak, .03, .12, -.06);
      contactShadow(g, hx, hz, .3, { opacity: .35 });
      hens.push({ g: h, x: hx, z: hz, t: rr(0, 6), dir: rr(0, 6.28), sp: rr(.25, .45) });
    }
    return g;
  }

  /* ==================== 场景：果园（南边那片空草地） ==================== */
  function buildOrchard() {
    var g = new T.Group(); scene.add(g);
    var BARK = [], LEAF = [], FRUIT = [], SNOW = [];
    var COLS = [22, 30.5, 39, 47.5, 56], ROWS = [48, 58, 68, 78];
    for (var ci = 0; ci < COLS.length; ci++) {
      for (var ri = 0; ri < ROWS.length; ri++) {
        var x = COLS[ci] + rr(-.7, .7), z = ROWS[ri] + rr(-.7, .7);
        var s = rr(1.15, 1.42);
        var th = 1.5 * s;
        BARK.push(xform(new T.CylinderGeometry(.14 * s, .24 * s, th, 7), x, th / 2, z));
        for (var i = 0; i < 6; i++) {
          var a = rr(0, 6.28), rad = rr(.05, .62) * s;
          var hh = (i / 6) * .95 * s;
          var r = rr(.46, .72) * s * (1 - hh / (2.2 * s));
          LEAF.push(xform(new T.IcosahedronGeometry(r, 0),
            x + Math.cos(a) * rad, th - .1 * s + hh, z + Math.sin(a) * rad, 0, 0, 0, 1, .86, 1));
          SNOW.push(xform(new T.SphereGeometry(r * .42, 7, 5),
            x + Math.cos(a) * rad, th - .1 * s + hh + r * .5, z + Math.sin(a) * rad, 0, 0, 0, 1, .32, 1));
        }
        for (var f2 = 0; f2 < 5; f2++) {
          FRUIT.push(xform(new T.SphereGeometry(.09, 6, 5),
            x + rr(-.72, .72) * s, th + rr(.2, .8) * s, z + rr(-.72, .72) * s));
        }
        contactShadow(g, x, z, 1.3 * s, { batch: true });
      }
    }
    g.add(mergeMesh(BARK, MT.bark));
    g.add(mergeMesh(LEAF, MT.leafRound));
    g.add(mergeMesh(FRUIT, MT.fruit));
    var sm = mergeMesh(SNOW, MT.snow, { cast: false }); sm.visible = false; snowMeshes.push(sm);
    // 果园的小工具房 + 果筐 + 手推车（集中在房子边上，别散在空地）
    var shed = new T.Group(); shed.position.set(17, 0, 44); shed.rotation.y = .5; shed.scale.setScalar(1.15); g.add(shed);
    addMesh(shed, new T.BoxGeometry(4.4, 2.6, 3.4), MT.wood, 0, 1.3, 0);
    var slope = Math.atan2(.9, 1.7), len = Math.hypot(.9, 1.7) + .3;
    [1, -1].forEach(function (s) {
      roofSlab(shed, 5, len, MT.roofClay, 0, 2.6 + .45, s * .85, s * slope, .14);
    });
    addMesh(shed, new T.BoxGeometry(1.3, 1.8, .12), MT.doorDark, 0, .9, 1.72);
    contactShadow(g, 17, 44, 3.2, { opacity: .45 });
    [[20.4, 45.6, .3], [21.6, 47.4, -.5], [19.6, 48.2, 1.1]].forEach(function (c) {
      var crate = addMesh(g, new T.BoxGeometry(1.15, .85, 1.15), MT.crate, c[0], .43, c[1]);
      crate.rotation.y = c[2];
      contactShadow(g, c[0], c[1], .8, { opacity: .4 });
    });
    // 手推车
    var cart = new T.Group(); cart.position.set(23.5, 0, 44.8); cart.rotation.y = -.7; g.add(cart);
    addMesh(cart, new T.BoxGeometry(1.6, .5, 1.05), MT.deck, 0, .72, 0);
    addMesh(cart, new T.CylinderGeometry(.42, .42, .16, 12), MT.woodDark, 0, .42, 0).rotation.z = Math.PI / 2;
    addMesh(cart, new T.BoxGeometry(.12, .12, 1.9), MT.wood, 0, .5, 1.4);
    contactShadow(g, 23.5, 44.8, 1.2, { opacity: .4 });
    return g;
  }

  /* ==================== 场景：加工区（一排工厂 + 头顶产品气泡） ==================== */
  function buildFactories() {
    var g = new T.Group(); scene.add(g);
    var F = [
      { name: '饲料厂', wall: MT.wallBeige, roof: MT.roofDeep, prod: 0xb8735c, shape: 'box' },
      { name: '面包厂', wall: MT.wallCream, roof: MT.roofClay, prod: 0xd8a86a, shape: 'bread' },
      { name: '乳品厂', wall: MT.wallBlue, roof: MT.roofBrown, prod: 0xe4ecf0, shape: 'can' },
      { name: '纺织厂', wall: MT.wallBrick, roof: MT.roofDeep, prod: 0xd28a95, shape: 'roll' }
    ];
    F.forEach(function (k, i) {
      var x = -20 + i * 17, z = -78;
      var f = new T.Group(); f.position.set(x, 0, z); g.add(f);
      var W = 13, D = 11, H = 4.4, RISE = 1.5;
      contactShadow(g, x, z, 9.5, { opacity: .5 });
      addMesh(f, new T.BoxGeometry(W + .3, .3, D + .3), MT.stone, 0, .15, 0);
      addMesh(f, new T.BoxGeometry(W, H, D), k.wall, 0, H / 2 + .3, 0);
      var slope = Math.atan2(RISE, D / 2 + .2), len = Math.hypot(RISE, D / 2 + .2) + .42;
      [1, -1].forEach(function (s) {
        roofSlab(f, W + .5, len, k.roof, 0, H + .3 + RISE / 2 + .05, s * (D / 4 + .1), s * slope, .18);
      });
      addMesh(f, new T.BoxGeometry(W + .5, .14, .3), k.roof, 0, H + .3 + RISE + .08, 0);
      // 正面：大卷帘门 + 窗 + 招牌
      addMesh(f, new T.BoxGeometry(4.6, 3.4, .14), MT.metal, -2.2, 2.0, D / 2 + .05);
      var slats = [];
      for (var q = 0; q < 7; q++) slats.push(xform(new T.BoxGeometry(4.4, .06, .1), -2.2, .72 + q * .42, D / 2 + .12));
      f.add(mergeMesh(slats, MT.woodDark));
      addWindow(f, { x: 3.4, y: 2.7, z: D / 2 + .04, w: 1.6, h: 1.3, frameMat: MT.trim, glassMat: MT.glass });
      addWindow(f, { x: 3.4, y: 4.7, z: D / 2 + .04, w: 1.6, h: 1.0, frameMat: MT.trim, glassMat: MT.glass });
      addMesh(f, new T.PlaneGeometry(4.6, 1.2), stdMat(null, { map: mkTex(texSign([k.name], '#f3ead9', '#6b4a3a', 512, 140), 1, 1), rough: .8 }), 1.6, 6.1, D / 2 + .1);
      // 烟囱 + 管道
      addMesh(f, new T.CylinderGeometry(.3, .38, 3.4, 10), MT.brick, -W / 2 + 1.2, H + RISE + 1.5, -1.6);
      addMesh(f, new T.CylinderGeometry(.3, .38, .16, 10), MT.stoneDark, -W / 2 + 1.2, H + RISE + 3.25, -1.6);
      var pipe = [];
      pipe.push(xform(new T.CylinderGeometry(.22, .22, 4.6, 8), W / 2 - 1.6, H + 1.1, -D / 2 + 1.4, 0, 0, Math.PI / 2));
      f.add(mergeMesh(pipe, MT.metal));
      // 头顶的产品气泡
      var bub = new T.Group(); bub.position.set(0, H + RISE + 4.2, 0); f.add(bub);
      var bm = new T.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: .42, depthWrite: false });
      addMesh(bub, new T.SphereGeometry(1.8, 16, 12), bm, 0, 0, 0, { cast: false });
      var pm = stdMat(k.prod, { rough: .8, emissive: k.prod, ei: .22 });
      if (k.shape === 'box') {
        addMesh(bub, new T.BoxGeometry(.9, .7, .9), pm, 0, 0, 0, { cast: false });
        addMesh(bub, new T.BoxGeometry(.5, .45, .5), pm, .55, .55, .2, { cast: false });
      } else if (k.shape === 'bread') {
        var bg = addMesh(bub, new T.SphereGeometry(.62, 12, 10), pm, 0, 0, 0, { cast: false });
        bg.scale.set(1.4, .8, 1);
      } else if (k.shape === 'can') {
        addMesh(bub, new T.CylinderGeometry(.36, .38, .95, 12), pm, 0, 0, 0, { cast: false });
        addMesh(bub, new T.CylinderGeometry(.2, .26, .18, 12), pm, 0, .55, 0, { cast: false });
      } else {
        var rl = addMesh(bub, new T.CylinderGeometry(.4, .4, 1.1, 12), pm, 0, 0, 0, { cast: false });
        rl.rotation.z = Math.PI / 2;
      }
    });
    return g;
  }

  /* ==================== 场景：海边（码头、小船、灯塔） ==================== */
  function buildCoast() {
    var g = new T.Group(); scene.add(g);
    // —— 码头在南岸：一座木栈桥从岸上一直伸到海里 ——
    var A = 1.45;                                  // 方位角（弧度），偏南
    var cr = coastR(A);
    var ux = Math.cos(A), uz = Math.sin(A);         // 朝外海的方向
    var sx = -uz, sz = ux;                          // 沿岸的方向
    function at(r, side) { return [ux * r + sx * side, uz * r + sz * side]; }
    var pier = new T.Group();
    var p0 = at(cr - 10, 0);
    pier.position.set(p0[0], 0, p0[1]);
    pier.rotation.y = Math.PI / 2 - A;              // 局部 +Z 指向外海
    g.add(pier);
    var deck = [], piles = [], rails = [];
    for (var i = 0; i < 30; i++) {
      var lz = i * 1.45 - 6;
      deck.push(xform(new T.BoxGeometry(4.4, .22, 1.42), 0, .8, lz));
      if (i % 2 === 0) [-1.9, 1.9].forEach(function (ox) {
        piles.push(xform(new T.CylinderGeometry(.18, .22, 9, 8), ox, -3.6, lz));
      });
    }
    [-1.9, 1.9].forEach(function (ox) {
      rails.push(xform(new T.BoxGeometry(.14, .14, 44), ox, 1.75, 16.5));
      for (var j = 0; j <= 20; j++) rails.push(xform(new T.BoxGeometry(.14, 1.05, .14), ox, 1.3, -6 + j * 2.2));
    });
    pier.add(mergeMesh(deck, MT.deck));
    pier.add(mergeMesh(piles, MT.woodDark));
    pier.add(mergeMesh(rails, MT.fenceWhite));
    // 栈桥根部往岛上接一小段土路
    var walk = [];
    for (var w = 0; w < 9; w++) walk.push(xform(new T.BoxGeometry(3.4, .14, 2.2), 0, .78, -6 - w * 2.1));
    pier.add(mergeMesh(walk, MT.soil));
    // 栈桥尽头一盏灯
    var pl = new T.Group(); pl.position.set(0, .9, 33); pier.add(pl);
    addMesh(pl, new T.CylinderGeometry(.16, .2, 3.4, 8), MT.metal, 0, 1.7, 0);
    addMesh(pl, new T.BoxGeometry(.9, .7, .9), MT.lampGlass, 0, 3.6, 0);
    addMesh(pl, new T.ConeGeometry(.85, .5, 4), MT.metal, 0, 4.2, 0);

    // —— 小船：漂在栈桥外面的海上 ——
    function boat(r, side, rot, col) {
      var q = at(r, side);
      var b = new T.Group(); b.position.set(q[0], SEA_Y + .35, q[1]); b.rotation.y = rot; g.add(b);
      var hull = addMesh(b, new T.SphereGeometry(1.2, 12, 8), stdMat(col, { rough: .8 }), 0, .1, 0, { cast: true });
      hull.scale.set(.58, .44, 1.45);
      addMesh(b, new T.BoxGeometry(.95, .1, 1.9), MT.deck, 0, .32, 0);
      addMesh(b, new T.CylinderGeometry(.06, .06, 2.4, 6), MT.wood, 0, 1.3, -.2);
      return b;
    }
    boat(cr + 16, -14, .6, 0x9c5a48);
    boat(cr + 24, 10, -.3, 0x5c7fa8);
    boat(cr + 12, 20, 1.2, 0xc79a3c);

    // —— 灯塔：南边海里的礁石上 ——
    var LA = A - .26, lcr = coastR(LA);
    var lq = [Math.cos(LA) * (lcr + 11), Math.sin(LA) * (lcr + 11)];
    var lt = new T.Group(); lt.position.set(lq[0], SEA_Y, lq[1]); g.add(lt);
    var rock = addMesh(lt, new T.IcosahedronGeometry(4.2, 0), MT.stoneDark, 0, .5, 0);
    rock.scale.set(1.25, .8, 1.15);
    addMesh(lt, new T.CylinderGeometry(1.6, 2.2, 10, 14), stdMat(0xf2ece0, { rough: .8 }), 0, 5.6, 0);
    var bands = [];
    for (var b = 0; b < 3; b++) bands.push(xform(new T.CylinderGeometry(1.88 - b * .16, 1.94 - b * .16, .85, 14), 0, 3.2 + b * 2.7, 0));
    lt.add(mergeMesh(bands, MT.doorRed));
    addMesh(lt, new T.CylinderGeometry(1.45, 1.45, .35, 14), MT.trim, 0, 10.7, 0);
    addMesh(lt, new T.CylinderGeometry(1.0, 1.0, 1.8, 12), MT.lampGlass, 0, 11.8, 0);
    addMesh(lt, new T.ConeGeometry(1.6, 1.3, 12), MT.doorRed, 0, 13.3, 0);
    addMesh(lt, new T.SphereGeometry(.18, 8, 6), MT.brass, 0, 14.1, 0);
    return g;
  }
  function buildRiver() {
    var g = new T.Group(); scene.add(g);
    var riverMat = stdMat(0x86a6b4, { rough: .3, metal: .1, transparent: true, opacity: .93, noGround: true });
    var bankMat = stdMat(0x8a7d63, { rough: .95, noGround: true });
    // 1) 折线加密
    var pts = [];
    for (var i = 0; i < RIVER2.length - 1; i++) {
      var a = RIVER2[i], b = RIVER2[i + 1];
      var n = Math.max(2, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / 4));
      for (var k = 0; k < n; k++) pts.push([lerp(a[0], b[0], k / n), lerp(a[1], b[1], k / n)]);
    }
    pts.push([RIVER2[RIVER2.length - 1][0], RIVER2[RIVER2.length - 1][1]]);
    // 2) 一直伸到水边为止
    var last = pts[pts.length - 1], prev = pts[pts.length - 2];
    var dx = last[0] - prev[0], dz = last[1] - prev[1], dl = Math.hypot(dx, dz) || 1;
    dx /= dl; dz /= dl;
    for (var e2 = 3; e2 <= 48; e2 += 3) {
      var q = [last[0] + dx * e2, last[1] + dz * e2];
      if (groundY(q[0], q[1]) < SEA_Y + .6) break;
      pts.push(q);
    }
    // 3) 铺成一条跟着坡走的带子
    var N = pts.length;
    function ribbon(off, lift, mat, flat) {
      var pv = [], pu = [], pi = [], cols = off.length;
      for (var i = 0; i < N; i++) {
        var p = pts[i];
        var pa = pts[Math.max(0, i - 1)], pb = pts[Math.min(N - 1, i + 1)];
        var tx = pb[0] - pa[0], tz = pb[1] - pa[1], tl = Math.hypot(tx, tz) || 1;
        tx /= tl; tz /= tl;
        var nx = -tz, nz = tx;
        var cy = groundY(p[0], p[1]);
        for (var c = 0; c < cols; c++) {
          var x = p[0] + nx * off[c], z = p[1] + nz * off[c];
          pv.push(x, (flat ? cy : groundY(x, z)) + lift, z);
          pu.push(i * .4, c * .5);
        }
      }
      for (var j = 0; j < N - 1; j++) {
        for (var c2 = 0; c2 < cols - 1; c2++) {
          var a0 = j * cols + c2, b0 = a0 + 1, c0 = a0 + cols, d0 = c0 + 1;
          pi.push(a0, b0, c0, b0, d0, c0);   // 绕向要朝上
        }
      }
      var geo = new T.BufferGeometry();
      geo.setAttribute('position', new T.BufferAttribute(new Float32Array(pv), 3));
      geo.setAttribute('uv', new T.BufferAttribute(new Float32Array(pu), 2));
      geo.setIndex(pi);
      geo.computeVertexNormals();
      var m = addMesh(g, geo, mat, 0, 0, 0, { cast: false });
      m.receiveShadow = true;
      return m;
    }
    // 河岸：一圈浅土
    ribbon([-4.6, -2.7, 2.7, 4.6], .05, bankMat, false);
    // 河水：中间窄窄一条
    ribbon([-2.5, 0, 2.5], .3, riverMat, true);
    // 木桥：正好架在东边那条路过河的地方
    var bi = 0, best = 1e9;
    for (var i2 = 0; i2 < N; i2++) {
      var dd = Math.hypot(pts[i2][0] - 42, pts[i2][1] + 3);
      if (dd < best) { best = dd; bi = i2; }
    }
    var bq = pts[bi], bn = pts[Math.min(N - 1, bi + 1)], bp = pts[Math.max(0, bi - 1)];
    var bang = Math.atan2(bn[0] - bp[0], bn[1] - bp[1]);
    var br = new T.Group();
    br.position.set(bq[0], groundY(bq[0], bq[1]), bq[1]);
    br.rotation.y = bang + Math.PI / 2;
    g.add(br);
    addMesh(br, new T.BoxGeometry(11, .3, 4.4), MT.deck, 0, .9, 0);
    var piles = [], rail = [];
    [-3.4, 0, 3.4].forEach(function (px) { [-1.8, 1.8].forEach(function (pz) { piles.push(xform(new T.CylinderGeometry(.2, .22, 4, 8), px, -1.2, pz)); }); });
    [-2, 2].forEach(function (pz) {
      rail.push(xform(new T.BoxGeometry(11, .12, .12), 0, 1.66, pz));
      rail.push(xform(new T.BoxGeometry(11, .1, .1), 0, 1.3, pz));
      for (var i3 = 0; i3 <= 7; i3++) rail.push(xform(new T.BoxGeometry(.12, .95, .12), -5.5 + i3 * 1.42, 1.4, pz));
    });
    br.add(mergeMesh(piles, MT.woodDark));
    br.add(mergeMesh(rail, MT.fenceWhite));
    contactShadow(g, br.position.x, br.position.z, 6, { opacity: .35 });
    return g;
  }
  function buildPond() {
    var g = new T.Group(); scene.add(g);
    var px = POND.x, pz = POND.z;
    var wy = POND.waterY;                      // 水面高度
    // 岸线半径：跟地形挖池子用的是同一个公式，水面边缘和岸线严丝合缝
    var RN = 56, EDGE = [], WR = [];
    for (var i = 0; i < RN; i++) {
      var ea = i / RN * Math.PI * 2;
      EDGE.push(pondEdgeR(ea));
      WR.push(pondWaterR(ea));
    }
    // 水面：边缘收在岸线里面一点，湿沙正好在水边冒出来，缝就被挡住了
    var wv = [px, wy, pz], wi = [], wuv = [0, 0];
    // 扇形要多画一个点（和第一个点重合），不然最后一块三角缺了，
    // 池面会留下一条从塘心到岸边的楔形缝，草皮就从缝里露出来 —— 像一条横带
    for (var i2 = 0; i2 <= RN; i2++) {
      var wa = i2 / RN * Math.PI * 2;
      var wr = WR[i2 % RN];
      wv.push(px + Math.cos(wa) * wr, wy, pz + Math.sin(wa) * wr);
      wuv.push(wv[1 + i2 * 3] / 5, wv[3 + i2 * 3] / 5);
    }
    for (var iw = 0; iw < RN; iw++) wi.push(0, iw + 2, iw + 1);   // 绕向要朝上
    var wgeo = new T.BufferGeometry();
    wgeo.setAttribute('position', new T.BufferAttribute(new Float32Array(wv), 3));
    wgeo.setAttribute('uv', new T.BufferAttribute(new Float32Array(wuv), 2));
    wgeo.setIndex(wi);
    wgeo.computeVertexNormals();
    var pondWater = stdMat(0x4e829f, { rough: .46, metal: .04, transparent: true, opacity: .95, noGround: true });
    var pondWaterMesh = addMesh(g, wgeo, pondWater, 0, 0, 0, { cast: false });
    pondWaterMesh.name = 'pond-water';
    // 岸边一圈湿沙：内圈沉在水下，外圈爬上坡。
    // 整圈都比地面高出 lift（高度贴图有量化误差，湿沙必须压过它，
    // 否则草皮会从湿沙缝里顶出来）。这条圈同时挡住了水面边缘的接缝。
    var sv = [], su = [], si = [];
    for (var j = 0; j < 2; j++) {
      for (var k = 0; k <= RN; k++) {
        var kk = k % RN;
        var a2 = kk / RN * Math.PI * 2;
        var rr3 = j === 0 ? WR[kk] - .4 : EDGE[kk] + 2.8;
        var x2 = px + Math.cos(a2) * rr3, z2 = pz + Math.sin(a2) * rr3;
        sv.push(x2, terrainJS(x2, z2) + POND.lift, z2);
        su.push(k / RN * 8, j * 2);
      }
    }
    for (var j2 = 0; j2 < 1; j2++) {
      for (var k2 = 0; k2 < RN; k2++) {
        var q0 = k2 * 2 + j2, q1 = k2 * 2 + j2 + 1, q2 = q0, q5 = q1;
        var q3 = (k2 + 1) * 2 + j2, q4 = (k2 + 1) * 2 + j2 + 1;
        si.push(q0, q3, q1, q1, q3, q4);
      }
    }
    var sgeo = new T.BufferGeometry();
    sgeo.setAttribute('position', new T.BufferAttribute(new Float32Array(sv), 3));
    sgeo.setAttribute('uv', new T.BufferAttribute(new Float32Array(su), 2));
    sgeo.setIndex(si);
    sgeo.computeVertexNormals();
    var sand = stdMat(0xbdae8f, { map: mkTex(texSand(), 1, 1), rough: .95, noGround: true });
    sand.map.wrapS = sand.map.wrapT = T.RepeatWrapping;
    var pondSandMesh = addMesh(g, sgeo, sand, 0, 0, 0, { cast: false });
    pondSandMesh.name = 'pond-sand';
    // 岸边一圈石头
    var rocks = [];
    for (var i3 = 0; i3 < 26; i3++) {
      var a3 = rr(0, 6.28), rad = pondEdgeR(a3) + rr(.4, 2.4);
      rocks.push(xform(new T.IcosahedronGeometry(rr(.35, .95), 0),
        px + Math.cos(a3) * rad, terrainJS(px + Math.cos(a3) * rad, pz + Math.sin(a3) * rad) + .1,
        pz + Math.sin(a3) * rad, rr(0, 3), rr(0, 3), rr(0, 3), 1, .6, 1));
    }
    if (rocks.length) g.add(mergeMesh(rocks, MT.rock, { cast: false }));
    // 几根芦苇
    var reeds = [];
    for (var r = 0; r < 22; r++) {
      var ra = rr(0, 6.28), rrad = pondEdgeR(ra) + rr(-1.6, .3);
      var rx = px + Math.cos(ra) * rrad, rz = pz + Math.sin(ra) * rrad;
      reeds.push(xform(new T.CylinderGeometry(.04, .07, rr(1.2, 2.2), 4), rx, terrainJS(rx, rz) + .6, rz, rr(-.2, .2), 0, rr(-.2, .2)));
    }
    if (reeds.length) g.add(mergeMesh(reeds, MT.veg, { cast: false }));
    return g;
  }
  function buildLocked() {
    var g = new T.Group(); scene.add(g);
    var cm = patchMat(new T.MeshBasicMaterial({ map: mkTex(texCloud(), 1, 1), transparent: true, opacity: .3, depthWrite: false, fog: false }));
    cm.userData.baseOpacity = .3;
    mistMats.push(cm);
    cm.map.wrapS = cm.map.wrapT = T.ClampToEdgeWrapping;
    // 最底下铺一整片柔纱，把整块地都罩住
    var vm = patchMat(new T.MeshBasicMaterial({ map: mkTex(texVeil(), 1, 1), transparent: true, opacity: .32, depthWrite: false, fog: false }));
    vm.userData.baseOpacity = .32;
    mistMats.push(vm);
    vm.map.wrapS = vm.map.wrapT = T.ClampToEdgeWrapping;
    // 柔纱要贴着坡面铺，所以多切几段（否则一整块平板会斜穿进坡里）
    var veil = addMesh(g, new T.PlaneGeometry(80, 68, 10, 9), vm, -62, .45, 38, { cast: false });
    veil.rotation.x = -Math.PI / 2;
    veil.frustumCulled = false;
    g.add(veil);
    // 一团团上下叠起来的云，看起来才像「云雾盖住」而不是一片白斑
    var layers = [];
    function puff(cx, cz, baseY, r0, top) {
      for (var k = 0; k < 4; k++) {
        var t = k / 3;
        var r = r0 * (1 - t * .5);
        var p = new T.PlaneGeometry(r * 1.9, r * 1.6);
        p.rotateX(-Math.PI / 2);
        layers.push(xform(p, cx + rr(-1.2, 1.2) * t, baseY + t * (top - baseY), cz + rr(-1.2, 1.2) * t, 0, rr(0, 6.28), 0));
      }
    }
    for (var i = 0; i < 46; i++) {
      var cx = rr(-86, -42), cz = rr(8, 70);
      var near = Math.min(Math.hypot(cx - LOCK_X, cz - LOCK_Z), Math.hypot(cx - SIGN_X, cz - SIGN_Z));
      var r0 = rr(7, 13), top = rr(6, 11);
      if (near < 11) { r0 = rr(6, 9.5); top = rr(.8, 2.2); }        // 锁和牌子脚下是矮雾，别把主体挡住
      else if (near < 17) { r0 = rr(6, 10); top = rr(3.4, 6); }
      puff(cx, cz, rr(.6, 1.6), r0, top);
    }
    var cloud = mergeMesh(layers, cm, { cast: false, receive: false });
    cloud.frustumCulled = false;
    g.add(cloud);
    // 大锁：金色的，够大才看得出是锁
    var lk = new T.Group(); lk.position.set(LOCK_X, 0, LOCK_Z); lk.rotation.y = .42; g.add(lk);
    var gold = stdMat(0xe9bd5f, { rough: .26, metal: .12, emissive: 0x4a3212, ei: .55 });
    var goldDark = stdMat(0xc08f3c, { rough: .3, metal: .12, emissive: 0x3a260e, ei: .5 });
    addMesh(lk, new T.BoxGeometry(7.4, 5.6, 3.4), gold, 0, 2.8, 0);
    addMesh(lk, new T.BoxGeometry(7.7, .5, 3.7), goldDark, 0, 5.5, 0);       // 上沿
    addMesh(lk, new T.BoxGeometry(7.7, .5, 3.7), goldDark, 0, .12, 0);      // 下沿
    var shack = addMesh(lk, new T.TorusGeometry(2.5, .58, 14, 28, Math.PI), gold, 0, 5.2, 0);
    shack.rotation.z = 0;
    // 锁孔（深色的圆 + 下方的小三角口）
    addMesh(lk, new T.CylinderGeometry(.62, .62, .3, 20), MT.doorDark, 0, 3.1, 1.75).rotation.x = Math.PI / 2;
    addMesh(lk, new T.BoxGeometry(.5, 1.1, .3), MT.doorDark, 0, 2.35, 1.75);
    contactShadow(g, LOCK_X, LOCK_Z, 6.2, { opacity: .45 });
    // 牌子：再 N 个 Wins 解锁
    var sg = new T.Group(); sg.position.set(SIGN_X, 0, SIGN_Z); sg.rotation.y = .42; g.add(sg);
    [-4.7, 4.7].forEach(function (px) {
      addMesh(sg, new T.CylinderGeometry(.17, .22, 4.6, 8), MT.wood, px, 2.3, 0);
    });
    addMesh(sg, new T.BoxGeometry(12.4, 3.6, .22), stdMat(null, { map: mkTex(texSign(['再 24 个 Wins', '就能解锁这里'], '#f5eddd', '#6b4a3a', 640, 200), 1, 1), rough: .8 }), 0, 5.2, 0);
    addMesh(sg, new T.BoxGeometry(12.9, .18, .4), MT.woodDark, 0, 7.1, 0);
    addMesh(sg, new T.BoxGeometry(12.9, .18, .4), MT.woodDark, 0, 3.3, 0);
    contactShadow(g, SIGN_X, SIGN_Z, 4.4);
    return g;
  }

  /* ==================== 角色：人物、岛民、小猫 ==================== */
  var VILLAGER_PAL = [
    { tee: '#5c7fa8', teeDark: '#43607f', rib: '#52739a', shorts: '#3f4756', shoe: '#5b4a3e', hair: '#6b4a30', hairDark: '#4a3220', hairShine: '#a8794f', glasses: '#eeeae2', print: '#dce6f2' },
    { tee: '#b2543c', teeDark: '#8f3f2d', rib: '#a04a35', shorts: '#4a4a44', shoe: '#5e4c3e', hair: '#8a5a32', hairDark: '#5f3c1d', hairShine: '#c09263', glasses: '#eeeae2', print: '#f4e2d4' },
    { tee: '#c79a3c', teeDark: '#a37e2b', rib: '#b78d34', shorts: '#4f4a44', shoe: '#6b5a48', hair: '#4a4038', hairDark: '#332c26', hairShine: '#8d7d6b', glasses: '#eeeae2', print: '#f2e6cc' }
  ];
  function buildPeople() {
    if (window.Chibi) {
      // 我的人物：原样使用，不改造型（房子整体放大 1.4，人也同比放大，比例不变）
      // 站在小木屋门前，别被屋顶挡住
      person = Chibi.create({ glasses: true });
      person.root.scale.setScalar(2.99);      // 比原来放大 1.3 倍
      var px = -46, pz = -19;                         // 站在镇子主街上（默认机位一眼能看见）
      person.root.position.set(px, heightAt(px, pz), pz);
      person.root.rotation.y = 1.1;
      scene.add(person.root);
      contactShadow(scene, px, pz, 1.4, { opacity: .5 });
      footGlow(scene, px, pz, 1.35, 0xfff1d8);   // 脚下圆环：奶油白（原来偏橙）
      // 岛民：同样的画风（同一套 chibi），衣服换成低饱和色板
      // 路线走在镇子的街上：默认机位一眼要能看到人
      var routes = [
        [[-70, -19], [-55, -19], [-40, -19], [-25, -19], [-40, -19], [-55, -19], [-70, -19]],
        [[-15, -33], [-15, -45], [-15, -57], [-15, -45], [-15, -33]],
        [[-15, -19], [0, -12], [12, 4], [0, 12], [-15, -19]]
      ];
      for (var i = 0; i < 3; i++) {
        var av = Chibi.create({ glasses: true, palette: VILLAGER_PAL[i] });
        av.root.scale.setScalar(2.8);           // 岛民也跟着放大 1.3 倍，比例一致
        scene.add(av.root);
        var r = routes[i];
        var v = { av: av, route: r, idx: 0, t: 0, sp: .62 + i * .06 };
        v.x = r[0][0]; v.z = r[0][1];
        av.root.position.set(v.x, heightAt(v.x, v.z), v.z);
        contactShadow(scene, v.x, v.z, 1.2, { opacity: .45 });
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
    var catG = new T.Group(); catG.position.set(-33, heightAt(-33, -19), -19); scene.add(catG);
    catHome = { x: -33, z: -19 };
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
    cat = { g: catG, card: card, plane: plane, mat: m, blob: blob, texs: texs, h: .84, t: 0 };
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
  // 飘雪撒开的范围：跟着相机远近走。
  // 以前固定撒在目标周围 42 个单位内，远景一看就是一小块方形白斑，
  // 把广场那一带整个盖住了。
  function snowSpread() { return 42 + dist * .055; }
  function buildSnowfall(count) {
    if (snowPoints) { scene.remove(snowPoints); snowPoints.geometry.dispose(); snowPoints.material.dispose(); snowPoints = null; }
    var pos = new Float32Array(count * 3), fall = new Float32Array(count);
    var spr = snowSpread();
    for (var i = 0; i < count; i++) {
      pos[i * 3] = rr(-spr, spr); pos[i * 3 + 1] = rr(0, 26); pos[i * 3 + 2] = rr(-spr, spr);
      fall[i] = rr(.7, 2.1);
    }
    var g = new T.BufferGeometry();
    g.setAttribute('position', new T.BufferAttribute(pos, 3));
    var m = new T.PointsMaterial({
      size: .3, map: mkTex(texSoft(false), 1, 1), transparent: true, opacity: .95,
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
      var a = rr(0, 6.28), e = rr(.06, 1.35), r = 600;
      pos[i * 3] = Math.cos(a) * Math.cos(e) * r;
      pos[i * 3 + 1] = Math.sin(e) * r;
      pos[i * 3 + 2] = Math.sin(a) * Math.cos(e) * r;
    }
    var g = new T.BufferGeometry();
    g.setAttribute('position', new T.BufferAttribute(pos, 3));
    starMat = new T.PointsMaterial({ color: 0xdce8ff, size: 1.5, sizeAttenuation: false, transparent: true, opacity: 0, depthWrite: false, fog: false });
    var p = new T.Points(g, starMat);
    p.frustumCulled = false;
    starPoints = p;
    scene.add(p);
  }

  /* ==================== 天空 ==================== */
  // 远处的云：托住岛的轮廓，也给天空一点层次
  var cloudMats = [], cloudMeshes = [];
  function buildClouds() {
    var g = new T.Group(); scene.add(g);
    var tex = mkTex(texCloud(), 1, 1);
    for (var i = 0; i < 8; i++) {
      var a = rrT(0, 6.28), r = rrT(700, 1350);
      // 用 Sprite：永远正对相机，不会侧过去变成一条竖线。
      // 尺寸和距离都压住了 —— 之前一块云能糊住半边天，看着像天空脏了。
      var m = new T.SpriteMaterial({ map: tex, transparent: true, opacity: rrT(.3, .5), depthWrite: false, fog: false });
      var mesh = new T.Sprite(m);
      mesh.scale.set(rrT(150, 280), rrT(55, 105), 1);
      mesh.position.set(Math.cos(a) * r, rrT(70, 190), Math.sin(a) * r);
      mesh.renderOrder = 3;
      g.add(mesh);
      cloudMats.push(m); cloudMeshes.push(mesh);
    }
  }
  function buildSky() {
    var geo = new T.SphereGeometry(1400, 32, 20);
    skyMat = new T.ShaderMaterial({
      uniforms: { top: { value: col(0x4e86c8) }, mid: { value: col(0xa3c6e6) }, bot: { value: col(0xe7dcbe) } },
      vertexShader: 'varying vec3 vL; void main(){ vL = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: [
        'uniform vec3 top; uniform vec3 mid; uniform vec3 bot; varying vec3 vL;',
        'void main(){',
        '  float h = normalize(vL).y;',
        '  vec3 c = mix(bot, mid, smoothstep(-0.06, 0.16, h));',
        '  c = mix(c, top, smoothstep(0.10, 0.62, h));',
        '  gl_FragColor = vec4(c, 1.0);',
        '}'
      ].join('\n'),
      side: T.BackSide, depthWrite: false, fog: false
    });
    var sky = new T.Mesh(geo, skyMat);
    sky.frustumCulled = false;
    sky.renderOrder = -1;
    skyMesh = sky;
    scene.add(sky);
  }

  /* ==================== 后期：HDR → 泛光 → 移轴景深 → ACES + sRGB ==================== */
  function buildComposer() {
    var gl = renderer.getContext();
    var canHalf = renderer.capabilities.isWebGL2 ||
      (gl.getExtension('OES_texture_half_float') && gl.getExtension('EXT_color_buffer_half_float'));
    var type = canHalf ? T.HalfFloatType : T.UnsignedByteType;
    var rt = new T.WebGLRenderTarget(2, 2, {
      minFilter: T.LinearFilter, magFilter: T.LinearFilter, format: T.RGBAFormat, type: type,
      // 必须带模板缓冲：默认只有 16 位深度，near=1/far=1700 下精度极差，
      // 雪层和草地只差 3.5cm 也会互相打架，被压成一条条横条纹。带模板 = 24 位深度。
      depthBuffer: true, stencilBuffer: true
    });
    composer = new T.EffectComposer(renderer, rt);
    composer.addPass(new T.RenderPass(scene, cam));
    // 半径收小、阈值抬高：只让灯和真正的高光发光，
    // 不然黄昏那会儿地平线会被泛光糊成一根巨大的光柱
    bloomPass = new T.UnrealBloomPass(new T.Vector2(256, 256), .2, .16, 1.02);
    composer.addPass(bloomPass);
    // 移轴景深：上下两端轻微模糊，中间清楚，做出微缩模型的感觉
    dofPass = new T.ShaderPass({
      uniforms: { tDiffuse: { value: null }, focus: { value: .5 }, amount: { value: .26 } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: [
        'uniform sampler2D tDiffuse; uniform float focus; uniform float amount; varying vec2 vUv;',
        'void main(){',
        '  float d = abs(vUv.y - focus);',
        '  float k = smoothstep(0.36, 0.86, d) * amount;',
        '  vec4 c = texture2D(tDiffuse, vUv);',
        '  if (k > 0.002) {',
        '    vec4 sum = vec4(0.0);',
        '    for (int i = -3; i <= 3; i++) {',
        '      float o = float(i) * k * 0.85 / 128.0;',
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
    var fv = fovFor();
    if (Math.abs(cam.fov - fv) > .01) { cam.fov = fv; cam.updateProjectionMatrix(); }
    var sp = Math.sin(phi), cp = Math.cos(phi);
    cam.position.set(tgt.x + Math.sin(theta) * cp * dist, tgt.y + sp * dist, tgt.z + Math.cos(theta) * cp * dist);
    cam.lookAt(tgt);
    // 天空和星星跟着相机走
    if (skyMesh) skyMesh.position.copy(cam.position);
    if (starPoints) starPoints.position.copy(cam.position);
    // 阴影相机跟着视点：近处清楚，远处也不会太糊
    var ext = clamp(dist * .32, 42, 250);
    if (Math.abs(sun.shadow.camera.left + ext) > .01) {
      sun.shadow.camera.left = -ext; sun.shadow.camera.right = ext;
      sun.shadow.camera.top = ext; sun.shadow.camera.bottom = -ext;
      sun.shadow.camera.updateProjectionMatrix();
    }
  }
  // —— 默认机位：站在镇子主街上，不是一上来就俯瞰整座岛 ——
  var TOWN_VIEW = { t: [-42, 4.2, -38], th: .34, ph: .15 };
  // 画面里要横跨多宽（世界单位）。竖屏窄 → 只框住街口两三栋；
  // 横屏宽 → 框住五六栋，街面和房子填满画面，不留大片空白。
  function townWidth() {
    var a = VW / VH;
    return a < .8 ? 26 : (a < 1.2 ? 42 : 58);
  }
  function townDist() {
    var a = VW / VH;
    var hh = Math.atan(Math.tan(fovFor() * Math.PI / 360) * a);
    return (townWidth() / 2) / Math.max(.02, Math.tan(hh));
  }
  function applyTown() {
    curView = 'town';
    tgt.set(TOWN_VIEW.t[0], TOWN_VIEW.t[1], TOWN_VIEW.t[2]);
    theta = clamp(TOWN_VIEW.th, THETA_MIN, THETA_MAX);
    phi = clamp(TOWN_VIEW.ph, PHI_MIN, PHI_MAX);
    dist = clamp(townDist(), DIST_MIN, maxDist());
    updateCam();
  }
  function frameScene() {
    if (curView && VIEWS[curView] && curView !== 'town') applyView(curView);
    else applyTown();
    updateCam();
  }
  // —— 开场推近：从远一点的地方用 1.5 秒推到镇子，缓入缓出。用户一碰就停 ——
  var intro = { on: false, t0: 0, from: 0, to: 0 };
  function startIntro() {
    intro.to = townDist();
    intro.from = clamp(intro.to * 1.95, DIST_MIN, maxDist());
    intro.t0 = performance.now();
    intro.on = true;
    dist = intro.from;
    updateCam();
  }
  function stopIntro() { intro.on = false; }
  // 固定机位（截图和演示用）。d = 0 表示「刚好把整座岛放进画面」
  var VIEWS = {
    town:     { t: [-42, 4.2, -38], d: 0, th: .34, ph: .15 },
    all:      { t: [0, 1.4, 0], d: 0, th: .30, ph: .55 },
    center:   { t: [-14, 1.4, 8], d: 250, th: .34, ph: .55 },
    farm:     { t: [88, 1.4, -30], d: 250, th: .34, ph: .55 },
    locked:   { t: [-100, 1.4, 34], d: 220, th: .30, ph: .55 },
    coast:    { t: [16, 1.4, 118], d: 240, th: .34, ph: .55 },
    pond:     { t: [-62, 1.4, -18], d: 210, th: .30, ph: .55 },
    portrait: { t: [-6, 1.4, 16], d: 380, th: .30, ph: .55 }
  };
  var curView = '';
  function applyView(name) {
    var v = VIEWS[name];
    if (!v) return;
    if (name === 'town') { applyTown(); return; }
    curView = name;
    // 画面越窄，同样距离能装下的东西越少，竖屏要拉远一点
    var a = VW / VH;
    var k = a < .75 ? 1.45 : (a < 1.2 ? 1.15 : 1);
    tgt.set(v.t[0], v.t[1], v.t[2]);
    dist = v.d ? v.d * k : maxDist() * .98;
    theta = clamp(v.th, THETA_MIN, THETA_MAX);
    phi = clamp(v.ph, PHI_MIN, PHI_MAX);
    dist = clamp(dist, DIST_MIN, maxDist());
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
        dist = clamp(dist0 * pinch0 / Math.max(1, m.d), DIST_MIN, maxDist());
        panCam(m.x - mid0.x, m.y - mid0.y);
        mid0 = m; updateCam(); return;
      }
      if (downAt && Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 6) { dragging = true; cv.classList.add('is-drag'); }
      if (!dragging) return;
      if (panning) panCam(e.clientX - prev.x, e.clientY - prev.y);
      else {
        // 俯角锁在 55°–65°，水平只留一点点余量 —— 不允许任意旋转，
        // 这样永远看不到「悬空圆盘」那种角度
        theta = clamp(theta - (e.clientX - prev.x) * .006, THETA_MIN, THETA_MAX);
        phi = clamp(phi + (e.clientY - prev.y) * .005, PHI_MIN, PHI_MAX);
      }
      updateCam();
    });
    function panCam(dx, dy) {
      var scale = dist * .0016;
      var right = new T.Vector3(Math.cos(theta), 0, -Math.sin(theta));
      var fwd = new T.Vector3(Math.sin(theta), 0, Math.cos(theta));
      tgt.addScaledVector(right, -dx * scale);
      tgt.addScaledVector(fwd, -dy * scale / Math.max(.35, Math.sin(phi)));
      // 不能拖出岛外
      var rr2 = Math.hypot(tgt.x, tgt.z), lim = ISLAND_R - 12;
      if (rr2 > lim) { tgt.x *= lim / rr2; tgt.z *= lim / rr2; }
    }
    function endPtr(e) {
      ptrs.delete(e.pointerId); cv.classList.remove('is-drag');
      if (!ptrs.size) { downAt = null; dragging = false; panning = false; }
    }
    cv.addEventListener('pointerup', endPtr);
    cv.addEventListener('pointercancel', endPtr);
    cv.addEventListener('wheel', function (e) {
      e.preventDefault();
      dist = clamp(dist * (1 + clamp(e.deltaY, -80, 80) * .0016), DIST_MIN, maxDist());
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
    smokeTarget.setHex(p.smoke == null ? 0xffffff : p.smoke);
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
    // 样品台模式：?sample=1 —— 只摆样品，不建主场景
    if (new URLSearchParams(location.search).get('sample') === '1') {
      var hud = document.querySelector('.st-hud');
      if (hud) hud.style.display = 'none';
      var cap = document.getElementById('st-sample-cap');
      if (cap) cap.hidden = false;
      if (window.SampleBench) { SampleBench.start(cv); return; }
    }
    renderer = new T.WebGLRenderer({ canvas: cv, antialias: true, powerPreference: 'high-performance' });
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = T.PCFSoftShadowMap;
    renderer.toneMapping = T.NoToneMapping;
    renderer.outputEncoding = T.LinearEncoding;
    renderer.setClearColor(0x1b2534, 1);

    scene = new T.Scene();
    fog = new T.Fog(0xd2cbb2, 42, 168);
    scene.fog = fog;

    cam = new T.PerspectiveCamera(FOV_DEG, 1, 8, 6000);
    hemi = new T.HemisphereLight(0xffffff, 0x444444, .62);
    scene.add(hemi);
    sun = new T.DirectionalLight(0xffffff, 3);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -45, right: 45, top: 45, bottom: -45, near: 1, far: 430 });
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
    MT.pebble = stdMat(0xa39c90, { rough: .95 });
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
    // 花的颜色一律压成低饱和：太艳的颜色在远处会被采样成一粒粒彩色噪点
    MT.flower = stdMat(0xd8a9ad, { rough: .9 });
    MT.flower2 = stdMat(0xdcd2b6, { rough: .9 });
    MT.flowerPetal = [stdMat(0xd6d2b4, { rough: .9 }), stdMat(0xd0b6b6, { rough: .9 }), stdMat(0xc6c2ae, { rough: .9 })];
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
    MT.cotton = stdMat(0xf4efe4, { rough: .95 });
    MT.carrot = stdMat(0xd98b4a, { rough: .85 });
    MT.fruit = stdMat(0xd9663c, { rough: .5, emissive: 0x4d2010, ei: .45 });
    MT.laundry = stdMat(0xe4ddd0, { rough: .95, side: T.DoubleSide });
    MT.cow = stdMat(0xe8e4dc, { rough: .8 });
    MT.cowDark = stdMat(0x4a4640, { rough: .8 });
    MT.hen = stdMat(0xf0ebe0, { rough: .85 });
    MT.beak = stdMat(0xd8a452, { rough: .7 });
    MT.comb = stdMat(0xb5503f, { rough: .7 });
    MT.water = stdMat(PAL.water, { rough: .38, metal: .05, transparent: true, opacity: .92, noGround: true });
    MT.snow = stdMat(0xc2cfe4, { map: mkTex(texSnow(), 2, 2), rough: .93 });
    MT.snowGround = stdMat(0xd2dcec, { map: mkTex(texSnowGround(), 1, 1), rough: .95 });
    MT.glass = lampMat(2.8);
    MT.lampGlass = lampMat(3.4);
    MT.bulb = lampMat(3.6);
    MT.doorLamp = lampMat(3.0);

    // ---- 场景 ----
    initPads();              // 先算好各分区平地的高度
    initPads();
    buildHeightField();      // 再把地形高度烘成贴图，后面所有东西都要贴坡
    buildSky();
    buildStars();
    buildGround();
    var gPaths = buildPaths();
    var gRiver = buildRiver();
    var gCabin = buildCabin();
    var gYard = buildYard();
    var gBarn = buildBarn();
    var gFields = buildFields();
    var gPlaza = buildPlaza();
    var gHouses = buildHouses();
    var gFactories = buildFactories();
    var gCoast = buildCoast();
    var gLocked = buildLocked();
    var gProps = buildProps();
    var gTrees = buildTrees();
    var gFarm = buildFarm();
    var gOrchard = buildOrchard();
    buildTownGreen();         // 镇子和广场之间的小绿地
    buildMarket();            // 广场旁的市场
    buildPond();              // 小池塘
    buildNotice();            // 广场上的布告栏
    buildMistHouses();        // 西边罩着云雾的居民房
    flushShadows();
    buildPeople();

    // —— 分区摆放 ——
    // 岛变大了，各区重新排一遍：广场在正中心，小屋在中心偏南，农田在东，
    // 仓库谷仓工厂在北边/东北，西边是罩着云雾的居民区，南边是码头和灯塔。
    var ZONES = {};
    function moveTo(g, curX, curZ, newX, newZ, sc) {
      if (sc) g.scale.setScalar(sc);
      g.position.set(newX - curX * g.scale.x, 0, newZ - curZ * g.scale.z);
      return g;
    }
    ZONES.cabin = moveTo(gCabin, 0, 0, -38, 52);
    ZONES.yard = moveTo(gYard, 0, 0, -38, 52);
    ZONES.barn = moveTo(gBarn, 0, 0, 24, -62);
    ZONES.fields = moveTo(gFields, 28, -55, 88, -30);
    ZONES.farm = moveTo(gFarm, 29, -24, 92, 26);
    if (gProps.userData.farm) ZONES.farmProps = moveTo(gProps.userData.farm, 28, -29, 92, 26);
    ZONES.houses = moveTo(gHouses, -55, -32, -48, -40);   // 镇子搬到广场西边，和广场连成一片
    for (var bi = 0; bi < BLDG.length; bi++) { BLDG[bi].x += 7; BLDG[bi].z += -8; }
    ZONES.factories = moveTo(gFactories, 6, -78, 66, -92);
    ZONES.locked = moveTo(gLocked, -64, 39, -100, 34);
    ZONES.orchard = moveTo(gOrchard, 37, 62, -110, -14);
    ZONES.coast = gCoast;      // 码头和灯塔直接建在世界坐标上，不用搬
    if (gPaths.userData.town) gPaths.userData.town.position.set(7, 0, -8);  // 小镇街道跟着搬
    window.__ZONES = ZONES;
    // 分区位置：广场在正中心，小屋在中心偏南，农田在东，仓库谷仓工厂在北边/东北，
    // 西边是罩着云雾的居民区，南边是码头和灯塔。

    buildClouds();
    buildComposer();
    buildSnowfall(QUAL.high.snow);

    CUR = targetOf(PRESETS.afternoon);
    pushC(CUR);
    setPreset('afternoon', true);
    applyQuality('high');
    resize();
    frameScene();

    bindControls();
    // 开场推近（用户一碰就停；?nointro=1 可跳过，方便截图）
    if (new URLSearchParams(location.search).get('nointro') !== '1') startIntro();
    else stopIntro();

    // 界面
    var q = new URLSearchParams(location.search);
    var p0 = q.get('preset') || 'afternoon', q0 = q.get('q') || 'high';
    if (PRESETS[p0]) setPreset(p0, true);
    if (QUAL[q0]) applyQuality(q0);
    var vw = q.get('view');
    if (vw && VIEWS[vw]) applyView(vw);
    // 调试参数：?fog=011（每层雾开关） ?nobloom=1 ?nomist=1
    var fg = q.get('fog');
    if (fg && fg.length === 3) for (var fk = 0; fk < 3; fk++) DBG.fog[fk] = fg[fk] === '0' ? 0 : 1;
    if (q.get('nobloom') === '1') DBG.bloom = 0;
    if (q.get('nomist') === '1') DBG.mist = 0;
    pushC(CUR);

    document.querySelectorAll('[data-preset]').forEach(function (b) {
      b.addEventListener('click', function () { setPreset(b.dataset.preset); });
    });
    document.querySelectorAll('[data-q]').forEach(function (b) {
      b.addEventListener('click', function () {
        applyQuality(b.dataset.q);
        document.querySelectorAll('[data-q]').forEach(function (x) { x.classList.toggle('is-on', x === b); });
      });
    });
    // 开场动画不拦截操作：任何一次按下/触摸都立刻停
    document.addEventListener('pointerdown', stopIntro, true);
    document.addEventListener('touchstart', stopIntro, true);
    document.addEventListener('wheel', stopIntro, true);
    // 视角按钮：小镇 / 全景
    document.querySelectorAll('[data-view]').forEach(function (b) {
      b.addEventListener('click', function () {
        stopIntro();
        applyView(b.dataset.view);
        document.querySelectorAll('[data-view]').forEach(function (x) { x.classList.toggle('is-on', x === b); });
      });
    });
    // 面板折叠 / 展开
    var tgBtn = document.getElementById('st-toggle'), pn = document.getElementById('st-panel');
    if (tgBtn && pn) {
      tgBtn.addEventListener('click', function () {
        var open = pn.hasAttribute('hidden');
        if (open) pn.removeAttribute('hidden'); else pn.setAttribute('hidden', '');
        tgBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
        tgBtn.classList.toggle('is-open', open);
      });
    }
    var langBtn = document.getElementById('st-lang');
    if (langBtn) langBtn.addEventListener('click', function () { I18n.set(I18n.isEn() ? 'zh' : 'en'); });

    addEventListener('resize', resize);
    if (window.ResizeObserver) new ResizeObserver(resize).observe(cv);
    addEventListener('orientationchange', function () { setTimeout(frameScene, 260); });

    ready = true;   // 到这儿初始化才算完（frameScene 已经摆过相机了）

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
        // 开场推近
        if (intro.on) {
          var ik = clamp((now - intro.t0) / 1500, 0, 1);
          var ie = ik < .5 ? 4 * ik * ik * ik : 1 - Math.pow(-2 * ik + 2, 3) / 2;
          dist = lerp(intro.from, intro.to, ie);
          if (ik >= 1) intro.on = false;
          updateCam();
        }
        // 风
        windT += dt;
        for (var wui = 0; wui < windU.length; wui++) windU[wui].uWindT.value = windT;
        // 我的小人
        if (person) person.update({ state: 'stand', now: now, dt: dt });
        // 太阳跟着视点走，阴影才有内容
        sun.position.set(tgt.x + sunDir.x * 70, tgt.y + sunDir.y * 70, tgt.z + sunDir.z * 70);
        sun.target.position.copy(tgt);
        sun.target.updateMatrixWorld();
        // 三层雾：近处清、中景薄、远景浓。
        // 第一层跟着相机距离拉开（拉远看全岛时不能整座岛糊成一片白），
        // 后两层固定 —— 不管镜头在哪，远处都留着一层大气。
        // 三层雾的距离按「离岛心多远」算，尺度跟着岛的大小走：
        // 拉远拉近都不会乱。近侧一半岛始终是清楚的，越往远走雾越厚。
        for (var fgi = 0; fgi < 3; fgi++) {
          var L = CUR.fog3[fgi];
          FOG3[fgi].n = dist + L.n * ISLAND_R;
          FOG3[fgi].f = dist + L.f * ISLAND_R;
          FOG3[fgi].a = L.a * DBG.fog[fgi];
          // L.c 是 Color（线性空间），要按 r/g/b 搬到 Vector3 —— 直接 copy 会把 x/y/z 弄成 undefined
          FOG3[fgi].c.set(L.c.r, L.c.g, L.c.b);
        }
        fog.near = FOG3[0].n; fog.far = FOG3[1].f;   // 原生雾留着做兜底
        pushFogUniforms();
        // 海面轻轻流动
        if (seaMesh && seaMesh.material.map) {
          var om = seaMesh.material.map.offset;
          om.x = (now * .000014) % 1; om.y = (now * .000009) % 1;
        }
        // 岛民散步
        for (var v = 0; v < villagers.length; v++) {
          var vil = villagers[v], r = vil.route;
          var goal = r[vil.idx % r.length];
          var dx = goal[0] - vil.x, dz = goal[1] - vil.z;
          var d = Math.hypot(dx, dz);
          if (d < .25) { vil.idx++; }
          else {
            vil.x += dx / d * vil.sp * dt; vil.z += dz / d * vil.sp * dt;
            vil.av.root.position.set(vil.x, heightAt(vil.x, vil.z), vil.z);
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
        // 小猫在镇子里慢慢溜达
        if (cat) {
          cat.t += dt * .22;
          var cx2 = catHome.x + Math.sin(cat.t) * 7.5;
          var cz2 = catHome.z + Math.cos(cat.t * .74) * 4.2;
          cat.g.position.x = cx2;
          cat.g.position.z = cz2;
          cat.g.position.y = heightAt(cx2, cz2);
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
        // 烟囱冒烟：一缕一缕往上飘
        smokeCol.lerp(smokeTarget, Math.min(1, dt * 2.2));
        for (var pf = 0; pf < puffs.length; pf++) {
          var p = puffs[pf];
          p.phase += dt * .17;
          if (p.phase > 1) p.phase -= 1;
          var a = (p.phase + p.off) % 1;
          if (a > .55) { p.mat.opacity = 0; p.sp.visible = false; continue; }
          p.sp.visible = true;
          var t = a / .55;                        // 这一缕自己的年龄 0→1
          p.sp.position.set(
            t * .78 + Math.sin(t * 3.1 + p.seed) * t * .36,
            1.5 + t * 2.8 + p.gy,
            Math.cos(t * 2.3 + p.seed) * t * .26);
          p.sp.scale.set(.78 + t * 1.45, 1.0 + t * 2.1, 1);
          var fi = t < .12 ? t / .12 : 1;
          p.mat.opacity = fi * Math.pow(Math.sin(Math.PI * Math.min(1, t)), .55) * .78;
          p.mat.color.copy(smokeCol);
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
          var spr = snowSpread();
          for (var i = 0; i < snowFall.length; i++) {
            p2[i * 3 + 1] -= snowFall[i] * dt;
            p2[i * 3] += Math.sin(now * .0009 + i) * dt * .3;
            p2[i * 3 + 2] += Math.cos(now * .0007 + i * 1.7) * dt * .22;
            if (p2[i * 3 + 1] < 0) {
              p2[i * 3 + 1] = 26;
              p2[i * 3] = tgt.x + rr(-spr, spr);
              p2[i * 3 + 2] = tgt.z + rr(-spr, spr);
            }
          }
          snowPos.needsUpdate = true;
        }
        // 路灯
        var lampV = CUR.lamps;
        if (lampLights) lampLights.forEach(function (l) { l.intensity = lampV * 1.7; });
        composer.render();
        frameNo++;          // 画面真的画完了才算一帧（截图脚本靠它等）
      } catch (err) {
        if (!lastErr) { lastErr = err; if (window.console) console.warn('[style-test] ' + (err && err.stack || err)); }
      }
    }
    tick();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  return {
    get preset() { return curPreset; },
    get quality() { return curQual; },
    // 初始化完成没（截图脚本靠它判断能不能摆机位了）
    get ready() { return ready; },
    // 已经画了多少帧
    frames: function () { return frameNo; },
    // 调试用：把世界坐标投影成屏幕坐标（截图对账用）
    project: function (x, y, z) {
      var v = new T.Vector3(x, y, z).project(cam);
      return { x: Math.round((v.x * .5 + .5) * VW), y: Math.round((-v.y * .5 + .5) * VH), z: v.z };
    },
    // 调试用：当前画面覆盖了多大的世界范围
    view: function () {
      var tanH = Math.tan(cam.fov * Math.PI / 360) * (VW / VH);
      return { fov: cam.fov, aspect: VW / VH, dist: dist, phi: phi, theta: theta,
               widthAtTarget: 2 * dist * tanH, heightAtTarget: 2 * dist * Math.tan(cam.fov * Math.PI / 360) };
    },
    // 调试用：开关（做「关掉中景薄雾」的对照实验）
    dbg: function (o) {
      if (o.fog) { for (var i = 0; i < 3; i++) if (o.fog[i] != null) DBG.fog[i] = o.fog[i]; }
      if (o.bloom != null) DBG.bloom = o.bloom;
      if (o.mist != null) DBG.mist = o.mist;
      pushC(CUR);
      return { fog: DBG.fog.slice(), bloom: DBG.bloom, mist: DBG.mist };
    },
    // 调试用：随便摆个机位
    look: function (t, d, th, ph) {
      curView = '';
      tgt.set(t[0], t[1], t[2]); dist = d; theta = th; phi = ph;
      updateCam();
    },
    // 调试用：读回当前机位（截图脚本靠它确认相机真的摆对了）
    cam: function () {
      return {
        pos: [cam.position.x, cam.position.y, cam.position.z],
        tgt: [tgt.x, tgt.y, tgt.z], dist: dist, theta: theta, phi: phi
      };
    },
    // 调试用：查某块地方的地形高度，和压在上面的东西都有哪些
    probe: function (x, z, r, y0, y1) {
      y0 = y0 == null ? .2 : y0; y1 = y1 == null ? 9 : y1;
      var out = { waterY: POND.waterY, rows: [], meshes: [] };
      var N = 14;
      for (var i = 0; i <= N; i++) {
        var row = [];
        for (var j = 0; j <= N; j++) {
          var px = x + (j / N - .5) * 2 * r, pz = z + (i / N - .5) * 2 * r;
          row.push(Math.round(terrainJS(px, pz) * 10) / 10);
        }
        out.rows.push(row);
      }
      // 水面圆盘范围内，高度贴图(8位量化)的最高点必须低于水面
      var hmax = -1e9, tmax = -1e9, at = null;
      for (var ai = 0; ai < 200; ai++) {
        var aa = ai / 200 * Math.PI * 2;
        var aw = pondWaterR(aa);
        for (var aj = 0; aj <= 40; aj++) {
          var ar = aj / 40 * aw;
          var ax = POND.x + Math.cos(aa) * ar, az = POND.z + Math.sin(aa) * ar;
          var ah = heightAt(ax, az);
          if (ah > hmax) { hmax = ah; at = [Math.round(ax * 10) / 10, Math.round(az * 10) / 10]; }
          var tt = terrainJS(ax, az);
          if (tt > tmax) tmax = tt;
        }
      }
      out.water = { waterY: POND.waterY, hmax: Math.round(hmax * 1000) / 1000, tmax: Math.round(tmax * 1000) / 1000, at: at };
      var tb = new T.Box3();
      scene.updateMatrixWorld(true);
      scene.traverse(function (o) {
        if (!o.isMesh || !o.geometry || !o.geometry.attributes.position) return;
        if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
        tb.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld);
        if (tb.max.x < x - r || tb.min.x > x + r) return;
        if (tb.max.z < z - r || tb.min.z > z + r) return;
        if (tb.max.y < y0 || tb.min.y > y1) return;
        var m = o.material;
        var hits = [];
        var pos = o.geometry.attributes.position;
        var v = new T.Vector3();
        for (var vi = 0; vi < pos.count; vi++) {
          v.fromBufferAttribute(pos, vi).applyMatrix4(o.matrixWorld);
          if (v.y < y0 || v.y > y1) continue;
          if (v.x < x - r || v.x > x + r || v.z < z - r || v.z > z + r) continue;
          hits.push([Math.round(v.x * 10) / 10, Math.round(v.y * 10) / 10, Math.round(v.z * 10) / 10]);
          if (hits.length > 26) break;
        }
        out.meshes.push({
          color: m && m.color ? m.color.getHexString() : '?',
          transparent: !!(m && m.transparent),
          y: [Math.round(tb.min.y * 10) / 10, Math.round(tb.max.y * 10) / 10],
          x: [Math.round(tb.min.x), Math.round(tb.max.x)],
          z: [Math.round(tb.min.z), Math.round(tb.max.z)],
          verts: pos.count,
          parent: o.parent && (o.parent.name || o.parent.type),
          near: hits
        });
      });
      return out;
    },
    // 调试用：从屏幕坐标打一条射线，看看命中了谁
    pick: function (sx, sy) {
      var rc = new T.Raycaster();
      rc.setFromCamera(new T.Vector2(sx / VW * 2 - 1, -(sy / VH) * 2 + 1), cam);
      var hits = rc.intersectObjects(scene.children, true);
      var out = [];
      for (var i = 0; i < hits.length && i < 8; i++) {
        var h = hits[i], o = h.object, m = o.material;
        out.push({
          name: o.name || '(无名)',
          color: m && m.color ? m.color.getHexString() : '?',
          map: !!(m && m.map),
          dist: Math.round(h.distance * 100) / 100,
          point: [Math.round(h.point.x * 10) / 10, Math.round(h.point.y * 10) / 10, Math.round(h.point.z * 10) / 10],
          parent: o.parent && (o.parent.name || o.parent.type),
          verts: o.geometry && o.geometry.attributes && o.geometry.attributes.position.count
        });
      }
      return out;
    },
    // 调试用：按名字显示/隐藏某个物体（排查谁挡住了谁）
    toggle: function (name, visible) {
      var n = 0;
      scene.traverse(function (o) { if (o.name === name) { o.visible = !!visible; n++; } });
      return n;
    },
    // 每栋建筑底面的倾角和与地面的缝隙
    tiltReport: function () { return tiltReport(); },
    // 性能自检：网格数 / 三角形 / 贴图数量
    stats: function () {
      var meshes = 0, tris = 0, list = [];
      scene.traverse(function (o) {
        if (o.isMesh && o.geometry && o.geometry.attributes.position) {
          meshes++;
          var g = o.geometry;
          var t = (g.index ? g.index.count : g.attributes.position.count) / 3;
          tris += t;
          list.push([o.name || o.material && o.material.name || '?', Math.round(t), o.parent && o.parent.name]);
        }
      });
      list.sort(function (a, b) { return b[1] - a[1]; });
      return {
        meshes: meshes, tris: Math.round(tris),
        geoms: renderer.info.memory.geometries, texs: renderer.info.memory.textures,
        objs: scene.children.length,
        top: list.slice(0, 6)
      };
    }
  };
})();
