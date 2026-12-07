/* 家园（串门）的假数据 —— 名字、数字、开放情况全是示例。
   以后接真数据：只要让 window.HomelandData 变成同样形状的东西（可以是从后端取来的），
   界面（js/ui/homeland.js）一行都不用改。
   neighbors[].status = { k: 状态种类, n: 数字（分钟等） }，种类对应 i18n 里的 hl.status.<k>。
   neighbors[].open   = [小屋, 田地, 办公室] 三层开不开放；形象一直能看。
   neighbors[].lastSeen = 离最近一次上线多少分钟（在线 = 0）。 */
(function () {
  var D = {
    online: 12,
    me: { name: "我", initial: "我", color: "#f0c36d", wins: 3, focus: 65, lastSeen: 0, open: [1, 1, 1], status: { k: "meDone", n: 3 } },
    neighbors: [
      { id: "ax", name: "阿杏", initial: "杏", color: "#f4c2b3", wins: 9, focus: 200, lastSeen: 0, open: [1, 1, 0], status: { k: "focus" }, harvested: 38, plots: 12 },
      { id: "jz", name: "橘子汽水", initial: "橘", color: "#f1d98a", wins: 8, focus: 160, lastSeen: 0, open: [1, 1, 1], status: { k: "cabin" }, harvested: 31, plots: 9 },
      { id: "momo", name: "Momo", initial: "M", color: "#c6dcc4", wins: 7, focus: 130, lastSeen: 0, open: [1, 1, 0], status: { k: "field" }, harvested: 24, plots: 8 },
      { id: "fish", name: "早睡的鱼", initial: "鱼", color: "#bcd4e8", wins: 3, focus: 50, lastSeen: 2, open: [1, 0, 0], status: { k: "justDone" }, harvested: 6, plots: 3 },
      { id: "n", name: "N", initial: "N", color: "#d9c8e4", wins: 2, focus: 35, lastSeen: 0, open: [1, 1, 1], status: { k: "focus" }, harvested: 12, plots: 5 },
      { id: "tea", name: "奶茶不加糖", initial: "奶", color: "#f1ccd8", wins: 1, focus: 15, lastSeen: 20, open: [1, 0, 0], status: { k: "offline", n: 20 }, harvested: 2, plots: 2 }
    ],
    /* 田地：18 格，e 空地 / s 刚种下 / g 长着 / r 长好了 */
    farmPlots: "rrgrsegrrsgergeeee",
    /* 每一层的装扮卡片（价格是示例；以后换成真的商店数据） */
    items: {
      avatar: [{ k: "hair", c: "#e8a9b4", p: 50 }, { k: "coat", c: "#8fb0d0", p: 110 }, { k: "scarf", c: "#e9b45a", p: 70 }, { k: "bag", c: "#a98b6c", p: 90 }],
      cabin: [{ k: "lamp", c: "#f2c866", p: 60 }, { k: "sofa", c: "#d98a7c", p: 120 }, { k: "rug", c: "#8fb0a0", p: 80 }, { k: "curtain", c: "#c8a2c8", p: 90 }],
      farm: [{ k: "fence", c: "#c9a77c", p: 40 }, { k: "scarecrow", c: "#e9b45a", p: 100 }, { k: "can", c: "#8fb0d0", p: 60 }, { k: "seed", c: "#a8c878", p: 30 }],
      office: [{ k: "desklamp", c: "#f2c866", p: 70 }, { k: "shelf", c: "#b98b64", p: 130 }, { k: "plant", c: "#8fbf88", p: 50 }, { k: "board", c: "#aab8c8", p: 90 }]
    }
  };
  window.HomelandData = D;
})();
