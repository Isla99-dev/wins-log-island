/* 未开放区的边界：树墙 + 木栅栏 + 木牌（文案走 i18n）+ 镜头的软边界规则。
   —— 为什么要有这个：世界改成大陆以后，「没开放的格子」如果直接挡镜头，玩家会撞在一堵看不见的墙上，
      像是游戏出 bug。现在改成「树墙 + 栅栏 + 一块写着『还没开放』的木牌」，
      远远就能看见这里还没开垦，走近了也不会硬卡。

   规矩（交接文档里也写了同一套）：
   - 每个已开放区域的每一条边，只要对面不是已开放区域，就沿着那条边做一整段边界。
   - 边界上留一个「门口」：路收到这里，门口有一块木牌。
   - 通向已开放区的门口：路连着走，没有任何障碍。
   - 通向未开放区的门口：木牌写「区域名 + 还没开放」，前面是木栅栏，后面是一排树墙。
   - 镜头只能待在已开放的格子里；离边界越近走得越慢，到边界就停住（不是硬弹回去）。 */
window.WorldBoundary = (function () {
  var T = null, A = null, scene = null;
  var WALL_AT = 0.0;        // 树墙/栅栏放在格子边上
  var SOFT = 14.0;          // 减速带：离边界这么近就开始慢下来
  var GAP = 5.0;            // 门口留的口子宽度
  var cfg = [], segs = [], gates = [], rects = [], built = null;

  function setContext(c) { T = c.T; A = c.A; scene = c.scene; }

  /* ---------- 算边界 ---------- */
  function cellOpen(cx, cz) {
    for (var i = 0; i < cfg.length; i++) {
      var c = cfg[i];
      if (c.state === 'open' && c.cell[0] === cx && c.cell[1] === cz) return c;
    }
    return null;
  }
  function compute(list) {
    cfg = list || [];
    segs = []; gates = []; rects = [];
    var half = World.CellSize / 2;
    cfg.forEach(function (c) {
      if (c.state !== 'open') return;
      var cx = c.cell[0] * World.CellSize, cz = c.cell[1] * World.CellSize;
      // 镜头能待的范围 = 这块格子
      rects.push({ x0: cx - half, x1: cx + half, z0: cz - half, z1: cz + half });
      // 四条边：对面不是已开放区域 → 这条边要边界
      var dirs = [
        { d: 'n', dx: 0, dz: -1 }, { d: 's', dx: 0, dz: 1 },
        { d: 'w', dx: -1, dz: 0 }, { d: 'e', dx: 1, dz: 0 }
      ];
      dirs.forEach(function (dir) {
        var nb = cellOpen(c.cell[0] + dir.dx, c.cell[1] + dir.dz);
        if (nb) return;                       // 通向已开放区 → 自由通行，不做边界
        var a, b;
        if (dir.d === 'n') { a = { x: cx - half, z: cz - half }; b = { x: cx + half, z: cz - half }; }
        else if (dir.d === 's') { a = { x: cx - half, z: cz + half }; b = { x: cx + half, z: cz + half }; }
        else if (dir.d === 'w') { a = { x: cx - half, z: cz - half }; b = { x: cx - half, z: cz + half }; }
        else { a = { x: cx + half, z: cz - half }; b = { x: cx + half, z: cz + half }; }
        segs.push({ x1: a.x, z1: a.z, x2: b.x, z2: b.z, region: c.id, dir: dir.d });
      });
      // 门口（路收尾的地方）：写在配置里，和内容模块里的路对得上
      (c.gates || []).forEach(function (g) {
        gates.push({
          id: g.id, region: c.id, dir: g.dir, to: g.to,
          x: g.x, z: g.z, wall: !!g.wall
        });
      });
    });
    return { segs: segs.length, gates: gates.length, rects: rects.length };
  }

  /* ---------- 门口的定位辅助 ---------- */
  function gateAt(region, dir) {
    for (var i = 0; i < gates.length; i++) if (gates[i].region === region && gates[i].dir === dir) return gates[i];
    return null;
  }
  function gateById(id) {
    for (var i = 0; i < gates.length; i++) if (gates[i].id === id) return gates[i];
    return null;
  }

  /* ---------- 镜头规则 ---------- */
  function insideOpen(x, z) {
    for (var i = 0; i < rects.length; i++) {
      var r = rects[i];
      if (x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1) return true;
    }
    return false;
  }
  // 离「真正的边界」有多远。
  // 注意不能用格子矩形算：两个已开放格子是贴在一起的，小镇↔农田的接缝处
  // 矩形边距是 0，会让玩家过接缝时突然减速。边界只存在于 segs 里（对面没开放的边）。
  function edgeDist(x, z) {
    var d = 1e9;
    for (var i = 0; i < segs.length; i++) {
      var s = segs[i];
      var dx = s.x2 - s.x1, dz = s.z2 - s.z1;
      var len2 = dx * dx + dz * dz;
      var t = len2 > 0 ? ((x - s.x1) * dx + (z - s.z1) * dz) / len2 : 0;
      t = t < 0 ? 0 : (t > 1 ? 1 : t);
      var px = s.x1 + dx * t - x, pz = s.z1 + dz * t - z;
      var dd = Math.sqrt(px * px + pz * pz);
      if (dd < d) d = dd;
    }
    return d;
  }
  function smooth(x) { var t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t); }
  // 走一步：越界就停在边界上（沿着原方向滑过去，不弹回）；靠近边界就减速
  function limitStep(x0, z0, nx, nz) {
    if (!rects.length) return { x: nx, z: nz };
    if (!insideOpen(nx, nz)) {
      var lo = 0, hi = 1;
      for (var it = 0; it < 14; it++) {
        var mid = (lo + hi) / 2;
        if (insideOpen(x0 + (nx - x0) * mid, z0 + (nz - z0) * mid)) lo = mid; else hi = mid;
      }
      return { x: x0 + (nx - x0) * lo, z: z0 + (nz - z0) * lo };
    }
    var d = edgeDist(nx, nz);
    if (d < SOFT) {
      var k = smooth(d / SOFT);
      return { x: x0 + (nx - x0) * k, z: z0 + (nz - z0) * k };
    }
    return { x: nx, z: nz };
  }
  // 相机别跑到未开放区里去：目标点靠边时把相机拉近（至少留 MINCAM 米）
  var MINCAM = 9;      // 相机离目标点至少这么远（太近会怼到脸上）
  var MARGIN = 8;      // 允许相机越过边界一点点（树墙外面），但不许飞到虚空里
  function inBounds(x, z, m) {
    for (var i = 0; i < rects.length; i++) {
      var r = rects[i];
      if (x >= r.x0 - m && x <= r.x1 + m && z >= r.z0 - m && z <= r.z1 + m) return true;
    }
    return false;
  }
  function cameraDist(t, th, d, ph) {
    if (!rects.length) return d;
    var cp = Math.cos(ph), sp = Math.sin(ph);
    /* fix/camera-chars：镜头越高，允许越过边界越远（每高 1 米多放 1.2 米）——
       高空俯视时镜头底下是不是未开放区无所谓；这样拉远看整座岛不会被一下拽回来，而且是连续变化的 */
    function ok(d2) {
      var x = t[0] + Math.sin(th) * cp * d2, z = t[2] + Math.cos(th) * cp * d2;
      return inBounds(x, z, MARGIN + Math.max(0, sp * d2) * 1.2);
    }
    if (ok(d)) return d;
    var lo = 0, hi = d;
    for (var i = 0; i < 12; i++) {
      var mid = (lo + hi) / 2;
      if (ok(mid)) lo = mid; else hi = mid;
    }
    return Math.min(d, Math.max(MINCAM, lo));
  }


  /* ---------- 造型：低模树 / 栅栏 / 木牌 ---------- */
  var treeGeoCache = null;
  function treeGeo() {
    if (treeGeoCache) return treeGeoCache;
    var parts = [];
    var tr = new T.CylinderGeometry(.16, .26, 3.0, 5);
    tr.translate(0, 1.5, 0);
    A.tintSolid(tr, A.PAL.bark);
    parts.push(tr);
    var blobs = [
      [0, 3.9, 0, 1.7, A.PAL.leafMid],
      [0.85, 4.8, 0.35, 1.15, A.PAL.leafTop],
      [-0.75, 4.5, -0.6, 1.05, A.PAL.leafBot]
    ];
    blobs.forEach(function (b) {
      var s = new T.SphereGeometry(b[3], 6, 4);
      s.scale(1, .84, 1);
      s.translate(b[0], b[1], b[2]);
      A.tintSolid(s, b[4]);
      parts.push(s);
    });
    var geos = parts.map(function (p) { return p.index ? p.toNonIndexed() : p; });
    treeGeoCache = T.BufferGeometryUtils.mergeBufferGeometries(geos, false);
    return treeGeoCache;
  }

  // 栅栏：和 art-spec 的栅栏同比例（立柱 .16 见方 + 柱顶圆头 + 两道横杆），
  // 但不带底部草丛和花 —— 边界有 500 多米，art-spec 那套装饰太贵。
  function fenceSection(len, x0, z0, ang) {
    var posts = [], caps = [], rails = [];
    var n = Math.max(1, Math.round(len / 2.5));
    for (var i = 0; i <= n; i++) {
      var t = i / n, d = (t - .5) * len;
      var px = x0 + Math.sin(ang) * d, pz = z0 + Math.cos(ang) * d;
      var p = new T.BoxGeometry(.16, .92, .16); p.translate(px, .46, pz);
      var c = new T.SphereGeometry(.085, 6, 2, 0, Math.PI * 2, 0, Math.PI / 2);
      c.translate(px, .92, pz);
      posts.push(p); caps.push(c);
      if (i < n) {
        var md = (t + .5 / n - .5) * len;
        for (var r = 0; r < 2; r++) {
          var rl = new T.BoxGeometry(len / n, .153, .081);
          rl.rotateY(ang);
          rl.translate(x0 + Math.sin(ang) * md, r ? .34 : .68, z0 + Math.cos(ang) * md);
          rails.push(rl);
        }
      }
    }
    return { posts: posts, caps: caps, rails: rails };
  }

  // 木牌：所有牌子共用一张贴图（每格 128x64px，和牌子 1.55x0.8m 的比例一致，
  // 不然文字会被横向拉扁四倍），最后合成一个网格 → 1 个 draw call。
  var CELL_W = 128, CELL_H = 64;
  function signAtlas(items) {
    var W = CELL_W, H = CELL_H * items.length;
    var c = A.cvs(W, H);
    var g = c.getContext('2d');
    g.fillStyle = A.css(A.PAL.woodLight);
    g.fillRect(0, 0, W, H);
    // 木纹：几条浅色横线
    g.globalAlpha = .18; g.fillStyle = '#ffffff';
    for (var i = 0; i < items.length * 3; i++) {
      g.fillRect(0, (i * 21 + 7) % H, W, 2);
    }
    g.globalAlpha = 1;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    items.forEach(function (it, i) {
      var y = i * CELL_H;
      if (it.title) {
        g.fillStyle = '#4a2f1c';
        g.font = 'bold 24px "Noto Sans CJK SC", "PingFang SC", "Microsoft YaHei", sans-serif';
        g.fillText(it.title, W / 2, y + CELL_H * .34, W - 12);
      }
      if (it.sub) {
        g.fillStyle = '#7a4a2c';
        g.font = 'bold 17px "Noto Sans CJK SC", "PingFang SC", "Microsoft YaHei", sans-serif';
        g.fillText(it.sub, W / 2, y + CELL_H * .72, W - 12);
      }
    });
    var tex = A.mkTex(c, 1, 1);
    tex.wrapS = tex.wrapT = T.ClampToEdgeWrapping;
    return tex;
  }
  function boardGeo(slot, slots, flip) {
    var g = new T.PlaneGeometry(1.55, .8);
    var uv = g.attributes.uv;
    var v0 = 1 - (slot + 1) / slots, v1 = 1 - slot / slots;
    for (var i = 0; i < uv.count; i++) {
      var u = uv.getX(i);
      if (flip) u = 1 - u;
      uv.setXY(i, u, v0 + uv.getY(i) * (v1 - v0));
    }
    uv.needsUpdate = true;
    return g;
  }

  /* ---------- 建 ---------- */
  function build() {
    if (built) return built;
    var g = new T.Group();
    g.name = 'world-boundary';
    var R = A.rng(4242);

    /* —— 树墙 —— */
    var treeM = [];
    segs.forEach(function (sg) {
      var reg = null;
      cfg.forEach(function (c) { if (c.id === sg.region) reg = c; });
      if (!reg) return;
      var rc = { x: reg.cell[0] * World.CellSize, z: reg.cell[1] * World.CellSize };
      var mx = (sg.x1 + sg.x2) / 2, mz = (sg.z1 + sg.z2) / 2;
      var ox = mx - rc.x, oz = mz - rc.z;
      var ol = Math.hypot(ox, oz) || 1; ox /= ol; oz /= ol;     // 朝外
      var dx = sg.x2 - sg.x1, dz = sg.z2 - sg.z1;
      var len = Math.hypot(dx, dz); if (len < 1) return;
      var ux = dx / len, uz = dz / len;
      var step = 3.2;
      for (var d = 0; d <= len + .01; d += step) {
        var t = Math.min(1, d / len);
        var px = sg.x1 + ux * d, pz = sg.z1 + uz * d;
        var skip = false;
        for (var gi = 0; gi < gates.length; gi++) {
          var gg = gates[gi];
          if (gg.region !== sg.region || gg.dir !== sg.dir) continue;
          if (Math.hypot(px - gg.x, pz - gg.z) < GAP + 2.5) { skip = true; break; }
        }
        if (skip) continue;
        for (var row = 0; row < 2; row++) {
          var off = row ? 3.6 : 1.1;
          var jx = (row ? (R() - .5) * 1.4 : 0), jz = (row ? (R() - .5) * 1.4 : 0);
          treeM.push({
            x: px + ox * off + ux * jx, z: pz + oz * off + uz * jz,
            s: .9 + R() * .5, r: R() * 6.28
          });
        }
      }
    });
    if (treeM.length) {
      var tm = new T.Matrix4(), tq = new T.Quaternion(), tv = new T.Vector3(), ts = new T.Vector3();
      var im = new T.InstancedMesh(treeGeo(), A.mat(0xffffff, { rough: .9, vertexColors: true }), treeM.length);
      treeM.forEach(function (m, i) {
        tv.set(m.x, 0, m.z); ts.set(m.s, m.s * (.92 + (i % 5) * .04), m.s);
        tq.setFromAxisAngle(new T.Vector3(0, 1, 0), m.r);
        tm.compose(tv, tq, ts);
        im.setMatrixAt(i, tm);
      });
      im.instanceMatrix.needsUpdate = true;
      im.castShadow = false; im.receiveShadow = true;
      im.frustumCulled = false;
      g.add(im);
    }

    /* —— 木栅栏 —— */
    var fp = [], fc = [], fr = [];
    segs.forEach(function (sg) {
      var dx = sg.x2 - sg.x1, dz = sg.z2 - sg.z1;
      var len = Math.hypot(dx, dz); if (len < 1) return;
      var ux = dx / len, uz = dz / len;
      var ang = Math.atan2(ux, uz);
      // 这条边上的门口（栅栏要留口子）
      var gaps = [];
      for (var gi = 0; gi < gates.length; gi++) {
        var gg = gates[gi];
        if (gg.region === sg.region && gg.dir === sg.dir) {
          var d = (gg.x - sg.x1) * ux + (gg.z - sg.z1) * uz;
          gaps.push({ d: d, r: GAP });
        }
      }
      var d0 = 0;
      while (d0 < len) {
        var d1 = Math.min(len, d0 + 2.5);
        var mid = (d0 + d1) / 2;
        var blocked = false;
        for (var k = 0; k < gaps.length; k++) {
          if (Math.abs(mid - gaps[k].d) < gaps[k].r + 1.25) { blocked = true; break; }
        }
        if (!blocked) {
          var sec = fenceSection(d1 - d0, sg.x1 + ux * (d0 + (d1 - d0) / 2), sg.z1 + uz * (d0 + (d1 - d0) / 2), ang);
          fp = fp.concat(sec.posts); fc = fc.concat(sec.caps); fr = fr.concat(sec.rails);
        }
        d0 = d1;
      }
    });
    if (fp.length) {
      var fenceMat = A.matFlat(A.PAL.fence, .88);
      var fg = new T.Group();
      fg.add(A.merge(fp.concat(fc).concat(fr), fenceMat));
      fg.traverse(function (o) { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
      g.add(fg);
    }

    /* —— 木牌 ——
       先把所有牌子的文案收齐，再按「最终有多少块牌子」去切贴图 ——
       边收边切的话，每块牌子算出来的 UV 区间不一样，贴上去全是别的牌子的字。 */
    var items = [], boards = [], posts = [], placed = [], defs = [];
    gates.forEach(function (gt) {
      // 同一个地方只立一块牌（小镇东口和农田西口是同一个口子）
      for (var pi = 0; pi < placed.length; pi++) {
        if (Math.hypot(placed[pi].x - gt.x, placed[pi].z - gt.z) < 4) return;
      }
      placed.push({ x: gt.x, z: gt.z });
      var reg = null;
      cfg.forEach(function (c) { if (c.id === gt.region) reg = c; });
      var rc = { x: reg ? reg.cell[0] * World.CellSize : 0, z: reg ? reg.cell[1] * World.CellSize : 0 };
      var fx = rc.x - gt.x, fz = rc.z - gt.z;
      var fl = Math.hypot(fx, fz) || 1; fx /= fl; fz /= fl;      // 牌子朝向区域中心
      var title = '', sub = '';
      var tgt = gt.to ? cfg.filter(function (c) { return c.id === gt.to; })[0] : null;
      if (tgt && tgt.sign) title = (window.I18n && I18n.isEn()) ? tgt.sign.en : tgt.sign.zh;
      else if (tgt && tgt.name) title = (window.I18n && I18n.isEn()) ? tgt.name.en : tgt.name.zh;
      if (gt.wall) {
        sub = (window.I18n && window.I18n.t) ? window.I18n.t('st.world.locked') : '还没开放';
      }
      items.push({ title: title, sub: sub });
      defs.push({ gt: gt, fx: fx, fz: fz, slot: items.length - 1 });
    });
    var SLOTS = items.length;
    defs.forEach(function (sd) {
      var gt = sd.gt;
      // 立柱
      var post = new T.CylinderGeometry(.07, .09, 1.55, 8);
      // 立柱放在牌子**后面**（往远离区域中心的方向挪 15cm），不然会从牌子正中间穿出来挡住字
      post.translate(gt.x - sd.fx * .15, .775, gt.z - sd.fz * .15);
      posts.push(post);
      // 牌面（正反两面，字都是正的）
      var ang = Math.atan2(sd.fx, sd.fz);
      var b1 = boardGeo(sd.slot, SLOTS, false); b1.rotateY(ang); b1.translate(gt.x, 1.28, gt.z);
      var b2 = boardGeo(sd.slot, SLOTS, true); b2.rotateY(ang + Math.PI); b2.translate(gt.x, 1.28, gt.z);
      boards.push(b1, b2);
    });
    if (boards.length) {
      var tex = signAtlas(items);
      var bmat = A.mat(0xffffff, { rough: .92, map: tex, side: T.DoubleSide });
      var bg = A.merge(boards, bmat);
      bg.castShadow = false; bg.receiveShadow = true;
      g.add(bg);
      var pmat = A.matFlat(A.PAL.woodDark, .9);
      var pm = A.merge(posts, pmat);
      pm.castShadow = true; pm.receiveShadow = true;
      g.add(pm);
    }

    scene.add(g);
    built = g;
    return g;
  }

  return {
    setContext: setContext, compute: compute, build: build,
    limitStep: limitStep, cameraDist: cameraDist,
    insideOpen: insideOpen, edgeDist: edgeDist,
    gateAt: gateAt, gateById: gateById,
    gates: function () { return gates.slice(); },
    segs: function () { return segs.slice(); },
    rects: function () { return rects.slice(); },
    group: function () { return built; }
  };
})();
