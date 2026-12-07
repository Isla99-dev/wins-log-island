/* NPC 住户（小屋院子）：老奶奶、小朋友、邮差、面包师
 * ============================================================================
 * 造型来自 js/scene/npc3d.js（沿用主人物的 Chibi，只换发色 / 帽子 / 围裙 / 道具）。
 * 这个文件只负责「放进新岛」：
 *   1. draw call 是硬约束。NPC 不像主人物那样分部件动，整个人摆好一个站姿，
 *      用 CharsV3.util.mergeUnit 按材质合成 4~6 个网格（主人物是 18 个）。
 *   2. 动起来靠「整个人一起动」：呼吸（轻微上下缩放）、慢慢走时的颠簸和摇摆、转身面向小人。
 *   3. 只在小镇区、而且不在屋里时显示（和主人物同一套可见性规则）；小人走到离某个 NPC 16 米内才显示它。
 *   4. 不挡路：站位和走动都用 WorldCollide 的碰撞登记表检查，离小人和猫至少 1.2m。
 * 想挪位置：改下面的 SPOTS。想加人：npc3d.js 里加一个 kind，这里加一行。
 */
window.NpcV3 = (function () {
  var T = window.THREE;
  var U = null;                       // CharsV3.util：合并 / 颜色 / 影子工具
  var S = { list: [], built: false, lastT: 0 };

  /* 站位：x / z 是世界坐标（小屋门口在 (-13.5, -22.8)，路往南 +z 走），face 是朝向（0 = 朝南，对着开场镜头） */
  var SPOTS = {
    baker:   { x: -1.3,  z: -8.4, face: 0,    roam: .9,  expr: "happy"  },   // 粉顶房门前（以后接小麦玩法）
    postman: { x: -24.2, z: -5.4, face: .3,   roam: 1.2, expr: "normal" },   // 黄顶房门前的路口
    grandma: { x: -14.4, z: -1.5, face: 1.0,  roam: .5,  expr: "normal" },   // 广场西侧长椅旁，基本不动
    kid:     { x: -7.9,  z: -4.9, face: -.8,  roam: 2.4, expr: "happy"  }    // 广场东侧，唯一会跑动的
  };
  var VIEW_R = 16, VIEW_R_OFF = 19;   // 小人走到离 NPC 这么近才显示（滞回，防止边缘闪烁）
  var PALS = { grandma: "#c9b6e4", kid: "#7ccf8f", postman: "#5fa8b8", baker: "#fff7ea" };   // T 恤颜色（和 npc3d.js 的 PAL 一致）
  var SCALE = 2.0;                    // 和主人物一样：新岛的房子 5m 高，人要 1.7m
  var SPEED = .5;                     // 走路速度（米 / 秒）
  var KEEP_AWAY = 1.2;                // 离小人 / 猫至少这么远

  function rnd(a, b) { return a + Math.random() * (b - a); }
  function angDiff(a, b) { var d = (b - a) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return d; }

  function blocked(x, z) {
    if (window.WorldCollide) {
      var r = WorldCollide.resolve(x, z, 1.0, .35);
      if (Math.abs(r.x - x) > .05 || Math.abs(r.z - z) > .05) return true;
    }
    // 房子：和小人同一个判定盒
    var hs = (window.WorldContent && WorldContent.town && WorldContent.town.data && WorldContent.town.data.HOUSES) || [];
    for (var i = 0; i < hs.length; i++) {
      var H = hs[i], cs = Math.cos(H.rot || 0), sn = Math.sin(H.rot || 0);
      var lx = (x - H.x) * cs + (z - H.z) * sn, lz = -(x - H.x) * sn + (z - H.z) * cs;
      if (Math.abs(lx) < 3.4 && Math.abs(lz) < 3.0) return true;
    }
    return false;
  }

  function build(kind) {
    var sp = SPOTS[kind];
    NPC3D.setLinear(true); NPC3D.setFlat(true);
    var av = NPC3D.create(kind);
    // T 恤的印花贴图换成纯色：有贴图的网格单独占一个 draw call（四个人就是 4 个）
    var teeCol = (PALS[kind] || "#cccccc");
    av.root.traverse(function (o) {
      if (o.isMesh && o.material && o.material.map && !o.material.transparent && !o.material.isMeshBasicMaterial) {
        o.material = new T.MeshToonMaterial({ color: new T.Color(teeCol), side: T.DoubleSide });
      }
    });
    U.patchAll(av.root);
    // 摆好站姿：多跑几帧让手脚的缓动走完
    for (var i = 0; i < 90; i++) av.update({ state: "stand", expr: sp.expr, rain: 0, now: i * 16, dt: .016 });
    // 陪伴用的道具组（雨伞 / 水壶 / 游戏机 / 钓竿）平时是隐藏的，但会被阴影 pass 画进去，直接摘掉
    var dropped = [];
    av.rig.children.forEach(function (c) { if (c.isGroup && c.visible === false) dropped.push(c); });
    dropped.forEach(function (c) { av.rig.remove(c); });
    av.root.updateMatrixWorld(true);
    // 腿 / 前臂 / 手的描边在岛的视距下看不出来，反而在短裤和裤管处糊成一团深色（主人物也是这么去的）
    [av.legs[0], av.legs[1], av.arms[0].fore, av.arms[1].fore].forEach(function (grp) {
      var rm = [];
      grp.traverse(function (o) { if (o.isMesh && o.material && o.material.isMeshBasicMaterial && o.material.side === T.BackSide) rm.push(o); });
      rm.forEach(function (o) { if (o.parent) o.parent.remove(o); });
    });
    var before = U.countMeshes(av.root);
    // 整个人合成几块：皮肤 / 头发 / 衣服 / 道具 → 1 块；描边 → 1 块；有贴图的（T 恤印花、围裙圆点、竹篮）各 1 块；脸 1 块
    // 合并前先把描边「从本体网格的孩子改成兄弟」：mergeUnit 先把本体网格从父节点摘掉，再去算挂在它身上的描边的位置，
    // 这时链条已经断了，描边就只剩自己的局部坐标（头部的描边全掉到脚边，成了脚下一团深色）。
    // 主人物的网格都直接挂在各个动画组下面，碰不到这个问题；NPC 整个人一起合，网格藏得深，所以先把描边改挂到本体的同一个父节点上（位置 / 旋转 / 缩放抄过去）。
    var strandOl = [], movers = [];
    av.root.traverse(function (o) {
      if (!o.isMesh) return;
      var mt = o.material;
      if (!(mt && mt.isMeshBasicMaterial && mt.side === T.BackSide)) return;
      if (o.geometry.type === "BufferGeometry") strandOl.push(o);        // 发丝的描边：从半透明的脸后面透出来像胡子，去掉（主人物同样）
      else if (o.parent && o.parent.isMesh && o.parent.parent) movers.push(o);
    });
    strandOl.forEach(function (o) { if (o.parent) o.parent.remove(o); });
    movers.forEach(function (o) {
      var m = o.parent, host = m.parent;
      o.position.copy(m.position); o.quaternion.copy(m.quaternion); o.scale.copy(m.scale);
      o.visible = m.visible;
      host.add(o);
    });
    U.mergeUnit(av.root, [], {});
    var g = new T.Group();
    g.add(av.root);
    g.scale.setScalar(SCALE);
    g.traverse(function (o) { if (o.isMesh) { o.frustumCulled = true; o.castShadow = false; o.receiveShadow = false; } });
    g.userData.who = "npc:" + kind;
    var x = sp.x, z = sp.z;
    g.position.set(x, U.groundY(x, z), z);
    g.rotation.y = sp.face;
    return {
      kind: kind, g: g, root: av.root, sp: sp,
      x: x, z: z, face: sp.face, mode: "stand", wait: rnd(1, 4), tx: x, tz: z,
      phase: rnd(0, 6.28), v: 0, meshesBefore: before, meshesAfter: U.countVisible(g)
    };
  }

  function start() {
    var tries = 0;
    (function wait() {
      var bench = window.__bench;
      if (bench && bench.scene && window.CharsV3 && CharsV3.util && window.Chibi && window.NPC3D && CharsV3.state().visible !== undefined && CharsV3.personPos()) {
        U = CharsV3.util;
        S.scene = bench.scene;
        ["grandma", "kid", "postman", "baker"].forEach(function (k) {
          try { var n = build(k); S.scene.add(n.g); S.list.push(n); } catch (e) { if (window.console) console.error("NPC " + k, e); }
        });
        // 四个人共用一张影子网格（InstancedMesh）：4 个 draw call 变 1 个
        var ss = U.SOFT_SHADOW.person, proto = U.softShadow(1, ss.a, 1, 1);
        S.shadow = new T.InstancedMesh(proto.geometry, proto.material, S.list.length || 1);
        S.shadow.renderOrder = 1; S.shadow.frustumCulled = false; S.shadow.raycast = function () { };
        S.shadow.userData.softShadow = true; S.shadow.count = S.list.length; S.shadowR = ss.r * .95;
        S.scene.add(S.shadow);
        S.built = true; S.lastT = performance.now();
        (function loop() { requestAnimationFrame(loop); step(performance.now()); })();
        return;
      }
      if (tries++ < 600) requestAnimationFrame(wait);
    })();
  }

  function pickTarget(n) {
    for (var i = 0; i < 8; i++) {
      var a = rnd(0, 6.28), r = rnd(.5, n.sp.roam);
      var x = n.sp.x + Math.cos(a) * r, z = n.sp.z + Math.sin(a) * r;
      if (!blocked(x, z)) { n.tx = x; n.tz = z; return true; }
    }
    return false;
  }

  function step(now) {
    var dt = Math.min(.1, Math.max(.001, (now - S.lastT) / 1000)); S.lastT = now;
    var reg = U.activeRegion();
    var show = !U.isIndoor() && CharsV3.state().visible && (reg === "town" || reg === null);
    var pp = CharsV3.personPos(), cp = CharsV3.catPos();
    if (S.shadow && S.shadow.visible !== show) S.shadow.visible = show;
    S.list.forEach(function (n) {
      // 只有小人走到附近才显示（离开一段距离再隐藏，防止边缘闪烁）：同屏最多一两个，draw call 也省下来
      var dNear = pp ? Math.hypot(pp.x - n.sp.x, pp.z - n.sp.z) : 1e9;
      n.near = n.near ? dNear < VIEW_R_OFF : dNear < VIEW_R;
      var vis = show && n.near;
      if (n.g.visible !== vis) n.g.visible = vis;
      if (!vis) {
        if (S.shadow) {   // 影子是共用的一个网格，这一份缩成 0
          S._m = S._m || new T.Matrix4(); S._m.makeScale(0, 0, 0);
          S.shadow.setMatrixAt(S.list.indexOf(n), S._m); S.shadow.instanceMatrix.needsUpdate = true;
        }
        return;
      }
      var t = now / 1000, moving = false;
      if (n.mode === "stand") {
        n.wait -= dt;
        if (n.wait <= 0 && n.sp.roam > 0 && pickTarget(n)) { n.mode = "walk"; }
        else if (n.wait <= 0) n.wait = rnd(3, 6);
      }
      if (n.mode === "walk") {
        var dx = n.tx - n.x, dz = n.tz - n.z, d = Math.hypot(dx, dz);
        if (d < .08) { n.mode = "stand"; n.wait = rnd(4, 10); n.v = 0; }
        else {
          var sx = n.x + dx / d * SPEED * dt, sz = n.z + dz / d * SPEED * dt;
          var near = (pp && Math.hypot(sx - pp.x, sz - pp.z) < KEEP_AWAY) || (cp && Math.hypot(sx - cp.x, sz - cp.z) < KEEP_AWAY * .7);
          if (blocked(sx, sz) || near) { n.mode = "stand"; n.wait = rnd(2, 5); n.v = 0; }
          else { n.x = sx; n.z = sz; moving = true; n.v = SPEED; n.phase += dt * 7.5; n.want = Math.atan2(dx, dz); }
        }
      }
      // 朝向：走路时朝着走的方向；站着时，小人走到 3m 以内才转过去看一眼，否则回到自己的朝向
      var want = n.sp.face;
      if (moving) want = n.want;
      else if (pp && Math.hypot(pp.x - n.x, pp.z - n.z) < 3.2) want = Math.atan2(pp.x - n.x, pp.z - n.z);
      n.face += angDiff(n.face, want) * Math.min(1, dt * (moving ? 6 : 2.5));
      // 整个人一起动：呼吸 / 走路的颠簸和摇摆
      var breathe = Math.sin(t * 1.6 + n.phase) * .008;
      var bob = moving ? Math.abs(Math.sin(n.phase)) * .045 : 0;
      var sway = moving ? Math.sin(n.phase) * .05 : Math.sin(t * .8 + n.phase) * .008;
      n.g.position.set(n.x, U.groundY(n.x, n.z) + bob, n.z);
      n.g.rotation.set(0, n.face, sway);
      n.root.scale.set(1, 1 + breathe, 1);
      if (S.shadow) {
        var k = S.list.indexOf(n);
        S._m = S._m || new T.Matrix4(); S._q = S._q || new T.Quaternion().setFromEuler(new T.Euler(-Math.PI / 2, 0, 0)); S._s = S._s || new T.Vector3(); S._p = S._p || new T.Vector3();
        S._p.set(n.x, U.groundY(n.x, n.z) + .03, n.z); S._s.set(S.shadowR, S.shadowR * .9, 1);
        S._m.compose(S._p, S._q, S._s); S.shadow.setMatrixAt(k, S._m); S.shadow.instanceMatrix.needsUpdate = true;
      }
    });
  }

  // 调试 / 截图用
  function place(kind, x, z, face) {
    for (var i = 0; i < S.list.length; i++) {
      var n = S.list[i];
      if (n.kind !== kind) continue;
      n.x = x; n.z = z; n.sp.x = x; n.sp.z = z; if (face != null) { n.sp.face = face; n.face = face; }
      n.mode = "stand"; n.wait = 99; return true;
    }
    return false;
  }
  function stats() {
    return S.list.map(function (n) { return { kind: n.kind, raw: n.meshesBefore, draw: U.countVisible(n.g), x: +n.x.toFixed(2), z: +n.z.toFixed(2) }; });
  }

  start();
  return { _S: S, start: start, place: place, stats: stats, list: function () { return S.list; }, SPOTS: SPOTS };
})();
