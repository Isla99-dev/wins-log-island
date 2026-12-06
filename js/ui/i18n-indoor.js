/* M5 的新文案（中英各一份）
   —— 走现有的 I18n：先用 I18n.t(key) 取，I18n 不认识这个键才用这里兜底。
      这样不动 js/ui/i18n.js（只读文件），切语言照样生效。
      套路照抄 js/ui/i18n-shop-v3.js。 */
(function () {
  var D = {
    zh: {
      "indoor.door": "小屋",
      "indoor.doorEnter": "进去坐坐",
      "indoor.togetherHint": "书桌这就接上，先随便看看",
      "indoor.leave": "出去"
    },
    en: {
      "indoor.door": "Cabin",
      "indoor.doorEnter": "step inside",
      "indoor.togetherHint": "desk mode is next up — have a look around",
      "indoor.leave": "Step out"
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
  window.IndoorI18n = { t: t, D: D };
})();
