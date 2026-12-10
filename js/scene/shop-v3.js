/* M3：商店与摆放
   —— 物品：每种一个 InstancedMesh（1 个 draw call），总数有上限
   —— 位置：预设格子表（js/world/places.js），不做自由拖放
   —— 扣币：放下的那一刻才扣（Store.spendCoins），取消不扣
   —— 存档：写进 island.objs（这个字段本来就有），刷新后恢复
   —— 不碰角色：朝向、阴影、动画一个字都不动 */
(function () {
  var T = window.THREE, A = window.ArtSpec;
  var $ = function (id) { return document.getElementById(id); };
  var TXT = function (k, p) { return (window.M3I18n ? M3I18n.t(k, p) : I18n.t(k, p)); };
  var MAX_TOTAL = 20;       // 岛上最多放多少件（格子一共 20 个）
  var PER_TYPE_MAX = 8;     // 每种最多（items.js 里也能单独改）
  var CATALOG = (window.WorldPlaces && window.WorldPlaces.ITEMS) || [];

  var scene = null, cam = null, started = false;
  var meshOf = {}, slotOf = {}, usedOf = {}, geoOf = {};
  var placing = null;       // { type, price, name }
  var markerMesh = null;    // 摆放模式下的格子标记（一个 InstancedMesh）
  var markerFree = [];

  /* ==================== 物品造型 ====================
     每种物品的所有零件合成**一个**几何体、共用一个顶点色材质，
     所以一种物品 = 1 个 InstancedMesh = 1 个 draw call（放多少个都不加）。 */
  function partsFlowers() {
    var parts = [];
    var cols = [A.PAL.flowerCoral, A.PAL.flowerYellow, A.PAL.flowerWhite, A.PAL.flowerBlue, A.PAL.flowerPink];
    var pos = [[-.17, -.11], [.13, .07], [-.05, .20], [.20, -.14], [.02, -.02]];
    for (var i = 0; i < 5; i++) {
      var x = pos[i][0], z = pos[i][1], h = .17 + (i % 3) * .035;
      var stem = new T.CylinderGeometry(.013, .017, h, 5);
      stem.translate(x, h / 2, z);
      parts.push(A.tintSolid(stem, A.PAL.leafMid));
      var head = new T.SphereGeometry(.043, 8, 6);
      head.scale(1, .72, 1); head.translate(x, h, z);
      parts.push(A.tintSolid(head, cols[i]));
    }
    return parts;
  }
  function partsBush() {
    var parts = [];
    var balls = [[0, 0, 0, .27], [.19, .04, .10, .19], [-.16, .05, -.09, .17], [.03, .17, .03, .15]];
    for (var i = 0; i < balls.length; i++) {
      var b = balls[i];
      var g = new T.SphereGeometry(b[3], 10, 8);
      g.scale(1, .84, 1); g.translate(b[0], b[1] + b[3] * .78, b[2]);
      parts.push(A.tintByHeight(g, 0, .55, A.PAL.leafBot, A.PAL.leafMid, A.PAL.leafTop));
    }
    return parts;
  }
  function partsPot() {
    var parts = [];
    var pot = new T.CylinderGeometry(.235, .185, .33, 12);
    pot.translate(0, .165, 0);
    parts.push(A.tintSolid(pot, 0xc2704c));
    var rim = new T.CylinderGeometry(.255, .255, .07, 12);
    rim.translate(0, .315, 0);
    parts.push(A.tintSolid(rim, 0xa85c3e));
    var soil = new T.CylinderGeometry(.225, .225, .04, 12);
    soil.translate(0, .35, 0);
    parts.push(A.tintSolid(soil, 0x6b4a30));
    var cols = [A.PAL.flowerCoral, A.PAL.flowerYellow];
    for (var i = 0; i < 2; i++) {
      var x = i ? .07 : -.07, h = .42 + i * .05;
      var stem = new T.CylinderGeometry(.011, .014, h - .33, 5);
      stem.translate(x, (h + .33) / 2, 0);
      parts.push(A.tintSolid(stem, A.PAL.leafMid));
      var head = new T.SphereGeometry(.05, 8, 6);
      head.scale(1, .7, 1); head.translate(x, h, 0);
      parts.push(A.tintSolid(head, cols[i]));
    }
    return parts;
  }
  function partsBench() {
    var parts = [];
    var wood = A.PAL.woodLight, wood2 = A.PAL.woodDark;
    var seat = new T.BoxGeometry(1.45, .075, .40);
    seat.translate(0, .42, 0);
    parts.push(A.tintSolid(seat, wood));
    var back = new T.BoxGeometry(1.45, .30, .065);
    back.translate(0, .60, -.17);
    parts.push(A.tintSolid(back, wood2));
    var legL = new T.BoxGeometry(.075, .42, .36);
    legL.translate(-.60, .21, 0);
    parts.push(A.tintSolid(legL, wood2));
    var legR = new T.BoxGeometry(.075, .42, .36);
    legR.translate(.60, .21, 0);
    parts.push(A.tintSolid(legR, wood2));
    return parts;
  }
  var BUILDERS = { flowers: partsFlowers, bush: partsBush, pot: partsPot, bench: partsBench };

  function buildGeo(type) {
    var parts = BUILDERS[type] ? BUILDERS[type]() : null;
    if (!parts || !parts.length) return null;
    var g = null;
    try { g = T.BufferGeometryUtils.mergeBufferGeometries(parts, false); } catch (e) { g = null; }
    parts.forEach(function (p) { if (p) p.dispose(); });
    if (!g) return null;
    g.computeBoundingSphere();
    return g;
  }

  /* ==================== 摆放 ==================== */
  function spots() { return (window.WorldPlaces && window.WorldPlaces.SPOTS) || []; }
  function spotOf(id) {
    var list = spots();
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }
  // 商店只认自己那几样东西 —— 存档里还有别的（农区的农具 type="supply"），
  // 别把它们算进「岛上最多 20 件」的额度里
  function objs() {
    var list = (window.Store && Store.island() && Store.island().objs) || [];
    return list.filter(function (o) { return o && itemOf(o.type); });
  }
  function usedTotal() { return objs().length; }
  function usedSpot(id) {
    var list = objs();
    for (var i = 0; i < list.length; i++) if (list[i].place === id) return true;
    return false;
  }
  function usedOfType(t) {
    var list = objs(), n = 0;
    for (var i = 0; i < list.length; i++) if (list[i].type === t) n++;
    return n;
  }

  function itemOf(type) {
    for (var i = 0; i < CATALOG.length; i++) if (CATALOG[i].id === type) return CATALOG[i];
    return null;
  }

  // 把一件东西放进对应类型的 InstancedMesh
  function addInstance(o) {
    var m = meshOf[o.type];
    if (!m) return false;
    var id = usedOf[o.type] || 0;
    if (id >= (itemOf(o.type) ? (itemOf(o.type).max || PER_TYPE_MAX) : PER_TYPE_MAX)) return false;
    usedOf[o.type] = id + 1;
    var q = new T.Quaternion().setFromEuler(new T.Euler(0, o.rot || 0, 0));
    var mat = new T.Matrix4().compose(new T.Vector3(o.x, 0, o.z), q, new T.Vector3(1, 1, 1));
    m.setMatrixAt(id, mat);
    m.count = usedOf[o.type];
    m.instanceMatrix.needsUpdate = true;
    m.visible = m.count > 0;            // 空的类型不占 draw call
    if (m.computeBoundingSphere) m.computeBoundingSphere();   // 换了实例要重算，否则射线打不中
    slotOf[o.type][id] = o;
    addBlob(o);
    return true;
  }

  // 接触阴影也跟着摆件走
  var blobMesh = null, blobUsed = 0;
  function addBlob(o) {
    if (!blobMesh) return;
    var it = itemOf(o.type);
    var r = (it && it.blob) || [.28, .28];
    var mat = new T.Matrix4().compose(
      new T.Vector3(o.x, .012, o.z),
      new T.Quaternion(),
      new T.Vector3(r[0], 1, r[1])
    );
    blobMesh.setMatrixAt(blobUsed, mat);
    blobUsed++;
    blobMesh.count = blobUsed;
    blobMesh.visible = blobUsed > 0;
    blobMesh.instanceMatrix.needsUpdate = true;
  }

  function buildMeshes() {
    var mat = A.mat(0xffffff, { rough: .93, vertexColors: true });
    CATALOG.forEach(function (it) {
      var g = buildGeo(it.id);
      if (!g) return;
      geoOf[it.id] = g;
      var m = new T.InstancedMesh(g, mat, PER_TYPE_MAX);
      m.count = 0;
      m.castShadow = false;              // 摆件不投影：投影 pass 会多出一次 draw call
      m.receiveShadow = true;
      m.frustumCulled = false;
      m.visible = false;                  // 没东西就不渲染
      m.userData.what = "placed";
      m.name = "placed-" + it.id;
      scene.add(m);
      meshOf[it.id] = m;
      slotOf[it.id] = {};
    });
  }

  // 接触阴影：所有摆件共用一张软影贴图 + 一个 InstancedMesh（全场只多 1 个 draw call）
  function buildBlob() {
    var c = document.createElement("canvas"); c.width = c.height = 64;
    var g = c.getContext("2d");
    var grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grd.addColorStop(0, "rgba(255,255,255,.55)");
    grd.addColorStop(.5, "rgba(255,255,255,.26)");
    grd.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = grd; g.fillRect(0, 0, 64, 64);
    var tex = new T.CanvasTexture(c);
    tex.encoding = T.sRGBEncoding;          // 画布上的字节是 sRGB
    var geo = new T.CircleGeometry(1, 16);
    geo.rotateX(-Math.PI / 2);
    var mat = new T.MeshBasicMaterial({
      map: tex, color: new T.Color("#3a4a34").convertSRGBToLinear(),
      transparent: true, opacity: .55, depthWrite: false
    });
    var m = new T.InstancedMesh(geo, mat, MAX_TOTAL);
    m.count = 0;
    m.visible = false;
    m.frustumCulled = false;
    m.renderOrder = 2;
    m.name = "placed-shadows";
    scene.add(m);
    return m;
  }

  // 摆放模式的格子标记（一个 InstancedMesh，24 个格子 = 1 个 draw call）
  function buildMarker() {
    var ring = new T.RingGeometry(.34, .46, 20);
    ring.rotateX(-Math.PI / 2);
    var m = new T.MeshBasicMaterial({
      color: new T.Color("#ffe27a").convertSRGBToLinear(),
      transparent: true, opacity: .85, depthWrite: false, side: T.DoubleSide
    });
    var mesh = new T.InstancedMesh(ring, m, Math.max(1, spots().length));
    mesh.count = 0;
    mesh.frustumCulled = false;
    mesh.renderOrder = 3;
    mesh.name = "place-markers";
    scene.add(mesh);
    return mesh;
  }

  function refreshMarkers() {
    if (!markerMesh) return;
    var list = spots();
    var free = [], n = 0;
    var q = new T.Quaternion();
    var mat = new T.Matrix4();
    for (var i = 0; i < list.length; i++) {
      if (usedSpot(list[i].id)) continue;
      mat.compose(new T.Vector3(list[i].x, .03, list[i].z), q, new T.Vector3(1, 1, 1));
      markerMesh.setMatrixAt(n, mat);
      free.push(list[i].id);
      n++;
    }
    markerMesh.count = n;
    markerMesh.instanceMatrix.needsUpdate = true;
    markerFree = free;
  }

  /* ==================== 买 / 放 / 取消 ==================== */
  function buy(type) {
    var item = itemOf(type);
    if (!item) return { ok: false, code: "unknown" };
    var bal = Store.coins();
    if (bal < item.price) { toast(TXT("m3.shop.short", { n: item.price - bal })); return { ok: false, code: "insufficient" }; }
    if (usedTotal() >= MAX_TOTAL) { toast(TXT("m3.place.full")); return { ok: false, code: "full" }; }
    var typeMax = item.max || PER_TYPE_MAX;
    if (usedOfType(type) >= typeMax) { toast(TXT("m3.shop.limit", { n: typeMax })); return { ok: false, code: "limit" }; }
    placing = { type: type, price: item.price, name: TXT(item.nameKey) };
    refreshMarkers();
    markerMesh.visible = true;
    showBar();
    refresh();
    return { ok: true };
  }

  // 点中一个格子 → 放下去（这才扣钱）
  function place(spotId) {
    if (!placing) return false;
    var spot = spotOf(spotId);
    if (!spot) return false;
    if (usedSpot(spotId)) { toast(TXT("m3.place.busy")); return false; }
    var r = Store.spendCoins(placing.price, "shop." + placing.type);
    if (!r.ok) { toast(TXT("m3.shop.short", { n: r.need || 0 })); cancel(); return false; }
    var o = {
      type: placing.type, place: spotId,
      x: spot.x, z: spot.z, rot: spot.rot || 0,
      date: (function () { var d = new Date(), p = function (n) { return String(n).padStart(2, "0"); };
        return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()); })()
    };
    Store.island().objs.push(o);
    Store.save();
    addInstance(o);
    cancel();
    toast(TXT("m3.place.done"));
    refresh();
    return true;
  }

  // 取消：不扣钱
  function cancel() {
    placing = null;
    if (markerMesh) markerMesh.visible = false;
    var bar = $("i3-placing");
    if (bar) bar.hidden = true;
    refresh();
  }

  function showBar() {
    var bar = $("i3-placing"), t = $("i3-ptext");
    if (!bar) return;
    if (t) t.textContent = TXT("m3.place.hint", { name: placing ? placing.name : "" });
    bar.hidden = false;
  }

  /* ==================== 提示条 ==================== */
  var toastT = 0;
  function toast(msg) {
    var el = $("farm-toast");
    if (!el) return;
    el.textContent = msg;
    el.classList.add("is-on");
    clearTimeout(toastT);
    toastT = setTimeout(function () { el.classList.remove("is-on"); }, 2400);
  }

  /* ==================== 商店页 ==================== */
  function renderShop(box) {
    if (!box) return;
    var coins = Store.coins();
    var html = CATALOG.map(function (it) {
      var n = usedOfType(it.id);
      var afford = coins >= it.price;
      var typeMax = it.max || PER_TYPE_MAX;
      var full = n >= typeMax;
      var note = TXT(it.noteKey);
      var reason = "";
      if (full) reason = TXT("m3.shop.limit", { n: typeMax });
      else if (!afford) reason = TXT("m3.shop.short", { n: it.price - coins });
      return '<div class="i3-item"><span>' + esc(TXT(it.nameKey)) + "<small>" + esc(note) + "</small>" +
        (reason ? '<small class="i3-item-warn">' + esc(reason) + "</small>" : "") +
        "</span><b>" + it.price + "</b>" +
        '<button class="i3-btn" type="button" data-buy="' + it.id + '"' +
        (afford && !full ? "" : " disabled") + ">" + esc(TXT("i3.buy")) + "</button></div>";
    }).join("");
    var led = (Store.ledger() || []).slice(-4).reverse();
    var ledHtml = led.length
      ? led.map(function (r) {
          return '<div class="i3-led"><span>' + esc(reasonText(r.reason)) + "</span><b>" +
            (r.amt > 0 ? "+" : "") + r.amt + "</b></div>";
        }).join("")
      : '<p class="i3-note">' + esc(TXT("m3.shop.noLedger")) + "</p>";
    box.innerHTML = html +
      '<p class="i3-note">' + esc(TXT("m3.shop.placed", { n: usedTotal() })) + "</p>" +
      '<p class="i3-led-title">' + esc(TXT("m3.shop.ledger")) + "</p>" + ledHtml;
    box.querySelectorAll("[data-buy]").forEach(function (x) {
      x.onclick = function () { buy(x.dataset.buy); };
    });
  }
  function reasonText(r) {
    if (!r) return "";
    if (r.indexOf("shop.") === 0) {
      var it = itemOf(r.slice(5));
      return it ? TXT(it.nameKey) : r;
    }
    // M3.6：农场的花销也进账本了（开田 / 买种子）
    if (r.indexOf("farm.") === 0) {
      var en = window.I18n && I18n.isEn ? I18n.isEn() : false;
      if (r === "farm.dig") return en ? "Till a plot" : "开一块田";
      if (r === "farm.seed") return en ? "Seeds" : "买种子";
    }
    return r;
  }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  /* ==================== 对外 ==================== */
  function refresh() {
    if (window.ShopV3 && ShopV3.onRefresh) ShopV3.onRefresh();
    document.dispatchEvent(new CustomEvent("shop:change"));
  }

  function start() {
    if (started) return;
    var b = window.__bench;
    if (!b || !b.scene) return;
    started = true;
    scene = b.scene; cam = b.cam;
    buildMeshes();
    blobMesh = buildBlob();
    markerMesh = buildMarker();
    markerMesh.visible = false;
    // 把存档里摆过的东西放回岛上
    objs().forEach(function (o) { addInstance(o); });
    var pc = $("i3-pcancel");
    if (pc) pc.onclick = function () {
      // 取消摆放 / 取消开田：两条路共用同一条提示条
      if (window.FarmV3 && FarmV3.picking && FarmV3.picking()) FarmV3.stopPick();
      cancel(); toast(TXT("m3.shop.cancel"));
    };
    document.addEventListener("island:page", function (e) {
      var p = e.detail && e.detail.page;
      if (p === "shop") renderShop($("i3-shop"));
    });
  }

  window.ShopV3 = {
    start: start,
    buy: buy,
    place: place,
    cancel: cancel,
    renderShop: renderShop,
    toast: toast,
    meshes: function () { return meshOf; },
    slotOf: function (type, id) { return (slotOf[type] || {})[id]; },
    placing: function () { return placing; },
    isPlacing: function () { return !!placing; },
    // 摆放模式下：屏幕上离点击最近的那个格子（半径 46px）
    hitSpot: function (cx, cy) {
      if (!placing || !cam) return null;
      var list = spots(), best = null, bd = 46 * 46;
      var v = new T.Vector3();
      var el = cam.userData && cam.userData.el;
      var rect = (window.__bench && window.__bench.renderer && window.__bench.renderer.domElement)
        ? window.__bench.renderer.domElement.getBoundingClientRect() : null;
      if (!rect) return null;
      for (var i = 0; i < list.length; i++) {
        if (usedSpot(list[i].id)) continue;
        v.set(list[i].x, .1, list[i].z).project(cam);
        var sx = rect.left + (v.x + 1) / 2 * rect.width;
        var sy = rect.top + (1 - v.y) / 2 * rect.height;
        var d = (sx - cx) * (sx - cx) + (sy - cy) * (sy - cy);
        if (d < bd) { bd = d; best = list[i].id; }
      }
      return best;
    },
    onRefresh: null,
    MAX_TOTAL: MAX_TOTAL, PER_TYPE_MAX: PER_TYPE_MAX
  };
})();
