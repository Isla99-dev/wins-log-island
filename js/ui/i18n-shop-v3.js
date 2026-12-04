/* M3 的新文案（中英各一份）
   —— 走现有的 I18n：先用 I18n.t(key) 取，I18n 不认识这个键才用这里兜底。
      这样不动 js/ui/i18n.js（只读文件），切语言照样生效。 */
(function () {
  var D = {
    zh: {
      "m3.card.person": "你",
      "m3.card.personNote": "就是你本人。岛上只有你的时候最好看。",
      "m3.card.cat": "猫",
      "m3.card.catNote": "岛上那只黑色的小猫，金色的眼睛。",
      "m3.card.house.0": "红顶房。小镇最西边的一栋，屋顶是暖的红。",
      "m3.card.house.1": "黄顶房。屋顶是沉静的蓝，墙是奶油黄。",
      "m3.card.house.2": "粉顶房。屋顶是苔绿，墙是淡粉。",
      "m3.card.house.3": "薄荷房。小镇东边的一栋，颜色最清爽。",
      "m3.card.house.4": "白顶房。屋顶是巧克力色，墙雪白。",
      "m3.card.house.5": "蓝顶房。屋顶是砖红，墙是天蓝。",
      "m3.card.house.6": "米黄房。屋顶苔绿，墙是米黄的暖。",
      "m3.card.house.7": "粉顶房二。主街东头的那一栋。",
      "m3.card.house.8": "黄顶房二。北岔路的尽头，安静的一栋。",
      "m3.card.hint": "点空白处收起这张卡",
      "m3.place.hint": "选一个地方放下{ name }（点发光的地方，取消不扣钱）",
      "m3.place.done": "放好了！",
      "m3.place.busy": "这个位置已经有东西了",
      "m3.place.full": "岛上放不下更多了",
      "m3.shop.short": "还差 {n} 枚金币",
      "m3.shop.limit": "这个最多只能放 {n} 件",
      "m3.shop.bought": "买好了，选个地方放下",
      "m3.shop.cancel": "取消了，没有扣钱",
      "m3.shop.ledger": "最近几笔",
      "m3.shop.noLedger": "还没有花过金币",
      "m3.shop.placed": "已摆放 {n} 件",
      "m3.shop.itemCount": "已放 {n}/{max}"
    },
    en: {
      "m3.card.person": "You",
      "m3.card.personNote": "That's you. The island looks best with just you on it.",
      "m3.card.cat": "The cat",
      "m3.card.catNote": "The little black cat with golden eyes.",
      "m3.card.house.0": "Red-roofed house. The westernmost one, with a warm brick roof.",
      "m3.card.house.1": "Yellow house. A calm slate roof over buttery walls.",
      "m3.card.house.2": "Pink house. A mossy roof over soft pink walls.",
      "m3.card.house.3": "Mint house. The freshest colours, at the east end of the street.",
      "m3.card.house.4": "White house. A chocolate roof over snowy walls.",
      "m3.card.house.5": "Blue house. A brick roof over sky-blue walls.",
      "m3.card.house.6": "Cream house. A mossy roof over warm cream walls.",
      "m3.card.house.7": "Pink house II. The one at the east end of the main street.",
      "m3.card.house.8": "Yellow house II. Quiet, at the end of the north road.",
      "m3.card.hint": "Tap empty space to close",
      "m3.place.hint": "Pick a spot for the {name} (tap a glowing spot; cancelling costs nothing)",
      "m3.place.done": "Placed!",
      "m3.place.busy": "Something is already there",
      "m3.place.full": "No room left on the island",
      "m3.shop.short": "{n} more coins needed",
      "m3.shop.limit": "Only {n} of these fit",
      "m3.shop.bought": "Bought — now pick a spot",
      "m3.shop.cancel": "Cancelled, nothing was charged",
      "m3.shop.ledger": "Recent spending",
      "m3.shop.noLedger": "You haven't spent any coins yet",
      "m3.shop.placed": "{n} placed",
      "m3.shop.itemCount": "{n}/{max} placed"
    }
  };
  var base = window.I18n;
  function t(key, params) {
    var s = base.t(key, params);
    if (s !== key) return s;                      // 现有 i18n 认识这个键
    var lang = base.isEn() ? "en" : "zh";
    var v = (D[lang] && D[lang][key]) || D.zh[key];
    if (v === undefined) return key;
    if (!params) return v;
    return v.replace(/\{(\w+)\}/g, function (m, k) { return params[k] != null ? params[k] : m; });
  }
  window.M3I18n = { t: t, D: D };
})();
