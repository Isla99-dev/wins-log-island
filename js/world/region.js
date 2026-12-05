/* 区域管理：谁该建、谁该卸、细节分几档、加载分帧做。
   —— 分帧加载：一次只建一段（一个 phase），一帧的额外开销不超过一段的量，
      玩家走过去的时候不会卡。 */
window.WorldRegionsMgr = (function () {
  var A = window.ArtSpec, T = window.THREE;
  var ctx = null;            // 场景上下文（island-v3.js 注入）
  var cfg = [], byId = {};
  var built = {};            // id -> 区域运行态
  var queue = [];            // 待建队列
  var currentId = null;
  var UNLOAD_DIST = 2.2;     // 离镜头超过这个格子数就卸掉

  function setContext(c) { ctx = c; }

  function init(list) {
    cfg = list || [];
    cfg.forEach(function (c) { byId[c.id] = c; });
  }
  function centerOf(c) { return { x: c.cell[0] * World.CellSize, z: c.cell[1] * World.CellSize }; }
  // 「镜头中心在哪个区」——用方形格子判断，不用圆。
  // 格子是 96m 见方（半径 48），如果用圆判断，接缝沿线（除正中一点）会「不属于任何区」，
  // 结果是细节层整层被关掉，跨区时画面会突然变糙。边界也是按方格做的，两边一致。
  function regionAt(x, z) {
    var best = null, bestD = 1e9;
    for (var i = 0; i < cfg.length; i++) {
      var c = cfg[i];
      if (c.state !== 'open') continue;
      var p = centerOf(c);
      if (Math.abs(x - p.x) > c.radius || Math.abs(z - p.z) > c.radius) continue;
      var d = Math.hypot(x - p.x, z - p.z);
      if (d < bestD) { bestD = d; best = c; }
    }
    return best;
  }
  // 已开放区域的总包围盒（镜头能去的地方）
  function openedBounds() {
    var b = null;
    cfg.forEach(function (c) {
      if (c.state !== 'open') return;
      var p = centerOf(c);
      if (!b) b = { x0: p.x - c.radius, x1: p.x + c.radius, z0: p.z - c.radius, z1: p.z + c.radius };
      else {
        b.x0 = Math.min(b.x0, p.x - c.radius); b.x1 = Math.max(b.x1, p.x + c.radius);
        b.z0 = Math.min(b.z0, p.z - c.radius); b.z1 = Math.max(b.z1, p.z + c.radius);
      }
    });
    return b;
  }
  function distTo(c, x, z) { var p = centerOf(c); return Math.hypot(x - p.x, z - p.z); }

  function request(c, x, z) {
    if (built[c.id]) return;
    var content = window.WorldContent && window.WorldContent[c.content];
    if (!content) return;
    var b = {
      cfg: c, phase: 0, state: 'building', tier: 'mid',
      main: new T.Group(), detail: new T.Group(), thin: new T.Group()
    };
    b.main.name = 'region-' + c.id + '-main';
    b.detail.name = 'region-' + c.id + '-detail';
    b.thin.name = 'region-' + c.id + '-thin';
    // 细节层默认只给「当前所在区」看。
    // 以前这里不管不顾地留着可见，等 setTier 切档时才会被关掉 ——
    // 但 setTier 碰到「档位没变」就直接返回（b.tier 本来就是 'mid'），
    // 结果是**后来才建好的区**（镜头还在小镇时建好的农田、果园），
    // 它们的细节层在远处就一直开着：一堆看不见的小花小石头，
    // 白白多几十个 draw call 和几万三角面（农田 17 call / 8 万面）。
    // 现在建区的时候就把档位和可见性摆对，setTier 之后也能正常切。
    var isCur = (c.id === currentId);
    b.tier = isCur ? 'full' : 'mid';
    b.detail.visible = isCur;
    ctx.scene.add(b.main); ctx.scene.add(b.detail); ctx.scene.add(b.thin);
    built[c.id] = b;
    queue.push(b);
    // 落脚点先登记（地图界面不用等它建完）
    if (content.anchors) content.anchors.forEach(function (a) {
      a.region = c.id;
      window.WorldAnchors.add(a);
    });
  }

  // 一帧建一段
  function step(x, z) {
    if (!queue.length) return false;
    // 离镜头最近的先建
    queue.sort(function (a, b) { return distTo(a.cfg, x, z) - distTo(b.cfg, x, z); });
    var b = queue[0];
    var content = window.WorldContent[b.cfg.content];
    if (!b.rctx) b.rctx = ctx.newRegionCtx(b);
    var phase = content.phases[b.phase];
    if (!phase) { b.state = 'ready'; queue.shift(); return true; }
    // 这一段建到哪个组：main（一直看得见）/ detail（只有当前区才有）
    b.rctx.g = (phase.target === 'detail') ? b.detail : b.main;
    var __t0 = (typeof performance !== 'undefined') ? performance.now() : 0;
    phase.build(b.rctx, b);
    trimSmallShadows(b.rctx.g);
    // 构建耗时日志只在 ?t=1 时打（平时一行日志都不出）
    if (ctx.Q && ctx.Q.get('t') === '1' && typeof console !== 'undefined' && console.log) {
      console.log('T: phase ' + b.cfg.id + '/' + phase.name + ' ' + Math.round(((typeof performance !== 'undefined') ? performance.now() : 0) - __t0) + 'ms');
    }
    b.phase++;
    if (ctx.refreshPaths) ctx.refreshPaths();
    if (b.phase >= content.phases.length) { b.state = 'ready'; queue.shift(); }
    return true;
  }

  // 小物件不投影。
  // 阴影通道的 draw call 和主通道一样多（一半的量都花在阴影上），
  // 而木桶、木箱、花盆这类 60cm 以下的小东西，影子只有几个像素，
  // 画出来看不见、却实打实多占一次 draw call —— 直接不投影。
  // 阈值 0.6m：比这更大的（长凳、路灯、稻草人、栅栏）影子看得出来，保留。
  var SMALL_SHADOW = .6;
  function trimSmallShadows(root) {
    if (!root) return 0;
    var n = 0;
    root.traverse(function (o) {
      if (!o.isMesh || !o.castShadow) return;
      if (o.isInstancedMesh) return;
      if (!o.geometry) return;
      if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
      var bs = o.geometry.boundingSphere;
      if (!bs) return;
      if (bs.radius <= SMALL_SHADOW) { o.castShadow = false; n++; }
    });
    return n;
  }

  // 档位只管「细节层在不在」。
  // 投影不按档位关：阴影相机本来就跟着当前区走，远处的东西自己会被剔掉；
  // 按档位关投影反而会出现「跨过区界，远处房子的影子突然没了」的跳变。
  function setTier(id, tier) {
    var b = built[id];
    if (!b || b.tier === tier) return;
    b.tier = tier;
    b.detail.visible = (tier === 'full');
  }

  function unload(b) {
    [b.main, b.detail, b.thin].forEach(function (g) {
      g.traverse(function (o) { if (o.geometry) o.geometry.dispose(); });   // 材质是 art-spec 共用的，不释放
      ctx.scene.remove(g);
    });
    delete built[b.cfg.id];
    window.WorldAnchors.removeRegion(b.cfg.id);
  }

  // 相机中心落在哪个区 → 那个区全细节；相邻的区中配；再远的卸掉
  function update(x, z) {
    var c = regionAt(x, z);
    var id = c ? c.id : null;
    if (id !== currentId) {
      currentId = id;
      Object.keys(built).forEach(function (k) { setTier(k, k === id ? 'full' : 'mid'); });
    }
    // 要建/要留的区
    var keep = {};
    cfg.forEach(function (cc) {
      if (cc.state !== 'open') return;
      var d = distTo(cc, x, z);
      if (d <= cc.radius + World.CellSize * 1.35) {
        keep[cc.id] = true;
        request(cc, x, z);
      }
    });
    // 太远的卸掉
    Object.keys(built).forEach(function (k) {
      if (keep[k]) return;
      var b = built[k];
      if (distTo(b.cfg, x, z) > World.CellSize * UNLOAD_DIST) unload(b);
    });
    return currentId;
  }

  // 收集所有已建区域的数据（草密度、地面下沉要用）
  function collect() {
    var out = { paths: [], zonePaths: [], houses: [], farms: [], dense: [], props: [] };
    Object.keys(built).forEach(function (k) {
      var rc = built[k].rctx;
      if (!rc) return;
      out.paths = out.paths.concat(rc.PATHS || []);
      out.zonePaths = out.zonePaths.concat(rc.ZONE_PATHS || []);
      out.houses = out.houses.concat(rc.HOUSES || []);
      out.farms = out.farms.concat(rc.FARMS || []);
      out.dense = out.dense.concat(rc.DENSE || []);
      out.props = out.props.concat(rc.PROPS || []);
    });
    return out;
  }

  return {
    setContext: setContext, init: init, step: step, update: update, collect: collect,
    requestPublic: function (c) { if (c) request(c, 0, 0); },
    // 预备：把已请求区域的上下文建好（地面高度这类全局的东西要用得到）
    prepareData: function () {
      Object.keys(built).forEach(function (k) {
        var b = built[k];
        if (!b.rctx) b.rctx = ctx.newRegionCtx(b);
      });
    },
    regionAt: regionAt, openedBounds: openedBounds, centerOf: centerOf,
    current: function () { return currentId; },
    currentCtx: function () { return currentId && built[currentId] ? built[currentId].rctx : null; },
    builtIds: function () { return Object.keys(built); },
    info: function () {
      return {
        current: currentId,
        queue: queue.length,
        regions: cfg.map(function (c) {
          var b = built[c.id];
          return { id: c.id, state: c.state, built: !!b, phase: b ? b.phase : -1, tier: b ? b.tier : '-' };
        })
      };
    }
  };
})();
