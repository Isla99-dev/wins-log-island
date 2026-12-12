/* M2：小人和猫接到新岛（只读复用 js/scene/chibi.js 和 js/scene/characters.js）
 * ============================================================================
 * 旧岛是怎么做的（island3d.js，只读参考）
 *
 *   小人：Chibi.create({ glasses: true }) —— 一个 Q 版 3D 人偶。
 *         构造（120 多个网格）：
 *           头：压扁的球 + 1024×1024 手绘脸贴图 + 头发（头盔壳 + 约 30 片自己生成的发片）
 *               + 白色粗框眼镜（ExtrudeGeometry）
 *           身体：T 恤（自造截面网格）+ 领口/下摆（圆环）+ 短裤（圆柱）+ 脖子
 *           手臂：上臂 + 袖口 + 前臂 + 手（分两个可转的 group）
 *           腿：裤管 + 小腿 + 圆头鞋（一个可转的 group）
 *           每个零件外面还套一层「背面放大」的描边网格（BackSide + 法线外扩）
 *         比例：全高约 0.84 个世界单位，旧岛整体缩放 1.15。
 *         动画：av.update({ state, expr, now, dt }) —— 不是骨骼动画，
 *               是「分部件摆动」：手臂/腿的 group.rotation、rig / headPivot 的旋转、
 *               body.scale.y 的呼吸、头发用一组弹簧（locks）延迟跟随。
 *
 *   猫：Characters.load() 用 canvas 画出 6 张 320×256 插画
 *       （walk1~3 / sit / stretch / rub，每张另有一张「眼睛发光」图），
 *       做成永远面向镜头的立牌，换状态就是换贴图；走路时按走向水平翻转。
 *
 * 这一版（M2）做了什么
 *   1. 上面两个模块一个字没改，只读复用。
 *   2. draw call 是硬约束：整场 ≤210，小镇+农田区都建好时已经 180，只剩 30。
 *      小人零件一百多个，直接接进来就爆。所以接进来之后按「动画分组」把零件
 *      按材质分桶合成一个网格：一个动画组 = 1~3 个 draw call。
 *   3. 小人和猫属于小镇区：玩家不在小镇区就隐藏（不产生浪费）。
 *   4. 走路沿路：路网来自 WorldContent.town.data.PATHS，落脚点来自 WorldAnchors，
 *      碰撞用 WorldCollide 的登记表（房子 / 栅栏 / 树干 / 信箱）。
 *
 * ---------------------------------------------------------------------------
 * 颜色空间（上一版验收打回的最主要原因，务必看懂这段）
 * ---------------------------------------------------------------------------
 *   旧岛 island3d.js：renderer.outputEncoding = LinearEncoding，末端只有一层
 *     UnrealBloom（阈值 .95），没有色调映射、没有 sRGB 编码 ——
 *     所以 chibi.js 里写死的 sRGB 颜色（头发 #2b2b33、T 恤 #e3a072）原样显示。
 *   新岛 island-v3.js：末端有一道 ShaderPass（Khronos Neutral 色调映射 + 饱和度 1.15
 *     + toSRGB 编码 + 暗角）。进到这条管线之前必须已经是线性值，
 *     否则每个颜色都被当成线性值再编码一次 → 头发变灰蓝、T 恤变奶白。
 *   island-v3.js 自己的颜色（ArtSpec.srgb = Color(hex).convertSRGBToLinear()）是对的，
 *     只有 chibi.js / characters.js 这两个只读模块没有做转换。
 *   所以这里在运行时补上：材质颜色、顶点色、贴图都按 sRGB→线性处理，
 *     人物在新岛里的颜色就和 ?world=old 一模一样。chibi.js / characters.js 依然一个字没改。
 */
window.CharsV3 = (function () {
  var T = window.THREE;

  var S = {
    scene: null, cam: null,
    person: null, cat: null,
    graph: null,
    visible: false, inited: false,
    region: null,          // 小人现在在哪个区（镜头在哪个区，人就在哪个区）
    saved: null,           // 进农田区之前小人在小镇站的地方（回小镇时回到这儿）
    indoor: false,         // M5：现在在屋里（小人挂在室内场景里，不在室外场景里）
    catHidden: true,       // 进屋前猫本来是不是显示的（出屋照原样恢复）
    lastT: 0
  };

  /* ==================== 小工具 ==================== */
  function rnd(a, b) { return a + Math.random() * (b - a); }
  function pick(arr) { return arr[(Math.random() * arr.length) | 0]; }
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }

  /* ==================== 颜色空间 ====================
     sRGB → 线性（GLSL）。和 three.js 的 sRGBEncoding 用的是同一条曲线。
     贴图（canvas 画出来的 T 恤印花、脸、猫）也是 sRGB 字节，一并转。 */
  var SRGB_GLSL =
    "vec3 srgb2lin(vec3 c){ return mix(c/12.92, pow((c+0.055)/1.055, vec3(2.4)), step(vec3(0.04045), c)); }\n";

  /* chibi 的 soft() 材质：在它自己的着色之后再做一次 sRGB→线性。
     chibi 的 soft() 把 outgoingLight 换成了
       mix(diffuseColor.rgb * uShadow, diffuseColor.rgb, k) * uBright + totalEmissiveRadiance
     我们把 mix(...) 整体转成线性，uShadow 的比例关系原样保留（旧岛就是在 sRGB 空间里算的）。 */
  function patchSoft(mat) {
    if (!mat || !mat.onBeforeCompile || mat.__s2l) return mat;
    mat.__s2l = 1;
    var orig = mat.onBeforeCompile;
    mat.onBeforeCompile = function (sh, r) {
      if (orig) orig.call(mat, sh, r);
      sh.fragmentShader = SRGB_GLSL + sh.fragmentShader.replace(
        "vec3 outgoingLight = mix(diffuseColor.rgb * uShadow, diffuseColor.rgb, k) * uBright + totalEmissiveRadiance;",
        "vec3 outgoingLight = srgb2lin(mix(diffuseColor.rgb * uShadow, diffuseColor.rgb, k)) * uBright + totalEmissiveRadiance;");
    };
    var ok = mat.customProgramCacheKey;
    mat.customProgramCacheKey = function () { return (ok ? ok.call(mat) : "m") + "|s2l"; };
    return mat;
  }

  /* chibi 把「暗部色比例」藏在 soft() 的闭包里 —— 调一次 onBeforeCompile 把它抓出来。
     合并之后每个零件要保留自己的暗部比例（头发的暗部比 T 恤暗得多），不能一刀切。 */
  function shadowOf(mat) {
    var fake = { uniforms: {}, vertexShader: "", fragmentShader: "" };
    try { if (mat && mat.onBeforeCompile) mat.onBeforeCompile(fake); } catch (e) { }
    var u = fake.uniforms && fake.uniforms.uShadow && fake.uniforms.uShadow.value;
    if (u && typeof u.x === "number") return [u.x, u.y, u.z];
    return [.86, .84, .84];
  }
  /* 描边宽度也一样：chibi 的 outlineMat(width) 把宽度写进 shader 里。 */
  function outlineWidth(mat) {
    var fake = { uniforms: {}, vertexShader: "void main(){\n#include <begin_vertex>\n}", fragmentShader: "" };
    try { if (mat && mat.onBeforeCompile) mat.onBeforeCompile(fake); } catch (e) { }
    var m = /position \+ normal \* ([0-9.]+)/.exec(fake.vertexShader || "");
    return m ? parseFloat(m[1]) : .0035;
  }

  /* 把角色身上所有 chibi 自己的材质都补上 sRGB→线性。
     贴图材质（T 恤印花、脸）尤其重要：它们不会进合并桶，
     漏掉就会保持 sRGB 直接进新岛的管线 → 颜色发白。 */
  function patchAll(root) {
    root.traverse(function (o) {
      if (o.isMesh && o.material && o.material.onBeforeCompile && !isOutline(o.material)) patchSoft(o.material);
    });
  }

  /* ==================== 材质 ====================
     合并用的「顶点色版卡通材质」：和 chibi.js 的 soft() 同一套算法，
     差别只有两点：
       · 颜色写进顶点色（零件才能按颜色合进同一个网格，一个 draw call）
       · 暗部比例也写进顶点（每个零件保留自己的 uShadow）
     最后统一做一次 sRGB→线性，和旧岛显示出来的颜色一致。 */
  var BRIGHT = { value: 1 };
  var RAMP = null;
  function ramp() {
    if (RAMP) return RAMP;
    var d = new Uint8Array(256 * 3);
    for (var i = 0; i < 256; i++) { d[i * 3] = d[i * 3 + 1] = d[i * 3 + 2] = i; }
    RAMP = new T.DataTexture(d, 256, 1, T.RGBFormat);
    RAMP.minFilter = RAMP.magFilter = T.LinearFilter;
    RAMP.generateMipmaps = false; RAMP.needsUpdate = true;
    return RAMP;
  }
  var SOFT = null;
  function softVC() {
    if (SOFT) return SOFT;
    var m = new T.MeshToonMaterial({ color: 0xffffff, vertexColors: true, gradientMap: ramp(), side: T.DoubleSide });
    m.onBeforeCompile = function (sh) {
      sh.uniforms.uBright = BRIGHT;
      sh.vertexShader = "attribute vec3 ashadow;\nvarying vec3 vShadow;\n" + sh.vertexShader.replace(
        "#include <begin_vertex>", "#include <begin_vertex>\n\tvShadow = ashadow;");
      sh.fragmentShader = "uniform float uBright;\nvarying vec3 vShadow;\n" + SRGB_GLSL + sh.fragmentShader.replace(
        "vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;",
        "float lum = dot(reflectedLight.directDiffuse, vec3(.3333)) / max(dot(diffuseColor.rgb, vec3(.3333)), .001);\n" +
        "float k = smoothstep(.1, .26, lum);\n" +
        "float rim = 1.0 - clamp(normalize(normal).z, 0.0, 1.0); k *= 1.0 - smoothstep(.3, .78, rim) * .85;\n" +
        "vec3 outgoingLight = srgb2lin(mix(diffuseColor.rgb * vShadow, diffuseColor.rgb, k)) * uBright + totalEmissiveRadiance;");
    };
    m.customProgramCacheKey = function () { return "chars-v3-soft-vc2"; };
    SOFT = m;
    return m;
  }
  /* 所有描边共用一个材质（颜色转成线性），宽度烘进顶点 —— 见 bakeOutline。 */
  var OUTLINE = null;
  function outlineMat() {
    if (OUTLINE) return OUTLINE;
    var m = new T.MeshBasicMaterial({ color: new T.Color("#3a3440").convertSRGBToLinear(), side: T.BackSide });
    OUTLINE = m;
    return m;
  }
  function isOutline(mat) {
    return !!(mat && mat.isMeshBasicMaterial && mat.side === T.BackSide);
  }

  /* ==================== 合并 ====================
     一个动画组（rig / body / 上臂 / 前臂 / 腿 / 头 / 头发 / 眼镜）里的零件，
     按材质分桶合成一个网格：
       · 有贴图的（T恤印花、脸）保持原材质 —— 贴图不能塞进顶点色
       · 半透明的（脸）保持原样 —— 要靠 renderOrder 和 depthWrite
       · 描边的：把每个零件自己的描边宽度烘进顶点，然后全部合成一个
       · 剩下的（皮肤 / 头发 / 鞋 / 短裤…）颜色 + 暗部比例写进顶点，合成一个
     合并时把每个零件相对本组的矩阵烘进顶点，合并出来的网格挂在本组下。 */
  function relMatrix(o, root) {
    var m = new T.Matrix4().copy(o.matrix);
    var p = o.parent;
    while (p && p !== root) { m.premultiply(p.matrix); p = p.parent; }
    return m;
  }
  function prep(out, color, shadow) {
    if (!out.attributes.normal) out.computeVertexNormals();
    var n = out.attributes.position.count;
    if (!out.attributes.uv) out.setAttribute("uv", new T.BufferAttribute(new Float32Array(n * 2), 2));
    var col = new Float32Array(n * 3), c = color || { r: 1, g: 1, b: 1 };
    var sh = new Float32Array(n * 3), s = shadow || [1, 1, 1];
    for (var i = 0; i < n; i++) {
      col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
      sh[i * 3] = s[0]; sh[i * 3 + 1] = s[1]; sh[i * 3 + 2] = s[2];
    }
    out.setAttribute("color", new T.BufferAttribute(col, 3));
    out.setAttribute("ashadow", new T.BufferAttribute(sh, 3));
    ["tangent", "uv2", "uv3"].forEach(function (k) { if (out.attributes[k]) out.deleteAttribute(k); });
    return out;
  }
  /* 描边：chibi 是在顶点着色器里沿法线外扩，这里在 CPU 上做同一件事，
     烘完就能和别的零件的描边合进同一个网格（宽度还是各零件自己的）。 */
  function bakeOutline(geo, width) {
    if (!geo.attributes.normal) geo.computeVertexNormals();
    var pos = geo.attributes.position, nor = geo.attributes.normal;
    for (var i = 0; i < pos.count; i++) {
      pos.setXYZ(i,
        pos.getX(i) + nor.getX(i) * width,
        pos.getY(i) + nor.getY(i) * width,
        pos.getZ(i) + nor.getZ(i) * width);
    }
    pos.needsUpdate = true;
    return geo;
  }
  function mergeUnit(unit, skip, opt) {
    opt = opt || {};
    unit.updateMatrixWorld(true);
    var groups = {}, order = [];
    unit.traverse(function (o) {
      if (!o.isMesh || o.isInstancedMesh) return;
      if (!o.material || Array.isArray(o.material)) return;
      var p = o.parent, bad = false;
      while (p && p !== unit) {
        if (skip.indexOf(p) >= 0) { bad = true; break; }   // 更深一级的动画组，别的组去合
        if (p.visible === false) { bad = true; break; }     // 雨伞 / 水壶 / 游戏机：收起来的东西不动
        p = p.parent;
      }
      if (bad) return;
      var mat = o.material;
      if (opt.noOutline && isOutline(mat)) {                // 小零件不描边：省 draw call
        if (o.parent) o.parent.remove(o);
        return;
      }
      // 发丝飘带的描边（自定义 BufferGeometry）从半透明的脸后面透出来，正面看像一圈「胡子」——头这一组把它们去掉。
      // 头、头发本体、眼镜的描边不受影响（它们是 Sphere / Extrude 几何体）。
      if (opt.dropStrandOutline && isOutline(mat) && o.geometry.type === "BufferGeometry") { if (o.parent) o.parent.remove(o); return; }
      if (mat.transparent) { patchSoft(mat); return; }     // 脸：贴图 + 半透明，单独留着
      var kind = isOutline(mat) ? "outline" : (mat.map ? "map:" + mat.uuid : "vc");
      if (!groups[kind]) { groups[kind] = { kind: kind, mat: mat, items: [] }; order.push(kind); }
      groups[kind].items.push(o);
    });
    var made = 0;
    order.forEach(function (key) {
      var g = groups[key];
      if (g.items.length < 2 && g.kind !== "outline") return;   // 就一个，没必要合
      var geos = [], cast = false;
      g.items.forEach(function (m) {
        var geo = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
        if (g.kind === "outline") bakeOutline(geo, outlineWidth(m.material));
        geo.applyMatrix4(relMatrix(m, unit));          // 把零件摆到本组的位置上
        if (g.kind === "vc") geos.push(prep(geo, m.material.color, shadowOf(m.material)));
        else geos.push(prep(geo, null, [1, 1, 1]));
        if (m.castShadow) cast = true;
      });
      var merged = null;
      try { merged = T.BufferGeometryUtils.mergeBufferGeometries(geos, false); } catch (e) { merged = null; }
      geos.forEach(function (x) { x.dispose(); });
      if (!merged) return;
      var mat;
      if (g.kind === "outline") mat = outlineMat();
      else if (g.kind === "vc") mat = softVC();
      else { mat = g.mat; patchSoft(mat); }
      var mesh = new T.Mesh(merged, mat);
      mesh.castShadow = g.kind === "outline" ? false : cast;
      mesh.receiveShadow = g.kind === "outline" ? false : cast;
      g.items.forEach(function (m) { if (m.parent) m.parent.remove(m); });
      unit.add(mesh);
      made++;
    });
    return made;
  }
  function countMeshes(root) {
    var n = 0;
    root.traverse(function (o) { if (o.isMesh) n++; });
    return n;
  }
  // 真正会进 draw call 的网格数（自己和祖先都得看得见）
  function countVisible(root) {
    var n = 0;
    root.traverse(function (o) {
      if (!o.isMesh) return;
      var p = o, vis = true;
      while (p) { if (!p.visible) { vis = false; break; } p = p.parent; }
      if (vis) n++;
    });
    return n;
  }

  /* ==================== 地面高度 ====================
     新岛地面：镇内 y=0，农田下沉 0.22（island-v3.js 的 stageY）。
     小人和猫都要踩在这上面，猫的脚才不会陷进草里。 */
  function groundY(x, z) {
    var mgr = window.WorldRegionsMgr;
    if (mgr) {
      var ctx = mgr.currentCtx && mgr.currentCtx();
      if (ctx && ctx.stageY) return ctx.stageY(x, z);
    }
    return 0;
  }

  /* ==================== 脚下的软影子（小人、小猫共用） ====================
     以前：小人用躯干去投阴影贴图（黑乎乎一块、形状乱跳），小猫是一块 #1b2133 的硬边椭圆。
     现在：一张代码里画的径向渐变（中间淡淡的、边缘慢慢透明），贴在脚下的地面上。
     颜色取淡紫灰，和岛上其它影子（半球光 + 补光调出来的淡紫）一个色系，不是死黑。
     不是新美术素材：只是 64×64 的 canvas 渐变，运行时生成。 */
  var SOFT_SHADOW = { color: "#4a4372", person: { r: .8, a: .5 }, cat: { r: .42, a: .42 } };
  var softTex = null;
  function softShadowTex() {
    if (softTex) return softTex;
    var c = document.createElement("canvas"); c.width = c.height = 64;
    var x = c.getContext("2d"), gr = x.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, "rgba(255,255,255,1)");
    gr.addColorStop(.45, "rgba(255,255,255,.75)");
    gr.addColorStop(.8, "rgba(255,255,255,.22)");
    gr.addColorStop(1, "rgba(255,255,255,0)");
    x.fillStyle = gr; x.fillRect(0, 0, 64, 64);
    softTex = new T.CanvasTexture(c);
    return softTex;
  }
  // r：半径（米，按世界尺寸）；a：最中间的不透明度；sx / sz：前后左右拉伸
  function softShadow(r, a, sx, sz) {
    var m = new T.MeshBasicMaterial({
      map: softShadowTex(), color: new T.Color(SOFT_SHADOW.color).convertSRGBToLinear(),
      transparent: true, opacity: a, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2
    });
    var mesh = new T.Mesh(new T.PlaneGeometry(2, 2), m);
    mesh.rotation.x = -Math.PI / 2; mesh.position.y = .03;
    mesh.scale.set(r * (sx || 1), r * (sz || 1), 1);
    mesh.renderOrder = 1; mesh.castShadow = false; mesh.receiveShadow = false;
    mesh.raycast = function () { };          // 点地面时不把影子当成小人 / 小猫
    mesh.userData.softShadow = true;
    return mesh;
  }

  /* ==================== 小人 ==================== */
  function buildPerson(scene) {
    var av = window.Chibi.create({ glasses: true });
    var a0 = av.arms[0], a1 = av.arms[1];
    var before = countMeshes(av.root);
    patchAll(av.root);
    // chibi.js 里带着雨伞 / 浇水壶 / 游戏机 / 钓竿（陪伴、种田用的道具，M4/M5 才用得上）。
    // 它们平时是 visible=false：画面里看不见，但 three.js 的阴影 pass 照样会把它们画进阴影贴图
    // —— 白白吃掉十几个 draw call。这里直接把它们从角色上摘掉（chibi.js 一个字没改）。
    var dropped = [];
    av.rig.children.forEach(function (c) { if (c.isGroup && c.visible === false) dropped.push(c); });
    dropped.forEach(function (c) { av.rig.remove(c); });
    // 雨伞要留着：下雨时挂回去（chibi.js 的 update 里 rain:true 时自己把它设成可见、并把右手举起来）。
    // 伞柄那根圆柱（高 .74）是它的特征；万一找不到，伞是 chibi.js 里建的第一个道具组 = dropped[0]。
    av.umbrellaNode = dropped.filter(function (c) {
      return c.children.some(function (m) { return m.geometry && m.geometry.parameters && Math.abs((m.geometry.parameters.height || 0) - .74) < .001; });
    })[0] || dropped[0] || null;
    // 脖子挪进身体组（脖子不单独动，合进身体省一次 draw call）
    if (av.body && av.rig.children.indexOf(av.neck) >= 0) av.body.add(av.neck);
    // 脸是半透明的贴图球面：投影会投出一个方块，单独关掉
    av.head.traverse(function (o) {
      if (o.isMesh && o.material && o.material.transparent) o.castShadow = false;
    });
    // 动画组：每一个 group 是一个会独立转动的部件，组内零件可以合成一个网格
    // —— 描边很细，前臂和鞋上的描边在岛的视距下看不出来，去掉省 draw call
    var units = [
      { g: av.body, skip: [a0.arm, a1.arm, av.legs[0], av.legs[1]] },  // 脖子 + T 恤 + 领口 + 下摆 + 短裤
      { g: a0.arm, skip: [a0.fore] },                      // 上臂
      { g: a0.fore, skip: [], noOutline: true },            // 前臂 + 手（描边最细的一档，看不见，省 draw call）
      { g: a1.arm, skip: [a1.fore] },
      { g: a1.fore, skip: [], noOutline: true },
      { g: av.legs[0], skip: [], noOutline: true },          // 裤管 + 小腿 + 鞋
      { g: av.legs[1], skip: [], noOutline: true },
      { g: av.head, skip: [], dropStrandOutline: true }   // 头 + 头发 + 眼镜（脸半透明，单独留着）
    ];
    units.forEach(function (u) { mergeUnit(u.g, u.skip, u); });
    // 「手」的锚点（M5 第 3 步）：mergeUnit 把手的网格合进小臂了 —— chibi.js 里
    // hand 是**网格**不是组，合并后它被摘下来挂在一边（成了孤儿，transform 也不更新了）。
    // 所以在小臂下挂一个空组当锚点（不产生 draw call），位置就正好是手球该在的地方。
    av.handAnchors = [a0, a1].map(function (a) {
      var h = new T.Group();
      h.position.set(0, -.092, 0);
      a.fore.add(h);
      return h;
    });
    var g = av.root;
    g.scale.setScalar(2.0);                               // 新岛的房子 5m 高，人要 1.7m
    g.traverse(function (o) { if (o.isMesh) { o.frustumCulled = true; o.castShadow = false; } });
    // 影子：真的让每个零件去投影，阴影 pass 就要再画二十几个网格。
    // 只让「身体那一块」（合并后的躯干网格）投影 —— 阴影 pass 多 1 次 draw call，
    // 比单独做一个影子代理（主 pass 1 次 + 阴影 pass 1 次）省一半。
    // 第四项：躯干不再投阴影贴图（那块影子又黑又硬）。改成脚下一张软影子：
    // 主 pass 多 1 次 draw call，阴影 pass 少 1 次，总数不变。
    var pShadow = softShadow(SOFT_SHADOW.person.r / 2.0, SOFT_SHADOW.person.a, 1, .9);   // 父节点放大了 2 倍，这里除回去
    g.add(pShadow);
    g.userData.who = "me";        // M3：给点按检测用的标记（不改任何外观/动作）
    scene.add(g);
    return {
      av: av, g: g, shadow: pShadow, v: 0,
      x: 0, z: 0, face: 0,
      mode: "idle", path: [], wait: 1.5,
      cheerUntil: 0, cheerBack: null, expr: null,
      hairV: 0, hairX: 0, turnSway: 0, prevFace: 0, walkPhase: 0, lastDx: 0, lastDz: 1,
      // M5 第 3 步：姿势覆写 + 道具（地基，见下面的 setPoseOver / setProp）
      poseOver: null, propKind: null, propNode: null, propDef: null,
      meshesBefore: before, meshesAfter: countMeshes(av.root)
    };
  }

  /* ==================== 猫 ====================
     旧岛 island3d.js 的 billboard()：一张立牌 + 脚下一团软影 + 一层眼睛发光图。
     这里照抄，差别只有两点：
       · 贴图改成 sRGBEncoding（新岛的末端要做 sRGB 编码，贴图得先进线性空间）
       · 立牌底边要贴地：characters.js 的画里脚踩在第 250 行（画布 256 高），
         所以立牌整体要往下挪那 6 行，脚才真正踩在地面上（不然猫像浮着）。 */
  var TEX = {};
  function tex(img) {
    if (!img) return null;
    var k = img.__k || (img.__k = "c" + (Object.keys(TEX).length));
    var t = TEX[k];
    if (!t) {
      t = new T.CanvasTexture(img);
      t.encoding = T.sRGBEncoding;      // 画布上的字节是 sRGB
      t.needsUpdate = true;
      t.anisotropy = 4;
      TEX[k] = t;
    }
    return t;
  }
  var CAT_H = 0.9;            // 猫高：旧岛 0.52 / 小人 1.15，这里同比例 → 0.52 / 1.15 × 2.0 ≈ 0.9
  var CAT_ASP = 320 / 256;
  var CAT_FOOT_ROW = 250;     // characters.js 里画出来的脚踩在第 250 行（画布 256 高）
  var CAT_FLIP = .30;         // 换朝向的门槛：左右分量的余弦，小于它就不换（一路走一路翻最难看）
  var CAT_MIN_W = .5;         // 侧视图转到「正对镜头」时至少留一半宽（没有正面 / 背面贴图，只能收窄近似）
  var CAT_JUMP = 1.0;         // 一帧位移超过 1 米算瞬移（调试挪猫），不拿它判朝向
  /* 猫朝镜头走 / 背着镜头走：只有侧面图，横着平移不好看 → 改成连续的小跳。
     enter / exit：左右分量（0 = 正对 / 背对镜头，1 = 纯左右）小于 enter 进入小跳，大于 exit 回到侧面走路（带迟滞，不来回切）。
     等 assets/characters/ 里放了 cat_walkfront1~3.png / cat_walkback1~3.png，就自动改用这些图，不再小跳。 */
  var CAT_HOP = { hz: 3.4, h: .14, squash: .11, enter: .62, exit: .8, speedK: .85 };
  /* 猫平时蹲在小人旁边：离小人超过 far 米才跟上去（走到 near 米以内），
     idleMin ~ idleMax 秒才偶尔在小人附近（stroll 米内）换个位置。 */
  var CAT_FOLLOW = { far: 6, near: 2.8, stroll: 4, idleMin: 14, idleMax: 30 };
  // 要不要自动找 assets/characters/ 里的正面 / 背面图。没画的时候浏览器控制台会多一行灰色的「404 找不到 cat_walkfront1.png」
  // （不是脚本报错，所有「探一下文件在不在」的办法都会有这一行）。嫌吵就改成 false —— 改了之后放进图也不会自动用上。
  var CAT_DIR_PROBE = true;
  var CAT_BLOB_S = { x: 1, z: 1 };   // 猫脚下软影子的原始大小（小跳时按高度缩小）
  var CAT_DIR_NAMES = { front: ["walkfront1", "walkfront2", "walkfront3"], back: ["walkback1", "walkback2", "walkback3"] };
  function buildCat(scene, frames) {
    var g = new T.Group();
    g.userData.who = "cat";        // M3：给点按检测用的标记（不改任何外观/动作）
    scene.add(g);
    var card = new T.Group(); g.add(card);
    var planeG = new T.PlaneGeometry(1, 1); planeG.translate(0, .5, 0);
    // alphaTest .5：透明像素直接丢掉（不写深度、不挡后面的东西）；立牌不投影（默认不 castShadow），不会投出方块影子
    var m = new T.MeshBasicMaterial({ transparent: true, alphaTest: .5, side: T.DoubleSide });
    var plane = new T.Mesh(planeG, m);
    card.add(plane);
    // 眼睛发光层（旧岛叫 glowP）：琥珀色的眼睛夜里会亮
    var gm = new T.MeshBasicMaterial({ transparent: true, blending: T.AdditiveBlending, depthWrite: false, opacity: 0 });
    var glowP = new T.Mesh(planeG, gm);
    glowP.position.z = .012; glowP.visible = false; glowP.raycast = function () { };
    card.add(glowP);
    // 脚底下那团软影
    // 第四项：原来是 #1b2133 的硬边扁椭圆（黑），换成和小人同一种软影子（猫侧着走，左右长一点）
    var blob = softShadow(SOFT_SHADOW.cat.r, SOFT_SHADOW.cat.a, 1.25, .55);
    CAT_BLOB_S.x = blob.scale.x; CAT_BLOB_S.z = blob.scale.y;
    g.add(blob);
    var set = { g: g, card: card, plane: plane, m: m, glowP: glowP, gm: gm, blob: blob, frames: frames, cur: null };
    return {
      set: set, x: 0, z: 0, mode: "sit", path: [], wait: 1, timer: 0, state: "sit",
      face: 1, wScale: 1, px: 0, pz: 0, lastDx: 0, lastDz: 1, meshes: 4, v: 0,
      hopMode: false, hopT: 0, sq: 0, hopY: 0, dirFrame: false
    };
  }
  // 找 assets/characters/ 里有没有画好的正面 / 背面走路图（cat_walkfront1~3.png、cat_walkback1~3.png）。
  // 有就并进猫的帧表，猫朝镜头 / 背着镜头走时自动改用；没有（或浏览器不让读，比如双击打开）就保持小跳。
  // 只探一张「哨兵」（cat_walkfront1.png）：不在就什么都不读 —— 没画的时候控制台最多多一行 404（不是脚本报错）；
  // 在的话再读剩下的 5 张，前三张 + 后三张凑齐了才启用。
  function probeCatDirs(frames, done) {
    if (!CAT_DIR_PROBE) { done(); return; }
    var all = CAT_DIR_NAMES.front.concat(CAT_DIR_NAMES.back);
    function loadImg(src, cb) {
      var img = new Image();
      img.onload = function () {
        var ok = true;
        try { var c = document.createElement("canvas"); c.width = c.height = 1; var g = c.getContext("2d", { willReadFrequently: true }); g.drawImage(img, 0, 0, 1, 1); g.getImageData(0, 0, 1, 1); } catch (e) { ok = false; }
        cb(ok ? img : null);
      };
      img.onerror = function () { cb(null); };
      img.src = src;
    }
    loadImg("assets/characters/cat_" + all[0] + ".png", function (first) {
      if (!first) { done(); return; }
      var got = { }, left = all.length - 1;
      got[all[0]] = first;
      all.slice(1).forEach(function (nm) {
        loadImg("assets/characters/cat_" + nm + ".png", function (img) {
          if (img) got[nm] = img;
          if (--left === 0) {
            // 前三张、后三张各自凑齐才启用（没凑齐的那个方向继续小跳）
            ["front", "back"].forEach(function (d) {
              var ns = CAT_DIR_NAMES[d];
              if (ns.every(function (n) { return got[n]; })) ns.forEach(function (n) { frames[n] = { image: got[n], glow: null, custom: true }; });
            });
            done();
          }
        });
      });
    });
  }
  function catFrame(cat, name) {
    var s = cat.set, f = s.frames[name] || s.frames[Object.keys(s.frames)[0]];
    if (!f) return;
    if (s.cur !== f) {
      s.cur = f;
      s.m.map = tex(f.image);
      s.m.needsUpdate = true;
      // 旧岛这层是「夜里才亮」（opacity = .3 + lampOn*.7），新岛还没有昼夜，
      // 所以默认关着 —— 眼睛本身的琥珀色是画在图里的，不受影响。
      // 等做昼夜的时候把 glowP.visible 打开就行（贴图这里已经备好了）。
      s.glowP.visible = false;
      if (f.glow) { s.gm.map = tex(f.glow); s.gm.needsUpdate = true; s.gm.opacity = .55; }
    }
    // 走向和镜头左右相反时水平翻转（旧岛 faceTo 的做法）
    // wScale：身体横过来（朝镜头走）时把侧视图收窄，不然它看着像横着飘
    // 正面 / 背面图本来就朝着镜头，不翻转（cat.dirFrame）；侧面图按左右翻转。小跳落地时压扁一点（cat.sq 0~1）
    var sx = (cat.dirFrame ? 1 : cat.face) * cat.wScale * (1 + CAT_HOP.squash * .7 * cat.sq);
    s.plane.scale.set(CAT_H * CAT_ASP * sx, CAT_H * (1 - CAT_HOP.squash * cat.sq), 1);
    s.glowP.scale.copy(s.plane.scale);
    // 立牌底边比脚低那几行要补回来：脚才踩在地面上
    s.card.position.y = -CAT_H * (256 - CAT_FOOT_ROW) / 256;
  }

  /* ==================== 路网 ====================
     路：WorldContent.town.data.PATHS（主街 + 北岔路）。
     落脚点：WorldAnchors 里 type=house 的房子 —— 房子的 player 点在院子里面（栅栏围着），
     所以小人站到「离这栋房子最近的那一点路上」，不翻栅栏。
     走路只沿路网走，不自由乱走。 */
  function buildGraph() {
    var D = window.WorldContent && WorldContent.town && WorldContent.town.data;
    if (!D || !D.PATHS || !D.PATHS.length) return null;
    var nodes = [], segs = [];
    function addNode(x, z) {
      for (var i = 0; i < nodes.length; i++) {
        if (Math.hypot(nodes[i].x - x, nodes[i].z - z) < .3) return nodes[i];
      }
      var n = { x: x, z: z, links: [] };
      nodes.push(n);
      return n;
    }
    function link(a, b) {
      if (!a || !b || a === b) return;
      for (var i = 0; i < a.links.length; i++) if (a.links[i].n === b) return;
      var w = Math.hypot(a.x - b.x, a.z - b.z);
      a.links.push({ n: b, w: w });
      b.links.push({ n: a, w: w });
    }
    D.PATHS.forEach(function (P) {
      var len = Math.hypot(P.x2 - P.x1, P.z2 - P.z1);
      var n = Math.max(2, Math.round(len / 1.7));
      var list = [], prev = null;
      for (var i = 0; i <= n; i++) {
        var t = i / n;
        var nd = addNode(P.x1 + (P.x2 - P.x1) * t, P.z1 + (P.z2 - P.z1) * t);
        if (prev) link(prev, nd);
        prev = nd;
        list.push(nd);
      }
      segs.push({ nodes: list, w: P.w || 2.4 });
    });
    // 两条路挨得近的地方连起来（路口）；中间有房子就断开
    for (var a = 0; a < segs.length; a++) {
      for (var b = a + 1; b < segs.length; b++) {
        var lim = Math.min(5, (segs[a].w + segs[b].w) / 2 + 1.6);
        var best = null, bd = lim;
        segs[a].nodes.forEach(function (p) {
          segs[b].nodes.forEach(function (q) {
            var d = Math.hypot(p.x - q.x, p.z - q.z);
            if (d < bd && clearLine(p.x, p.z, q.x, q.z)) { bd = d; best = [p, q]; }
          });
        });
        if (best) link(best[0], best[1]);
      }
    }
    // 房子的落脚点 → 路上最近的一点
    var stops = [];
    var anchors = (window.WorldAnchors && WorldAnchors.byRegion("town")) || [];
    anchors.forEach(function (a) {
      if (a.type !== "house" || !a.player) return;
      var nd = nearestNode(nodes, a.player.x, a.player.z);
      if (nd && stops.indexOf(nd) < 0) stops.push(nd);
    });
    if (!stops.length) stops = nodes.slice();
    return { nodes: nodes, stops: stops };
  }
  function nearestNode(nodes, x, z) {
    var best = null, bd = Infinity;
    for (var i = 0; i < nodes.length; i++) {
      var d = Math.hypot(nodes[i].x - x, nodes[i].z - z);
      if (d < bd) { bd = d; best = nodes[i]; }
    }
    return best;
  }
  // 两点之间有没有东西挡着（用 WorldCollide 的登记表）
  function clearLine(ax, az, bx, bz) {
    if (!window.WorldCollide) return true;
    var d = Math.hypot(bx - ax, bz - az);
    var steps = Math.max(2, Math.ceil(d / .5));
    for (var i = 1; i < steps; i++) {
      var t = i / steps, x = ax + (bx - ax) * t, z = az + (bz - az) * t;
      var r = WorldCollide.resolve(x, z, 1.0, .26);
      if (Math.abs(r.x - x) > .03 || Math.abs(r.z - z) > .03) return false;
    }
    return true;
  }
  // Dijkstra：从小人现在这个点走到目标点
  function findPath(from, to) {
    if (!from || !to) return null;
    if (from === to) return [];
    var dist = {}, prev = {}, open = [from], done = {};
    dist[key(from)] = 0;
    while (open.length) {
      var bi = 0;
      for (var i = 1; i < open.length; i++) {
        if (dist[key(open[i])] < dist[key(open[bi])]) bi = i;
      }
      var cur = open.splice(bi, 1)[0];
      if (cur === to) break;
      done[key(cur)] = 1;
      for (var j = 0; j < cur.links.length; j++) {
        var nx = cur.links[j].n, k = key(nx);
        if (done[k]) continue;
        var nd = dist[key(cur)] + cur.links[j].w;
        if (dist[k] === undefined || nd < dist[k]) {
          dist[k] = nd; prev[k] = cur;
          if (open.indexOf(nx) < 0) open.push(nx);
        }
      }
    }
    if (dist[key(to)] === undefined) return null;
    var out = [], c = to;
    while (c && c !== from) { out.unshift(c); c = prev[key(c)]; }
    return out;
  }
  function key(n) { return n.x.toFixed(2) + "," + n.z.toFixed(2); }
  // 小人家门口（HOME 数据里定的出生点）
  function homeSpot() {
    try {
      if (window.WorldHome && WorldHome.spawn) return WorldHome.spawn();
    } catch (e) { }
    return null;
  }
  // 出生点：M3.5 起是「小人的家」的门口（js/world/home.js 的 HOME 数据）；
  // 拿不到 HOME 数据时才退回原来那个「开场镜头往前 8 米的路网点」
  function spawnSpot() {
    try {
      if (window.WorldHome && WorldHome.spawn) {
        var sp = WorldHome.spawn();
        if (sp) return { x: sp.x, z: sp.z };
      }
    } catch (e) { }
    var g = S.graph;
    if (!g || !g.nodes.length) return null;
    try {
      var c = window.IslandV3 && window.IslandV3.cam ? window.IslandV3.cam() : null;
      if (c && c.pos && c.tgt) {
        var dx = c.tgt[0] - c.pos[0], dz = c.tgt[2] - c.pos[2];
        var len = Math.hypot(dx, dz);
        if (len > .5) {
          var n = nearestNode(g.nodes, c.pos[0] + dx / len * 8, c.pos[2] + dz / len * 8);
          if (n) return n;
        }
      }
    } catch (e) { }
    return nearestNode(g.nodes, 0, 0);
  }

  /* ==================== 行为 ==================== */
  var SPEED = 1.05;      // 小人走路的速度（米/秒）
  var CAT_SPEED = 1.25;
  /* M3.5：点完地面走过去，走到那儿就站着不动。
     多少秒内没人点才恢复原来的闲逛 —— 想改就改这个数（秒）。 */
  var STAY_SECONDS = 90;
  function planNext(P) {
    var g = S.graph;
    if (!g || !g.stops.length) return;
    // 第三项：先走回路上的那一步也不能穿栅栏 / 房子 —— 挑一个能直接走过去的路网点
    var from = reachableNode(g.nodes, P.x, P.z);
    if (!from) { P.mode = "idle"; P.wait = rnd(3, 6); return; }
    var to = null, tries = 0;
    while (tries++ < 6) {
      var c = pick(g.stops);
      if (c !== from) { to = c; break; }
    }
    if (!to) to = pick(g.stops);
    var p = findPath(from, to);
    if (p && p.length && Math.hypot(from.x - P.x, from.z - P.z) > .14) p.unshift(from);
    if (p && p.length) { P.path = p; P.mode = "walk"; P.follow = false; }
    else { P.mode = "idle"; P.wait = rnd(2, 5); }
  }
  /* 第三项：走路的手感。所有数都在这里。
       accel / decel：起步加速、到站前减速（米/秒²）—— 不再「一下子全速、一下子急停」
       turnRate / maxTurn：转身跟上走向的快慢（每秒追上剩余角度的比例 / 每秒最多转几弧度）
       bob：走路时身体上下起伏的高度（米，按全速算，慢的时候按比例小一点） */
  var MOVE = { accel: 3.2, decel: 1.5, catAccel: 4.5, catDecel: 2.2, turnRate: 9, maxTurn: 7.5, bob: .035 };
  // 沿路线还剩多远（只看前面几段就够判断要不要减速了）
  function remainLen(P) {
    var s = 0, x = P.x, z = P.z, n = Math.min(P.path.length, 6);
    for (var i = 0; i < n; i++) { s += Math.hypot(P.path[i].x - x, P.path[i].z - z); x = P.path[i].x; z = P.path[i].z; }
    return s;
  }
  function moveAlong(P, dt, speed) {
    var tgt = P.path[0];
    if (!tgt) { P.mode = "idle"; P.wait = rnd(2.5, 7); P.v = 0; return false; }
    var dx = tgt.x - P.x, dz = tgt.z - P.z;
    var d = Math.hypot(dx, dz);
    // 中间的路点 0.14 米内就算到（转弯不用踩准）；最后一个点要走近一点，慢慢停下来
    if (d < (P.path.length > 1 ? .14 : .05)) { P.path.shift(); if (!P.path.length) P.v = 0; return true; }
    // 速度慢慢起来；离终点近了按「刹得住」的速度慢慢收（留一点最低速，保证走得到）
    var isCat = P === S.cat;
    var acc = isCat ? MOVE.catAccel : MOVE.accel, dec = isCat ? MOVE.catDecel : MOVE.decel;
    var vmax = Math.min(speed, Math.sqrt(2 * dec * Math.max(0, remainLen(P) - .03)) + .08);
    P.v = Math.min(vmax, (P.v || 0) + acc * dt);
    var step = Math.min(d, P.v * dt);
    P.x += dx / d * step; P.z += dz / d * step;
    P.lastDx = dx; P.lastDz = dz;
    // 兜底：万一蹭到房子 / 栅栏 / 树干 / 信箱，挤出来（表里有登记的）
    var ox = P.x - dx / d * step, oz = P.z - dz / d * step;   // 这一小步之前的位置
    if (S.indoor) {
      // 屋里：用自己的碰撞盒（家具）兜底 —— 室外的碰撞表是另一个场景的坐标，不能拿来用
      if (window.IndoorV3) {
        var ir = IndoorV3.resolve(P.x, P.z, .34);
        if (Math.abs(ir.x - P.x) > .01 || Math.abs(ir.z - P.z) > .01) { P.x = ir.x; P.z = ir.z; }
      }
    } else if (window.WorldCollide) {
      var r = WorldCollide.resolve(P.x, P.z, 1.0, .3);
      if (Math.abs(r.x - P.x) > .001 || Math.abs(r.z - P.z) > .001) { P.x = r.x; P.z = r.z; }
    }
    // 第三项：卡住检测。路网点有时正好贴着栅栏 / 树干的碰撞圈，人被挤回来、永远走不到那个点，
    // 就会原地踏步。连续 0.35 秒几乎没往前走 → 当作到了这个点，接着走下一段（不会穿过去）。
    if (Math.hypot(P.x - ox, P.z - oz) < step * .3) {
      P.stuckT = (P.stuckT || 0) + dt;
      if (P.stuckT > .35) { P.stuckT = 0; P.path.shift(); if (!P.path.length) P.v = 0; }
    } else P.stuckT = 0;
    return true;
  }
  // 第三项：转身不再「啪」地一下 —— 朝向按一定的速度追上走的方向
  function faceTo(P, dt) {
    if (P.lastDx || P.lastDz) {
      var want = Math.atan2(P.lastDx, P.lastDz);
      var d = want - P.face;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      if (!dt) P.face = want;
      else {
        var k = d * Math.min(1, MOVE.turnRate * dt), lim = MOVE.maxTurn * dt;
        P.face += clamp(k, -lim, lim);
      }
    }
    P.g.rotation.y = P.face;
  }
  // 离 (x, z) 最近、而且中间没东西挡着能直接走过去的路网点（找不到就退回最近的）
  function reachableNode(nodes, x, z) {
    var list = nodes.slice().sort(function (a, b) {
      return Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z);
    });
    for (var i = 0; i < Math.min(10, list.length); i++) if (clearLine(x, z, list[i].x, list[i].z)) return list[i];
    return null;
  }

  /* ==================== 点哪儿走哪儿（M3.5） ==================== */
  // 这个点能不能站人：不在房子里、不在农田里、不出小镇、不在碰撞体里
  function walkable(x, z) {
    // 房子：用和点按同一套判定盒（点按的盒子略大一圈，这里照用）
    var hs = (window.WorldContent && WorldContent.town && WorldContent.town.data &&
              WorldContent.town.data.HOUSES) || [];
    for (var i = 0; i < hs.length; i++) {
      var H = hs[i], cs = Math.cos(H.rot || 0), sn = Math.sin(H.rot || 0);
      var lx = (x - H.x) * cs + (z - H.z) * sn;
      var lz = -(x - H.x) * sn + (z - H.z) * cs;
      if (Math.abs(lx) < 3.4 && Math.abs(lz) < 3.0) return false;   // 房子 + 屋前那一圈
    }
    // 农田：不许进
    var fs = (window.WorldContent && WorldContent.town && WorldContent.town.data &&
              WorldContent.town.data.FARMS) || [];
    for (var j = 0; j < fs.length; j++) {
      var F = fs[j];
      if (Math.abs(x - F.x) < F.w / 2 + 1 && Math.abs(z - F.z) < F.d / 2 + 1) return false;
    }
    // 活动范围：小镇区 + 农田区（田边那一圈）+ 果园区
    var inTownBox = (Math.abs(x) <= 45.5 && Math.abs(z) <= 45.5);
    if (!inTownBox && !inFarmZone(x, z) && !inOrchZone(x, z)) return false;
    // 田上不能站
    if (window.FarmV3 && FarmV3.blocks && FarmV3.blocks(x, z)) return false;
    // 陆地上（海在西边，出了陆地边界不算）
    try {
      var ctx = window.WorldRegionsMgr && WorldRegionsMgr.currentCtx ? WorldRegionsMgr.currentCtx() : null;
      if (ctx && ctx.onIsland && !ctx.onIsland(x, z)) return false;
    } catch (e) { }
    // 栅栏 / 树 / 信箱这些登记过的碰撞体
    if (window.WorldCollide) {
      var r = WorldCollide.resolve(x, z, 1.0, .3);
      if (Math.abs(r.x - x) > .05 || Math.abs(r.z - z) > .05) return false;
    }
    return true;
  }
  // 点到不可走的位置 → 找离它最近的可走位置（同心圆往外找，步长 0.5m）
  function nearestWalkable(x, z) {
    if (walkable(x, z)) return { x: x, z: z };
    for (var r = .5; r <= 14; r += .5) {
      var n = Math.max(12, Math.round(r * 8));
      for (var i = 0; i < n; i++) {
        var a = i / n * Math.PI * 2;
        var tx = x + Math.cos(a) * r, tz = z + Math.sin(a) * r;
        if (walkable(tx, tz)) return { x: tx, z: tz };
      }
    }
    return null;
  }
  // 目标点跟路网接不上（中间隔着栅栏 / 房子）→ 从目标点往外找，
  // 找第一个「能直线连到路网」的可走点：最后一段路才走得通
  function approach(t, g) {
    var to = nearestNode(g.nodes, t.x, t.z);
    if (to && clearLine(to.x, to.z, t.x, t.z)) return { p: t, node: to };
    for (var r = .5; r <= 10; r += .5) {
      var n = Math.max(12, Math.round(r * 8));
      for (var i = 0; i < n; i++) {
        var a = i / n * Math.PI * 2;
        var tx = t.x + Math.cos(a) * r, tz = t.z + Math.sin(a) * r;
        if (!walkable(tx, tz)) continue;
        var nd = nearestNode(g.nodes, tx, tz);
        if (nd && clearLine(nd.x, nd.z, tx, tz)) return { p: { x: tx, z: tz }, node: nd };
      }
    }
    return null;
  }
  // 走过去：直线能走就直走，被挡了再绕（绕用现成的路网 + Dijkstra，没引寻路库）
  // 从小人现在的位置走到目标点：一段路网 + 一段直线（和 M3.5 一样，走不通就少走一段）
  function pathTo(t) {
    var P = S.person;
    var path = null;
    if (clearLine(P.x, P.z, t.x, t.z)) {
      path = [{ x: t.x, z: t.z }];
    } else {
      var g = S.graph;
      if (!g || !g.nodes.length) return null;
      var ap = approach(t, g);
      if (!ap) return null;
      var from = nearestNode(g.nodes, P.x, P.z);
      var p = findPath(from, ap.node);
      if (!p) return null;
      // 先走到路上最近的那个点，再沿路走，最后一段接到目标点
      path = [from].concat(p).concat([{ x: ap.p.x, z: ap.p.z }]);
    }
    if (!path || !path.length) return null;
    // 每一段都得走得通（不许穿房子 / 栅栏）；有一段不通就走到那儿为止
    var ok = [];
    var cx = P.x, cz = P.z;
    for (var i = 0; i < path.length; i++) {
      if (!clearLine(cx, cz, path[i].x, path[i].z)) break;
      ok.push(path[i]); cx = path[i].x; cz = path[i].z;
    }
    return ok.length ? ok : null;
  }
  /* M5 第 1b 步：屋里点地面走过去。
     屋里是另一个场景，室外的路网和碰撞表都用不上 → 走屋里自己那张小格子图（IndoorV3.walkPath）：
     绕开家具、绕开墙。目标点站不了人就在附近找个能站的地方。 */
  function walkToIndoor(x, z) {
    var P = S.person;
    if (!P) return false;
    var I = window.IndoorV3;
    if (!I || !I.walkPath || !I.nearestWalkable) return false;
    if (P.mode === "work" || P.mode === "workpose") return false;
    var t = I.nearestWalkable(x, z);
    if (!t) return false;
    // 起点：坐在椅子上时，她站的那格在碰撞盒里 → 从那儿算路算不出来
    // （walkTo 返回 false，人就不动）。所以先退到「椅子前面那块空地」再走。
    var from = { x: P.x, z: P.z };
    if (P.mode === "sit") {
      var spot = I.seatSpot ? I.seatSpot() : null;
      if (spot) from = spot;
      else { var near = I.nearestWalkable(P.x, P.z); if (near) from = near; }
    }
    var path = I.walkPath(from, t);
    if (!path || !path.length) {
      // 从起点算不出（被家具挡着）→ 退到最近的空地再试一次
      var alt = I.nearestWalkable(P.x, P.z);
      if (alt) path = I.walkPath(alt, t);
    }
    if (!path || !path.length) return false;
    P.path = path;
    P.mode = "walk";
    P.follow = true;                 // 到了就停住站着 —— 屋里不闲逛
    P.expr = null;
    return true;
  }
  function walkTo(x, z) {
    var P = S.person;
    if (!P || !S.visible) return false;
    if (S.indoor) return walkToIndoor(x, z);                      // M5 第 1b 步：屋里用自己的碰撞表和格子图
    if (P.mode === "work" || P.mode === "workpose") return false;   // 干活的时候不接新的点击
    var t = nearestWalkable(x, z);
    if (!t) return false;
    var path = pathTo(t);
    if (!path) return false;
    if (P.mode === "cheer") {
      P.pendingPath = path;      // 正在庆祝 → 庆祝完再走
      P.pendingTarget = t;
    } else {
      P.path = path;
      P.mode = "walk";
      P.follow = true;           // 到了就停住站着，别自己接着闲逛
    }
    P.expr = null;
    return true;
  }
  /* 走到位再继续（M5）：走到门口 → 站稳了 → 才切场景进屋。
     走不通（目标点站不了人 / 模式不对）就返回 false，调用方自己决定怎么办。 */
  function walkToDone(x, z, cb) {
    var P = S.person;
    if (!P) return false;
    P.onArrive = cb || null;
    if (!walkTo(x, z)) { P.onArrive = null; return false; }
    return true;
  }
  /* ==================== 干活（挖地 / 播种 / 收割） ====================
     走到指定位置 → 做一个动作 → 回调。动作做完恢复成「站着不动」。 */
  function workAt(x, z, kind, cb) {
    var P = S.person;
    if (!P || !S.visible) return false;
    var t = nearestWalkable(x, z);
    if (!t) return false;
    var path = pathTo(t);
    if (!path) return false;
    P.path = path;
    P.mode = "work";
    P.workPose = kind === "dig" ? "dig" : kind === "sow" ? "sow" : kind === "cut" ? "cut" : "stand";
    P.workMs = kind === "cut" ? 2200 : 2400;
    P.workCb = cb || null;
    P.workFace = { x: x, z: z };
    P.expr = null;
    return true;
  }
  // 临时摆个姿势（1.6 秒后自己回去）
  function poseNow(p) {
    var P = S.person;
    if (!P) return;
    P.pose = p || "stand";
    P.poseUntil = performance.now() + 1600;
  }
  // 临时换个表情（眨眨眼之类），ms 毫秒后自己恢复
  // —— chibi.js 自带的表情：normal / happy / surprised / sleepy / sad / blink
  /* 转头看向某个方向（世界坐标）—— 限时 ms 毫秒，之后自己转回去。
     转的是 **headPivot**（头的父组）：chibi 自己的 look 机制就是转它，
     但 chibi 没在返回值里导出 headPivot —— 从 av.head.parent 拿。
     注意：不能转 av.head —— 那个组已经被 mergeUnit 合并成网格了，转它不动。 */
  function lookAt(x, z, ms) {
    var P = S.person;
    if (!P) return false;
    // 她的朝向是 P.face（弧度，0 = +z）→ 目标方向与她的夹角
    var want = Math.atan2(x - P.x, z - P.z);
    var d = want - P.face;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    P.lookY = Math.max(-1.40, Math.min(1.40, d));   // 头最多转 ±80°（再大脖子不自然）
    P.lookYUntil = performance.now() + (ms || 2600);
    return true;
  }
  function faceNow(kind, ms) {
    var P = S.person;
    if (!P) return false;
    P.expr = kind || "happy";
    P.exprUntil = performance.now() + (ms || 1200);
    return true;
  }
  // 有人点了一下（不管点的是哪儿）→ 重新开始「站着不动」的计时
  function noteClick() {
    var now = performance.now();
    S.lastClickAt = now;
    var P = S.person;
    if (!P) return true;
    P.stayUntil = now + STAY_SECONDS * 1000;
    // 正在闲逛的话，点一下就站住（规则：没人点满 STAY_SECONDS 才恢复闲逛）
    if (P.mode === "idle") { P.mode = "stay"; P.wait = 0; P.path = []; }
    return true;
  }

  /* ==================== 区域可见性 ====================
     小镇区（town）、农田牧场区（farm）、果园（orch）都能出现小人：
     镜头进到哪个区，小人就在哪个区。跨区的时候人「跟过来」——
     进农田区就站到田边，进果园就站到园子门口，回小镇就回到进来前站的地方
     （没有就回家门口）。 */
  function activeRegion() {
    if (!window.WorldRegionsMgr) return null;
    var built = WorldRegionsMgr.builtIds();
    if (built.indexOf("town") < 0 && built.indexOf("farm") < 0 && built.indexOf("orch") < 0) return null;
    return WorldRegionsMgr.current();
  }
  function inActive(r) {
    return r === "town" || r === "farm" || r === "orch" || r === null;
  }
  // 农田区里小人只在田边那一圈活动（别让他跑到区的另一头去）
  function inFarmZone(x, z) {
    var F = window.FarmV3 && FarmV3.zone ? FarmV3.zone() : null;
    if (!F) return false;
    return x >= F.x0 && x <= F.x1 && z >= F.z0 && z <= F.z1;
  }
  // 果园区（格子 [0,-1]，区心 (0,-96)，半径 48）
  function inOrchZone(x, z) {
    return x >= -48 && x <= 48 && z >= -144 && z <= -48;
  }
  // 小人跨区时要站到哪儿：农田 = 田边，果园 = 园子门口。小镇是家，不挪。
  function regionSpot(r) {
    if (r === "farm") {
      return (window.FarmV3 && FarmV3.personSpot) ? FarmV3.personSpot() : null;
    }
    if (r === "orch") {
      // 北门口往园子里挪 18m（原来 -52.5 正好卡在区域边上：
      // 镜头退到人后面就会退到区域外面 → 钻进边界的树墙里，满屏树冠，什么都看不见）
      return { x: -13.0, z: -70.0 };
    }
    return null;
  }
  function applyVisibility(v, catV) {
    S.visible = v;
    if (S.person) S.person.g.visible = v;
    if (S.cat) S.cat.set.g.visible = !!catV;
  }
  // 跨区：小人跟着镜头走
  // 进到农田 / 果园 → 站到那个区的落脚点（进之前在哪儿，记住）；
  // 回到小镇 → 回到进之前站的地方（没有就回家门口）。
  function onRegionChange(from, to) {
    var P = S.person;
    if (!P) return;
    var t = performance.now();
    var sp = regionSpot(to);
    if (sp) {
      if (!S.saved) {
        S.saved = {
          x: P.x, z: P.z, mode: P.mode, path: (P.path || []).slice(), follow: P.follow,
          wait: P.wait, stayUntil: P.stayUntil, face: P.face
        };
      }
      P.x = sp.x; P.z = sp.z; P.path = []; P.mode = "stay"; P.wait = 0;
      P.stayUntil = t + STAY_SECONDS * 1000;
      P.face = 0; P.prevFace = undefined;
    } else if (from && regionSpot(from)) {
      var back = S.saved;
      S.saved = null;
      var h = back ? null : homeSpot();
      if (back) {
        P.x = back.x; P.z = back.z; P.path = back.path || [];
        P.mode = back.mode === "walk" ? "stay" : (back.mode || "stay");
        P.wait = back.wait || 0;
        P.stayUntil = back.stayUntil || (t + STAY_SECONDS * 1000);
        P.face = back.face || 0; P.prevFace = undefined;
      } else if (h) {
        P.x = h.x; P.z = h.z; P.path = []; P.mode = "stay"; P.wait = 0;
        P.stayUntil = t + STAY_SECONDS * 1000;
        P.face = 0; P.prevFace = undefined;
      }
    }
  }

  /* ==================== 屋里（M5：室内是另一个场景） ====================
     进屋 = 把小人从室外场景搬到室内场景（换 parent），出屋再搬回来。
     搬来搬去而不是建两个小人：chibi 的骨骼 / 表情 / 动作状态都在同一棵树上，
     进出屋不用重建，进出屋也保留刚才的表情。 */
  function enterIndoor(scene, x, z, face) {
    var P = S.person;
    if (!P || !scene) return false;
    if (P.g.parent) P.g.parent.remove(P.g);
    scene.add(P.g);
    // P.x / P.z 也要换：step() 每帧都会用它们摆位置，只改 P.g 会被下一帧覆盖掉
    P.x = x; P.z = z;
    P.g.position.set(x, 0, z);                 // 屋里地板是平的
    if (face != null) { P.face = face; P.prevFace = face; }
    P.g.rotation.y = P.face;
    P.path = []; P.pendingPath = null; P.onArrive = null;
    P.mode = "stay"; P.wait = 0;
    P.stayUntil = performance.now() + STAY_SECONDS * 1000;
    S.indoor = true;
    S.saved = null;
    // 猫留在室外（屋里只有人）
    if (S.cat) { S.catHidden = S.cat.set.g.visible; S.cat.set.g.visible = false; }
    return true;
  }
  function leaveIndoor(scene, x, z, face) {
    var P = S.person;
    if (!P || !scene) return false;
    if (P.g.parent) P.g.parent.remove(P.g);
    scene.add(P.g);
    P.x = x; P.z = z;
    P.g.position.set(x, groundY(x, z), z);    // 室外：脚下高度看地形
    if (face != null) { P.face = face; P.prevFace = face; }
    P.g.rotation.y = P.face;
    P.path = []; P.pendingPath = null; P.onArrive = null;
    P.mode = "stay"; P.wait = 0;
    P.stayUntil = performance.now() + STAY_SECONDS * 1000;
    S.indoor = false;
    if (S.cat) S.cat.set.g.visible = (S.catHidden === undefined ? true : S.catHidden);
    return true;
  }

  /* ==================== 坐下（M5 第 3 步 · 书桌专注区）====================
     模型是站姿建的：坐的时候要把整个人抬到座高（sitY），腿由 chibi.js 自己往前折。
     sitState 用 chibi 自带的状态：type 打字 / sit 坐着 / game 打游戏 / happy 开心。
     坐下后 walkTo 会被忽略（人已经在椅子上了）。 */
  function sit(x, z, face, state, y) {
    var P = S.person;
    if (!P) return false;
    P.mode = "sit";
    P.path = []; P.pendingPath = null; P.onArrive = null;
    P.x = x; P.z = z;
    P.sitY = y || 0;
    P.sitState = state || "type";
    // 注意：这里**不清** lookY —— 滑行时每帧都会调 sit()，清了转头就白转了
    if (face != null) { P.face = face; P.prevFace = face; }
    P.v = 0; P.lastDx = 0; P.lastDz = 0;   // 别转身：lastDx/lastDz 都是 0 时朝向不动
    P.expr = null;
    return true;
  }
  function stand() {
    var P = S.person;
    if (!P) return false;
    P.mode = "stay"; P.wait = 0;
    P.sitY = 0; P.sitState = null;
    P.lookY = 0; P.lookYUntil = 0;   // 站起来了就别再转头看镜头
    P.path = [];
    return true;
  }
  function isSitting() { return !!(S.person && S.person.mode === "sit"); }

  /* ==================== 姿势覆写（M5 第 3 步 · 地基）====================
     chibi.js 每帧开头 rest() 会把胳膊、腿、头全重置成默认姿势。
     想摆新姿势、又不动 chibi.js，唯一的办法就是**在 av.update() 之后把旋转改回来** ——
     第 5 步「转头看镜头」用的就是同一招（转 headPivot）。
     覆写表：
       { arm:   [[x,y,z],[x,y,z]],   // 左右上臂
         fore:  [[x,y,z],[x,y,z]],   // 左右小臂
         leg:   [[x,y,z],[x,y,z]],   // 左右腿
         rigRot:[x,y,z], rigPos:[x,y,z],
         headTilt: x,               // 低头（正数 = 往下看）
         headYaw:  y }              // 侧歪（左右胳膊的 z 旋转一般是镜像的）
     角度都是弧度。 */
  function setPoseOver(ov) {
    var P = S.person;
    if (!P) return false;
    P.poseOver = ov || null;
    return true;
  }
  function applyPoseOver(P) {
    var ov = P.poseOver, av = P.av;
    if (!ov || !av) return;
    if (ov.rigRot) av.rig.rotation.set(ov.rigRot[0], ov.rigRot[1], ov.rigRot[2]);
    if (ov.rigPos) av.rig.position.set(ov.rigPos[0], ov.rigPos[1], ov.rigPos[2]);
    if (ov.arm && av.arms) {
      for (var i = 0; i < 2 && i < av.arms.length; i++) {
        var a = ov.arm[i]; if (!a) continue;
        av.arms[i].arm.rotation.set(a[0], a[1], a[2]);
      }
    }
    if (ov.fore && av.arms) {
      for (var j = 0; j < 2 && j < av.arms.length; j++) {
        var f = ov.fore[j]; if (!f) continue;
        av.arms[j].fore.rotation.set(f[0], f[1], f[2]);
      }
    }
    if (ov.leg && av.legs) {
      for (var k = 0; k < 2 && k < av.legs.length; k++) {
        var l = ov.leg[k]; if (!l) continue;
        av.legs[k].rotation.set(l[0], l[1], l[2]);
      }
    }
    // 头的俯仰用 headPivot（脖子那个关节）。Y 不碰 —— 那是「转头看镜头」在写
    var hp = av.head && av.head.parent;
    if (hp) {
      if (ov.headTilt) hp.rotation.x = ov.headTilt;
      if (ov.headYaw) hp.rotation.z = ov.headYaw;
    }
    // chibi 的 sleep 姿势会**摘掉眼镜**（睡觉嘛）—— 躺着看书要戴着，改回来
    if (ov.glasses && av.glasses) av.glasses.visible = true;
    // chibi 的 sleep 姿势会**强制闭眼** —— 看书要睁着眼
    if (ov.face) setFace(ov.face);
  }

  /* ==================== 脸的表情（M5 第 3 步 · 床上看书）====================
     chibi 的 sleep 姿势会强制闭眼（`if (state === "sleep") e = "blink"`），
     躺着看书当然要睁着眼 —— 而 chibi 没把表情贴图导出，只能自己画。
     Chibi.drawFace(kind) 是公开的，画完做成贴图换到脸上的材质上。 */
  var FACE_TEX = {};
  function faceTex(kind) {
    if (!FACE_TEX[kind]) {
      var t = new T.CanvasTexture(window.Chibi.drawFace(kind));
      t.anisotropy = 8;
      FACE_TEX[kind] = t;
    }
    return FACE_TEX[kind];
  }
  function setFace(kind) {
    var P = S.person;
    if (!P || !P.av || !P.av.head) return false;
    var face = null;
    P.av.head.traverse(function (o) {
      if (!face && o.isMesh && o.material && o.material.transparent && o.material.map) face = o;
    });
    if (!face) return false;
    face.material.map = faceTex(kind);
    face.material.needsUpdate = true;
    return true;
  }

  /* ==================== 道具（M5 第 3 步 · 地基）====================
     手上的书、腿上的电脑 —— 都是**独立的 3D 小物件**，挂在人身上：
       · 几何自己拼（几个小方块）→ 颜色写进顶点 → 合成 1 个网格 + 1 份描边 = 2 个 draw call
       · 位置每帧跟着**两只手中间那个点**（手的世界位置换算回 rig 局部坐标）
         → 胳膊抬多高都不用重摆道具，换姿势也不用重新摆
       · 挂在 rig 上 → 她转身、躺下时道具跟着走
     每件道具自己的摆法：off = 在手中间那个点上的偏移，rot = 在 rig 里的朝向。 */
  var PROPS = {};
  function propDef(kind) {
    if (PROPS[kind]) return PROPS[kind];
    var parts;
    if (kind === "book") {
      // 摊开的书：封面 + 两页（微微立起来）+ 书脊
      parts = [
        { g: new T.BoxGeometry(.138, .007, .105), c: "#8a5a44", p: [0, 0, 0] },
        { g: new T.BoxGeometry(.073, .008, .096), c: "#f2ead9", p: [-.037, .008, .002], r: [0, 0, .13] },
        { g: new T.BoxGeometry(.073, .008, .096), c: "#f2ead9", p: [.037, .008, .002], r: [0, 0, -.13] },
        { g: new T.BoxGeometry(.014, .015, .105), c: "#74492f", p: [0, .004, 0] }
      ];
    } else return null;
    var geos = [];
    parts.forEach(function (p) {
      var g = p.g;
      if (!g.attributes.normal) g.computeVertexNormals();
      var m = new T.Matrix4();
      m.compose(
        new T.Vector3(p.p[0], p.p[1], p.p[2]),
        new T.Quaternion().setFromEuler(new T.Euler(p.r ? p.r[0] : 0, p.r ? p.r[1] : 0, p.r ? p.r[2] : 0)),
        new T.Vector3(1, 1, 1));
      g.applyMatrix4(m);
      var col = new T.Color(p.c);
      geos.push(prep(g, { r: col.r, g: col.g, b: col.b }, [.86, .84, .84]));
    });
    var merged = null;
    try { merged = T.BufferGeometryUtils.mergeBufferGeometries(geos, false); } catch (e) { merged = null; }
    geos.forEach(function (x) { x.dispose(); });
    if (!merged) return null;
    var main = new T.Mesh(merged, softVC());
    var og = merged.clone(); bakeOutline(og, .0035);
    var outline = new T.Mesh(og, outlineMat());
    main.castShadow = false; main.receiveShadow = false;
    outline.castShadow = false; outline.receiveShadow = false;
    // 摆法：书立起来一点（页面朝着她），别平摊成一张纸
    var def = { main: main, outline: outline, off: [0, .002, .022], rot: [-1.05, 0, 0] };
    PROPS[kind] = def;
    return def;
  }
  /* 挂 / 收道具：kind = null（收起来）| "book"（手上的书） */
  function setProp(kind) {
    var P = S.person;
    if (!P || !P.av) return false;
    kind = kind || null;
    if (P.propKind === kind && (!kind || (P.propNode && P.propNode.parent))) return true;
    if (P.propNode) { if (P.propNode.parent) P.propNode.parent.remove(P.propNode); P.propNode = null; }
    P.propKind = kind; P.propDef = null;
    if (!kind) return true;
    var def = propDef(kind);
    if (!def) return false;
    var g = new T.Group();
    g.add(def.main); g.add(def.outline);
    g.rotation.set(def.rot[0], def.rot[1], def.rot[2]);
    P.av.rig.add(g);
    P.propNode = g; P.propDef = def;
    return true;
  }
  /* 道具每帧跟着两只手中间那个点 */
  function syncProp(P) {
    if (!P.propNode || !P.propDef || !P.av || !P.av.arms) return;
    var an = P.av.handAnchors;
    if (!an || !an[0] || !an[1]) return;
    var h0 = an[0], h1 = an[1];
    var va = new T.Vector3(), vb = new T.Vector3();
    h0.getWorldPosition(va); h1.getWorldPosition(vb);
    P.av.rig.worldToLocal(va); P.av.rig.worldToLocal(vb);
    var off = P.propDef.off;
    P.propNode.position.set(
      (va.x + vb.x) / 2 + off[0],
      (va.y + vb.y) / 2 + off[1],
      (va.z + vb.z) / 2 + off[2]);
  }

  /* ==================== 每帧 ==================== */
  function step(now) {
    if (!S.person || !S.cat) return;
    // dtReal 是真实经过的时间；动画用的 dt 钳一下（chibi 的弹簧不能太猛），
    // 移动用 dtReal 分小步走 —— 这样 30fps / 60fps / 很低帧率下速度都一样，
    // 也不会一步跨过障碍物。
    var dtReal = Math.min(.5, Math.max(.001, (now - S.lastT) / 1000));
    var dt = Math.min(.08, dtReal);
    S.lastT = now;
    // 镜头进了哪个区，小人就在哪个区（跨区的时候人跟过来）
    // M5：在屋里不跑区域这一套 —— 屋里是另一个场景，小人不在室外场景里
    var reg = S.indoor ? S.region : activeRegion();
    if (!S.indoor && reg !== S.region) {
      var from = S.region;
      S.region = reg;
      onRegionChange(from, reg);
    }
    var vis = S.indoor ? true : inActive(reg);
    if (vis !== S.visible) {
      applyVisibility(vis, reg === "town" || reg === null);
      if (vis && reg !== "farm") {
        // 回到小镇区：位置和路线重新对一次（防止传送回来时站在半路上卡住）
        // —— 除非人就站在自己家门口（M3.5：出生点），那就不动
        var g = S.graph;
        var home = homeSpot();
        var atHome = home && Math.abs(S.person.x - home.x) < .8 && Math.abs(S.person.z - home.z) < .8;
        if (g && !atHome) {
          var nd = nearestNode(g.nodes, S.person.x, S.person.z);
          if (nd) { S.person.x = nd.x; S.person.z = nd.z; S.person.path = []; S.person.mode = "idle"; S.person.wait = rnd(.5, 2.5); }
        } else if (atHome) {
          S.person.path = []; S.person.mode = "stay"; S.person.wait = 0;
          if (!S.person.stayUntil) S.person.stayUntil = now + STAY_SECONDS * 1000;
        }
      }
    }
    if (!vis) return;
    var P = S.person, C = S.cat;
    // 猫是贴图立牌：不让它进 SSAO 的深度预渲染（否则透明部分也会压暗周围，见 island-v3.js 的 aoSkip）。
    // 猫建好的时候 IslandV3 可能还没就绪，所以放在第一帧登记（登记过就不再做）。
    if (!S.aoDone && window.IslandV3 && IslandV3.aoSkip) { IslandV3.aoSkip(C.set.card); S.aoDone = true; }

    /* --- 小人 --- */
    if (S.indoor && P.mode !== "walk" && P.mode !== "sit") {
      // M5 第 1b 步：屋里不闲逛（室外的路网在另一个场景里，在屋里走会走到不存在的地方去），
      // 但**可以按指令走过去** —— 正在走的时候别动它的路线
      P.mode = "stay"; P.wait = 0; P.path = []; P.pendingPath = null;
      P.stayUntil = now + STAY_SECONDS * 1000;
    } else if (P.mode === "cheer") {
      if (now > P.cheerUntil) {
        var bk = P.cheerBack; P.cheerBack = null;
        if (P.pendingPath && P.pendingPath.length) {
          P.path = P.pendingPath; P.pendingPath = null;
          P.mode = "walk"; P.follow = true;
        } else if (bk && bk.mode === "stay") {
          // 挥完手继续站着不动，并重新开始 90 秒计时（规则：没人点满 90 秒才闲逛）
          P.mode = "stay"; P.wait = 0; P.path = [];
          P.stayUntil = now + STAY_SECONDS * 1000;
        } else if (bk && bk.mode === "walk" && bk.path && bk.path.length) {
          // 被庆祝打断的走路接着走
          P.path = bk.path; P.mode = "walk"; P.follow = bk.follow;
        } else {
          P.mode = "idle"; P.wait = rnd(.6, 2);
        }
      }
    } else if (P.mode === "sit") {
      // 坐着不动（M5 第 3 步 · 书桌专注区）：别落到最后那个「闲逛」分支去 ——
      // 屋里的坐标在室外的路网里不存在，闲逛会把人带到不存在的地方
    } else if (P.mode === "walk") {
      var left = dtReal;
      while (left > .0001 && P.mode === "walk") {
        var st = Math.min(.05, left); left -= st;
        moveAlong(P, st, SPEED);
        if (!P.path.length) {
          if (P.follow) {
            // M3.5：点完走到位 → 站着不动（不自己接着闲逛）
            // 计时从「走到位」这一刻重新开始 —— 不能沿用点击那一刻的时间：
            // 走太久（路上远 / 机器慢）的话，到站时计时早就过期了，
            // 小人会「刚站定就立刻恢复闲逛」，等于没停住。
            P.mode = "stay";
            P.wait = 0;
            P.stayUntil = now + STAY_SECONDS * 1000;
            // M5：走到位了（回调一次就够，别留着）
            var ar = P.onArrive; P.onArrive = null;
            if (ar) ar();
          } else { P.mode = "idle"; P.wait = rnd(2.5, 7.5); }
        }
      }
    } else if (P.mode === "work") {
      // 干活：走到位 → 做动作（挖地 / 播种 / 收割）→ 回调
      var wleft = dtReal;
      while (wleft > .0001 && P.mode === "work") {
        var wst = Math.min(.05, wleft); wleft -= wst;
        moveAlong(P, wst, SPEED);
        if (!P.path.length) {
          P.mode = "workpose";
          P.workUntil = now + (P.workMs || 2400);
          if (P.workFace) { P.lastDx = P.workFace.x - P.x; P.lastDz = P.workFace.z - P.z; }
          break;
        }
      }
    } else if (P.mode === "workpose") {
      if (now > P.workUntil) {
        var wcb = P.workCb; P.workCb = null; P.workFace = null;
        P.mode = "stay"; P.wait = 0;
        P.stayUntil = now + STAY_SECONDS * 1000;
        if (wcb) wcb();
      }
    } else if (P.mode === "stay") {
      // M3.5：站着不动；过了 STAY_SECONDS 没人点才恢复原来的闲逛
      if (P.stayUntil && now > P.stayUntil) { P.mode = "idle"; P.wait = rnd(.5, 2); }
    } else {
      P.wait -= dtReal;
      if (P.wait <= 0) planNext(P);
    }
    // M5：屋里地板是平的（落地高度 0），室外的地面高度用地形函数
    var walking = P.mode === "walk" || P.mode === "work";
    if (!walking) P.v = 0;
    // 第三项：步子的快慢跟着真实速度走（起步、到站慢下来时脚不打滑），身体轻轻上下起伏
    var vr = walking ? clamp(P.v / SPEED, 0, 1) : 0;
    var dtw = walking ? dt * Math.max(.35, vr) : dt;
    if (walking) P.walkPhase += dtw * 9; else P.walkPhase = 0;   // 和 chibi 的步子同一个节拍（它停下就归零）
    var bob = walking ? Math.abs(Math.cos(P.walkPhase)) * MOVE.bob * (.4 + .6 * vr) : 0;
    P.g.position.set(P.x, (S.indoor ? 0 : groundY(P.x, P.z)) + bob + (P.sitY || 0), P.z);
    if (P.shadow) P.shadow.position.y = (.03 - bob) / 2.0;      // 影子留在地上（父节点放大了 2 倍）
    faceTo(P, dt);
    // "sit"：M5 第 3 步 · 书桌专注区 —— 坐着的姿势由 chibi.js 自带（type = 坐在书桌前打字）
    var pstate = P.mode === "cheer" ? "wave" : (P.mode === "workpose" ? (P.workPose || "stand")
      : (P.mode === "sit" ? (P.sitState || "type") : (walking ? "walk" : "stand")));
    if (P.poseUntil && now < P.poseUntil && P.mode !== "workpose") pstate = P.pose || pstate;
    // 临时表情到期 → 恢复正常（M5 第 3 步：点她眨眨眼）
    if (P.exprUntil && now > P.exprUntil) { P.expr = null; P.exprUntil = 0; }
    // 转头看镜头：到期自己转回去
    if (P.lookYUntil && now > P.lookYUntil) { P.lookY = 0; P.lookYUntil = 0; }
    P.lookYS = (P.lookYS || 0) + ((P.lookY || 0) - (P.lookYS || 0)) * Math.min(1, dt * 3);
    // 下雨撑伞（和旧岛一样：站着 / 走路时举着伞；在屋里、坐着、做事时不撑）。
    // 伞平时摘在外面（省 draw call），下雨才挂回小人身上，雨停了再摘掉。
    var raining = !S.indoor && window.IslandV3 && IslandV3.weather && IslandV3.weather() === "rain";
    var um = P.av.umbrellaNode;
    if (um) {
      if (raining && !um.parent) P.av.rig.add(um);
      else if (!raining && um.parent) { um.visible = false; um.parent.remove(um); }
    }
    P.av.update({ state: pstate, expr: P.expr, rain: !!raining, now: now, dt: pstate === "walk" ? dtw : dt });
    // 头发已经并进头的网格（省 draw call）：摆动改成整个头轻轻晃一下
    var drive = walking ? (.05 + Math.cos(P.walkPhase * 2) * .025) : 0;
    var dFace = P.face - (P.prevFace === undefined ? P.face : P.prevFace);
    while (dFace > Math.PI) dFace -= Math.PI * 2;
    while (dFace < -Math.PI) dFace += Math.PI * 2;
    P.prevFace = P.face;
    var turn = clamp(-dFace * 1.6, -.22, .22);
    P.hairV += ((drive - P.hairX) * 60 - P.hairV * 9) * dt;
    P.hairX += P.hairV * dt;
    P.turnSway += (turn - P.turnSway) * Math.min(1, dt * 6);
    if (P.av.head) { P.av.head.rotation.x = P.hairX; P.av.head.rotation.z = P.turnSway; }
    // **转头看镜头**（M5 第 5 步）：转 headPivot（头的父组），不是 av.head
    // —— av.head 已经被 mergeUnit 合并成网格，转它不带动静。
    // 必须在 av.update() 之后写：chibi 的 rest() 每帧把 headPivot.rotation 清零。
    var hp = P.av.head && P.av.head.parent;
    if (hp) hp.rotation.y = P.lookYS || 0;
    // M5 第 3 步：姿势覆写 + 道具（chibi 每帧 rest() 重置了胳膊腿，我们在 update 之后改回来）
    applyPoseOver(P);
    syncProp(P);

    /* --- 猫 --- */
    // 记下这帧走之前的落脚点：朝向要看「这一帧真的往哪儿走了」，
    // 不能拿「下一个路点在哪儿」当方向 —— 那个向量好几米长，
    // 左右分量会被算得虚高，猫走两步就翻一次
    C.px = C.x; C.pz = C.z;
    if (C.mode === "walk") {
      var cleft = dtReal;
      while (cleft > .0001 && C.mode === "walk") {
        var cst = Math.min(.05, cleft); cleft -= cst;
        moveAlong(C, cst, CAT_SPEED);
        if (!C.path.length) { C.mode = "sit"; C.wait = rnd(CAT_FOLLOW.idleMin, CAT_FOLLOW.idleMax); }
      }
    } else if (S.indoor) {
      // M5 第 1b 步：屋里只有人 —— 猫留在室外原地。
      // 屋里和屋外是两套坐标，不能拿屋里的坐标去追：否则猫会一路跑到镇上去，
      // 等你出屋的时候猫已经不在家门口了。
      C.wait = Math.max(C.wait, 2);
    } else {
      C.wait -= dtReal;
      // 猫平时蹲在小人旁边；小人走远了（超过 CAT_FOLLOW.far）才跟上去，
      // 所以最多等 1.2 秒就会动身，不用等完整个发呆时间
      var dP = Math.hypot(C.x - P.x, C.z - P.z);
      if (dP > CAT_FOLLOW.far && C.wait > 1.2) C.wait = 1.2;
      if (C.wait <= 0) {
        var g2 = S.graph;
        if (g2 && g2.nodes.length) {
          // 目的地：离小人 near 米以内、能直接走到的路点（跟上去）；不远的话只是偶尔在小人附近（stroll 米内）换个位置
          var lim = dP > CAT_FOLLOW.far ? CAT_FOLLOW.near : CAT_FOLLOW.stroll;
          var near = null, bd = Infinity;
          for (var ni = 0; ni < g2.nodes.length; ni++) {
            var cn = g2.nodes[ni], dpn = Math.hypot(cn.x - P.x, cn.z - P.z);
            if (dpn > lim || dpn < 1.2) continue;                 // 别贴到小人脚上
            var dcn = Math.hypot(cn.x - C.x, cn.z - C.z);
            if (dP <= CAT_FOLLOW.far && dcn < 1.5) continue;       // 换位置就换远一点的，别原地挪两步
            var score = dcn + Math.random() * (dP > CAT_FOLLOW.far ? 0 : 3);
            if (score < bd) { bd = score; near = cn; }
          }
          if (!near && dP > CAT_FOLLOW.far) near = nearestNode(g2.nodes, P.x, P.z);
          if (near) {
            // 第三项：猫走回路上的第一步也不能穿栅栏 / 房子 / 树
            var from = reachableNode(g2.nodes, C.x, C.z);
            var cp = from ? findPath(from, near) : null;
            if (cp && from && Math.hypot(from.x - C.x, from.z - C.z) > .14) cp.unshift(from);
            if (cp && cp.length) { C.path = cp; C.mode = "walk"; }
            else { C.wait = rnd(CAT_FOLLOW.idleMin, CAT_FOLLOW.idleMax); }
          } else C.wait = rnd(CAT_FOLLOW.idleMin, CAT_FOLLOW.idleMax);
        } else C.wait = rnd(CAT_FOLLOW.idleMin, CAT_FOLLOW.idleMax);
      }
    }
    C.set.g.position.set(C.x, groundY(C.x, C.z), C.z);
    // 猫是立牌：始终面向镜头
    if (S.cam) C.set.card.rotation.y = Math.atan2(S.cam.position.x - C.x, S.cam.position.z - C.z);
    /* 朝向按「在屏幕上往哪儿走」来定：
       把这一帧真正走过的位移投影到镜头的左右 / 前后两个轴上 ——
         hr = 左右分量（正 = 往屏幕右边走）
         hd = 前后分量（正 = 朝镜头走过来）
       贴图只有侧面图（characters.js 那 6 张全是侧视），左右只能靠水平翻转表示：
         · 左右分量够大 → 朝这一边（带迟滞：换方向要更肯定，走两步翻一下最难看）
         · 前后为主（朝镜头走 / 背镜头走）→ 左右分量几乎是 0，这时保持上一次的朝向，
           同时把侧视图收窄（见下面 wScale），别让它横着飘过去。 */
    var hr = 0, hd = 0, moved = 0;
    var mdx = C.x - C.px, mdz = C.z - C.pz;
    var mlen = Math.hypot(mdx, mdz);
    if (mlen > 1e-4 && mlen < CAT_JUMP) {
      moved = 1;
      var vx = mdx / mlen, vz = mdz / mlen;
      var th = camTheta();
      hr = vx * Math.cos(th) - vz * Math.sin(th);      // 屏幕左右
      hd = vx * Math.sin(th) + vz * Math.cos(th);      // 屏幕前后（正 = 朝镜头）
      C.hd = hd; C.hr = hr;
    }
    if (moved) {
      if (C.face > 0 && hr < -CAT_FLIP) C.face = -1;
      else if (C.face < 0 && hr > CAT_FLIP) C.face = 1;
    }
    // 有没有画好的正面 / 背面走路图（assets/characters/ 里的 cat_walkfront1~3 / cat_walkback1~3）
    var hasFront = !!C.set.frames.walkfront1 && !!C.set.frames.walkfront2 && !!C.set.frames.walkfront3;
    var hasBack = !!C.set.frames.walkback1 && !!C.set.frames.walkback2 && !!C.set.frames.walkback3;
    // 朝镜头 / 背着镜头走（和镜头视线夹角小于约 45°，|hr| < enter）：
    //   有正面 / 背面图 → 用图；没有 → 连续小跳（侧面图横着平移不好看）。带迟滞，不来回切。
    if (C.mode !== "walk") C.hopMode = false;
    else if (moved) {
      var ah = Math.abs(hr);
      if (C.hopMode) { if (ah > CAT_HOP.exit) C.hopMode = false; }
      else if (ah < CAT_HOP.enter) C.hopMode = true;
    }
    var towards = C.hd > 0;                       // 朝镜头走过来
    var useDir = C.hopMode && (towards ? hasFront : hasBack);
    C.dirFrame = useDir;
    var hopping = C.hopMode && !useDir;
    // 小跳：每跳一次 p 从 0 走到 1；p 越接近 0 / 1 越贴地，落地那一瞬间压扁
    if (hopping) C.hopT += dt * CAT_HOP.hz; else C.hopT = 0;
    var hp = C.hopT % 1;
    var hy = hopping ? Math.sin(hp * Math.PI) * CAT_HOP.h : 0;
    var sqT = hopping ? Math.max(0, 1 - Math.min(hp, 1 - hp) / .16) : 0;     // 起跳 / 落地前后 16% 的时间在压扁
    C.sq += (sqT - C.sq) * Math.min(1, dt * 22);
    C.hopY = hy;
    // 侧面图转到「正对镜头」的方向时才收窄（没有正面 / 背面图、又不在小跳时的老做法，现在基本用不上）
    var wantW = (moved && !hopping && !useDir && !C.hopMode) ? Math.max(CAT_MIN_W, Math.abs(hr)) : 1;
    C.wScale += (wantW - C.wScale) * Math.min(1, dt * 5);
    // 状态：走的时候三张走姿轮播，停下来就蹲着
    if (C.mode === "walk") {
      // 第三项：走姿换帧的快慢跟着速度（起步、停下时步子也慢下来，不像在滑）
      C.timer += dt * Math.max(.35, clamp(C.v / CAT_SPEED, 0, 1));
      var fr;
      if (useDir) fr = (towards ? "walkfront" : "walkback") + (1 + (Math.floor(C.timer * 7) % 3));
      else if (hopping) fr = hy > .02 ? "walk2" : "walk1";     // 在空中伸开，落地收一点
      else fr = "walk" + (1 + (Math.floor(C.timer * 7) % 3));
      catFrame(C, fr);
      C.state = hopping ? "hop" : "walk";
    } else {
      C.timer = 0; C.v = 0; C.sq = 0; C.dirFrame = false;
      C.state = "sit";
      catFrame(C, "sit");
    }
    // 小跳时整只猫抬起来；影子留在地上，随高度变小一点
    C.set.g.position.y = groundY(C.x, C.z) + hy;
    if (C.set.blob) { C.set.blob.position.y = .03 - hy; var bs = 1 - hy * 2.2; C.set.blob.scale.set(CAT_BLOB_S.x * bs, CAT_BLOB_S.z * bs, 1); }
  }
  // 镜头的方位角（用来判断「往屏幕左边走」还是「往右边走」）
  function camTheta() {
    try {
      var A = window.IslandV3;
      if (A && A.cam) { var c = A.cam(); if (c && typeof c.theta === "number") return c.theta; }
    } catch (e) { }
    return 0;
  }

  /* ==================== 对外接口 ==================== */
  function headPoint() {
    if (!S.person || !S.visible || !S.person.g.visible) return null;
    if (!window.__bench || !window.__bench.cam) return null;
    var cam = window.__bench.cam;
    cam.updateMatrixWorld();
    var v = new T.Vector3(S.person.x, 1.62, S.person.z);
    v.project(cam);
    if (v.z > 1 || v.x < -1 || v.x > 1 || v.y < -1 || v.y > 1) return null;
    var cv = document.getElementById("island3d");
    if (!cv) return null;
    var r = cv.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    return { x: r.left + (v.x + 1) / 2 * r.width, y: r.top + (1 - v.y) / 2 * r.height };
  }
  function celebrate() {
    var P = S.person;
    if (!P || !S.visible) return false;
    // 正在干活（挖地 / 播种 / 收割）时不打断：动作的回调不能丢
    if (P.mode === "work" || P.mode === "workpose") return false;
    /* 记住庆祝前在干什么，庆祝完回到原来的状态 ——
       M3.5 的规则是「90 秒没人点才恢复闲逛」。
       原来挥完手直接 mode = "idle" → 小人自己跑掉了，把这条规则破了
       （M2.5 的开场挥手也走这条路，所以一起修）。 */
    P.cheerBack = { mode: P.mode, path: P.path, follow: P.follow, wait: P.wait };
    P.mode = "cheer";
    P.cheerUntil = performance.now() + 1900;
    P.path = [];
    P.expr = null;
    return true;
  }
  function state() {
    var P = S.person, C = S.cat;
    return {
      me: P ? (P.mode === "walk" ? "walk" : (P.mode === "cheer" ? "happy" : "stand")) : "none",
      rawMode: P ? P.mode : "none",        // M3.5：区分「闲逛 idle」和「点完站着 stay」
      meFace: P ? P.face : 0,
      cat: C ? C.mode : "none",
      catFace: C ? C.face : 0,                     // 猫朝左(-1)还是朝右(+1)
      catW: C ? Math.round(C.wScale * 100) / 100 : 1,   // 侧面图横向收窄（朝镜头走时变小）
      catDepth: C ? Math.round((C.hd || 0) * 100) / 100 : 0,   // 前后分量（正 = 朝镜头走）
      catHR: C ? Math.round((C.hr || 0) * 100) / 100 : 0,      // 左右分量（正 = 往屏幕右边走）
      visible: S.visible,
      x: P ? P.x : 0, z: P ? P.z : 0
    };
  }
  function stats() {
    var r = { personMeshes: 0, personRaw: 0, personCasters: 0, catMeshes: 0, nodes: 0, stops: 0, visible: S.visible };
    if (S.person) {
      r.personMeshes = countVisible(S.person.g);      // 会进 draw call 的网格
      r.personRaw = S.person.meshesBefore;             // 合之前的零件数
      var casters = 0;
      S.person.g.traverse(function (o) { if (o.isMesh && o.castShadow && o.visible) casters++; });
      r.personCasters = casters;                       // 阴影 pass 还要再画一遍这些
    }
    if (S.cat) r.catMeshes = countVisible(S.cat.set.g);
    if (S.graph) { r.nodes = S.graph.nodes.length; r.stops = S.graph.stops.length; }
    return r;
  }

  /* ==================== 启动 ==================== */
  function start() {
    if (S.inited) return;
    S.inited = true;
    // 等新岛把场景建好（island-v3.js 的 start() 里会挂 __bench）
    var tries = 0;
    (function wait() {
      var bench = window.__bench;
      if (bench && bench.scene && window.Chibi && window.Characters) {
        S.scene = bench.scene;
        S.cam = bench.cam;
        S.graph = buildGraph();
        S.person = buildPerson(S.scene);
        // 出生点：小人家门口（HOME.door）—— 开场机位就对着家门口，一眼看得见他
        if (S.graph && S.graph.nodes.length) {
          var mid = spawnSpot();
          if (mid) { S.person.x = mid.x; S.person.z = mid.z; }
        }
        // 刚出生先站着不动，等有人点（90 秒没人点才恢复原来的闲逛）
        S.person.mode = "stay"; S.person.wait = 0; S.person.path = [];
        S.person.stayUntil = performance.now() + STAY_SECONDS * 1000;
        // 猫：characters.js 画出 6 张图，加载完再建
        window.Characters.load(function (frames) {
          var catFrames = frames && frames.cat ? frames.cat : {};
          probeCatDirs(catFrames, function () {
          S.cat = buildCat(S.scene, catFrames);
          var g = S.graph;
          if (g && g.nodes.length) {
            // 猫要站在路上（路面正中不长草），不然草会把腿埋掉
            var n = null, best = Infinity;
            g.nodes.forEach(function (nd) {
              var d = Math.hypot(nd.x - S.person.x, nd.z - S.person.z);
              if (d > 1.5 && d < best) { best = d; n = nd; }
            });
            n = n || g.nodes[(g.nodes.length / 2) | 0];
            S.cat.x = n.x; S.cat.z = n.z;
            S.cat.px = n.x; S.cat.pz = n.z;   // 落脚点先对齐，别把出生那一帧当成一次瞬移
          }
          S.lastT = performance.now();
          (function loop() {
            requestAnimationFrame(loop);
            step(performance.now());
          })();
          });   // probeCatDirs
        });
        return;
      }
      if (tries++ < 300) requestAnimationFrame(wait);
    })();
  }

  // 调试用：按固定帧率「快进」n 帧，每帧记下小人 / 猫的位置、速度、朝向、高度
  // （浏览器在后台时动画只跑每秒一帧，量走路手感用这个，不看真实帧率）
  function debugSim(frames, fps) {
    var P = S.person, C = S.cat, out = [], dtm = 1000 / (fps || 60);
    if (!P || !C) return out;
    for (var i = 0; i < frames; i++) {
      step(S.lastT + dtm);
      out.push({ i: i, mode: P.mode, x: +P.x.toFixed(3), z: +P.z.toFixed(3), v: +(P.v || 0).toFixed(3),
        face: +(P.face * 180 / Math.PI).toFixed(1), y: +P.g.position.y.toFixed(3),
        next: P.path[0] ? [+P.path[0].x.toFixed(2), +P.path[0].z.toFixed(2), P.path.length] : null,
        cat: C.mode, cx: +C.x.toFixed(3), cz: +C.z.toFixed(3), cv: +(C.v || 0).toFixed(3), cf: C.face, cw: +C.wScale.toFixed(2),
        frame: C.set.cur ? (Object.keys(C.set.frames).filter(function (k) { return C.set.frames[k] === C.set.cur; })[0]) : "" });
    }
    S.lastT = performance.now();
    return out;
  }
  // 调试用：让猫从 (x, z) 直线走到 (tx, tz)（看小跳 / 侧面走路用）
  function debugCatGo(x, z, tx, tz) {
    var C = S.cat; if (!C) return null;
    C.x = x; C.z = z; C.px = x; C.pz = z; C.v = 0; C.hopMode = false;
    C.path = [{ x: tx, z: tz }]; C.mode = "walk"; C.wait = 60;
    return true;
  }
  // 调试用：临时藏起小人 / 猫（量 draw call 时用）
  function debugHide(who) {
    if (S.person) S.person.g.visible = (who !== "person" && who !== "both");
    if (S.cat) S.cat.set.g.visible = (who !== "cat" && who !== "both");
    return true;
  }
  // 调试用：把庆祝动作拉长（截图用）—— 沙箱里一帧就要好几秒，
  // 1.9 秒的挥手在截图拍到之前就结束了
  function debugCheer(ms) {
    var P = S.person;
    if (!P) return false;
    P.mode = "cheer";
    P.cheerUntil = performance.now() + (ms || 1900);
    P.path = [];
    return true;
  }
  // 调试用：把小人 / 猫放到指定位置（拍照、排查用）
  function debugPlace(x, z, face) {
    var P = S.person;
    if (!P) return null;
    P.x = x; P.z = z;
    if (face != null) {
      P.face = face; P.prevFace = face;
      P.lastDx = Math.sin(face); P.lastDz = Math.cos(face);   // 别让 faceTo 把朝向改回去
    }
    P.path = []; P.mode = "idle"; P.wait = 60;
    P.g.position.set(x, groundY(x, z), z);
    P.g.rotation.y = P.face;
    return { x: x, z: z, face: P.face };
  }
  function debugCat(x, z) {
    var C = S.cat;
    if (!C) return null;
    C.x = x; C.z = z; C.path = []; C.mode = "sit"; C.wait = 6;
    C.set.g.position.set(x, groundY(x, z), z);
    return { x: x, z: z };
  }
  // M3 的点按检测要拿到角色的根节点和位置：只读，不改任何行为
  function personRoot() { return S.person ? S.person.g : null; }
  function catRoot() { return S.cat ? S.cat.set.g : null; }
  function personPos() { return S.person ? { x: S.person.x, z: S.person.z } : null; }
  function catPos() {
    if (!S.cat) return null;
    var g = S.cat.set.g;
    return { x: g.position.x, y: g.position.y, z: g.position.z };
  }

  window.CharsV3 = {
    start: start,
    personRoot: personRoot,
    // M3.5：点地面走过去 / 点击计时 / 站着不动的秒数（想改时长改 STAY_SECONDS）
    walkTo: walkTo,
    // M5 第 3 步：坐下 / 站起来（书桌专注区）
    sit: sit, stand: stand, isSitting: isSitting,
    faceNow: faceNow,
    lookAt: lookAt,
    debugSim: debugSim,
    debugCatGo: debugCatGo,
    // M5：走到位再回调（进屋：先走到门口，站稳了再切场景）
    walkToDone: walkToDone,
    // M5：屋里 = 另一个场景，进屋 / 出屋 = 把小人搬来搬去
    enterIndoor: enterIndoor,
    leaveIndoor: leaveIndoor,
    // M3.6 农场：走到位 → 做一个动作（挖地 / 播种 / 收割）→ 回调
    workAt: workAt,
    // 小人在某个区里站的位置（切区域按钮算镜头落点要用）
    regionSpot: regionSpot,
    poseNow: poseNow,
    // M5 第 3 步：姿势覆写（不改 chibi.js 也能摆新姿势）+ 手上的道具
    setPoseOver: setPoseOver, setProp: setProp,
    // M5 第 4 步：需要「护住」的位置（脸 / 头顶 / 胸口）。
    // 屋里用它判断桌上的东西是不是挡在她前面 —— 挡住了就把它淡出。
    // 点位在**脖子关节的局部坐标**里算，再换算成世界坐标，
    // 这样站着 / 坐着 / 躺着都准（bed 的 rig 转了 60° 也不怕）。
    protectPoints: function () {
      var P = S.person; if (!P || !P.av) return null;
      var av = P.av;
      if (!av.head || !av.rig) return null;
      av.head.updateWorldMatrix(true, false);
      var hc = new T.Vector3(); av.head.getWorldPosition(hc);   // 头心
      // 用**人物自己的**上下轴和前后轴（rig 的世界朝向）—— 不受头部俯仰影响，
      // 躺着（rig 转了 60°）也算得准
      var q = av.rig.getWorldQuaternion(new T.Quaternion());
      var up = new T.Vector3(0, 1, 0).applyQuaternion(q);
      var fwd = new T.Vector3(0, 0, 1).applyQuaternion(q);
      function pt(f, u) {
        return { x: hc.x + fwd.x * f + up.x * u,
                 y: hc.y + fwd.y * f + up.y * u,
                 z: hc.z + fwd.z * f + up.z * u };
      }
      var right = new T.Vector3().crossVectors(up, fwd).normalize();
      function ptf(f, u, r) {
        return { x: hc.x + fwd.x * f + up.x * u + right.x * (r || 0),
                 y: hc.y + fwd.y * f + up.y * u + right.y * (r || 0),
                 z: hc.z + fwd.z * f + up.z * u + right.z * (r || 0) };
      }
      // ⚠️ 肩膀那点不能取太低：坐着时桌面高 0.88m，点取到腰的话桌子会**一直**
      // 被判成「挡着她」→ 桌面天天淡着（实测踩过这个坑）。0.45 正好在桌面之上。
      // 脸上多点几处（下巴 / 两侧）—— 只测一个点的话，挡住半张脸反而测不出来。
      return [ ptf(.36, .02),      // 脸正中
               ptf(.30, .18),      // 额头
               ptf(.30, -.16),     // 下巴
               ptf(.32, .02, .16), // 脸左侧
               ptf(.32, .02, -.16),// 脸右侧
               ptf(0, .42),        // 头顶
               ptf(.05, -.45) ];   // 肩膀 / 上半身
    },
    propDebug: function () {
      var P = S.person; if (!P || !P.av) return null;
      var out = { kind: P.propKind, over: P.poseOver, hands: [] };
      var an = P.av.handAnchors || [];
      for (var i = 0; i < 2; i++) {
        var h = an[i]; if (!h) continue;
        var w = new T.Vector3(); h.getWorldPosition(w); P.av.rig.worldToLocal(w);
        out.hands.push({ x: +w.x.toFixed(4), y: +w.y.toFixed(4), z: +w.z.toFixed(4) });
      }
      if (P.propNode) {
        var pw = new T.Vector3(); P.propNode.getWorldPosition(pw);
        out.propWorld = { x: +pw.x.toFixed(3), y: +pw.y.toFixed(3), z: +pw.z.toFixed(3) };
      }
      var hp2 = P.av.head && P.av.head.parent;
      if (hp2) {
        var hw = new T.Vector3(); hp2.getWorldPosition(hw);
        out.headWorld = { x: +hw.x.toFixed(3), y: +hw.y.toFixed(3), z: +hw.z.toFixed(3) };
      }
      return out;
    },
    region: activeRegion,
    noteClick: noteClick,
    STAY_SECONDS: STAY_SECONDS,
    catRoot: catRoot,
    personPos: personPos,
    catPos: catPos,
    debugHide: debugHide,
    debugCheer: debugCheer,
    debugPlace: debugPlace,
    debugCat: debugCat,
    celebrate: celebrate,
    headPoint: headPoint,
    state: state,
    stats: stats,
    // NPC（js/scene/npc-v3.js）复用这里的合并 / 颜色 / 影子工具：只读出口，上面的逻辑一行没动
    util: {
      mergeUnit: mergeUnit, patchAll: patchAll, softShadow: softShadow, SOFT_SHADOW: SOFT_SHADOW,
      groundY: groundY, activeRegion: activeRegion, isIndoor: function () { return !!S.indoor; },
      countVisible: countVisible, countMeshes: countMeshes
    },
    setBrightness: function (v) {
      BRIGHT.value = v;
      if (window.Chibi && Chibi.setBrightness) Chibi.setBrightness(v);
    }
  };
  return window.CharsV3;
})();
