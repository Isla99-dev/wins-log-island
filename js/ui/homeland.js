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
  var S = { open: false, tab: "mine", layer: "cabin", sort: "wins", visit: null, vlayer: "farm", liked: {}, noting: false, noteText: "", note: "", series: "kenney", fitem: null, cat: "all", fview: "iso", fscroll: { grid: 0, main: 0 }, _fb: false };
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
    h += '</nav><div class="hp-shopbox"><p>' + esc(T("hl.shopHint." + L)) + '</p><button type="button" class="hp-shopbtn" data-act="shop">' + ico("bag", 18) + "<span>" + esc(T("hl.shop." + L)) + "</span></button></div></aside>";
    h += '<div class="hp-content"><div class="hp-pills">';
    LAYERS.forEach(function (k) { h += '<button type="button" class="hp-pill' + (k === L ? " on" : "") + '" data-layer="' + k + '">' + esc(T("hl.layer." + k)) + "</button>"; });
    h += '</div><div class="hp-lhead"><div class="hp-ltitle"><h3>' + esc(T("hl.layer." + L)) + "</h3><p>" + esc(T("hl.sub." + L)) + "</p></div>";
    h += switchHtml(Store.homeVis(L), "vis", L, T("hl.visible"));
    h += '<button type="button" class="hp-shopbtn hp-shop-m" data-act="shop"><span>' + esc(T("hl.shop")) + "</span></button></div>";
    if (L === "office") h += '<div class="hp-lhead hp-lhead--sub">' + switchHtml(Store.officeShowTasks(), "tasks", L, T("hl.officeTasks")) + "</div>";
    if (L === "cabin") h += furnView();
    else {
      h += '<div class="hp-prevwrap">' + layerArt(L) + '<span class="hp-tag">' + esc(T("hl.preview")) + "</span></div>";
      h += '<h4 class="hp-h4">' + esc(T("hl.dress." + L)) + '</h4><div class="hp-cards">' + itemCards(L) + "</div>";
    }
    if (S.note) h += '<p class="hp-note" role="status">' + esc(T(S.note)) + "</p>";
    if (L !== "cabin") {          // 小屋这一栏的两颗按钮收在列表顶上（miniActions），底下不再占高度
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
    document.body.classList.add("hp-open");
    place(); render(); markNav();
    requestAnimationFrame(function () { root.classList.add("in"); scrim.classList.add("in"); });
    document.dispatchEvent(new CustomEvent("homeland:change", { detail: { open: true } }));
  }
  function close() {
    if (!S.open) return;
    S.open = false;
    root.classList.remove("in"); scrim.classList.remove("in");
    document.body.classList.remove("hp-open");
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
    if (a === "shop") { close(); if (window.Home) Home.go("page", "shop"); document.dispatchEvent(new CustomEvent("homeland:shop", { detail: { layer: S.layer } })); return; }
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
      if (stg && window.FurnView && FurnView.has(stg.dataset.fid)) FurnView.show(stg.dataset.fid, S.fview);
      return;
    }
    if (t.dataset.layer && !t.dataset.act) { S.layer = t.dataset.layer; S.fitem = null; S.note = ""; return render(); }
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
    scrim.addEventListener("click", close);
    // 点家园按钮：开 / 关；点导航里别的按钮：先收起面板，原来的动作照常进行
    nav.addEventListener("click", function (e) {
      var b = e.target.closest(".nav-btn"); if (!b) return;
      if (b === navBtn) { e.stopImmediatePropagation(); S.open ? close() : open(); }
      else if (S.open) close();
    }, true);
    document.addEventListener("keydown", function (e) { if (e.key === "Escape" && S.open) close(); });
    window.addEventListener("resize", function () { if (S.open) place(); });
    document.addEventListener("layout:change", function () { if (S.open) setTimeout(place, 60); });
    document.addEventListener("sheet:state", function (e) { if (S.open && e.detail.state !== "peek" && portrait()) close(); else if (S.open) setTimeout(place, 300); });
    document.addEventListener("home:view", function () { if (S.open) markNav(); });
    document.addEventListener("wins:change", function () { if (S.open && S.tab === "mine") render(); });
    document.addEventListener("farm:change", function () { if (S.open && S.tab === "mine") render(); });
    var m = /[#&]homeland=([\w:]+)/.exec(location.hash);      // 网址加 #homeland=mine|visit|visit:ax|farm… 直接看（截图检查用）
    if (m) setTimeout(function () {
      var v = m[1].split(":"); var tab = v[0] === "visit" ? "visit" : "mine";
      open(tab);
      if (v[0] === "visit" && v[1]) { S.visit = v[1]; render(); }
      if (v[0] !== "visit" && LAYERS.indexOf(v[0]) >= 0) { S.layer = v[0]; render(); }
    }, 600);
  }

  return { init: init, open: open, close: close, toggle: function () { S.open ? close() : open(); }, isOpen: function () { return S.open; }, state: function () { return S; } };
})();
