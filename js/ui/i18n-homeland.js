/* 「家园」的文案（中英各一份）—— 走现有的 I18n：先问 I18n.t，不认识的键才用这里的。
   套路和 js/ui/i18n-shop-v3.js 一样。 */
(function () {
  var D = {
    zh: {
      "hl.nav": "家园", "hl.title": "家园", "hl.close": "关闭",
      "hl.tab.mine": "我的家园", "hl.tab.visit": "串门", "hl.tab.visitOnline": "串门 · {n} 在线", "hl.tab.visitShort": "串门 · {n}",
      "hl.layer.avatar": "形象", "hl.layer.cabin": "小屋", "hl.layer.farm": "田地", "hl.layer.office": "办公室",
      "hl.sub.avatar": "你在岛上的样子", "hl.sub.cabin": "专注、休息、陪伴都在这里", "hl.sub.farm": "专注的时间会让作物慢慢长大", "hl.sub.office": "和小伙伴一起做事的地方",
      "hl.visible": "邻居可见", "hl.officeTasks": "显示任务内容",
      "hl.preview": "预览，之后换成真实截图",
      "hl.dress.avatar": "装扮形象", "hl.dress.cabin": "装扮小屋", "hl.dress.farm": "装扮田地", "hl.dress.office": "装扮办公室",
      "hl.shop": "商店", "hl.shop.avatar": "商店 · 形象装扮", "hl.shop.cabin": "商店 · 小屋装扮", "hl.shop.farm": "商店 · 田地用品", "hl.shop.office": "商店 · 办公室装扮",
      "hl.shopHint.avatar": "商店会跟着当前这一层切换：看形象，就买形象的东西。", "hl.shopHint.cabin": "商店会跟着当前这一层切换：看小屋，就买小屋的东西。", "hl.shopHint.farm": "商店会跟着当前这一层切换：看田地，就买田地的东西。", "hl.shopHint.office": "商店会跟着当前这一层切换：看办公室，就买办公室的东西。",
      "hl.go.avatar": "回到小岛", "hl.go.cabin": "进入小屋", "hl.go.farm": "去田地", "hl.go.office": "去办公室", "hl.look": "在岛上看看",
      "hl.notOpen": "还没开放，敬请期待", "hl.coin": "金币",
      "hl.item.hair": "蝴蝶结发饰", "hl.item.coat": "小外套", "hl.item.scarf": "暖黄围巾", "hl.item.bag": "小背包",
      "hl.item.lamp": "暖光落地灯", "hl.item.sofa": "双人小沙发", "hl.item.rug": "圆地毯", "hl.item.curtain": "碎花窗帘",
      "hl.item.fence": "木栅栏", "hl.item.scarecrow": "稻草人", "hl.item.can": "小水壶", "hl.item.seed": "小麦种子",
      "hl.item.desklamp": "护眼台灯", "hl.item.shelf": "小书架", "hl.item.plant": "桌面绿植", "hl.item.board": "小白板",
      "hl.sort": "排序", "hl.sort.wins": "今日 Wins", "hl.sort.focus": "专注时长", "hl.sort.seen": "最近上线",
      "hl.legend": "三个小块：小屋 · 田地 · 办公室，空心表示对方没有开放",
      "hl.col.rank": "名次", "hl.col.who": "邻居", "hl.col.wins": "今日 Wins", "hl.col.focus": "专注", "hl.col.open": "开放",
      "hl.me": "我", "hl.mine": "我的家园", "hl.mineShort": "我的", "hl.visit": "拜访", "hl.fake": "名字与数据都是示例",
      "hl.status.meDone": "今天做了 {n} 件事", "hl.status.focus": "在专注", "hl.status.cabin": "在小屋里休息", "hl.status.field": "在田地里", "hl.status.justDone": "刚做完一件事", "hl.status.offline": "离线 {n} 分钟",
      "hl.dur": "{h} 小时 {m}", "hl.durShort": "{h}h{m}", "hl.durMin": "{m} 分钟",
      "hl.v.back": "返回串门", "hl.v.of": "{name} 的家园", "hl.v.toMine": "回到我的家园",
      "hl.v.guest": "访客模式：只能看，不能改动",
      "hl.v.stats": "{status} · 今日 {n} Wins · {t}",
      "hl.v.focus": "专注",
      "hl.v.farmCount": "{n} 块地 · 已收获 {h} 次", "hl.v.farmLegend": "棕色是空地，小点是刚种下，大圆是长好了",
      "hl.v.like": "点个赞", "hl.v.liked": "已赞", "hl.v.note": "留一句话", "hl.v.noteSend": "发送", "hl.v.notePh": "对 {name} 说一句话…",
      "hl.v.noteDone": "已留言（现在只是示例界面，没有真的发出去）",
      "hl.v.locked": "对方没有开放这一层", "hl.v.officeNote": "办公室对方只开放了状态，不显示任务内容。",
      "hl.v.officeState": "状态：{status}", "hl.v.avatarNote": "形象一直是公开的"
    },
    en: {
      "hl.nav": "Home", "hl.title": "Homeland", "hl.close": "Close",
      "hl.tab.mine": "My home", "hl.tab.visit": "Visit", "hl.tab.visitOnline": "Visit · {n} online", "hl.tab.visitShort": "Visit · {n}",
      "hl.layer.avatar": "Avatar", "hl.layer.cabin": "Cabin", "hl.layer.farm": "Fields", "hl.layer.office": "Office",
      "hl.sub.avatar": "How you look on the island", "hl.sub.cabin": "Focus, rest and company happen here", "hl.sub.farm": "Focus time makes the crops grow", "hl.sub.office": "A place to work alongside friends",
      "hl.visible": "Visible to neighbors", "hl.officeTasks": "Show task text",
      "hl.preview": "Preview — a real screenshot comes later",
      "hl.dress.avatar": "Dress up", "hl.dress.cabin": "Decorate the cabin", "hl.dress.farm": "Decorate the fields", "hl.dress.office": "Decorate the office",
      "hl.shop": "Shop", "hl.shop.avatar": "Shop · Avatar", "hl.shop.cabin": "Shop · Cabin", "hl.shop.farm": "Shop · Fields", "hl.shop.office": "Shop · Office",
      "hl.shopHint.avatar": "The shop follows the layer you're on: viewing the avatar, you buy avatar things.", "hl.shopHint.cabin": "The shop follows the layer you're on: viewing the cabin, you buy cabin things.", "hl.shopHint.farm": "The shop follows the layer you're on: viewing the fields, you buy field things.", "hl.shopHint.office": "The shop follows the layer you're on: viewing the office, you buy office things.",
      "hl.go.avatar": "Back to the island", "hl.go.cabin": "Enter the cabin", "hl.go.farm": "Go to the fields", "hl.go.office": "Go to the office", "hl.look": "Look on the island",
      "hl.notOpen": "Not open yet — coming soon", "hl.coin": "Coins",
      "hl.item.hair": "Bow hairclip", "hl.item.coat": "Little coat", "hl.item.scarf": "Warm scarf", "hl.item.bag": "Small backpack",
      "hl.item.lamp": "Warm floor lamp", "hl.item.sofa": "Loveseat", "hl.item.rug": "Round rug", "hl.item.curtain": "Floral curtain",
      "hl.item.fence": "Wooden fence", "hl.item.scarecrow": "Scarecrow", "hl.item.can": "Watering can", "hl.item.seed": "Wheat seeds",
      "hl.item.desklamp": "Desk lamp", "hl.item.shelf": "Small shelf", "hl.item.plant": "Desk plant", "hl.item.board": "Whiteboard",
      "hl.sort": "Sort", "hl.sort.wins": "Wins today", "hl.sort.focus": "Focus time", "hl.sort.seen": "Last online",
      "hl.legend": "Three squares: cabin · fields · office; hollow = not shared",
      "hl.col.rank": "Rank", "hl.col.who": "Neighbor", "hl.col.wins": "Wins today", "hl.col.focus": "Focus", "hl.col.open": "Open",
      "hl.me": "Me", "hl.mine": "My home", "hl.mineShort": "Mine", "hl.visit": "Visit", "hl.fake": "Names and numbers are all samples",
      "hl.status.meDone": "{n} things done today", "hl.status.focus": "Focusing", "hl.status.cabin": "Resting in the cabin", "hl.status.field": "In the fields", "hl.status.justDone": "Just finished something", "hl.status.offline": "Offline {n} min",
      "hl.dur": "{h} h {m}", "hl.durShort": "{h}h{m}", "hl.durMin": "{m} min",
      "hl.v.back": "Back to visiting", "hl.v.of": "{name}'s home", "hl.v.toMine": "Back to my home",
      "hl.v.guest": "Guest mode: look only, no changes",
      "hl.v.stats": "{status} · {n} Wins today · {t}",
      "hl.v.focus": "Focus",
      "hl.v.farmCount": "{n} plots · {h} harvests", "hl.v.farmLegend": "Brown is bare soil, a dot is just planted, a big circle is ready",
      "hl.v.like": "Like", "hl.v.liked": "Liked", "hl.v.note": "Leave a note", "hl.v.noteSend": "Send", "hl.v.notePh": "Say something to {name}…",
      "hl.v.noteDone": "Noted (this is only a sample screen — nothing was sent)",
      "hl.v.locked": "They haven't opened this layer", "hl.v.officeNote": "Their office only shares status, not task text.",
      "hl.v.officeState": "Status: {status}", "hl.v.avatarNote": "The avatar is always public"
    }
  };
  var base = window.I18n;
  function t(key, params) {
    var s = base.t(key, params);
    if (s !== key) return s;
    var lang = base.isEn() ? "en" : "zh";
    var v = (D[lang] && D[lang][key]) || D.zh[key];
    if (v === undefined) return key;
    if (!params) return v;
    return v.replace(/\{(\w+)\}/g, function (m, k) { return params[k] != null ? params[k] : m; });
  }
  window.HomeI18n = { t: t, D: D };
})();
