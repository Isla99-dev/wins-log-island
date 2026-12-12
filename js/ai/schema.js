/*
 * AI 返回的结构化 JSON：定义和校验
 *
 * 后端（worker/）和模拟接口（js/ai/mock-api.js）都返回下面这个格式：
 *
 *   {
 *     "intent":       "todo" | "mine",                                  // todo = 用户明确说要做某件事
 *     "tasks":        [ "今天要做的事" ],                               // 只在 intent=todo 时有：用户一口气说了几件就列几条（最多 8 条）
 *     "wins":         [ { "text": "已经做到的小事", "note": "一句不肉麻的话" } ],   // 可以是空数组
 *     "next_step":    "下一件 2 分钟就能开始的小事"  | null,
 *     "smaller_step": "更小的一步（点「换更小的」时用）" | null,
 *     "steps":        [ { "text": "拆出来的一步", "size": "🌱" | "🌿" | "🌳" } ],   // 拆任务时用，不拆为 []
 *     "reply":        "小助手要说的话",                                         // 必填
 *     "safety":       false                       // true = 用户表达了伤害自己的念头
 *   }
 *
 * intent 的含义（前端 js/ai/intent.js 按它分流）：
 *   "todo"：用户明确说了一件今天要做的事 → 网页直接把它放进今日清单，reply 只留一句短鼓励
 *   "mine"：其他情况（迷茫、倾诉、说自己做了什么）→ 照常挖 Wins
 *   判断不了按 "mine" 处理。
 *
 * AISchema.validate(obj) → 整理好的结果；格式不对（缺 reply、类型错得没法用）返回 null。
 * 网页拿到 null 时用 AISchema.fallback()，页面不会因为 AI 返回了奇怪的东西而崩掉。
 */
var AISchema = (function () {
  var MAX_REPLY = 600, MAX_TEXT = 80, MAX_NOTE = 80, MAX_WINS = 8, MAX_STEPS = 6;
  var SIZES = ["🌱", "🌿", "🌳"]; // 很小 / 小 / 稍大
  var MAX_TASKS = 8, MAX_TASK = 40;
  var MAX_TODO_REPLY = 24; // intent=todo 时 reply 只该是一句短鼓励（提示词写的是 20 字，这里留点余量）

  function str(v, max) {
    if (typeof v !== "string") return "";
    v = v.replace(/\s+/g, " ").trim();
    return v.length > max ? v.slice(0, max) : v;
  }

  // tasks：AI 列出的「今天要做的事」，一件一条。去重、去空、限长
  function cleanTasks(v) {
    var out = [], seen = {};
    if (!Array.isArray(v)) return out;
    v.forEach(function (t) {
      if (out.length >= MAX_TASKS) return;
      var s = str(typeof t === "string" ? t : t && t.text, MAX_TASK);
      var k = s.toLowerCase().replace(/[\s，,。.！!了'"]/g, "");
      if (s.length < 2 || seen[k]) return;
      seen[k] = 1;
      out.push(s);
    });
    return out;
  }

  // intent：todo = 用户明确说要做某件事；mine = 其他。判断不了按 mine。
  function intentOf(v) { return v === "todo" ? "todo" : "mine"; }

  // intent=todo 的 reply 只留一句短鼓励：太长就在第一个停顿处切开，别切在半句上
  function shortReply(reply) {
    if (!reply || reply.length <= MAX_TODO_REPLY) return reply || "";
    var cut = reply.slice(0, MAX_TODO_REPLY + 4);
    var m = cut.match(/^[\s\S]*?[。！？!?，,、]/);
    return (m ? m[0] : cut.slice(0, MAX_TODO_REPLY)).replace(/[，,、]$/, "").trim();
  }

  function validate(obj) {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return null;
    var reply = str(obj.reply, MAX_REPLY);
    var safety = obj.safety === true;
    if (!reply && !safety) return null; // 没有可说的话，也不是安全提示 → 当作格式不对
    var intent = intentOf(obj.intent);

    var wins = [];
    if (Array.isArray(obj.wins)) {
      obj.wins.forEach(function (w) {
        if (wins.length >= MAX_WINS) return;
        var text = str(typeof w === "string" ? w : w && w.text, MAX_TEXT);
        if (!text) return;
        wins.push({ text: text, note: typeof w === "object" && w ? str(w.note, MAX_NOTE) : "" });
      });
    }
    var steps = [];
    if (Array.isArray(obj.steps)) {
      obj.steps.forEach(function (st) {
        if (steps.length >= MAX_STEPS) return;
        var text = str(typeof st === "string" ? st : st && st.text, MAX_TEXT);
        if (!text) return;
        steps.push({ text: text, size: st && SIZES.indexOf(st.size) >= 0 ? st.size : "🌿" });
      });
    }
    if (safety) return { wins: [], next_step: null, smaller_step: null, steps: [], reply: "", safety: true, intent: "mine" };
    // intent=todo：这件事由网页直接放进今日清单，所以这里不带清单、不带步骤、不给下一小步
    if (intent === "todo") {
      return { wins: [], steps: [], next_step: null, smaller_step: null, reply: shortReply(reply), safety: false, intent: "todo", tasks: cleanTasks(obj.tasks) };
    }
    return {
      wins: wins,
      steps: steps,
      next_step: str(obj.next_step, MAX_TEXT) || null,
      smaller_step: str(obj.smaller_step, MAX_TEXT) || null,
      reply: reply,
      safety: safety,
      intent: intent
    };
  }

  // 去掉和「最近 7 天记录」重复的 Wins（后端也会做一遍；这里是第二道保险）：
  // 旧记录已经记过了，再放进卡片、点「全部划掉」就会被当成今天的事重复记一遍
  function norm(t) {
    return String(t || "")
      .replace(/^\s*(\d{1,2}[-/.月]\d{1,2}日?|前几天|这几天|这两天|昨天|前天)\s*/, "")
      .replace(/[\s，,。.！!？?、；;：:「」“”"'（）()]/g, "")
      .toLowerCase();
  }
  // 用户这次又说了同一件事（比如今天又洗了碗）就保留：只去掉这次没提到的旧记录
  function dropOldWins(r, recent, text) {
    if (!r || !r.wins.length || !recent || !recent.length) return r;
    var said = norm(text);
    var olds = recent.map(function (w) { return norm(w.text); }).filter(function (t) { return t.length >= 2 && said.indexOf(t) < 0; });
    r.wins = r.wins.filter(function (w) {
      var n = norm(w.text);
      return !olds.some(function (o) { return n === o || n.indexOf(o) >= 0 || o.indexOf(n) >= 0; });
    });
    return r;
  }

  // 出错、超时、格式不对时用的兜底回复（界面文字在 js/ui/i18n.js 里）
  function fallback() {
    return { wins: [], next_step: null, smaller_step: null, steps: [], reply: I18n.t("ai.fallback"), safety: false, intent: "mine", fallback: true };
  }

  return { validate: validate, fallback: fallback, dropOldWins: dropOldWins };
})();
