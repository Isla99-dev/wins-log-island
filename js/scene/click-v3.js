/* M3：点按检测 + 信息卡
   —— 只认「点按」：按下到抬起移动小于阈值（6px）才算点击，超过就是拖动
   —— 不改现有的相机 / 缩放 / 拖动逻辑：只多挂自己的 pointer 监听
   —— 只点得中：房屋（按房子自己的盒子算）、小人、猫、已摆放的物品
   —— 不扫全场：草是 Points，会抢命中，所以只对认准的对象做检测 */
(function () {
  var T = window.THREE;
  var $ = function (id) { return document.getElementById(id); };
  var TXT = function (k, p) { return (window.M3I18n ? M3I18n.t(k, p) : I18n.t(k, p)); };
  var MOVE_LIMIT = 6;        // 移动超过这么多像素就算拖动，不算点击
  var TIME_LIMIT = 900;      // 按住超过这么久也不算点击

  var cam = null, el = null, started = false;
  var card = null, cardBody = null;
  var down = null;           // { x, y, t, id }
  var dragged = false;
  var ray = new T.Raycaster();
  var ndc = new T.Vector2();
  // 房子的盒子 = 真实房子：墙 5.2×4.4，墙高 3.2 + 屋顶 1.4 = 4.6m，屋檐再外伸一点
  // （原来是 y1=5.3 —— 比真房子高 0.7m，射线会从「屋顶上方的空气」里穿过去，
  //   把房子后面的人和猫全挡掉了。盒子必须贴着真房子。）
  var HOUSE = { hx: 3.3, hz: 2.9, y0: 0, y1: 4.6 };

  /* ==================== 房屋：射线 × 盒子 ==================== */
  function houses() {
    var list = [];
    if (!window.WorldContent || !window.WorldContent.town) return list;
    // 房屋数据在 WorldContent.town.data 里（town.js 的结构）
    var data = window.WorldContent.town.data || {};
    var hs = data.HOUSES || window.WorldContent.town.HOUSES || [];
    for (var i = 0; i < hs.length; i++) {
      list.push({ id: hs[i].id, x: hs[i].x, z: hs[i].z, rot: hs[i].rot || 0, index: i });
    }
    return list;
  }

  // 射线与「绕 y 转过的盒子」求交：盒子在房子的本地坐标系里
  function rayHouse(o, d, h) {
    var cs = Math.cos(h.rot), sn = Math.sin(h.rot);
    function toLocal(x, z) { return [(x - h.x) * cs + (z - h.z) * sn, -(x - h.x) * sn + (z - h.z) * cs]; }
    var ol = toLocal(o.x, o.z);
    var dl = toLocal(o.x + d.x, o.z + d.z);
    var ox = ol[0], oz = ol[1], dx = dl[0] - ol[0], dz = dl[1] - ol[1];
    var dy = d.y;
    var t0 = 0, t1 = 1e9, axis, p, q, r;
    // x
    axis = dx; p = ox; q = -HOUSE.hx; r = HOUSE.hx;
    if (Math.abs(axis) < 1e-8) { if (p < q || p > r) return null; }
    else {
      var ta = (q - p) / axis, tb = (r - p) / axis;
      if (ta > tb) { var tt = ta; ta = tb; tb = tt; }
      if (ta > t0) t0 = ta; if (tb < t1) t1 = tb;
      if (t0 > t1) return null;
    }
    // y
    axis = dy; p = o.y; q = HOUSE.y0; r = HOUSE.y1;
    if (Math.abs(axis) < 1e-8) { if (p < q || p > r) return null; }
    else {
      var ta2 = (q - p) / axis, tb2 = (r - p) / axis;
      if (ta2 > tb2) { var tt2 = ta2; ta2 = tb2; tb2 = tt2; }
      if (ta2 > t0) t0 = ta2; if (tb2 < t1) t1 = tb2;
      if (t0 > t1) return null;
    }
    // z
    axis = dz; p = oz; q = -HOUSE.hz; r = HOUSE.hz;
    if (Math.abs(axis) < 1e-8) { if (p < q || p > r) return null; }
    else {
      var ta3 = (q - p) / axis, tb3 = (r - p) / axis;
      if (ta3 > tb3) { var tt3 = ta3; ta3 = tb3; tb3 = tt3; }
      if (ta3 > t0) t0 = ta3; if (tb3 < t1) t1 = tb3;
      if (t0 > t1) return null;
    }
    return t0;
  }

  // 射线 × 球（猫用：立牌正对镜头时太薄，射线常常打空）
  function raySphere(o, d, c, r) {
    var ox = o.x - c.x, oy = o.y - c.y, oz = o.z - c.z;
    var b = ox * d.x + oy * d.y + oz * d.z;
    var cc = ox * ox + oy * oy + oz * oz - r * r;
    var disc = b * b - cc;
    if (disc < 0) return null;
    var t = -b - Math.sqrt(disc);
    return t >= 0 ? t : (-b + Math.sqrt(disc) >= 0 ? 0 : null);
  }

  /* ==================== 挑一个命中的 ==================== */
  function pick(clientX, clientY) {
    var b = window.__bench;
    if (!b || !b.scene || !b.cam) return null;
    cam = b.cam;
    var rect = b.renderer.domElement.getBoundingClientRect();
    ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    ray.setFromCamera(ndc, cam);
    var o = ray.ray.origin, d = ray.ray.direction;
    var best = null;

    // 1. 已摆放的物品：先用 InstancedMesh 精确打，打不中再用球代理兜底
    //    （花丛本体只有几厘米宽，射线常常从花瓣中间穿过去 —— 球代理好点中得多）
    if (window.ShopV3) {
      var meshes = ShopV3.meshes() || {};
      for (var key in meshes) {
        var m = meshes[key];
        if (!m || !m.visible || !m.count) continue;
        var hits = ray.intersectObject(m, false);
        if (hits.length && (!best || hits[0].distance < best.dist)) {
          best = { dist: hits[0].distance, kind: "item", type: key, obj: ShopV3.slotOf(key, hits[0].instanceId) };
        }
      }
      var objs = (window.Store && Store.island() && Store.island().objs) || [];
      for (var i = 0; i < objs.length; i++) {
        var ob = objs[i];
        var it = window.WorldPlaces ? WorldPlaces.item(ob.type) : null;
        var ir = (it && it.r) || 0.34, ih = (it && it.h) || 0.24;
        var it2 = raySphere(o, d, { x: ob.x, y: ih, z: ob.z }, ir);
        if (it2 != null && (!best || it2 < best.dist)) {
          best = { dist: it2, kind: "item", type: ob.type, obj: ob };
        }
      }
    }
    // 2. 小人：先打合并后的网格，再加一个球代理（好点中）
    if (window.CharsV3 && CharsV3.personRoot) {
      var pr = CharsV3.personRoot();
      if (pr && pr.visible) {
        var ph = ray.intersectObject(pr, true);
        if (ph.length && (!best || ph[0].distance < best.dist)) {
          best = { dist: ph[0].distance, kind: "person" };
        }
        var pp = CharsV3.personPos();
        if (pp) {
          var pt = raySphere(o, d, { x: pp.x, y: .9, z: pp.z }, .55);
          if (pt != null && (!best || pt < best.dist)) best = { dist: pt, kind: "person" };
        }
      }
    }
    // 3. 猫（球形代理，比立牌好点中）
    if (window.CharsV3 && CharsV3.catPos) {
      var cp = CharsV3.catPos();
      if (cp) {
        var ct = raySphere(o, d, { x: cp.x, y: cp.y + .3, z: cp.z }, .42);
        if (ct != null && (!best || ct < best.dist)) best = { dist: ct, kind: "cat" };
      }
    }
    // 4. 房屋
    var hs = houses();
    for (var i = 0; i < hs.length; i++) {
      var t = rayHouse(o, d, hs[i]);
      if (t != null && (!best || t < best.dist)) best = { dist: t, kind: "house", house: hs[i] };
    }
    return best;
  }

  /* ==================== 信息卡 ==================== */
  function ensureCard() {
    if (card) return;
    card = document.createElement("div");
    card.className = "m3-card glass";
    card.setAttribute("role", "status");
    card.style.pointerEvents = "none";
    card.innerHTML = '<div class="m3-card-t"><b class="m3-card-name"></b>' +
      '<button class="m3-card-x" type="button" aria-label="close"></button></div>' +
      '<p class="m3-card-note"></p><p class="m3-card-hint"></p>';
    document.body.appendChild(card);
    cardBody = {
      name: card.querySelector(".m3-card-name"),
      note: card.querySelector(".m3-card-note"),
      hint: card.querySelector(".m3-card-hint"),
      x: card.querySelector(".m3-card-x")
    };
    cardBody.x.innerHTML = window.Icons ? Icons.svg("close", 14) : "×";
    cardBody.x.style.pointerEvents = "auto";
    cardBody.x.onclick = function (e) { e.stopPropagation(); hideCard(); };
  }

  function showCard(hit, cx, cy) {
    ensureCard();
    var en = I18n.isEn();
    var name = "", note = "";
    if (hit.kind === "house") {
      var a = window.WorldAnchors ? WorldAnchors.get(hit.house.id) : null;
      name = a && a.name ? (en ? a.name.en : a.name.zh) : hit.house.id;
      note = TXT("m3.card.house." + hit.house.index);
    } else if (hit.kind === "person") {
      name = TXT("m3.card.person"); note = TXT("m3.card.personNote");
    } else if (hit.kind === "cat") {
      name = TXT("m3.card.cat"); note = TXT("m3.card.catNote");
    } else if (hit.kind === "item") {
      var it = hit.obj || hit.type;
      var id = hit.obj ? hit.obj.type : hit.type;
      name = TXT("i3.item." + id);
      note = TXT("i3.item." + id + "Note");
    }
    if (!name) return;
    cardBody.name.textContent = name;
    cardBody.note.textContent = note;
    cardBody.hint.textContent = TXT("m3.card.hint");
    card.hidden = false;
    // 摆在点击位置旁边，别顶出屏幕
    var w = card.offsetWidth || 240, h = card.offsetHeight || 90;
    var x = cx + 16, y = cy + 16;
    if (x + w > innerWidth - 12) x = cx - w - 16;
    if (y + h > innerHeight - 12) y = cy - h - 16;
    card.style.left = Math.max(12, x) + "px";
    card.style.top = Math.max(12, y) + "px";
  }

  function hideCard() { if (card) card.hidden = true; }

  /* ==================== 点按判定 ==================== */
  function onDown(e) {
    if (e.button != null && e.button !== 0) return;      // 右键不点
    down = { x: e.clientX, y: e.clientY, t: Date.now(), id: e.pointerId };
    dragged = false;
  }
  function onMove(e) {
    if (!down || e.pointerId !== down.id) return;
    if (Math.abs(e.clientX - down.x) > MOVE_LIMIT || Math.abs(e.clientY - down.y) > MOVE_LIMIT) dragged = true;
  }
  function onUp(e) {
    if (!down || (e && e.pointerId != null && e.pointerId !== down.id)) return;
    var wasDrag = dragged;
    var d = down;
    down = null; dragged = false;
    if (!d || wasDrag) return;                            // 拖动不算点击
    if (Date.now() - d.t > TIME_LIMIT) return;
    if (!e || e.button != null && e.button !== 0) return;
    handleClick(e.clientX, e.clientY);
  }

  function handleClick(cx, cy) {
    // 摆放模式：优先看是不是点中了某个格子
    if (window.ShopV3 && ShopV3.isPlacing()) {
      var sid = ShopV3.hitSpot(cx, cy);
      if (sid) { ShopV3.place(sid); hideCard(); return; }
      ShopV3.cancel();
      hideCard();
      return;
    }
    var hit = pick(cx, cy);
    if (!hit) { hideCard(); return; }
    showCard(hit, cx, cy);
  }

  function start() {
    if (started) return;
    var b = window.__bench;
    if (!b || !b.renderer) return;
    started = true;
    el = b.renderer.domElement;
    el.addEventListener("pointerdown", onDown, { passive: true });
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", function () { down = null; dragged = false; });
  }

  window.ClickV3 = {
    start: start,
    pick: pick,
    hideCard: hideCard,
    card: function () { return card; }
  };
})();
