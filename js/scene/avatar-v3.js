/* ============================================================================
 * avatar-v3.js —— 新的小人 / 小猫（圆润、哑光的 Q 版）
 * ----------------------------------------------------------------------------
 * 目标：**外观和身份跟现在完全一致**，只换「做法和质感」。
 *   · 小人：黑色长直发 + 齐刘海 + 白色粗框方形大眼镜 + 棕色大眼 + 橙色短袖连衣裙
 *           （白色小花纹）+ 白色圆手 + 棕色鞋子。
 *   · 小猫：纯黑短毛、身形细长修长、头小而圆、耳朵偏大偏尖、金黄色眼睛、细长尾巴。
 *
 * 颜色全部从现有文件里原样搬过来（一个都没自己换）：
 *   小人 → js/scene/chibi.js：SKIN/HAIR/GLASSES/TEE/PRINT/SHOE/INK/腮红…
 *   小猫 → js/scene/characters.js：FUR/GOLD/EYE/CAT_INK/内耳/鼻子…
 *
 * 做法上改的地方：
 *   · 全部用圆角体块（球 / 胶囊 / 车削），没有尖角、没有被削平的方块；
 *   · 哑光：两阶柔和明暗（跟旧小人同一套 soft 着色），不描边、不强高光、不反光；
 *   · 大头 Q 版：头占全身约 44%；
 *   · 五官用几何体拼（眼睛 / 睫毛 / 腮红 / 嘴都是小几何体，不用贴图）；
 *   · 小猫是**真的 3D 模型**（头 / 身体 / 四条腿 / 耳朵 / 尾巴），不再是 2D 立牌。
 *
 * 颜色空间：跟旧小人走同一条路 —— 着色器里算完再 sRGB→线性，
 * 这样颜色进新岛管线之后跟现在看到的一模一样（见 chars-v3.js 的说明）。
 *
 * 接口刻意跟 chibi.js 对齐（root / rig / head / body / neck / arms / legs /
 * update({state, expr, now, dt})），第 2 步换角色时只动外观那一层。
 * ========================================================================== */
(function () {
  var T = window.THREE;

  /* ================= 颜色（全部沿用现有文件） ================= */
  var COL = {
    /* —— 小人：chibi.js —— */
    skin: "#f7e3d6", skinDark: "#e8c4b4",
    hair: "#2b2b33", hairDark: "#1c1c22", hairShine: "#7a7a88",
    glasses: "#f4f1ea", glassesDark: "#dedad0",
    tee: "#e3a072", teeDark: "#c4825a", rib: "#d4895c", print: "#f6ead7",
    shorts: "#4a4752", shoe: "#7a6458",
    eyeWhite: "#fffaf6", iris: "#4a332c", irisDark: "#2a1d1a",
    ink: "#231a19", blush: "#f2a594", nose: "#c88c80",
    /* —— 小猫：characters.js —— */
    fur: "#26232d", furDark: "#1a1822", catInk: "#0d0c12",
    gold: "#d9b04a", catEye: "#ffbf3a", innerEar: "#4a3f4f", catNose: "#3a2e3a"
  };

  /* ================= 材质：哑光两阶 + 边缘柔和变暗 =================
     跟 chibi.js 的 soft() 同一套算法（同样在 sRGB 空间里算，最后转线性），
     差别只是过渡更柔一点、没有描边。 */
  var BRIGHT = { value: 1 };
  var RAMP = null;
  function ramp() {
    if (RAMP) return RAMP;
    var d = new Uint8Array(256 * 3);
    for (var i = 0; i < 256; i++) d[i * 3] = d[i * 3 + 1] = d[i * 3 + 2] = i;
    RAMP = new T.DataTexture(d, 256, 1, T.RGBFormat);
    RAMP.minFilter = RAMP.magFilter = T.LinearFilter;
    RAMP.generateMipmaps = false; RAMP.needsUpdate = true;
    return RAMP;
  }
  var SRGB_GLSL =
    "vec3 srgb2lin(vec3 c){ return mix(c/12.92, pow((c+0.055)/1.055, vec3(2.4)), step(vec3(0.04045), c)); }\n";

  function shadowTint(lit, dark) {
    var a = new T.Color(lit), b = new T.Color(dark);
    return [b.r / a.r, b.g / a.g, b.b / a.b];
  }
  function soft(hex, shadow) {
    var m = new T.MeshToonMaterial({ color: new T.Color(hex) });
    m.gradientMap = ramp();
    var sh3 = new T.Vector3(shadow[0], shadow[1], shadow[2]);
    m.onBeforeCompile = function (sh) {
      sh.uniforms.uBright = BRIGHT;
      sh.uniforms.uShadow = { value: sh3 };
      sh.fragmentShader = "uniform float uBright;\nuniform vec3 uShadow;\n" + SRGB_GLSL + sh.fragmentShader.replace(
        "vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;",
        "float lum = dot(reflectedLight.directDiffuse, vec3(.3333)) / max(dot(diffuseColor.rgb, vec3(.3333)), .001);\n" +
        "float k = smoothstep(.1, .26, lum);\n" +
        "float rim = 1.0 - clamp(normalize(normal).z, 0.0, 1.0); k *= 1.0 - smoothstep(.3, .78, rim) * .85;\n" +
        "vec3 outgoingLight = srgb2lin(mix(diffuseColor.rgb * uShadow, diffuseColor.rgb, k)) * uBright + totalEmissiveRadiance;");
    };
    m.customProgramCacheKey = function () { return "avatar-soft-" + hex + "-" + shadow.join(","); };
    return m;
  }
  // 不受光的小色块（腮红、眼睛高光）：纯色，哑光
  function flat(hex, opacity) {
    var m = new T.MeshBasicMaterial({ color: new T.Color(hex) });
    if (opacity != null) { m.transparent = true; m.opacity = opacity; m.depthWrite = false; }
    m.onBeforeCompile = function (sh) {
      // three r128 的 MeshBasicMaterial 结尾是 gl_FragColor = vec4( outgoingLight, diffuseColor.a );
      sh.fragmentShader = SRGB_GLSL + sh.fragmentShader.replace(
        "gl_FragColor = vec4( outgoingLight, diffuseColor.a );",
        "gl_FragColor = vec4( srgb2lin(outgoingLight), diffuseColor.a );");
    };
    m.customProgramCacheKey = function () { return "avatar-flat-" + hex + "-" + (opacity == null ? 1 : opacity); };
    return m;
  }

  /* ================= 小工具 ================= */
  function pick(pal, key, def) { return (pal && pal[key]) || def; }

  // 胶囊：圆柱 + 两头半球（没有硬边）
  function capsuleGeo(rTop, rBot, len, seg) {
    seg = seg || 14;
    var parts = [];
    var cyl = new T.CylinderGeometry(rTop, rBot, len, seg, 1, true);
    cyl.translate(0, len / 2, 0);
    parts.push(cyl);
    var top = new T.SphereGeometry(rTop, seg, Math.max(6, seg >> 1), 0, Math.PI * 2, 0, Math.PI / 2);
    top.translate(0, len, 0); parts.push(top);
    var bot = new T.SphereGeometry(rBot, seg, Math.max(6, seg >> 1), 0, Math.PI * 2, Math.PI / 2, Math.PI / 2);
    parts.push(bot);
    var g = mergeGeos(parts);
    g.computeVertexNormals();
    return g;
  }
  function mergeGeos(list) {
    if (!window.THREE.BufferGeometryUtils) return list[0];
    try { return T.BufferGeometryUtils.mergeBufferGeometries(list, false); }
    catch (e) { return list[0]; }
  }
  // 圆角方框（眼镜框）：Shape 挖洞 + 倒角挤出
  function frameGeo(w, h, bar, r, depth) {
    function rr(p, x, y, ww, hh, rad) {
      p.moveTo(x + rad, y); p.lineTo(x + ww - rad, y); p.quadraticCurveTo(x + ww, y, x + ww, y + rad);
      p.lineTo(x + ww, y + hh - rad); p.quadraticCurveTo(x + ww, y + hh, x + ww - rad, y + hh);
      p.lineTo(x + rad, y + hh); p.quadraticCurveTo(x, y + hh, x, y + hh - rad);
      p.lineTo(x, y + rad); p.quadraticCurveTo(x, y, x + rad, y);
    }
    var sh = new T.Shape(); rr(sh, -w / 2, -h / 2, w, h, r);
    var hole = new T.Path(); rr(hole, -w / 2 + bar, -h / 2 + bar, w - bar * 2, h - bar * 2, Math.max(.004, r - bar));
    sh.holes.push(hole);
    var g = new T.ExtrudeGeometry(sh, { depth: depth || .012, bevelEnabled: true, bevelThickness: .004, bevelSize: .004, bevelSegments: 2, curveSegments: 8 });
    g.translate(0, 0, -(depth || .012) / 2);
    g.computeVertexNormals();
    return g;
  }
  function starGeo(r, depth) {
    var sh = new T.Shape();
    for (var i = 0; i < 10; i++) {
      var a = i / 10 * Math.PI * 2 - Math.PI / 2, rr = i % 2 ? r * .46 : r;
      if (i === 0) sh.moveTo(Math.cos(a) * rr, Math.sin(a) * rr); else sh.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
    }
    sh.closePath();
    var g = new T.ExtrudeGeometry(sh, { depth: depth || .004, bevelEnabled: false, curveSegments: 4 });
    g.computeVertexNormals();
    return g;
  }
  // 摆件：球压扁 / 胶囊
  function blob(r, mat, sx, sy, sz) {
    var m = new T.Mesh(new T.SphereGeometry(r, 20, 14), mat);
    m.scale.set(sx == null ? 1 : sx, sy == null ? 1 : sy, sz == null ? 1 : sz);
    return m;
  }
  // 让局部 +z 对着法线、局部 +y 朝上（左右眼用同一个坐标系，不做镜像）
  function faceQuat(n) {
    var z = n.clone().normalize();
    var x = new T.Vector3().crossVectors(new T.Vector3(0, 1, 0), z);
    if (x.lengthSq() < 1e-8) x.set(1, 0, 0);
    x.normalize();
    var y = new T.Vector3().crossVectors(z, x);
    return new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(x, y, z));
  }

  /* ================= 小人 ================= */
  var HEAD_R = .185;          // 头半径
  var HEAD_Y = .655;          // 头中心高度（全高 0.84 → 头占 44%）
  // 眼睛位置：旧小人是头半径 .2 时 x=±.083、低于头心 .040，这里按 .185 等比缩放
  var EYE_X = .077, EYE_Y = .618, EYE_Z = .164;
  var FRAME_Y = -.030;   // 镜框中心（相对头心）

  function person(opts) {
    opts = opts || {};
    var pal = opts.palette || null;
    var cSkin = pick(pal, 'skin', COL.skin), cSkinD = pick(pal, 'skinDark', COL.skinDark);
    var cHair = pick(pal, 'hair', COL.hair), cHairD = pick(pal, 'hairDark', COL.hairDark), cShine = pick(pal, 'hairShine', COL.hairShine);
    var cGlass = pick(pal, 'glasses', COL.glasses);
    var cTee = pick(pal, 'tee', COL.tee), cTeeD = pick(pal, 'teeDark', COL.teeDark);
    var cRib = pick(pal, 'rib', COL.rib), cPrint = pick(pal, 'print', COL.print);
    var cShorts = pick(pal, 'shorts', COL.shorts), cShoe = pick(pal, 'shoe', COL.shoe);

    var M = {
      skin: soft(cSkin, shadowTint(cSkin, cSkinD)),
      hair: soft(cHair, shadowTint(cHair, cHairD)),
      shine: soft(cShine, [.8, .8, .82]),
      glass: soft(cGlass, [.86, .86, .88]),
      tee: soft(cTee, shadowTint(cTee, cTeeD)),
      rib: soft(cRib, [.86, .84, .84]),
      print: soft(cPrint, [.88, .87, .86]),
      shorts: soft(cShorts, [.78, .78, .8]),
      shoe: soft(cShoe, [.8, .78, .78]),
      eyeWhite: soft(COL.eyeWhite, [.9, .89, .9]),
      iris: soft(COL.iris, [.7, .68, .7]),
      ink: soft(COL.ink, [.75, .74, .76]),
      glint: flat("#ffffff"),
      blush: flat(COL.blush, .55)
    };

    var root = new T.Group();
    var rig = new T.Group(); root.add(rig);
    var head = new T.Group(); head.position.y = HEAD_Y;
    var body = new T.Group(); rig.add(body);
    var neck = new T.Mesh(capsuleGeo(.034, .038, .06, 12), M.skin);
    neck.position.y = .445; rig.add(neck);

    /* ---------- 头：圆球压扁一点，两颊微鼓 ---------- */
    var headMesh = blob(HEAD_R, M.skin, 1.06, 1.0, .97);
    head.add(headMesh);

    /* ---------- 脸：眼睛 / 睫毛 / 高光 / 腮红 / 嘴，全是几何体 ----------
       脸是压扁的球（RX / RY / RZ），五官必须按球面摆、稍微鼓出来，
       否则会陷进头里看不见 —— 这一版最容易翻车的地方就是这里。
       比例照旧小人等比缩放：镜片开口 .123 宽，棕眼 .085 宽（占 69%），
       眼心低于头心 .037，眉毛在镜框上缘。 */
    var RX = HEAD_R * 1.06, RY = HEAD_R, RZ = HEAD_R * .97;
    function surf(x, y, off) {
      var t = 1 - (x * x) / (RX * RX) - (y * y) / (RY * RY);
      if (t < 0) t = 0;
      var z = RZ * Math.sqrt(t);
      var n = new T.Vector3(x / (RX * RX), y / (RY * RY), z / (RZ * RZ)).normalize();
      return { p: new T.Vector3(x, y, z).addScaledVector(n, off || 0), n: n };
    }
    // 让局部 +z 对着法线、局部 +y 朝上（左右眼用同一个坐标系，不做镜像）
    function faceQuat(n) {
      var z = n.clone().normalize();
      var x = new T.Vector3().crossVectors(new T.Vector3(0, 1, 0), z).normalize();
      var y = new T.Vector3().crossVectors(z, x);
      return new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(x, y, z));
    }
    [-1, 1].forEach(function (s) {
      var esp = surf(s * EYE_X, EYE_Y - HEAD_Y, .001);
      var eye = new T.Group();
      eye.position.copy(esp.p);
      eye.quaternion.copy(faceQuat(esp.n));
      head.add(eye);
      // 眼白：只在眼尾露一点点（往眼尾偏一点）
      var wh = blob(.042, M.eyeWhite, 1.0, 1.12, .26);
      wh.position.set(s * .005, 0, 0);
      eye.add(wh);
      // 棕色虹膜
      var ir = blob(.038, M.iris, 1.0, 1.12, .26);
      ir.position.z = .004;
      eye.add(ir);
      // 瞳孔：更深，在上眼睑下面
      var pu = blob(.018, M.ink, 1.0, 1.05, .26);
      pu.position.set(0, .005, .013);
      eye.add(pu);
      // 高光：靠鼻侧一块 + 外侧一小点
      var gl = blob(.010, M.glint, 1.15, .85, .26);
      gl.position.set(-s * .015, .019, .014);
      eye.add(gl);
      var gl2 = blob(.004, M.glint, 1, 1, .26);
      gl2.position.set(s * .015, -.013, .014);
      eye.add(gl2);
      // 睫毛：外眼角两根小毛
      for (var i = 0; i < 2; i++) {
        // three r128 没有 CapsuleGeometry（r140 才有），睫毛用细圆柱
        var lash = new T.Mesh(new T.CylinderGeometry(.0032, .0032, .013, 6), M.ink);
        lash.position.set(s * (.034 + i * .009), .019 - i * .006, .002);
        lash.rotation.z = s * (.85 + i * .25);
        eye.add(lash);
      }
      // 腮红：贴在脸颊的球面上
      var bsp = surf(s * .107, EYE_Y - HEAD_Y - .052, .002);
      var bl = new T.Mesh(new T.CircleGeometry(.029, 16), M.blush);
      bl.position.copy(bsp.p);
      bl.quaternion.copy(faceQuat(bsp.n));
      bl.renderOrder = 3;
      head.add(bl);
    });
    // 嘴：一小段弧
    var msp = surf(0, EYE_Y - HEAD_Y - .085, .002);
    var mouth = new T.Mesh(new T.TorusGeometry(.014, .0040, 6, 14, Math.PI * .8), M.ink);
    mouth.position.copy(msp.p);
    mouth.quaternion.copy(faceQuat(msp.n));
    mouth.rotateZ(Math.PI + Math.PI * .12);
    head.add(mouth);

    /* ---------- 头发：黑长直 + 齐刘海 + 两侧垂发 ---------- */
    var hair = new T.Group(); head.add(hair);
    // 头顶壳（留出脸）
    var cap = new T.Mesh(new T.SphereGeometry(HEAD_R * 1.06, 28, 16, 0, Math.PI * 2, 0, .34 * Math.PI), M.hair);
    cap.scale.set(1.03, 1.0, .97);
    hair.add(cap);
    // 齐刘海：额头前面一条，底边是平的
    var bang = new T.Mesh(new T.CylinderGeometry(HEAD_R * 1.07, HEAD_R * 1.07, .085, 24, 1, true, -1.0, 2.0), M.hair);
    bang.position.y = .055; bang.scale.z = .97;
    hair.add(bang);
    // 头顶一道浅色发丝高光（简单的一条）
    var shine = new T.Mesh(new T.TorusGeometry(HEAD_R * .84, .0055, 6, 18, Math.PI * .8), M.shine);
    shine.position.set(0, HEAD_R * .60, -HEAD_R * .12);
    shine.rotation.set(-.5, 0, Math.PI * 1.1);
    hair.add(shine);
    // 后发：垂到胸口的一整片（车削出来，比球形更像「一束直长发」）
    var HP = [[.12, .150], [.06, .192], [-.04, .205], [-.14, .196], [-.23, .172], [-.29, .128], [-.32, .070], [-.325, .004]];
    var hpts = HP.slice().reverse().map(function (q) { return new T.Vector2(Math.max(.002, q[1]), q[0]); });
    var hGeo = new T.LatheGeometry(hpts, 26);
    var back = new T.Mesh(hGeo, M.hair);
    back.position.set(0, 0, -.052);
    back.scale.set(1, 1, .80);
    hair.add(back);
    // 两侧垂发（包住脸）
    var locks = [];
    [-1, 1].forEach(function (s) {
      var l = blob(HEAD_R * .26, M.hair, .30, 1.45, .55);
      l.position.set(s * HEAD_R * 1.0, -.10, .004);
      hair.add(l); locks.push(l);
    });

    /* ---------- 白色粗框方形大眼镜（最重要的识别点） ---------- */
    var glasses = new T.Group(); head.add(glasses);
    var fg = frameGeo(.150, .139, .0135, .042, .012);
    [-1, 1].forEach(function (s) {
      var fsp = surf(s * EYE_X, FRAME_Y, .020);      // 眼镜浮在脸前面 .02（和旧小人一样）
      var f = new T.Mesh(fg, M.glass);
      f.position.copy(fsp.p);
      f.quaternion.copy(faceQuat(fsp.n));
      f.rotateZ(s * .10);
      glasses.add(f);
      // 镜腿：往后伸到耳朵（会被两侧的头发挡住）
      var tp = new T.Mesh(new T.CylinderGeometry(.007, .007, .16, 8), M.glass);
      tp.position.set(s * .158, FRAME_Y + .018, -.075);   // 藏在头发里，别从脑后露出来
      tp.rotation.x = Math.PI / 2; tp.rotation.z = s * .12;
      glasses.add(tp);
    });
    var bridge = new T.Mesh(new T.CylinderGeometry(.008, .008, .05, 8), M.glass);
    bridge.rotation.z = Math.PI / 2;
    bridge.position.set(0, FRAME_Y + .022, .170);
    glasses.add(bridge);
    glasses.visible = opts.glasses !== false;

    /* ---------- 身体：橙色短袖连衣裙 ---------- */
    // 车削出来的圆润 A 字裙：领口 → 肩 → 腰 → 裙摆 → 圆着收底
    var PROFILE = [
      [.462, .055], [.448, .088], [.424, .120], [.396, .142],
      [.340, .152], [.262, .158], [.192, .162], [.150, .167],
      [.126, .156], [.116, .126]
    ];
    function dressRadius(y) {
      for (var i = 0; i < PROFILE.length - 1; i++) {
        var a = PROFILE[i], b = PROFILE[i + 1];
        if (y <= a[0] && y >= b[0]) return a[1] + (b[1] - a[1]) * (a[0] - y) / (a[0] - b[0]);
      }
      return PROFILE[PROFILE.length - 1][1];
    }
    // 车削体的轮廓必须按「从下往上」排：three 的面片绕序跟着点的顺序走，
    // 从高到低排会把整片裙子的正面翻转成背面（背面剔除 → 只剩裙子的内壁）。
    var pts = PROFILE.slice().reverse().map(function (p) { return new T.Vector2(p[1], p[0]); });
    var dressGeo = new T.LatheGeometry(pts, 30);
    dressGeo.computeVertexNormals();
    var dress = new T.Mesh(dressGeo, M.tee);
    dress.scale.z = .92;
    body.add(dress);
    // 领口 + 裙摆的罗纹
    var collar = new T.Mesh(new T.TorusGeometry(.052, .011, 8, 22), M.rib);
    collar.rotation.x = Math.PI / 2; collar.scale.z = .92; collar.position.y = .462;
    body.add(collar);
    var hem = new T.Mesh(new T.TorusGeometry(1, .0055, 6, 34), M.rib);
    hem.rotation.x = Math.PI / 2; hem.scale.set(.158, .146, 1); hem.position.y = .132;
    body.add(hem);
    // 裙子下面的深色短裤
    var shorts = new T.Mesh(new T.CylinderGeometry(.118, .122, .042, 22), M.shorts);
    shorts.scale.z = .74; shorts.position.y = .122;
    body.add(shorts);

    /* ---------- 裙上的白色小花纹：圆圈 / 星星 / 波浪 ---------- */
    var printParts = [];
    var PR = [[.55, .40], [1.05, .34], [1.7, .38], [2.35, .31], [3.0, .35], [3.75, .30],
    [-.45, .31], [-1.0, .37], [-1.7, .32], [-2.3, .36], [-2.95, .31],
    [.2, .21], [1.4, .22], [2.7, .21], [-.8, .20], [-2.0, .21],
    [.35, .27], [1.25, .25], [2.15, .28], [3.05, .25], [-.55, .24], [-1.45, .26],
    [-2.35, .24], [-3.15, .25], [.9, .18], [2.4, .18], [-1.1, .18], [-2.6, .17]];
    PR.forEach(function (pp, i) {
      var y = pp[1] + .12, r = dressRadius(y) + .004, a = pp[0];
      var g;
      if (i % 3 === 0) {                                   // 小圆圈
        g = new T.TorusGeometry(.016, .0040, 6, 14);
      } else if (i % 3 === 1) {                            // 小星星
        g = starGeo(.019, .0035);                             // 法线在 +z，别预旋转
      } else {                                             // 小波浪
        g = new T.TorusGeometry(.018, .0038, 6, 12, Math.PI);
      }
      var m = new T.Mesh(g, M.print);
      var px = Math.sin(a) * r, pz = Math.cos(a) * r * .92;
      m.position.set(px, y, pz);
      m.lookAt(0, y, 0);      // 局部 +z 指向裙子轴心 → 法线朝外，花纹才正对外面
      printParts.push(m);
    });
    printParts.forEach(function (m) { body.add(m); });

    /* ---------- 手臂：短袖 + 圆手 ---------- */
    var arms = [-1, 1].map(function (s) {
      var arm = new T.Group(); arm.position.set(s * .152, .386, 0); arm.rotation.z = s * .54; body.add(arm);
      var sleeve = new T.Mesh(capsuleGeo(.062, .068, .085, 16), M.tee);
      sleeve.rotation.x = Math.PI;                       // 袖子朝下
      arm.add(sleeve);
      var cuff = new T.Mesh(new T.TorusGeometry(.066, .008, 6, 16), M.rib);
      cuff.rotation.x = Math.PI / 2; cuff.position.y = -.085;
      arm.add(cuff);
      var fore = new T.Group(); fore.position.y = -.082; fore.rotation.z = -s * .46; arm.add(fore);
      var f = new T.Mesh(capsuleGeo(.023, .026, .062, 12), M.skin);
      f.rotation.x = Math.PI; fore.add(f);
      var hand = blob(.029, M.skin, .96, 1.04, .92);
      hand.position.y = -.078; fore.add(hand);
      return { arm: arm, fore: fore, hand: hand };
    });

    /* ---------- 腿：小腿 + 圆头鞋 ---------- */
    var legs = [-1, 1].map(function (s) {
      var leg = new T.Group(); leg.position.set(s * .056, .118, 0); body.add(leg);
      var pant = new T.Mesh(capsuleGeo(.05, .052, .04, 14), M.shorts);
      pant.rotation.x = Math.PI; leg.add(pant);
      var shin = new T.Mesh(capsuleGeo(.026, .028, .055, 12), M.skin);
      shin.rotation.x = Math.PI; shin.position.y = -.012; leg.add(shin);
      var shoe = blob(.041, M.shoe, 1, .62, 1.4);
      shoe.position.set(0, -.088, .014); leg.add(shoe);
      return leg;
    });

    /* ---------- 骨架：头挂在脖子上 ---------- */
    var headPivot = new T.Group(); headPivot.position.y = .445; rig.add(headPivot);
    head.position.y = HEAD_Y - .445; headPivot.add(head);

    /* ---------- 动作 ---------- */
    var S = { phase: 0, hairLag: 0, hairV: 0 };
    var baseBodyY = body.position.y;
    function update(o) {
      // now 用毫秒（跟 chibi.js / chars-v3.js 一样），dt 用秒
      var now = (o.now || 0) / 1000, dt = Math.min(.05, o.dt || .016);
      var st = o.state || "stand";
      var walking = st === "walk";
      if (walking) S.phase += dt * 7.2;
      var ph = S.phase;
      var breath = Math.sin(now * 2.1);
      // 呼吸：身体轻轻起伏
      var bob = walking ? Math.abs(Math.sin(ph)) * .014 : breath * .006;
      body.position.y = baseBodyY + bob;
      body.scale.set(1 - breath * .008, 1 + breath * .012, 1 - breath * .008);
      // 走路：腿摆 + 手臂反摆
      var swing = walking ? Math.sin(ph) : 0;
      legs[0].rotation.x = swing * .62;
      legs[1].rotation.x = -swing * .62;
      arms[0].arm.rotation.x = -swing * .42;
      arms[1].arm.rotation.x = swing * .42;
      arms[0].fore.rotation.x = walking ? Math.max(0, -swing) * .3 : 0;
      arms[1].fore.rotation.x = walking ? Math.max(0, swing) * .3 : 0;
      // 挥手 / 欢呼（第二步要用，先做上）
      if (st === "wave" || st === "cheer") {
        arms[1].arm.rotation.z = -.6 - Math.sin(now * 8) * .25;
        arms[1].arm.rotation.x = -1.1;
        arms[0].arm.rotation.x = .3;
      } else {
        arms[1].arm.rotation.z = .58;
      }
      // 头：跟着身体晃一点 + 走路时点头
      headPivot.rotation.x = walking ? Math.sin(ph * 2) * .03 : 0;
      headPivot.rotation.z = walking ? Math.sin(ph) * .022 : Math.sin(now * .7) * .008;
      // 头发：跟着身体的摆动延迟一点（软萌的滞后感）
      var drive = walking ? Math.sin(ph) * .05 : Math.sin(now * 1.1) * .012;
      S.hairV += ((drive - S.hairLag) * 55 - S.hairV * 9) * dt;
      S.hairLag += S.hairV * dt;
      hair.rotation.z = S.hairLag;
      hair.rotation.x = walking ? Math.sin(ph * 2 + 1) * .015 : 0;
    }

    return {
      root: root, rig: rig, head: head, headPivot: headPivot, body: body, neck: neck,
      arms: arms, legs: legs, hair: hair, glasses: glasses, locks: locks,
      update: update, state: S
    };
  }

  /* ================= 小猫：真正的 3D 模型 =================
     纯黑短毛、身形细长修长、头小而圆、耳朵偏大偏尖、金黄眼睛、细长尾巴。 */
  function cat(opts) {
    opts = opts || {};
    var pal = opts.palette || null;
    var cFur = pick(pal, 'fur', COL.fur), cFurD = pick(pal, 'furDark', COL.furDark);
    var cEye = pick(pal, 'catEye', COL.catEye), cGold = pick(pal, 'gold', COL.gold);
    var cEar = pick(pal, 'innerEar', COL.innerEar), cNose = pick(pal, 'catNose', COL.catNose);

    var M = {
      fur: soft(cFur, shadowTint(cFur, cFurD)),
      ear: soft(cEar, [.8, .78, .8]),
      eye: soft(cEye, [.9, .86, .7]),
      gold: soft(cGold, [.85, .82, .7]),
      nose: soft(cNose, [.8, .78, .8])
    };

    var root = new T.Group();
    var rig = new T.Group(); root.add(rig);
    var body = new T.Group(); rig.add(body);

    /* 身体：细长的纺锤（不是圆滚滚的胖猫）
       身体轴躺平沿 x：从尾巴那端 (-.20) 到脖子 (.10)，最粗处半径 .058。
       跟旧猫比：旧猫画出来大概 0.57m 高、0.63m 长，这一套按 1.5 倍放进世界里正好。 */
    var BODY = [[0, .008], [.04, .032], [.09, .048], [.15, .056], [.21, .058], [.26, .050], [.30, .036], [.33, .012]];
    var bodyPts = BODY.map(function (p) { return new T.Vector2(p[1], p[0]); });
    var bodyGeo = new T.LatheGeometry(bodyPts, 20);
    bodyGeo.rotateZ(-Math.PI / 2);       // 车削轴躺平：+x 朝前（头在这头）
    bodyGeo.computeVertexNormals();
    var torso = new T.Mesh(bodyGeo, M.fur);
    torso.position.set(-.20, .155, 0);
    torso.scale.set(1, 1, .92);
    body.add(torso);

    /* 头：小而圆 */
    var head = new T.Group(); head.position.set(.165, .250, 0); body.add(head);
    var HRX = .070 * 1.06, HRY = .070 * .96, HRZ = .070 * .96;
    var skull = blob(.070, M.fur, 1.06, .96, .96);
    head.add(skull);
    // 沿方向求头球面上的点：眼睛、瞳孔必须贴在球面上，埋进去就看不见
    function headSurf(dx, dy, dz, off) {
      var d = new T.Vector3(dx, dy, dz).normalize();
      var t = 1 / Math.sqrt(Math.pow(d.x / HRX, 2) + Math.pow(d.y / HRY, 2) + Math.pow(d.z / HRZ, 2));
      var p = d.multiplyScalar(t);
      var n = new T.Vector3(p.x / (HRX * HRX), p.y / (HRY * HRY), p.z / (HRZ * HRZ)).normalize();
      return { p: p.addScaledVector(n, off || 0), n: n };
    }
    var muzzle = blob(.038, M.fur, 1.25, .8, .95);
    muzzle.position.set(.050, -.018, 0);
    head.add(muzzle);
    // 鼻子
    var nose = blob(.0095, M.nose, 1.1, .8, .9);
    nose.position.set(.092, -.007, 0);
    head.add(nose);
    // 耳朵：偏大偏尖
    var ears = [];
    [-1, 1].forEach(function (s) {
      var ear = new T.Group();
      ear.position.set(-.004, .056, s * .040);
      ear.rotation.z = -.22; ear.rotation.x = s * .18;
      var cone = new T.Mesh(new T.ConeGeometry(.038, .082, 12), M.fur);
      cone.position.y = .038; ear.add(cone);
      var inner = new T.Mesh(new T.ConeGeometry(.021, .052, 10), M.ear);
      inner.position.set(.009, .031, 0); inner.rotation.z = -.18;
      ear.add(inner);
      head.add(ear); ears.push(ear);
    });
    // 眼睛：猫脸上唯一的亮色（金黄），瞳孔是一道竖缝
    [-1, 1].forEach(function (s) {
      var es = headSurf(.62, .22, s * .75, .002);
      var e = blob(.022, M.eye, 1, 1.05, .7);
      e.position.copy(es.p);
      e.quaternion.copy(faceQuat(es.n));
      head.add(e);
      var pl = blob(.0035, M.nose, .8, 2.2, .6);
      pl.position.copy(es.p).addScaledVector(es.n, .009);
      pl.quaternion.copy(faceQuat(es.n));
      head.add(pl);
    });
    // 胡须：细细的金色线
    [-1, 1].forEach(function (s) {
      var pos = [];
      for (var i = 0; i < 3; i++) {
        var y = .002 + i * .010;
        pos.push(new T.Vector3(.070, y, s * .022), new T.Vector3(.140, y + .012 + i * .006, s * .062 + (i - 1) * .012));
      }
      var g = new T.BufferGeometry();
      g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
      var w = new T.LineSegments(g, new T.LineBasicMaterial({ color: new T.Color(cGold) }));
      w.frustumCulled = false;
      head.add(w);
    });

    /* 四条腿：细长，脚踩在地上 */
    var legs = [];
    [[.085, .105], [.085, -.105], [-.135, .095], [-.135, -.095]].forEach(function (p, i) {
      var leg = new T.Group(); leg.position.set(p[0], .160, p[1]); body.add(leg);
      var l = new T.Mesh(capsuleGeo(.019, .015, .15, 10), M.fur);
      l.rotation.x = Math.PI; leg.add(l);
      var paw = blob(.021, M.fur, 1, .7, 1.25);
      paw.position.set(.006, -.145, 0);
      leg.add(paw);
      legs.push(leg);
    });

    /* 尾巴：细长，四节，走路时轻轻摆 */
    var tail = new T.Group();
    tail.position.set(-.19, .200, 0);
    body.add(tail);
    var segs = [];
    var LEN = [.058, .050, .044, .038];
    var parent = tail;
    for (var i = 0; i < LEN.length; i++) {
      var seg = new T.Group();
      seg.position.set(i === 0 ? 0 : -LEN[i - 1], i === 0 ? 0 : .006, 0);
      var tube = new T.Mesh(capsuleGeo(.012 - i * .0016, .013 - i * .0016, LEN[i], 10), M.fur);
      tube.rotation.z = Math.PI / 2;
      seg.add(tube);
      parent.add(seg);
      parent = seg;
      segs.push(seg);
    }

    /* ---------- 动作 ---------- */
    var S = { phase: 0, tailPh: 0 };
    function update(o) {
      // now 用毫秒（跟 chibi.js / chars-v3.js 一样），dt 用秒
      var now = (o.now || 0) / 1000, dt = Math.min(.05, o.dt || .016);
      var st = o.state || "stand";
      var walking = st === "walk";
      if (walking) S.phase += dt * 8.5;
      S.tailPh += dt * (walking ? 3.4 : 1.5);
      var ph = S.phase;
      // 四条腿交替迈
      var sw = walking ? Math.sin(ph) : 0;
      legs[0].rotation.x = sw * .7;
      legs[1].rotation.x = -sw * .7;
      legs[2].rotation.x = -sw * .7;
      legs[3].rotation.x = sw * .7;
      // 身体轻轻起伏
      body.position.y = walking ? Math.abs(Math.sin(ph)) * .008 : Math.sin(now * 2.4) * .004;
      // 尾巴：待机慢慢摇，走路时摆得勤一点
      var sway = Math.sin(S.tailPh) * (walking ? .22 : .12);
      segs[0].rotation.y = sway * .6;
      segs[0].rotation.z = -.46 + Math.sin(S.tailPh * .7) * .12;   // 尾巴往上翘
      segs[1].rotation.y = sway * .8;
      segs[1].rotation.z = -.30;
      segs[2].rotation.y = sway * .9;
      segs[2].rotation.z = -.20;
      segs[3].rotation.y = sway * 1.1;
      // 头：待机偶尔转一下
      head.rotation.y = walking ? Math.sin(ph * .5) * .06 : Math.sin(now * .55) * .12;
      head.rotation.z = Math.sin(now * .8) * .03;
      // 耳朵偶尔抖一下
      var tw = Math.sin(now * 1.7) > .96 ? .12 : 0;
      ears[0].rotation.x = -.18 + tw;
      ears[1].rotation.x = .18 - tw;
    }

    return {
      root: root, rig: rig, body: body, head: head, legs: legs, tail: tail, tailSegs: segs, ears: ears,
      update: update, state: S
    };
  }

  window.AvatarV3 = {
    person: person,
    cat: cat,
    COL: COL,
    BRIGHT: BRIGHT,
    version: "5.23"
  };
})();