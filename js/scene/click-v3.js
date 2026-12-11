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
  // 远处的小目标在屏幕上可能只有 2 个像素（实测：俯视全景里的小人只有 2.1px 半径），
  // 光靠世界空间的球代理根本点不中 → 再加一层「屏幕空间最小命中半径」。
  var MIN_PX = 16;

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
  // 世界坐标 → 屏幕像素，并算它离点击点多少像素
  function pxOf(rect, clientX, clientY, x, y, z) {
    // 在相机背后 → 不算（背后的点投影出来是镜像位置，会误判）
    // 注意别用「投影深度 > 1」来判断：那只是超出了远裁剪面，
    // 而远景俯视恰恰就是那种情况（小人离相机两百多米）—— 得照样能点中。
    var vz = new T.Vector3(x, y, z).applyMatrix4(cam.matrixWorldInverse).z;
    if (vz > -0.05) return 1e9;
    var v = new T.Vector3(x, y, z).project(cam);
    var sx = rect.left + (v.x + 1) / 2 * rect.width;
    var sy = rect.top + (1 - v.y) / 2 * rect.height;
    return Math.hypot(sx - clientX, sy - clientY);
  }
  // 相机到某个点的距离（屏幕兜底时用来比远近）
  function camDist(x, y, z) {
    return Math.hypot(cam.position.x - x, cam.position.y - y, cam.position.z - z);
  }

  function pick(clientX, clientY) {
    var b = window.__bench;
    if (!b || !b.scene || !b.cam) return null;
    cam = b.cam;
    var rect = b.renderer.domElement.getBoundingClientRect();
    ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    ray.setFromCamera(ndc, cam);
    var o = ray.ray.origin, d = ray.ray.direction;
    var best = null;          // 世界空间命中的最近一个
    var bestPx = 1e9;         // 它在屏幕上离点击点多少像素
    var cand = [];            // 屏幕空间候选：人 / 猫 / 摆件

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
      // 只认商店那几样东西 —— 农区的农具（type="supply"）不是商店物件，
      // 别让它挡住底下那块田（点田要能播种/收割）
      var objs = (window.Store && Store.island() && Store.island().objs) || [];
      objs = objs.filter(function (o) { return o && window.WorldPlaces && WorldPlaces.item(o.type); });
      for (var i = 0; i < objs.length; i++) {
        var ob = objs[i];
        var it = window.WorldPlaces ? WorldPlaces.item(ob.type) : null;
        var ir = (it && it.r) || 0.34, ih = (it && it.h) || 0.24;
        var it2 = raySphere(o, d, { x: ob.x, y: ih, z: ob.z }, ir);
        var it3 = { dist: it2, kind: "item", type: ob.type, obj: ob };
        var ipx = pxOf(rect, clientX, clientY, ob.x, ih, ob.z);
        cand.push({ px: ipx, hit: it3, cd: camDist(ob.x, ih, ob.z) });
        if (it2 != null && (!best || it2 < best.dist)) {
          best = it3; bestPx = ipx;
        }
      }
    }
    // 1b. 农场商店买来的东西（C 轮）：同一种模型是一个 InstancedMesh
    if (window.FarmProps && FarmProps.shopMeshes) {
      var fms = FarmProps.shopMeshes() || [];
      for (var fk = 0; fk < fms.length; fk++) {
        var fm = fms[fk];
        if (!fm || !fm.visible || !fm.count) continue;
        var fhits = ray.intersectObject(fm, false);
        if (fhits.length && (!best || fhits[0].distance < best.dist)) {
          best = { dist: fhits[0].distance, kind: "farmitem", model: fm.userData.farmShop, point: fhits[0].point };
        }
        // 射线没打中（点在水井中间的空当）→ 用球代理兜底
        var fnr = FarmProps.nearest(fm.userData.farmShop, o, d);
        if (fnr) {
          // 代理球：按模型大小来（大谷仓 4.8m 宽，代理不能太小）
          var fr = Math.max(1.2, Math.min(2.2, (FarmProps.sizeOf ? FarmProps.sizeOf(fm.userData.farmShop).w : 2) / 2));
          var fds = raySphere(o, d, fnr, fr);
          if (fds != null && (!best || fds < best.dist)) {
            best = { dist: fds, kind: "farmitem", model: fm.userData.farmShop, point: { x: fnr.x, y: fnr.y, z: fnr.z } };
          }
        }
      }
    }
    // 2. 小人：先打合并后的网格，再加一个球代理（好点中）
    if (window.CharsV3 && CharsV3.personRoot) {
      var pr = CharsV3.personRoot();
      if (pr && pr.visible) {
        var ph = ray.intersectObject(pr, true);
        var pp = CharsV3.personPos();
        var ppx = pp ? pxOf(rect, clientX, clientY, pp.x, .9, pp.z) : 1e9;
        var pt = pp ? raySphere(o, d, { x: pp.x, y: .9, z: pp.z }, .55) : null;
        var phit = { dist: pt, kind: "person", px: ppx };
        cand.push({ px: ppx, hit: phit, cd: pp ? camDist(pp.x, .9, pp.z) : 1e9 });
        if (ph.length && (!best || ph[0].distance < best.dist)) {
          best = { dist: ph[0].distance, kind: "person" }; bestPx = ppx;
        }
        if (pt != null && (!best || pt < best.dist)) {
          best = { dist: pt, kind: "person" }; bestPx = ppx;
        }
      }
    }
    // 3. 猫（球形代理，比立牌好点中）—— 藏起来了就点不到（跟小人一样）
    if (window.CharsV3 && CharsV3.catPos) {
      var cp = CharsV3.catPos();
      var croot = window.CharsV3.catRoot ? CharsV3.catRoot() : null;
      if (cp && (!croot || croot.visible)) {
        var ct = raySphere(o, d, { x: cp.x, y: cp.y + .3, z: cp.z }, .42);
        var cpx = pxOf(rect, clientX, clientY, cp.x, cp.y + .3, cp.z);
        cand.push({ px: cpx, hit: { dist: ct, kind: "cat" }, cd: camDist(cp.x, cp.y + .3, cp.z) });
        if (ct != null && (!best || ct < best.dist)) { best = { dist: ct, kind: "cat" }; bestPx = cpx; }
      }
    }
    // 4. 房屋
    var hs = houses();
    for (var i = 0; i < hs.length; i++) {
      var t = rayHouse(o, d, hs[i]);
      if (t != null && (!best || t < best.dist)) best = { dist: t, kind: "house", house: hs[i] };
    }

    // 5. 屏幕空间兜底：小人 / 猫 / 摆件在远处只有几个像素，
    //    离得近但点偏了两三像素就点不中 → 「离点击点多少像素内算命中」再兜一层。
    //    优先级：人 > 猫 > 摆件 > 房子。
    //    远景里人和猫可能只差三四个像素，光按「离点击点近」判会点成猫 ——
    //    用户要的是「点小人」，所以人排第一。
    var RANK = { person: 0, cat: 1, item: 2 };
    var near = [];
    for (var ci = 0; ci < cand.length; ci++) {
      var cc = cand[ci];
      if (cc && cc.hit && cc.px <= MIN_PX) near.push(cc);
    }
    near.sort(function (a, b) {
      var ra = RANK[a.hit.kind], rb = RANK[b.hit.kind];
      if (ra === undefined) ra = 9;
      if (rb === undefined) rb = 9;
      return ra !== rb ? ra - rb : a.px - b.px;
    });
    window.__lastCand = cand;          // 调试用：最近一次点按的屏幕候选
    var c0 = near[0];
    if (c0) {
      var h2 = c0.hit;
      // 射线没打中代理球时 dist 是 null → 补一个（相机距离），别把 null 传出去
      if (h2.dist == null) {
        if (h2.kind === "person") {
          var pp2 = CharsV3.personPos();
          h2.dist = pp2 ? camDist(pp2.x, .9, pp2.z) : 1e9;
        } else h2.dist = c0.cd;
      }
      if (!best) return h2;            // 射线啥都没打中 → 就是它
      if (best.kind === "house") {
        // 房子是大目标；用户点在小人旁边就是想点小人。
        // 但如果小人明显在房子后面，还是算房子。
        if (h2.dist < best.dist * 1.2) return h2;
      } else if (RANK[h2.kind] < RANK[best.kind]) {
        return h2;                      // 人 > 猫 > 摆件
      } else if (RANK[h2.kind] === RANK[best.kind] && c0.px < bestPx) {
        return h2;                      // 同类：屏幕上更近的那个赢
      }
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
  /* 触屏的「轻点」判定和鼠标不一样：
     浏览器自己知道这次是不是轻点 —— 只有真的轻点（没长按、没拖）才合成 click 事件。
     所以触屏的点击一律等 click 事件来做判定；
     鼠标还是用 pointerup（要区分左右键、要自己判断长按）。 */
  var pendingTap = null;      // 触屏：等 click 事件确认的这一次轻点
  var suppressClick = false;  // 触屏：这一次是拖动 → 后面那个 click 不算数
  var tapTimer = 0;
  function onDown(e) {
    if (e.button != null && e.button !== 0) return;      // 右键不点
    // 新的一次按下：把上一次的残留清掉（否则上一次没等到 click 的轻点会串到这一次）
    pendingTap = null; suppressClick = false;
    if (tapTimer) { clearTimeout(tapTimer); tapTimer = 0; }
    down = { x: e.clientX, y: e.clientY, t: Date.now(), id: e.pointerId, touch: e.pointerType === "touch" };
    dragged = false;
  }
  function onMove(e) {
    // 开田模式：高亮方块跟着光标走（不用按着鼠标）
    if (window.FarmV3 && FarmV3.picking() && FarmV3.hoverAt) FarmV3.hoverAt(e.clientX, e.clientY);
    if (!down || e.pointerId !== down.id) return;
    if (Math.abs(e.clientX - down.x) > MOVE_LIMIT || Math.abs(e.clientY - down.y) > MOVE_LIMIT) dragged = true;
  }
  function onUp(e) {
    if (!down || (e && e.pointerId != null && e.pointerId !== down.id)) return;
    var wasDrag = dragged;
    var d = down;
    down = null; dragged = false;
    if (!d) return;
    if (d.touch) {
      /* 触屏：**不看**「按住多久」。
         主线程一忙（手机上掉一帧），pointerup 会晚好几秒才派发，
         拿时间差判断就会把「轻点」误判成「长按」→ 点击直接被丢掉 ——
         手机上「点小人没反应」「点地面走不过去」就是这么来的。
         浏览器自己知道这次是不是轻点：只有真的轻点才合成 click 事件。 */
      if (wasDrag) { suppressClick = true; return; }      // 拖动不算点击
      pendingTap = { x: e.clientX, y: e.clientY };
      if (tapTimer) clearTimeout(tapTimer);
      tapTimer = setTimeout(function () {                   // 浏览器万一不发 click，1.2 秒后照常算点击
        tapTimer = 0;
        if (!pendingTap) return;
        var p = pendingTap; pendingTap = null;
        handleClick(p.x, p.y, true);
      }, 1200);
      return;
    }
    if (wasDrag) return;                                   // 拖动不算点击
    if (Date.now() - d.t > TIME_LIMIT) return;             // 鼠标：长按不算点击
    if (!e || e.button != null && e.button !== 0) return;
    handleClick(e.clientX, e.clientY, false);
  }
  /* 浏览器合成的 click：触屏轻点的最终判定（长按不会发 click，拖动会被上面的标记挡掉） */
  function onClickEvt(e) {
    if (suppressClick) { suppressClick = false; return; }
    if (!pendingTap) return;
    var p = pendingTap; pendingTap = null;
    if (tapTimer) { clearTimeout(tapTimer); tapTimer = 0; }
    handleClick(p.x, p.y, true);
  }

  // 地面：镇子里的草是平的（y=0，只有农田下沉 0.22）→ 射线和 y=0 平面求交
  function groundAt(cx, cy) {
    var b = window.__bench;
    if (!b || !b.cam) return null;
    var rect = b.renderer.domElement.getBoundingClientRect();
    ndc.x = ((cx - rect.left) / rect.width) * 2 - 1;
    ndc.y = -((cy - rect.top) / rect.height) * 2 + 1;
    ray.setFromCamera(ndc, b.cam);
    var o = ray.ray.origin, d = ray.ray.direction;
    if (d.y > -1e-4) return null;                 // 朝上或平行 → 没有地面交点
    var t = -o.y / d.y;
    if (t <= 0) return null;
    return { x: o.x + d.x * t, z: o.z + d.z * t, dist: t };
  }

  function handleClick(cx, cy, isTouch) {
    // M5：在屋里的时候，室外这一套点按（弹信息卡 / 农田 / 摆放格子）全不生效
    if (window.IndoorV3 && IndoorV3.active()) {
      hideCard();
      // M5 第 3 步：专注模式下点小人 → 她头顶冒一句话（先于「点地面走过去」）
      if (IndoorV3.focusOn && IndoorV3.focusOn() && IndoorV3.focusTap) {
        var hitPerson = false;
        if (window.CharsV3 && CharsV3.personRoot) {
          var pr = CharsV3.personRoot();
          if (pr && pr.visible) {
            var pp0 = CharsV3.personPos ? CharsV3.personPos() : null;
            if (pp0) {
              var bench = window.__bench;
              if (!bench) return;
              var r = bench.renderer.domElement.getBoundingClientRect();
              // **用屋里的相机**（bench.cam 是室外的 —— 屋里点人用错相机就打不中）
              var cam = bench.cam;
              if (IndoorV3 && IndoorV3.cam) { var ic = IndoorV3.cam(); if (ic) cam = ic; }   // 屋里用屋里那只相机（cam 是函数）
              ndc.x = ((cx - r.left) / r.width) * 2 - 1;
              ndc.y = -((cy - r.top) / r.height) * 2 + 1;
              ray.setFromCamera(ndc, cam);
              if (ray.intersectObject(pr, true).length) hitPerson = true;
              if (!hitPerson) {
                // 屏幕空间兜底：离小人身体中心 48 像素内也算点到（跟室外一样好点中）
                var v = new T.Vector3(pp0.x, 1.0, pp0.z).project(cam);
                var sx = r.left + (v.x + 1) / 2 * r.width, sy = r.top + (1 - v.y) / 2 * r.height;
                if (Math.hypot(sx - cx, sy - cy) < 48) hitPerson = true;
              }
            }
          }
        }
        if (hitPerson) {
          if (window.CharsV3 && CharsV3.noteClick) CharsV3.noteClick();
          IndoorV3.focusTap();
          return;
        }
      }
      // M5 第 5 步：专注时点椅子/书桌 → 走回去坐好；点地面 → 走过去（不自动回椅子）
      if (IndoorV3.focusOn && IndoorV3.focusOn()) {
        var fid = IndoorV3.hitFurn ? IndoorV3.hitFurn(cx, cy) : null;
        if (fid === 'chair' || fid === 'desk') {
          if (window.CharsV3 && CharsV3.noteClick) CharsV3.noteClick();
          if (IndoorV3.focusSit) IndoorV3.focusSit();
          return;
        }
        // 点地面 → 站起来走过去（**不自动回椅子**）
        if (IndoorV3.focusUnsit) IndoorV3.focusUnsit();
      }
      // M5 第 1b 步：屋里点地面 → 小人走过去（家具和墙挡路）
      if (window.CharsV3 && CharsV3.noteClick) CharsV3.noteClick();
      if (window.CharsV3 && CharsV3.walkTo) {
        var ig = IndoorV3.groundAt(cx, cy);
        if (ig) CharsV3.walkTo(ig.x, ig.z);
      }
      return;
    }
    // 商店摆放模式（C 轮）：点一个能放的格子 → 放下去（放下那一刻才扣钱）
    if (window.FarmV3 && FarmV3.shopMode && FarmV3.shopMode()) {
      var sp = FarmV3.pickAt(cx, cy);
      if (sp) {
        FarmV3.stopPick();
        document.dispatchEvent(new CustomEvent("farm:spot", { detail: { cell: sp.cell, rot: sp.rot } }));
      } else {
        // 点空白 → 取消摆放：什么都不扣（家园面板会自己回到田地层）
        document.dispatchEvent(new CustomEvent("farm:place-cancel", { detail: {} }));
      }
      hideCard();
      return;
    }
    // 开田模式：点田片区里的空地 → 交给农场玩法（farm-ui.js 弹窗问价格）
    if (window.FarmV3 && FarmV3.picking()) {
      var fc = FarmV3.pickAt(cx, cy);
      if (fc) {
        FarmV3.stopPick();
        document.dispatchEvent(new CustomEvent("farm:site", { detail: { cell: fc.cell, rot: fc.rot } }));
      } else {
        FarmV3.noRoom();
      }
      hideCard();
      return;
    }
    // 摆放模式：优先看是不是点中了某个格子
    if (window.ShopV3 && ShopV3.isPlacing()) {
      if (window.FarmV3 && FarmV3.picking()) FarmV3.stopPick();
      var sid = ShopV3.hitSpot(cx, cy);
      if (sid) { ShopV3.place(sid); hideCard(); return; }
      ShopV3.cancel();
      hideCard();
      return;
    }
    // 任何一次点击都算「有人在操作」→ 重置小人站着不动的计时
    if (window.CharsV3 && CharsV3.noteClick) CharsV3.noteClick();
    var hit = pick(cx, cy);
    // 农场商店买来的东西：点一下 → 问要不要「收起」
    if (hit && hit.kind === "farmitem") {
      var fit = (window.FarmProps && FarmProps.itemNear) ? FarmProps.itemNear(hit.model, hit.point.x, hit.point.z) : null;
      if (fit) {
        document.dispatchEvent(new CustomEvent("farm:item", { detail: { id: fit.id, model: hit.model } }));
        hideCard();
        return;
      }
    }
    if (hit) {
      showCard(hit, cx, cy);
      // 手机上「轻点小人」= 镜头平滑回到小人（电脑上留给双击，鼠标单击还是出信息卡）
      if (hit.kind === "person" && isTouch) {
        if (window.IslandV3 && IslandV3.focusPerson) IslandV3.focusPerson();
      }
      return;
    }
    // 点到一块田：播种 / 看进度 / 收割，都交给农场玩法
    if (window.FarmV3 && FarmV3.hitField) {
      var fid = FarmV3.hitField(cx, cy);
      if (fid) {
        document.dispatchEvent(new CustomEvent("farm:field", { detail: { id: fid } }));
        hideCard();
        return;
      }
    }
    // 没点中任何东西 → 当成点地面：小人走过去，到那儿停下站着
    var g = groundAt(cx, cy);
    if (g && window.CharsV3 && CharsV3.walkTo) {
      if (CharsV3.walkTo(g.x, g.z)) { hideCard(); return; }
    }
    hideCard();
  }

  function start() {
    if (started) return;
    var b = window.__bench;
    if (!b || !b.renderer) return;
    started = true;
    el = b.renderer.domElement;
    el.addEventListener("pointerdown", onDown, { passive: true });
    el.addEventListener("click", onClickEvt);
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
