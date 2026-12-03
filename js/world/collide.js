/* 镜头的防穿模：碰撞体登记表（第 7 步）
   —— 镜头当成一个半径 0.65m 的小球；撞到东西要「贴着表面滑过去」，不能穿进去，也不能弹回。
   —— 碰撞体只有两种：盒子（房子、院墙）和圆柱（树干、灯柱、栅栏柱）。
   —— 登记入口就两个：WorldCollide.addBox / WorldCollide.addCyl。
      以后加新内容，只要在内容里调一次，别的都不用改。
   —— 每个碰撞体带高度 top：比镜头矮的东西（长椅、木桶、草垛）不用登记 ——
      镜头从上面飞过去就没事，省得白算。
   —— 查询走空间哈希（8m 一格），每帧只查镜头附近的格子 → 帧耗可以忽略。
   —— 碰撞体从布局数据生成（WorldCollide.fromLayout），
      内容模块里用 addBlocker / addThin 登记过的物件也会自动进这张表。 */
window.WorldCollide = (function () {
  var CELL = 8;
  var list = [];        // 全部碰撞体
  var grid = {};        // 空间哈希：'cx,cz' → [碰撞体下标]
  var mark = 1;         // 去重用的标记
  var lastHit = null;   // 上一帧撞到了什么（调试用）

  function key(cx, cz) { return cx + ',' + cz; }

  function put(it) {
    var i = list.length;
    list.push(it);
    var c0 = Math.floor((it.x - it.reach) / CELL), c1 = Math.floor((it.x + it.reach) / CELL);
    var z0 = Math.floor((it.z - it.reach) / CELL), z1 = Math.floor((it.z + it.reach) / CELL);
    for (var cx = c0; cx <= c1; cx++) {
      for (var cz = z0; cz <= z1; cz++) {
        var k = key(cx, cz), a = grid[k];
        if (!a) { a = []; grid[k] = a; }
        a.push(i);
      }
    }
    return it;
  }

  /* 盒子：hw/hd 是半长半宽，rot 是绕 y 的转角，top 是高度 */
  function addBox(x, z, hw, hd, rot, top, tag) {
    var r = rot || 0;
    return put({
      box: true, x: x, z: z, hw: hw, hd: hd, rot: r,
      c: Math.cos(r), s: Math.sin(r),
      r: Math.max(hw, hd), reach: Math.hypot(hw, hd),
      top: top == null ? 99 : top, tag: tag || 'box'
    });
  }
  /* 圆柱：树干、灯柱、栅栏柱 */
  function addCyl(x, z, r, top, tag) {
    return put({
      box: false, x: x, z: z, r: r, reach: r,
      top: top == null ? 99 : top, tag: tag || 'cyl'
    });
  }

  function near(x, z, rad) {
    var out = [];
    var c0 = Math.floor((x - rad) / CELL), c1 = Math.floor((x + rad) / CELL);
    var z0 = Math.floor((z - rad) / CELL), z1 = Math.floor((z + rad) / CELL);
    for (var cx = c0; cx <= c1; cx++) {
      for (var cz = z0; cz <= z1; cz++) {
        var a = grid[key(cx, cz)];
        if (!a) continue;
        for (var i = 0; i < a.length; i++) {
          var it = list[a[i]];
          if (it._m === mark) continue;      // 同一个碰撞体可能在几个格子里，去重
          it._m = mark;
          out.push(it);
        }
      }
    }
    mark++;
    return out;
  }

  /* 把镜头推出障碍：沿最近面「贴着滑过去」，不弹回
     —— 返回新的 x/z，hit 是撞到的那个碰撞体（没有就 null） */
  function resolve(x, z, camY, radius) {
    var cand = near(x, z, radius + 1.5);
    var hit = null, n = 0;
    for (var i = 0; i < cand.length; i++) {
      var c = cand[i];
      if (c.top <= camY - radius) continue;      // 比镜头矮 → 从上面飞过去，不算
      if (c.box) {
        var dx = x - c.x, dz = z - c.z;
        // 世界 → 盒子局部坐标
        var lx = dx * c.c - dz * c.s;
        var lz = dx * c.s + dz * c.c;
        // 盒子上离镜头最近的点
        var clx = lx < -c.hw ? -c.hw : (lx > c.hw ? c.hw : lx);
        var clz = lz < -c.hd ? -c.hd : (lz > c.hd ? c.hd : lz);
        var ox = lx - clx, oz = lz - clz;
        var dist = Math.sqrt(ox * ox + oz * oz);
        if (dist > 1e-6) {
          if (dist >= radius) continue;            // 没碰到
          var s = radius / dist;                   // 推到刚好贴上
          lx = clx + ox * s; lz = clz + oz * s;
        } else {
          // 已经在盒子里：沿最浅的那一面推出去（不会卡在墙里）
          var px = c.hw - Math.abs(lx), pz = c.hd - Math.abs(lz);
          if (px < pz) { lx = (lx >= 0 ? 1 : -1) * (c.hw + radius); lz = clz; }
          else { lz = (lz >= 0 ? 1 : -1) * (c.hd + radius); lx = clx; }
        }
        x = c.x + lx * c.c + lz * c.s;
        z = c.z - lx * c.s + lz * c.c;
      } else {
        var ddx = x - c.x, ddz = z - c.z;
        var dd = Math.sqrt(ddx * ddx + ddz * ddz);
        var rr = radius + c.r;
        if (dd >= rr) continue;
        if (dd < 1e-6) { ddx = 1; ddz = 0; dd = 1; }
        var s2 = rr / dd;
        x = c.x + ddx * s2; z = c.z + ddz * s2;
      }
      hit = c; n++;
    }
    lastHit = hit ? { tag: hit.tag, x: hit.x, z: hit.z } : null;
    return { x: x, z: z, hit: hit, n: n };
  }

  function clear() {
    list.length = 0; grid = {}; mark = 1; lastHit = null;
  }
  function stats() {
    var b = 0, c = 0;
    for (var i = 0; i < list.length; i++) if (list[i].box) b++; else c++;
    return { total: list.length, box: b, cyl: c, last: lastHit };
  }
  function items() { return list.slice(); }

  /* ---------- 从布局数据生成碰撞体 ----------
     房子、果树、松树、农田区的树、风车、田块围栏、院子的白栅栏、广场长椅、门口信箱。
     位置全部来自内容模块导出的布局数据（WorldContent.*.data），不另写一份坐标。 */
  function L2(H, lx, lz) {   // 房子局部坐标 → 世界坐标（和内容模块同一套算法）
    var c = Math.cos(H.rot), s = Math.sin(H.rot);
    return [H.x + lx * c + lz * s, H.z - lx * s + lz * c];
  }
  function fromLayout() {
    clear();
    var tc = window.WorldContent && window.WorldContent.town;
    var fc = window.WorldContent && window.WorldContent.farm;
    if (tc && tc.data) {
      var D = tc.data;
      // 房子：5.2×4.4 的屋身 + 一点屋檐 → 盒子
      (D.HOUSES || []).forEach(function (H) {
        addBox(H.x, H.z, 2.85, 2.45, H.rot, 5.0, 'house');
        // 每栋房子的白色圆头栅栏（沿街偏一边那一条）
        var f = L2(H, -2.9, 4.3);
        addBox(f[0], f[1], 2.1, 0.12, H.rot, 1.05, 'fence');
        // 门口的信箱
        var m = L2(H, 1.65, 3.1);
        addCyl(m[0], m[1], 0.2, 1.35, 'mailbox');
      });
      // 果树 / 松树：只登记树干
      (D.FRUIT || []).forEach(function (t) { addCyl(t.x, t.z, 0.32, 4.5, 'tree'); });
      (D.PINES || []).forEach(function (t) { addCyl(t.x, t.z, 0.3, 5.5, 'tree'); });
      // 风车
      if (D.WINDMILL) addCyl(D.WINDMILL.x, D.WINDMILL.z, 1.5, 5.8, 'windmill');
      // 农田围栏：四角 + 四条边中点（横杆也要挡）
      (D.FARMS || []).forEach(function (F) {
        var pts = [[-1, -1], [1, -1], [-1, 1], [1, 1], [0, -1], [0, 1], [-1, 0], [1, 0]];
        pts.forEach(function (s) {
          addCyl(F.x + s[0] * F.w / 2, F.z + s[1] * F.d / 2, 0.12, 1.3, 'farmfence');
        });
      });
      // 广场的四张长椅（矮，镜头从上面过 —— 只登记不挡）
      if (D.PLAZA) {
        var P = D.PLAZA;
        [[-3.4, -3.1], [3.4, -3.1], [-2.2, 3.1], [2.2, 3.1]].forEach(function (b) {
          var bx = P.x + b[0] * Math.cos(P.rot) - b[1] * Math.sin(P.rot);
          var bz = P.z + b[0] * Math.sin(P.rot) + b[1] * Math.cos(P.rot);
          addCyl(bx, bz, 0.55, 0.55, 'bench');
        });
      }
    }
    if (fc && fc.data) {
      (fc.data.TREES || []).forEach(function (t) { addCyl(t.x, t.z, 0.34, 5.6, 'tree'); });
    }
    return stats();
  }

  return {
    addBox: addBox, addCyl: addCyl, resolve: resolve, near: near,
    clear: clear, stats: stats, items: items, fromLayout: fromLayout,
    lastHit: function () { return lastHit; }
  };
})();
