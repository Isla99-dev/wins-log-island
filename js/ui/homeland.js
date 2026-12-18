/*
 * 「家园」入口和面板（界面外壳）：左边导航的第 4 个按钮 → 面板
 *   我的家园：左边四层（形象 / 小屋 / 田地 / 办公室），右边这一层的预览 + 装扮卡片 + 底部主按钮
 *   串门：邻居排行（排序切换，我自己置顶）→ 拜访 = 只读视图（四层 + 点赞 + 留一句话，只有界面）
 * 数据全是假的，在 js/data/homeland-fake.js（window.HomelandData）；「邻居可见」开关存在 Store（meta）。
 * 电脑：面板在导航右边；手机竖屏：从底部标签栏上方弹出；手机横屏：从右边滑出，不挡小岛。
 * 面板自己生成 DOM，样式在 css/homeland.css。不碰相机、手势、小人、室内。
 */
var Homeland = (function () {
  var D = window.HomelandData;
  var T = function (k, p) { return HomeI18n.t(k, p); };
  var S = { open: false, tab: "mine", layer: "cabin", sort: "wins", visit: null, vlayer: "farm", liked: {}, noting: false, noteText: "", note: "", series: "kenney", fitem: null, cat: "all", fview: "iso", fscroll: { grid: 0, main: 0 }, _fb: false, farmView: "layer", farmItem: null, fcat: "all", farmShot: null, farmShotAt: 0 };
  var LAYERS = ["avatar", "cabin", "farm", "office"];
  var root, scrim, navBtn;

  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  function pad(n) { return n < 10 ? "0" + n : "" + n; }
  function dur(min, short) {
    var h = Math.floor(min / 60), m = min % 60;
    if (short) return T("hl.durShort", { h: h, m: pad(m) });
    if (!h) return T("hl.durMin", { m: m });
    return T("hl.dur", { h: h, m: pad(m) });
  }
  function statusText(st) { return T("hl.status." + st.k, { n: st.n }); }
  function phoneLand() { return window.matchMedia && matchMedia("(orientation: landscape) and (max-height: 500px)").matches; }
  function portrait() { return document.body.classList.contains("layout-portrait"); }

  /* ---------------- 线条图标（24×24） ---------------- */
  var IC = {
    avatar: '<circle cx="12" cy="8" r="3.6"/><path d="M4.5 20c.6-4 3.6-6.3 7.5-6.3s6.9 2.3 7.5 6.3"/>',
    cabin: '<path d="M3 11l9-7 9 7v9H3z"/><path d="M9.5 20v-5h5v5"/>',
    farm: '<path d="M3 8c3-2 6 2 9 0s6-2 9 0M3 13c3-2 6 2 9 0s6-2 9 0M3 18c3-2 6 2 9 0s6-2 9 0"/>',
    office: '<rect x="3.5" y="8" width="17" height="11.5" rx="2.2"/><path d="M9 8V6a1.5 1.5 0 0 1 1.5-1.5h3A1.5 1.5 0 0 1 15 6v2M3.5 13.5h17"/>',
    homeHeart: '<path d="M3 11l9-7 9 7v9H3z"/><path d="M12 17.2c-2.2-1.5-3-2.6-3-3.7a1.7 1.7 0 0 1 3-.9 1.7 1.7 0 0 1 3 .9c0 1.1-.8 2.2-3 3.7z" fill="currentColor" stroke="none"/>',
    close: '<path d="M6 6l12 12M18 6 6 18"/>',
    back: '<path d="M14.5 5.5 8 12l6.5 6.5"/>',
    bag: '<path d="M5 8h14l-1 12H6zM9 8V6.5a3 3 0 0 1 6 0V8"/>',
    lock: '<rect x="5" y="10.5" width="14" height="9.5" rx="2.2"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/>'
  };
  function ico(n, s) { return '<svg class="hp-ico" width="' + (s || 20) + '" height="' + (s || 20) + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + IC[n] + '</svg>'; }

  /* ---------------- 插画（原创的简单色块，之后换真截图） ---------------- */
  var ART = {
    cabin: '<svg viewBox="0 0 420 170" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><rect width="420" height="170" fill="#f6e4c0"/><rect y="92" width="420" height="78" fill="#e4b97f"/><rect x="168" y="14" width="86" height="64" rx="3" fill="#fbf1dc"/><rect x="175" y="21" width="72" height="50" fill="#bddff0"/><rect x="26" y="70" width="118" height="70" rx="14" fill="#d98a7c"/><rect x="26" y="62" width="48" height="16" rx="7" fill="#fbf1dc"/><ellipse cx="190" cy="136" rx="52" ry="12" fill="#8fb0a0"/><rect x="262" y="104" width="118" height="12" fill="#bb8350"/><rect x="326" y="78" width="46" height="28" rx="4" fill="#5d6c80"/><rect x="288" y="82" width="9" height="22" rx="4" fill="#e9b45a"/></svg>',
    avatar: '<svg viewBox="0 0 420 170" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><rect width="420" height="170" fill="#cfe4ee"/><rect y="118" width="420" height="52" fill="#a9cf6a"/><circle cx="210" cy="64" r="30" fill="#f7e3d6"/><path d="M178 60c0-24 20-34 33-34s33 10 33 34c-8-8-14-12-33-12s-25 4-33 12z" fill="#2b2b33"/><circle cx="199" cy="68" r="3" fill="#3a3440"/><circle cx="221" cy="68" r="3" fill="#3a3440"/><path d="M204 78q6 5 12 0" stroke="#3a3440" stroke-width="2.4" fill="none" stroke-linecap="round"/><rect x="186" y="94" width="48" height="52" rx="14" fill="#d98a4c"/></svg>',
    office: '<svg viewBox="0 0 420 170" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><rect width="420" height="170" fill="#e3e9ee"/><rect y="100" width="420" height="70" fill="#c9d2dc"/><rect x="40" y="26" width="92" height="56" rx="3" fill="#fbf7ee"/><rect x="50" y="38" width="46" height="5" fill="#7c90a8"/><rect x="50" y="50" width="64" height="5" fill="#b8c4d2"/><rect x="50" y="62" width="34" height="5" fill="#b8c4d2"/><rect x="150" y="96" width="220" height="16" rx="3" fill="#a98b6c"/><rect x="190" y="52" width="86" height="46" rx="5" fill="#46566c"/><rect x="196" y="58" width="74" height="34" rx="2" fill="#8fa6c0"/><rect x="226" y="98" width="14" height="6" fill="#46566c"/><rect x="316" y="76" width="9" height="22" rx="4" fill="#e9b45a"/><rect x="312" y="62" width="26" height="14" rx="6" fill="#e9b45a"/></svg>'
  };
  function farmGrid(plots) {
    var h = '<div class="hp-farm" aria-hidden="true">';
    for (var i = 0; i < plots.length; i++) h += '<i class="pl pl-' + plots.charAt(i) + '"></i>';
    return h + "</div>";
  }
  function avatarBig(color, ch) { return '<span class="hp-av" style="background:' + color + '">' + esc(ch) + "</span>"; }

  /* ---------------- 小屋：家具目录（M5 第 2 步 · 商品化） ---------------- */
  /* 目录数据在 js/data/furniture-catalog.js；缩略图在 js/data/furn-thumbs.js（第一次进这一栏才加载）；
     详情页的大图是实时渲染的（js/ui/furn-view.js：和屋里同一套灯 + 调色），打开详情时才画。
     模型本身页面一打开就在取（进小屋要用），所以打开面板不会因此变慢。 */
  var SERIES_UI = {
    kenney: { ico: "chair", name: "furn.series.kenney" },
    kaykit: { ico: "building", name: "furn.series.kaykit" },
    sjolle: { ico: "sprout", name: "furn.series.sjolle" }
  };
  var VIEWS = ["iso", "front", "side", "back"];
  var THUMB_STATE = 0;              // 0 没开始 · 1 加载中 · 2 好了 · 3 失败
  function ensureThumbs() {
    if (THUMB_STATE) return;
    THUMB_STATE = 1;
    var s = document.createElement("script");
    s.src = "js/data/furn-thumbs.js"; s.async = true;
    s.onload = function () { THUMB_STATE = 2; if (S.open) render(); };
    s.onerror = function () { THUMB_STATE = 3; if (S.open) render(); };
    document.head.appendChild(s);
  }
  function lico(name, size) { return (window.Icons && Icons.svg) ? Icons.svg(name, size) : ""; }
  function nm(it) { return I18n.isEn() ? (it.nameEn || it.nameZh) : (it.nameZh || it.nameEn); }
  function thumbBox(id, cls) {
    var m = window.FURN_THUMBS, u = m && m[id];
    return '<span class="hp-thumb ' + (cls || "") + '">' + (u ? '<img src="' + esc(u) + '" alt="" decoding="async">' : "") + "</span>";
  }
  /* 这一系列里有哪些分类（按目录里的固定顺序） */
  function catsOf(series) {
    var C = window.FurnitureCatalog, seen = {}, out = [];
    if (!C) return out;
    C.bySeries(series).forEach(function (it) { seen[it.cat] = 1; });
    C.cats().forEach(function (c) { if (seen[c]) out.push(c); });
    return out;
  }
  /* 「进入小屋 / 在岛上看看」：小屋这一栏把它们收成两颗小按钮放在顶上，把高度让给列表 */
  function miniActions() {
    return '<span class="hp-minis"><button type="button" class="hp-mini" data-act="go" data-go="enter">' + esc(T("hl.go.cabin")) + "</button>" +
      '<button type="button" class="hp-mini" data-act="look">' + esc(T("hl.look")) + "</button></span>";
  }
  function furnGrid() {
    var C = window.FurnitureCatalog;
    var h = '<div class="hp-frow"><div class="hp-sertabs" role="tablist" aria-label="' + esc(T("furn.shop.title")) + '">';
    Object.keys(SERIES_UI).forEach(function (k) {
      var u = SERIES_UI[k];
      h += '<button type="button" role="tab" class="hp-sertab' + (S.series === k ? " on" : "") + '" data-series="' + k + '" aria-selected="' + (S.series === k) + '">' + lico(u.ico, 18) + "<span>" + esc(T(u.name)) + "</span></button>";
    });
    h += '</div><span class="hp-sp"></span>' + miniActions() + "</div>";
    var all = C.bySeries(S.series), cats = catsOf(S.series);
    if (S.cat !== "all" && cats.indexOf(S.cat) < 0) S.cat = "all";
    var show = S.cat === "all" ? all : all.filter(function (it) { return it.cat === S.cat; });
    h += '<div class="hp-frow"><div class="hp-cats" role="tablist" aria-label="' + esc(T("furn.shop.cat")) + '">';
    h += '<button type="button" role="tab" class="hp-catchip' + (S.cat === "all" ? " on" : "") + '" data-cat="all" aria-selected="' + (S.cat === "all") + '">' + esc(T("furn.cat.all")) + "</button>";
    cats.forEach(function (c) {
      h += '<button type="button" role="tab" class="hp-catchip' + (S.cat === c ? " on" : "") + '" data-cat="' + c + '" aria-selected="' + (S.cat === c) + '">' + esc(T("furn.cat." + c)) + "</button>";
    });
    h += '</div><span class="hp-sp"></span><span class="hp-fcount">' + esc(T("furn.shop.seriesCount", { series: T("furn.series." + S.series), n: show.length })) + "</span></div>";
    h += '<div class="hp-fgrid">';
    show.forEach(function (it) {
      h += '<button type="button" class="hp-fcard" data-act="fitem" data-id="' + esc(it.id) + '">' + thumbBox(it.thumb) +
        "<b>" + esc(nm(it)) + '</b><span class="pr"><i class="coin"></i>' + it.price + "</span>" +
        '<span class="hp-fpeek" aria-hidden="true">' + lico("eye", 15) + "</span></button>";
    });
    h += "</div>";
    return h;
  }
  function furnDetail(it) {
    function row(k, v) { return "<div><dt>" + esc(k) + "</dt><dd>" + esc(v) + "</dd></div>"; }
    var h = '<div class="hp-fdetail">';
    h += '<div class="hp-frow"><button type="button" class="hp-fback" data-act="fback">' + ico("back", 18) + "<span>" + esc(T("furn.shop.back")) + "</span></button>";
    h += '<span class="hp-sp"></span>' + miniActions() + "</div>";
    h += '<div class="hp-fd-wrap"><div class="hp-fd-left">';
    h += '<div class="hp-fd-stage" data-fid="' + esc(it.id) + '">' + thumbBox(it.thumb, "hp-thumb--big") + "</div>";
    h += '<div class="hp-fd-views" role="group" aria-label="' + esc(T("furn.view.label")) + '">';
    VIEWS.forEach(function (v) {
      h += '<button type="button" class="hp-viewbtn' + (S.fview === v ? " on" : "") + '" data-view="' + v + '">' + esc(T("furn.view." + v)) + "</button>";
    });
    h += "</div></div>";
    h += '<div class="hp-fd-info"><h4>' + esc(nm(it)) + '<span class="hp-fd-price"><i class="coin"></i>' + esc(T("furn.shop.coins", { n: it.price })) + "</span></h4>";
    h += '<dl class="hp-fd-list">';
    h += row(T("furn.shop.series"), T("furn.series." + it.series));
    h += row(T("furn.shop.cat"), T("furn.cat." + it.cat));
    h += row(T("furn.shop.place"), T("furn.place." + it.place));
    h += row(T("furn.shop.cells"), T("furn.shop.cellsVal", { w: it.cells[0], d: it.cells[1] }));
    h += row(T("furn.shop.size"), T("furn.shop.sizeVal", { w: it.size[0].toFixed(2), h: it.size[1].toFixed(2), d: it.size[2].toFixed(2) }));
    h += row(T("furn.shop.license"), it.license);
    h += row(T("furn.shop.source"), it.source);
    h += row(T("furn.shop.modelId"), it.id);
    h += "</dl>";
    h += '<p class="hp-fd-state">' + esc(T(it.inRoom ? "furn.shop.inRoom" : "furn.shop.notInRoom")) + "</p>";
    h += "</div></div>";
    h += '<div class="hp-fd-actions"><button type="button" class="hp-primary" disabled>' + esc(T("furn.shop.soon")) + "</button>";
    h += '<p class="hp-fd-note">' + esc(T("furn.shop.soonNote")) + "</p></div>";
    h += "</div>";
    return h;
  }
  function furnView() {
    ensureThumbs();
    var C = window.FurnitureCatalog;
    if (!C) return '<div class="hp-furn"><p class="hp-fhint">' + esc(T("furn.shop.loading")) + "</p></div>";
    var it = S.fitem ? C.item(S.fitem) : null;
    return '<div class="hp-furn">' + (it ? furnDetail(it) : furnGrid()) + "</div>";
  }
  /* 详情页的大图：把实时渲染的画布挂进舞台（模型还没取回来 / 没有这个模型时，留着缩略图） */
  function mountStage() {
    var st = root && root.querySelector(".hp-fd-stage");
    var F = window.FurnView;
    if (!st || !F) return;
    var id = st.dataset.fid;
    F.source(st.dataset.fsrc || "furn");          // 家具 / 农场模型：同一套查看器
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    var w = Math.max(160, Math.round(st.clientWidth * dpr)), h = Math.max(160, Math.round(st.clientHeight * dpr));
    function draw() {
      if (!F.has(id)) return;
      st.innerHTML = "";
      st.appendChild(F.canvas());
      F.show(id, S.fview);
    }
    F.setSize(w, h, 2);
    if (F.ready()) { draw(); return; }
    F.whenLoaded(function (ok) { if (ok && root.contains(st)) draw(); });
  }
  /* ---------------- 我的家园 ---------------- */
  function switchHtml(on, act, layer, label) {
    return '<span class="hp-swrow"><span class="hp-swlabel">' + esc(label) + '</span><button type="button" class="hp-sw' + (on ? " on" : "") + '" role="switch" aria-checked="' + on + '" aria-label="' + esc(label) + '" data-act="' + act + '" data-layer="' + layer + '"><i></i></button></span>';
  }
  function itemCards(layer) {
    return (D.items[layer] || []).map(function (it) {
      return '<div class="hp-card"><span class="sw" style="background:' + it.c + '"></span><b>' + esc(T("hl.item." + it.k)) + '</b><span class="pr"><i class="coin"></i>' + it.p + "</span></div>";
    }).join("");
  }
  function layerArt(layer) {
    if (layer === "farm") return '<div class="hp-art hp-art--farm">' + farmGrid(D.farmPlots) + "</div>";
    return '<div class="hp-art">' + ART[layer] + "</div>";
  }
  function mineBody() {
    var L = S.layer;
    var go = L === "cabin" ? "enter" : L === "avatar" ? "island" : L;
    var h = '<div class="hp-main"><aside class="hp-side"><nav class="hp-layers" aria-label="' + esc(T("hl.title")) + '">';
    LAYERS.forEach(function (k) { h += '<button type="button" class="hp-layer' + (k === L ? " on" : "") + '" data-layer="' + k + '">' + ico(k) + "<span>" + esc(T("hl.layer." + k)) + "</span></button>"; });
    h += "</nav>";
    // 田地层的「装扮田地」卡片区本身就是商店 —— 不要再给一个商店入口（重复）
    if (L !== "farm") h += '<div class="hp-shopbox"><p>' + esc(T("hl.shopHint." + L)) + '</p><button type="button" class="hp-shopbtn" data-act="shop">' + ico("bag", 18) + "<span>" + esc(T("hl.shop." + L)) + "</span></button></div>";
    h += "</aside>";
    h += '<div class="hp-content"><div class="hp-pills">';
    LAYERS.forEach(function (k) { h += '<button type="button" class="hp-pill' + (k === L ? " on" : "") + '" data-layer="' + k + '">' + esc(T("hl.layer." + k)) + "</button>"; });
    h += '</div><div class="hp-lhead"><div class="hp-ltitle"><h3>' + esc(T("hl.layer." + L)) + "</h3><p>" + esc(T("hl.sub." + L)) + "</p></div>";
    h += switchHtml(Store.homeVis(L), "vis", L, T("hl.visible"));
    if (L !== "farm") h += '<button type="button" class="hp-shopbtn hp-shop-m" data-act="shop"><span>' + esc(T("hl.shop")) + "</span></button>";
    h += "</div>";
    if (L === "office") h += '<div class="hp-lhead hp-lhead--sub">' + switchHtml(Store.officeShowTasks(), "tasks", L, T("hl.officeTasks")) + "</div>";
    if (L === "cabin") h += furnView();
    else if (L === "farm") h += (S.farmView === "detail" ? farmDetailWrap(S.farmItem) : farmLayerHtml());
    else if (L === "avatar" && window.IslanderV3) {
      h += '<h4 class="hp-h4">' + esc(T("hl.dress." + L)) + '</h4><div data-islander></div>';
    } else {
      h += '<div class="hp-prevwrap">' + layerArt(L) + '<span class="hp-tag">' + esc(T("hl.preview")) + "</span></div>";
      h += '<h4 class="hp-h4">' + esc(T("hl.dress." + L)) + '</h4><div class="hp-cards">' + itemCards(L) + "</div>";
    }
    if (S.note) h += '<p class="hp-note" role="status">' + esc(T(S.note)) + "</p>";
    if (L !== "cabin" && !(L === "farm" && S.farmView === "detail")) {   // 「去田地」只在列表页，不在详情页
      h += '<div class="hp-actions"><button type="button" class="hp-primary" data-act="go" data-go="' + go + '">' + esc(T("hl.go." + L)) + "</button>";
      h += "</div>";
    }
    h += "</div></div>";
    return h;
  }

  /* ---------------- 串门（排行） ---------------- */
  function sorted() {
    var all = [D.me].concat(D.neighbors);
    var by = S.sort;
    all = all.map(function (p, i) { return { p: p, i: i }; });
    all.sort(function (a, b) {
      var d = by === "wins" ? b.p.wins - a.p.wins : by === "focus" ? b.p.focus - a.p.focus : a.p.lastSeen - b.p.lastSeen;
      return d || a.i - b.i;
    });
    return all.map(function (x, r) { return { p: x.p, rank: r + 1 }; });
  }
  function squares(open) {
    var c = ["cabin", "farm", "office"], h = '<span class="hp-sq" aria-hidden="true">';
    for (var i = 0; i < 3; i++) h += '<i class="' + c[i] + (open[i] ? " on" : "") + '"></i>';
    return h + "</span>";
  }
  function visitBody() {
    var h = '<div class="hp-list"><div class="hp-sortbar"><span class="hp-sortlabel">' + esc(T("hl.sort")) + "</span>";
    ["wins", "focus", "seen"].forEach(function (k) { h += '<button type="button" class="hp-chip' + (S.sort === k ? " on" : "") + '" data-sort="' + k + '">' + esc(T("hl.sort." + k)) + "</button>"; });
    h += '<span class="hp-legend">' + esc(T("hl.legend")) + '</span></div><div class="hp-cols"><span>' + esc(T("hl.col.rank")) + '</span><span class="c-who">' + esc(T("hl.col.who")) + "</span><span>" + esc(T("hl.col.wins")) + "</span><span>" + esc(T("hl.col.focus")) + "</span><span>" + esc(T("hl.col.open")) + "</span><span></span></div>";
    var rows = sorted();
    var me = rows.filter(function (r) { return r.p === D.me; })[0];
    var rest = rows.filter(function (r) { return r.p !== D.me; });
    [me].concat(rest).forEach(function (r) {
      var p = r.p, mine = p === D.me;
      h += '<div class="hp-row' + (mine ? " me" : "") + (r.rank <= 3 ? " top" : "") + '"><b class="rk">' + r.rank + "</b>" + avatarBig(p.color, p.initial) +
        '<span class="who"><b>' + esc(mine ? T("hl.me") : p.name) + "</b><small>" + esc(statusText(p.status)) + "</small></span>" +
        '<span class="wn"><b>' + p.wins + "</b><small>Wins</small></span>" +
        '<span class="fc">' + esc(dur(p.focus)) + "</span>" + squares(p.open) +
        (mine ? '<span class="hp-mine"><span class="l-full">' + esc(T("hl.mine")) + '</span><span class="l-short">' + esc(T("hl.mineShort")) + '</span></span>' : '<button type="button" class="hp-visit" data-act="visit" data-id="' + p.id + '">' + esc(T("hl.visit")) + "</button>") + "</div>";
    });
    h += '<p class="hp-fake">' + esc(T("hl.fake")) + "</p></div>";
    return h;
  }

  /* ---------------- 拜访（只读） ---------------- */
  function neighbor() { return D.neighbors.filter(function (n) { return n.id === S.visit; })[0]; }
  function visitContent(n) {
    var L = S.vlayer, idx = L === "cabin" ? 0 : L === "farm" ? 1 : L === "office" ? 2 : -1;
    var open = idx < 0 || n.open[idx];
    var h = '<div class="hp-guest" role="status">' + esc(T("hl.v.guest")) + "</div>";
    h += '<div class="hp-lhead hp-lhead--v"><div class="hp-ltitle"><h3>' + esc(T("hl.layer." + L)) + "</h3>";
    if (L === "farm" && open) h += "<p>" + esc(T("hl.v.farmCount", { n: n.plots, h: n.harvested })) + "</p>";
    else if (L === "avatar") h += "<p>" + esc(T("hl.v.avatarNote")) + "</p>";
    h += "</div></div>";
    if (!open) h += '<div class="hp-locked">' + ico("lock", 26) + "<span>" + esc(T("hl.v.locked")) + "</span></div>";
    else if (L === "farm") h += '<div class="hp-art hp-art--farm">' + farmGrid(D.farmPlots) + '</div><p class="hp-legend2">' + esc(T("hl.v.farmLegend")) + "</p>";
    else if (L === "avatar") h += '<div class="hp-art hp-art--av">' + ART.avatar + "</div>";
    else if (L === "office") h += '<div class="hp-art">' + ART.office + '</div><p class="hp-legend2">' + esc(T("hl.v.officeState", { status: statusText(n.status) })) + "</p>";
    else h += '<div class="hp-art">' + ART.cabin + "</div>";
    var liked = !!S.liked[n.id];
    h += '<div class="hp-actions hp-actions--v"><button type="button" class="hp-primary' + (liked ? " liked" : "") + '" data-act="like" aria-pressed="' + liked + '">' + esc(T(liked ? "hl.v.liked" : "hl.v.like")) + '</button><button type="button" class="hp-ghost" data-act="note">' + esc(T("hl.v.note")) + "</button></div>";
    if (S.noting) h += '<form class="hp-noteform" data-act="noteform"><input type="text" maxlength="60" id="hp-note-in" value="' + esc(S.noteText) + '" placeholder="' + esc(T("hl.v.notePh", { name: n.name })) + '"><button type="submit" class="hp-primary">' + esc(T("hl.v.noteSend")) + "</button></form>";
    if (S.note) h += '<p class="hp-note" role="status">' + esc(T(S.note)) + "</p>";
    h += '<button type="button" class="hp-ghost hp-tomine" data-act="tomine">' + esc(T("hl.v.toMine")) + "</button>";
    return h;
  }
  function visitView() {
    var n = neighbor();
    var h = '<div class="hp-main hp-main--v"><aside class="hp-side"><div class="hp-who">' + avatarBig(n.color, n.initial) + '<span><b>' + esc(n.name) + "</b><small>" + esc(statusText(n.status)) + '</small></span></div><div class="hp-stats"><span><small>' + esc(T("hl.col.wins")) + "</small><b>" + n.wins + "</b></span><span><small>" + esc(T("hl.v.focus")) + "</small><b>" + esc(dur(n.focus, true)) + "</b></span></div>";
    h += '<nav class="hp-layers">';
    LAYERS.forEach(function (k) { h += '<button type="button" class="hp-layer' + (k === S.vlayer ? " on" : "") + '" data-vlayer="' + k + '">' + ico(k) + "<span>" + esc(T("hl.layer." + k)) + "</span></button>"; });
    h += "</nav>";
    h += '<p class="hp-sidenote">' + esc(T("hl.v.officeNote")) + "</p>";
    h += '</aside><div class="hp-content"><div class="hp-pills">';
    LAYERS.forEach(function (k) { h += '<button type="button" class="hp-pill' + (k === S.vlayer ? " on" : "") + '" data-vlayer="' + k + '">' + esc(T("hl.layer." + k)) + "</button>"; });
    return h + "</div>" + visitContent(n) + "</div></div>";
  }


  /* ================= 田地层（M5 第 3 步 · C 轮）：真商店 =================
     卡片数据来自 js/game/farm-config.js：SHOP 里的 15 件（建筑 / 围栏 / 动物）+ CROP 里的种子。
     买卖、占格、存档全在 Farm（逻辑层）里，这里只画卡片、转发点击。
     摆东西用**道具格子表**（200000 起，和 A 轮那 15 件模型同一套格子）——
     谷仓 4.79m 宽，1.75m 的开田格子塞不下。 */
  var FARM_PLACING = null;      // 正在摆放的模型 id（取消时回来）

  function farmCfg() { return (window.FarmConfig && FarmConfig.SHOP) || {}; }
  // 线上发布版（github.io）不显示动物这一类：许可还没确认
  function farmShowAnimals() {
    var c = farmCfg();
    return c.ENABLE_ANIMALS_IN_PROD || !/github\.io$/i.test(location.hostname || "");
  }
  var FARM_CATS = [
    { id: "all", nameKey: "hl.farm.catAll" },
    { id: "build", nameKey: "hl.farm.catBuild" },
    { id: "fence", nameKey: "hl.farm.catFence" },
    { id: "animal", nameKey: "hl.farm.catAnimal" },
    { id: "seed", nameKey: "hl.farm.catSeed" }
  ];
  // 真商品：清单在逻辑层（Farm.shopItems()）—— 界面只负责画
  function farmItems() {
    var list = (window.Farm && Farm.shopItems) ? Farm.shopItems() : [];
    return list.filter(function (it) { return !(it.cat === "animal" && !farmShowAnimals()); });
  }
  function farmItem(id) {
    var list = farmItems();
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }
  // 能不能买 + 已拥有多少
  function farmBuyState(it) {
    if (!window.Farm) return { ok: false, why: "coins", owned: 0, max: it.limit };
    if (it.kind === "seed") {
      var inv = Farm.inventoryOf(it.id);
      var okS = Farm.coins() >= it.price;
      return { ok: okS, why: okS ? "" : "coins", owned: inv, max: it.limit };
    }
    var chk = Farm.canBuy(it.id);
    return { ok: chk.ok, why: chk.why, miss: chk.miss, owned: Farm.ownedCount(it.id), max: it.limit };
  }
  function farmWhy(st) {
    if (st.ok) return "";
    if (st.why === "coins") return T("hl.farm.noCoins");
    if (st.why === "limit") return T("hl.farm.full");
    if (st.why === "need") return T("hl.farm.need", { name: T("farm.item." + st.miss) });
    return "";
  }
  /* 缩略图：js/data/farm-thumbs.js（离线渲好的 240×180 透明图，面板要用时才加载）
     —— 和 js/data/furn-thumbs.js 一个做法。 */
  var FARM_THUMB_STATE = 0;      // 0 没开始 · 1 加载中 · 2 好了 · 3 失败
  function ensureFarmThumbs() {
    if (FARM_THUMB_STATE) return;
    FARM_THUMB_STATE = 1;
    var s = document.createElement("script");
    s.src = "js/data/farm-thumbs.js"; s.async = true;
    s.onload = function () { FARM_THUMB_STATE = 2; if (S.open) render(); };
    s.onerror = function () { FARM_THUMB_STATE = 3; if (S.open) render(); };
    document.head.appendChild(s);
  }
  // 商品 id → 能渲的模型 id（种子小麦 → 麦穗）
  function farmModelId(it) {
    if (it.kind === "seed") return it.id === "wheat" ? "wheat1" : it.id;
    return it.id;
  }
  // 缩略图的键（种子卡用麦穗那张）
  function farmThumbKey(it) { return it.kind === "seed" ? "wheat" : it.id; }
  function farmThumb(it, cls) {
    var m = window.FARM_THUMBS, u = m && m[farmThumbKey(it)];
    // 缩略图还没加载出来（文件在取）时，先摆原来的分类图标
    return '<span class="hp-thumb ' + (cls || "") + (u ? "" : " hp-thumb--none") + '">' + (u ? '<img src="' + esc(u) + '" alt="" decoding="async">' : farmIco(it.cat)) + "</span>";
  }
  function farmIco(cat) {
    if (cat === "build") return lico("shopbuild", 26);
    if (cat === "fence") return lico("shopfence", 26);
    if (cat === "animal") return lico("shopanimal", 26);
    return lico("sprout", 26);
  }
  function farmCatChips() {
    var h = '<div class="hp-cats" role="tablist" aria-label="' + esc(T("hl.farm.shopTitle")) + '">';
    FARM_CATS.forEach(function (c) {
      if (c.id === "animal" && !farmShowAnimals()) return;
      h += '<button type="button" role="tab" class="hp-catchip' + (S.fcat === c.id ? " on" : "") + '" data-act="fshop-cat" data-fcat="' + c.id + '" aria-selected="' + (S.fcat === c.id) + '">' + esc(T(c.nameKey)) + "</button>";
    });
    return h + "</div>";
  }
  function farmCard(it) {
    var st = farmBuyState(it);
    var why = farmWhy(st);
    return '<button type="button" class="hp-fcard' + (st.ok ? "" : " is-off") + '" data-act="fshop-item" data-fid="' + esc(it.id) + '"' + (st.ok ? "" : " disabled") + '>' +
      farmThumb(it) +
      "<b>" + esc(T("farm.item." + it.id)) + "</b>" +
      '<span class="pr"><i class="coin"></i>' + it.price + "</span>" +
      (why ? '<span class="hp-fwhy">' + esc(why) + "</span>" : "") +
      '<span class="hp-fpeek" aria-hidden="true">' + lico("eye", 15) + "</span></button>";
  }
  function farmCardsHtml(all) {
    var list = farmItems();
    if (!all && S.fcat !== "all") list = list.filter(function (it) { return it.cat === S.fcat; });
    return list.map(farmCard).join("");
  }
  // 田地层上面的预览：真的田（岛上每一格 + 现在的状态）
  function farmRealGrid() {
    var a = window.Island && Island.farm ? Island.farm() : null;
    var cells = null;
    try { if (a && a.plots) cells = a.plots(); } catch (e) { }
    if (!cells || !cells.length) return farmGrid(D.farmPlots);   // 旧岛没有这套 → 还是假的
    var h = '<div class="hp-farm" aria-hidden="true">';
    cells.forEach(function (c) { h += '<i class="pl pl-' + c.state + '"></i>'; });
    return h + "</div>";
  }
  /* ---------------- 田地层预览：3D 快照（js/scene/farm-shot.js）-----------------
     打开田地层时拍一张岛上的真实画面：主场景 + 主渲染器 + 一台独立的正交相机，
     渲到离屏目标再读回成图片（没有第二个 WebGL 上下文，也没有第二套场景）。
     拍不出来（画质低 / 老岛没这套 / 读像素失败）就还是原来那张 2D 格子，不报错。
     预览上能拖动转视角：拖的时候记角度，松手重拍一张。 */
  function nowMs() { return (window.performance && performance.now) ? performance.now() : Date.now(); }
  function farmShotTake() {
    var F = window.FarmShot;
    if (!F || !F.supported() || F.lowQuality()) return null;
    var r = F.take();
    return (r && r.url) ? r : null;
  }
  function farmShotSet(r) {
    if (!r) return false;
    S.farmShot = r; S.farmShotAt = nowMs();
    return true;
  }
  // 拍完刷新面板（只重画面板，岛上的画面一个像素都没动）
  function farmShotRefresh(minMs) {
    if (!S.open || S.layer !== "farm") return;
    if (S.farmShotAt && nowMs() - S.farmShotAt < (minMs || 0)) return;
    if (farmShotSet(farmShotTake())) render();
  }
  // 农场模型（谷仓 / 筒仓 / 围栏 / 动物）：预览里要有它们，详情页的大图也要
  function farmModels(cb) {
    var FP = window.FarmProps;
    if (!FP) return cb();
    if (FP.ready()) return cb();
    var done = false;
    function fin() { if (done) return; done = true; cb(); }
    try { FP.load(function () { fin(); }); } catch (e) { }
    if (FP.whenReady) { try { FP.whenReady(fin); } catch (e) { } }
    else { var n = 0; (function tick() { if (FP.ready()) return fin(); if (++n > 200) return fin(); setTimeout(tick, 150); })(); }
  }
  // 进田地层：先拍一张（马上能看到），模型到了再拍一张（画面里就有谷仓了）
  function farmLayerEnter() {
    if (farmShotSet(farmShotTake())) render();
    farmModels(function () { farmShotRefresh(0); });
  }
  // 预览框：拍到了就是 3D 快照，拍不到就退回原来的 2D 格子
  function farmPreviewHtml() {
    var s = S.farmShot;
    if (s && s.url) {
      return '<div class="hp-fprev" data-fprev="1"><img class="hp-fprev-img" src="' + s.url + '" alt="' + esc(T("hl.farm.previewAlt")) + '" draggable="false">' +
        '<span class="hp-fprev-hint">' + esc(T("hl.farm.dragHint")) + "</span></div>";
    }
    return '<div class="hp-art hp-art--farm">' + farmRealGrid() + "</div>";
  }
  /* 预览上拖动 → 转视角（松手重拍；拍一次不便宜，别一路上狂拍） */
  var FPD = null;
  function fpDown(e) {
    var node = e.target.closest ? e.target.closest("[data-fprev]") : null;
    if (!node || !root || !root.contains(node)) return;
    var s = S.farmShot || {};
    FPD = { node: node, x: e.clientX, y: e.clientY, az0: s.az == null ? 36 : s.az, el0: s.el == null ? 30 : s.el, moved: false };
    try { node.setPointerCapture(e.pointerId); } catch (err) { }
  }
  function fpMove(e) {
    if (!FPD) return;
    var dx = e.clientX - FPD.x, dy = e.clientY - FPD.y;
    if (!FPD.moved && Math.abs(dx) + Math.abs(dy) < 6) return;
    FPD.moved = true;
    var az = FPD.az0 - dx * 0.35;
    var el = Math.max(12, Math.min(68, FPD.el0 + dy * 0.25));
    if (window.FarmShot) FarmShot.view(az, el);
    FPD.az = az; FPD.el = el;
  }
  function fpUp() {
    if (!FPD) return;
    var d = FPD; FPD = null;
    if (!d.moved) return;
    if (farmShotSet(farmShotTake())) render();
  }
  // 已摆在田里的：每件一行，数字 + 收起
  function farmOwnedHtml() {
    var items = window.Farm ? Farm.items() : [];
    if (!items.length) return '<p class="hp-fake">' + esc(T("hl.farm.ownedNone")) + "</p>";
    var groups = {}, order = [];
    items.forEach(function (it) {
      if (!groups[it.model]) { groups[it.model] = []; order.push(it.model); }
      groups[it.model].push(it);
    });
    var h = '<div class="hp-list">';
    order.forEach(function (model) {
      var list = groups[model], def = farmItem(model);
      h += '<div class="hp-row"><b class="rk"></b><span class="who"><b>' + esc(T("farm.item." + model)) + "</b><small>" +
        esc(T("hl.farm.owned", { n: list.length, max: def ? def.limit : list.length })) + "</small></span>";
      list.forEach(function (it) {
        h += '<button type="button" class="hp-visit" data-act="fshop-collect" data-fid="' + esc(it.id) + '">' + esc(T("hl.farm.collect")) + "</button>";
      });
      h += "</div>";
    });
    return h + "</div>";
  }
  // 商品详情页
  function farmDetailHtml(it) {
    function row(k, v) { return "<div><dt>" + esc(k) + "</dt><dd>" + esc(v) + "</dd></div>"; }
    var st = farmBuyState(it);
    var h = '<div class="hp-fdetail">';
    h += '<div class="hp-frow"><button type="button" class="hp-fback" data-act="fshop-back">' + ico("back", 18) + "<span>" + esc(T("hl.farm.back")) + "</span></button></div>";
    h += '<div class="hp-fd-wrap"><div class="hp-fd-left">';
    h += '<div class="hp-fd-stage" data-fid="' + esc(farmModelId(it)) + '" data-fsrc="farm">' + farmThumb(it, "hp-thumb--big") + "</div>";
    h += '<div class="hp-fd-views" role="group" aria-label="' + esc(T("furn.view.label")) + '">';
    VIEWS.forEach(function (v) {
      h += '<button type="button" class="hp-viewbtn' + (S.fview === v ? " on" : "") + '" data-view="' + v + '">' + esc(T("furn.view." + v)) + "</button>";
    });
    h += "</div></div>";
    h += '<div class="hp-fd-info"><h4>' + esc(T("farm.item." + it.id)) + '<span class="hp-fd-price"><i class="coin"></i>' + esc(it.price) + "</span></h4>";
    h += '<dl class="hp-fd-list">';
    h += row(T("hl.farm.modelId"), it.id);
    if (it.kind === "seed") {
      h += row(T("hl.farm.price"), T("hl.farm.seedNote"));
      h += row(T("hl.farm.inventory"), T("hl.farm.inventoryVal", { n: st.owned }));
    } else {
      h += row(T("furn.shop.cells"), T("hl.farm.space", { w: it.fw, d: it.fd }));
      h += row(T("hl.farm.ownedLabel"), st.owned + "/" + st.max);
    }
    h += row(T("hl.farm.license"), it.cat === "animal" ? T("hl.farm.licenseUnknown") : T("hl.farm.licenseCC0"));
    h += row(T("hl.farm.source"), "Quaternius");
    h += "</dl>";
    var why = farmWhy(st);
    if (why) h += '<p class="hp-fd-state">' + esc(why) + "</p>";
    h += "</div></div>";
    h += '<div class="hp-fd-actions"><button type="button" class="hp-primary" data-act="fshop-buy" data-fid="' + esc(it.id) + '"' + (st.ok ? "" : " disabled") + ">" +
      esc(T(it.kind === "seed" ? "hl.farm.buySeed" : "hl.farm.buyPlace")) + "</button></div>";
    h += "</div>";
    return h;
  }
  // 问一句（自己一个小弹窗，不动农场那个 #farm-modal）
  var askBox = null;
  function farmAsk(o) {
    if (!askBox) {
      askBox = document.createElement("div");
      askBox.className = "hp-farmask";
      askBox.hidden = true;
      askBox.innerHTML = '<div class="hp-farmask-in glass"><h4></h4><p></p>' +
        '<div class="hp-farmask-btns"><button type="button" class="hp-ghost" data-a="no"></button>' +
        '<button type="button" class="hp-primary" data-a="yes"></button></div></div>';
      document.body.appendChild(askBox);
      askBox.addEventListener("click", function (e) {
        var b = e.target.closest("[data-a]");
        if (!b) return;
        var ok = b.dataset.a === "yes";
        askBox.hidden = true;
        if (ok && askBox._onOk) askBox._onOk();
      });
    }
    askBox.querySelector("h4").textContent = o.title || "";
    askBox.querySelector("p").textContent = o.desc || "";
    askBox.querySelector('[data-a="yes"]').textContent = o.okText || T("hl.farm.collect");
    askBox.querySelector('[data-a="no"]').textContent = o.cancelText || T("hl.farm.back");
    askBox._onOk = o.onOk || null;
    askBox.hidden = false;
  }

  // 田地层的内容
  function farmLayerHtml() {
    ensureFarmThumbs();
    var h = '<div class="hp-prevwrap hp-prevwrap--farm">' + farmPreviewHtml() + '<span class="hp-tag">' + esc(T("hl.farm.realPlots")) + "</span></div>";
    h += '<h4 class="hp-h4">' + esc(T("hl.dress.farm")) + "</h4>";
    h += farmCatChips();
    h += '<div class="hp-cards hp-cards--shop">' + farmCardsHtml(false) + "</div>";
    h += '<h4 class="hp-h4">' + esc(T("hl.farm.ownedTitle")) + "</h4>" + farmOwnedHtml();
    return h;
  }
  // 详情页（从卡片区点进来）：大图是实时渲染的（同一套 FurnView）
  function farmDetailWrap(id) {
    ensureFarmThumbs();
    var it = farmItem(id);
    if (!it) return farmLayerHtml();
    return '<div class="hp-furn">' + farmDetailHtml(it) + "</div>";
  }
  // 买并摆放：关掉面板 → 镜头回到农场区 → 进摆放模式（放下那一刻才扣钱）
  function farmBuy(id) {
    var it = farmItem(id);
    if (!it) return;
    var a = window.Island && Island.farm ? Island.farm() : null;
    if (!a) { S.note = "hl.notOpen"; return render(); }
    if (it.kind === "seed") {                 // 种子在种下的那一刻扣钱 → 直接带去田里
      close();
      if (a.focusShop) a.focusShop();
      return;
    }
    var chk = window.Farm ? Farm.canBuy(id) : { ok: false, why: "coins" };
    if (!chk.ok) { S.note = "hl.farm." + (chk.why === "coins" ? "noCoins" : chk.why === "limit" ? "full" : "need"); return render(); }
    close();
    if (a.focusShop) a.focusShop();
    a.pickSpot(id);                          // 进摆放模式：高亮能放的格子
    FARM_PLACING = id;
    if (window.FarmUI && FarmUI.toast) FarmUI.toast(T("hl.farm.placing", { name: T("farm.item." + id) }));
  }
  // 收起一件（不返钱）
  function farmCollect(id) {
    var a = window.Island && Island.farm ? Island.farm() : null;
    if (!a || !window.Farm) return;
    a.collectSpot(id);
    render();
  }
  // 摆放被取消（Esc / 点空白）：什么都不扣，回到面板的田地层
  function cancelFarmPlace() {
    var a = window.Island && Island.farm ? Island.farm() : null;
    if (a && a.stopPick) a.stopPick();
    FARM_PLACING = null;
    open("mine");
    S.layer = "farm"; S.farmView = "layer"; S.farmItem = null;
    render();
  }

  /* ---------------- 总渲染 ---------------- */
  function render() {
    if (!root) return;
    var h = "";
    if (S.tab === "visit" && S.visit) {
      var n = neighbor();
      h += '<header class="hp-head hp-head--v"><button type="button" class="hp-back" data-act="back" aria-label="' + esc(T("hl.v.back")) + '">' + ico("back", 18) + "<span>" + esc(T("hl.v.back")) + "</span></button>" +
        '<span class="hp-vav">' + avatarBig(n.color, n.initial) + '</span><div class="hp-vtitle"><h2>' + esc(T("hl.v.of", { name: n.name })) + "</h2><small>" + esc(T("hl.v.stats", { status: statusText(n.status), n: n.wins, t: dur(n.focus, true) })) + '</small></div><span class="hp-sp"></span><button type="button" class="hp-ghost hp-tomine-h" data-act="tomine">' + esc(T("hl.v.toMine")) + '</button><button type="button" class="hp-x" data-act="close" aria-label="' + esc(T("hl.close")) + '">' + ico("close", 18) + "</button></header>";
      h += visitView();
    } else {
      h += '<header class="hp-head"><h2 class="hp-title">' + esc(T("hl.title")) + '</h2><div class="hp-seg" role="tablist"><button type="button" role="tab" class="' + (S.tab === "mine" ? "on" : "") + '" data-tab="mine" aria-selected="' + (S.tab === "mine") + '">' + esc(T("hl.tab.mine")) + '</button><button type="button" role="tab" class="' + (S.tab === "visit" ? "on" : "") + '" data-tab="visit" aria-selected="' + (S.tab === "visit") + '"><span class="l-full">' + esc(T("hl.tab.visitOnline", { n: D.online })) + '</span><span class="l-short">' + esc(T("hl.tab.visitShort", { n: D.online })) + "</span></button></div>" +
        '<span class="hp-sp"></span>' + (S.tab === "mine" ? '<span class="hp-coinchip"><i class="coin"></i><b>' + Store.coins() + "</b></span>" : "") +
        '<button type="button" class="hp-x" data-act="close" aria-label="' + esc(T("hl.close")) + '">' + ico("close", 18) + "</button></header>";
      h += S.tab === "mine" ? mineBody() : visitBody();
    }
    root.innerHTML = h;
    if (window.IslanderV3) IslanderV3.mount(root.querySelector('[data-islander]'));
    root.dataset.tab = S.tab + (S.tab === "visit" && S.visit ? "-v" : "");
    var sc = root.querySelector(".hp-main, .hp-list"); if (sc && S._keepScroll == null) sc.scrollTop = 0;
    if (S._fb) {                              // 从详情回列表：系列标签本来就还在，把滚动位置还回去
      S._fb = false;
      var g2 = root.querySelector(".hp-fgrid"), m2 = root.querySelector(".hp-main");
      if (g2) g2.scrollTop = S.fscroll.grid;
      if (m2) m2.scrollTop = S.fscroll.main;
    }
    mountStage();
    if (S.noting) { var i = root.querySelector("#hp-note-in"); if (i) i.focus(); }
  }

  /* ---------------- 位置 / 开关 ---------------- */
  function place() {
    if (!root) return;
    var nav = document.getElementById("i3-nav");
    if (portrait() && nav) {
      var r = nav.getBoundingClientRect();
      var bottom = Math.max(0, window.innerHeight - r.top) + 8;
      root.style.setProperty("--hp-bottom", bottom + "px");
      scrim.style.bottom = bottom - 8 + "px";
    } else { root.style.removeProperty("--hp-bottom"); scrim.style.bottom = ""; }
  }
  function markNav() {
    if (!navBtn) return;
    var all = document.querySelectorAll("#i3-nav .nav-btn");
    if (S.open) all.forEach(function (b) { b.classList.toggle("is-on", b === navBtn); });
    else navBtn.classList.remove("is-on");
    navBtn.setAttribute("aria-expanded", S.open ? "true" : "false");
  }
  function open(tab) {
    if (tab) { S.tab = tab; S.visit = null; }
    S.open = true; S.note = ""; S.noting = false;
    if (portrait() && window.Sheet && Sheet.state() !== "peek") Sheet.go("peek");
    root.hidden = false; scrim.hidden = false;
    root.style.pointerEvents = "";        // 打开后能点
    scrim.style.pointerEvents = "";
    document.body.classList.add("hp-open");
    place(); render(); markNav();
    if (S.layer === "farm") farmLayerEnter();
    requestAnimationFrame(function () { root.classList.add("in"); scrim.classList.add("in"); });
    document.dispatchEvent(new CustomEvent("homeland:change", { detail: { open: true } }));
  }
  function close() {
    if (!S.open) return;
    S.open = false;
    root.classList.remove("in"); scrim.classList.remove("in");
    document.body.classList.remove("hp-open");
    // 关掉之后面板只是变透明（还有淡出动画），**别再盖在岛上挡点击**。
    // （后台标签页里 setTimeout 会被浏览器降频，藏得慢，pointer-events 先关掉更稳）
    root.style.pointerEvents = "none";
    scrim.style.pointerEvents = "none";      // 遮罩也别再挡住岛上的点击
    setTimeout(function () { if (!S.open) { root.hidden = true; scrim.hidden = true; } }, 220);
    markNav();
    var v = window.Home && Home.view ? Home.view() : "home";
    document.querySelectorAll("#i3-nav .nav-btn").forEach(function (b) { b.classList.toggle("is-on", b.dataset.go === (v === "page" ? "more" : v)); });
    document.dispatchEvent(new CustomEvent("homeland:change", { detail: { open: false } }));
  }

  /* ---------------- 行动 ---------------- */
  function focusMe() { if (window.IslandV3 && IslandV3.focusPerson) IslandV3.focusPerson(); }
  function enterCabin() {
    close();
    var I = window.IndoorV3;
    if (!I || !I.enter) { return; }
    var d = I.door && I.door(), p = window.CharsV3 && CharsV3.personPos && CharsV3.personPos();
    var near = d && p && Math.hypot(p.x - d.x, p.z - d.z) < .7;
    if (!d || near || !window.CharsV3 || !CharsV3.walkToDone) { I.enter(); return; }
    if (CharsV3.walkToDone(d.x, d.z, function () { I.enter(); })) return;   // 先走到门口再进（和点门一样）
    I.enter();
  }
  function areaOpen(id) {
    try {
      var c = window.World && World.regionById && World.regionById(id);
      if (!c || !window.WorldRegionsMgr) return null;
      var p = WorldRegionsMgr.centerOf(c);
      if (window.WorldBoundary && WorldBoundary.insideOpen && !WorldBoundary.insideOpen(p.x, p.z)) return null;
      return p;
    } catch (e) { return null; }
  }
  function goArea(kind) {
    var p = kind === "farm" ? areaOpen("farm") : null;       // 办公室岛上还没有；田地没开放也一样
    if (!p || !window.IslandV3 || !IslandV3.look) { S.note = "hl.notOpen"; render(); return; }
    close();
    IslandV3.look([p.x, 1.1, p.z], 26, null, null);
  }
  function act(el) {
    var a = el.dataset.act;
    if (a === "close") return close();
    if (a === "shop") {           // 只有小屋 / 形象 / 办公室还有全局商店入口
      close(); if (window.Home) Home.go("page", "shop"); document.dispatchEvent(new CustomEvent("homeland:shop", { detail: { layer: S.layer } })); return;
    }
    if (a === "fshop-item") { S.farmItem = el.dataset.fid; S.farmView = "detail"; return render(); }
    if (a === "fshop-back") { S.farmItem = null; S.farmView = "layer"; return render(); }
    if (a === "fshop-cat") { S.fcat = el.dataset.fcat; return render(); }
    if (a === "fshop-buy") return farmBuy(el.dataset.fid);
    if (a === "fshop-collect") return farmCollect(el.dataset.fid);
    if (a === "vis") { var on = !Store.homeVis(el.dataset.layer); Store.setHomeVis(el.dataset.layer, on); return render(); }
    if (a === "tasks") { Store.setOfficeShowTasks(!Store.officeShowTasks()); return render(); }
    if (a === "go") {
      var g = el.dataset.go;
      if (g === "enter") return enterCabin();
      if (g === "island") { close(); return focusMe(); }
      return goArea(g);
    }
    if (a === "look") { close(); return focusMe(); }
    if (a === "visit") { S.visit = el.dataset.id; S.vlayer = "farm"; S.liked = S.liked; S.noting = false; S.note = ""; return render(); }
    if (a === "back") { S.visit = null; S.noting = false; S.note = ""; return render(); }
    if (a === "tomine") { S.tab = "mine"; S.visit = null; S.noting = false; S.note = ""; return render(); }
    if (a === "like") { S.liked[S.visit] = !S.liked[S.visit]; return render(); }
    if (a === "note") { S.noting = !S.noting; S.note = ""; return render(); }
    if (a === "fitem") {                       // 记住列表滚到哪了，返回时原样还回去
      var fg = root.querySelector(".hp-fgrid"), fm = root.querySelector(".hp-main");
      S.fscroll = { grid: fg ? fg.scrollTop : 0, main: fm ? fm.scrollTop : 0 };
      S.fitem = el.dataset.id; S.fview = "iso";
      return render();
    }
    if (a === "fback") { S.fitem = null; S._fb = true; return render(); }
  }
  function onClick(e) {
    var t = e.target.closest("[data-act],[data-tab],[data-layer],[data-vlayer],[data-sort],[data-series],[data-cat],[data-view]");
    if (!t || !root.contains(t)) return;
    if (t.dataset.tab) { S.tab = t.dataset.tab; S.visit = null; S.noting = false; S.note = ""; return render(); }
    if (t.dataset.sort) { S.sort = t.dataset.sort; return render(); }
    if (t.dataset.vlayer) { S.vlayer = t.dataset.vlayer; S.note = ""; return render(); }
    if (t.dataset.series) { S.series = t.dataset.series; S.fitem = null; return render(); }
    if (t.dataset.cat) { S.cat = t.dataset.cat; S.fitem = null; return render(); }
    if (t.dataset.view) {                      // 换视角：只重画大图，不重排整个面板
      S.fview = t.dataset.view;
      root.querySelectorAll(".hp-viewbtn").forEach(function (b) { b.classList.toggle("on", b.dataset.view === S.fview); });
      var stg = root.querySelector(".hp-fd-stage");
      if (stg && window.FurnView) {
        FurnView.source(stg.dataset.fsrc || "furn");
        if (FurnView.has(stg.dataset.fid)) FurnView.show(stg.dataset.fid, S.fview);
      }
      return;
    }
    if (t.dataset.layer && !t.dataset.act) { S.layer = t.dataset.layer; S.fitem = null; S.note = ""; if (t.dataset.layer === "farm") { S.farmView = "layer"; S.farmItem = null; } render(); if (S.layer === "farm") farmLayerEnter(); return; }
    if (t.dataset.act) act(t);
  }
  function onSubmit(e) {
    if (!e.target.closest("[data-act=noteform]")) return;
    e.preventDefault();
    var i = root.querySelector("#hp-note-in");
    S.noting = false; S.noteText = ""; S.note = "hl.v.noteDone"; render();
  }

  /* ---------------- 初始化 ---------------- */
  function init() {
    var nav = document.getElementById("i3-nav");
    if (!nav || !D || !window.HomeI18n) return;
    // 导航第 4 个：家园（在「一起做」和「更多」之间），右上角在线人数
    navBtn = document.createElement("button");
    navBtn.type = "button"; navBtn.className = "nav-btn nav-hl"; navBtn.dataset.go = "homeland";
    navBtn.setAttribute("aria-haspopup", "dialog"); navBtn.setAttribute("aria-expanded", "false");
    navBtn.innerHTML = '<span class="nav-ico">' + ico("homeHeart", 20) + '<em class="nav-badge" aria-label="' + esc(T("hl.tab.visitShort", { n: D.online })) + '">' + D.online + "</em></span><span>" + esc(T("hl.nav")) + "</span>";
    nav.insertBefore(navBtn, nav.querySelector('[data-go="more"]'));
    scrim = document.createElement("div"); scrim.className = "hp-scrim"; scrim.hidden = true;
    root = document.createElement("section"); root.className = "hp glass"; root.id = "hp"; root.hidden = true;
    root.setAttribute("role", "dialog"); root.setAttribute("aria-label", T("hl.title"));
    document.body.appendChild(scrim); document.body.appendChild(root);
    root.addEventListener("click", onClick);
    root.addEventListener("submit", onSubmit);
    // 预览上拖动 → 转视角（松手重拍）
    root.addEventListener("pointerdown", fpDown);
    root.addEventListener("pointermove", fpMove);
    root.addEventListener("pointerup", fpUp);
    root.addEventListener("pointercancel", fpUp);
    scrim.addEventListener("click", close);
    // 点家园按钮：开 / 关；点导航里别的按钮：先收起面板，原来的动作照常进行
    nav.addEventListener("click", function (e) {
      var b = e.target.closest(".nav-btn"); if (!b) return;
      if (b === navBtn) { e.stopImmediatePropagation(); S.open ? close() : open(); }
      else if (S.open) close();
    }, true);
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && FARM_PLACING) { e.preventDefault(); cancelFarmPlace(); return; }
      if (e.key === "Escape" && S.open) close();
    });
    // 摆放被取消（岛上点了空白）：什么都不扣，回到面板的田地层
    document.addEventListener("farm:place-cancel", function () { cancelFarmPlace(); });
    // 岛上放下了一件（钱在放下那一刻扣，逻辑层已经扣过了）：这里只收尾
    document.addEventListener("farm:spot", function (e) {
      var d = e.detail || {};
      var a = window.Island && Island.farm ? Island.farm() : null;
      if (!a) return;
      if (!FARM_PLACING) { a.stopPick(); return; }
      var it = a.placeSpot(FARM_PLACING, d.cell, d.rot);
      if (!it && window.FarmUI && FarmUI.toast) FarmUI.toast(T("hl.farm.noRoom"));
      FARM_PLACING = null;
      a.stopPick();
    });
    // 岛上点一下摆好的东西 → 问要不要收起
    document.addEventListener("farm:item", function (e) {
      var d = e.detail || {};
      if (!d.id) return;
      farmAsk({
        title: T("hl.farm.collectTitle", { name: T("farm.item." + d.model) }),
        desc: T("hl.farm.collectDesc"),
        okText: T("hl.farm.collect"),
        onOk: function () { farmCollect(d.id); }
      });
    });
    window.addEventListener("resize", function () { if (S.open) place(); });
    document.addEventListener("layout:change", function () { if (S.open) setTimeout(place, 60); });
    document.addEventListener("sheet:state", function (e) { if (S.open && e.detail.state !== "peek" && portrait()) close(); else if (S.open) setTimeout(place, 300); });
    document.addEventListener("home:view", function () { if (S.open) markNav(); });
    document.addEventListener("wins:change", function () { if (S.open && S.tab === "mine") render(); });
    document.addEventListener("farm:change", function (e) {
      if (!(S.open && S.tab === "mine")) return;
      if (S.layer === "farm") {
        var type = (e && e.detail && e.detail.type) || "";
        farmShotRefresh(type === "grow" ? 4000 : 0);   // 作物每秒长一点：别连着拍
        return;
      }
      render();
    });
    var m = /[#&]homeland=([\w:]+)/.exec(location.hash);      // 网址加 #homeland=mine|visit|visit:ax|farm… 直接看（截图检查用）
    if (m) setTimeout(function () {
      var v = m[1].split(":"); var tab = v[0] === "visit" ? "visit" : "mine";
      open(tab);
      if (v[0] === "visit" && v[1]) { S.visit = v[1]; render(); }
      if (v[0] !== "visit" && LAYERS.indexOf(v[0]) >= 0) { S.layer = v[0]; render(); if (S.layer === "farm") farmLayerEnter(); }
    }, 600);
  }

  return { init: init, open: open, close: close, toggle: function () { S.open ? close() : open(); }, isOpen: function () { return S.open; }, state: function () { return S; } };
})();
