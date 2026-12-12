/*
 * 「练习模式」和「AI 模式」的开关，以及 AI 模式怎么拿到回复
 *
 *   练习模式：现在的规则回复（js/ai/ai.js 里的 MockBrain，按关键词套模板）
 *   AI 模式 ：把这次的话 + 最近 7 天的 Wins + 用户摘要 + 今天的电量打成一个请求，交给 transport，
 *             拿回结构化 JSON（格式见 js/ai/schema.js），校验后变成聊天面板能显示的回复。
 *
 * transport（请求发到哪里）：
 *   ENDPOINT 填了 worker 的地址（见 worker/README.md）就 fetch 到真后端；留空则用 MockAPI（js/ai/mock-api.js，写死的示例，不联网）。
 *   ⚠️ 这里只有地址，没有 key。key 只存在 Cloudflare Worker 的环境变量里。
 *
 * 默认是 AI 模式。手动切换的选择存在 localStorage 的 winslog-ai-mode2（"practice" | "ai"），属于界面偏好，不在备份里。
 * （旧的 winslog-ai-mode 不再读：改成默认 AI 之后，每个人都先从 AI 模式开始。）
 *
 * 自动退回练习模式（不弹窗，只在那条回复下面轻轻提示一句）：
 *   AI 出错 / 超时 / 模型乱回 → 这一句改用练习模式回答，接下来 10 分钟先用练习模式，之后自动再试 AI
 *   这个人发得太快（按 IP 限流）→ 这一句用练习模式回答，1 分钟后再试 AI
 *   全站今天的额度用完 → 今天剩下的时间都用练习模式，明天自动回到 AI
 *   点一下模式标签可以马上换回 AI 再试。
 */
var AIMode = (function () {
  var KEY = "winslog-ai-mode2";
  var degradedUntil = 0, degradedWhy = ""; // 出错后暂时用练习模式到什么时候（只在这次打开的页面里有效）
  var ENDPOINT = "https://wins-log-ai.yuqinghuangedu.workers.dev/chat"; // Worker 的地址（只是地址，没有 key）；留空 = 用假接口 mock-api.js
  var TIMEOUT_MS = 15000;

  function pref() { try { return localStorage.getItem(KEY) === "practice" ? "practice" : "ai"; } catch (e) { return "ai"; } }
  // 现在实际用的模式：选了 AI，但正在「暂时退回」或今天额度用完 → 练习模式
  function get() {
    if (pref() !== "ai") return "practice";
    if (tiredToday() || Date.now() < degradedUntil) return "practice";
    return "ai";
  }
  // 是不是「选了 AI、但暂时退回了练习模式」（模式标签上的说明用）
  function fallenBack() { return pref() === "ai" && get() === "practice"; }
  function set(m) {
    try { localStorage.setItem(KEY, m === "ai" ? "ai" : "practice"); } catch (e) {}
    if (m === "ai") { degradedUntil = 0; try { localStorage.removeItem(TIRED_KEY); } catch (e) {} } // 手动换回 AI：马上再试
    document.dispatchEvent(new CustomEvent("aimode:change", { detail: get() }));
  }
  function isAI() { return get() === "ai"; }

  var DAY = 24 * 3600 * 1000;

  // 最近 7 天的 Wins（只带文字和日期，不带别的）
  function recentWins() {
    var since = Date.now() - 7 * DAY;
    return Store.allWins().filter(function (t) { return t.doneAt >= since; }).slice(-60).map(function (t) {
      return { text: t.text, date: Store.dayKey(new Date(t.doneAt)) };
    });
  }
  // 用户摘要：小助手记得的事（js/ai/memory.js 维护，200 字以内；清空后就是空的）
  function summary() { return String(Store.userMeta().summary || "").slice(0, 200); }

  // 今天聊过的最近几句（不含这一句）：让助手接得上「继续拆」「下一个」。
  // 助手那几句如果放进了清单 / 拆出了步骤，把这些也写上（回复里只有一句短话，光看它助手想不起来拆了什么）
  function historyOf(messages) {
    return (messages || []).slice(0, -1).filter(function (m) { return m && m.text && !m.greeting; }).slice(-10).map(function (m) {
      var t = String(m.text).slice(0, 200);
      if (m.role === "assistant") {
        if (m.tasks && m.tasks.length > 1) t += "（已放进今日清单：" + m.tasks.join(" / ") + "）";
        if (m.steps && m.steps.length) t += "（拆出的步骤：" + m.steps.join(" / ") + "）";
        t = t.slice(0, 360);
      }
      return { role: m.role === "assistant" ? "assistant" : "user", text: t };
    });
  }

  function buildRequest(text, lang, messages) {
    var d = new Date(), pad = function (n) { return (n < 10 ? "0" : "") + n; };
    var req = { text: text, wins: recentWins(), summary: summary(), energy: Store.userMeta().energy || null,
                time: pad(d.getHours()) + ":" + pad(d.getMinutes()), lang: lang };
    req.history = historyOf(messages);                                                     // 刚才的对话
    req.today = (typeof Tasks !== "undefined" && Tasks.todayForAI) ? Tasks.todayForAI() : []; // 今日清单（含已拆出的小步骤）
    if (typeof AIIntent !== "undefined" && AIIntent.pendingSplit && AIIntent.pendingSplit()) req.split = true; // 这一句是「拆小一点」
    return req;
  }

  // 发到 worker 的其他接口（比如 /summary）。没配 ENDPOINT 时返回 null，由调用方自己用假数据
  function post(path, body) {
    if (!ENDPOINT) return null;
    var url = ENDPOINT.replace(/\/chat$/, path);
    var ctl = typeof AbortController === "function" ? new AbortController() : null;
    var timer = ctl ? setTimeout(function () { ctl.abort(); }, TIMEOUT_MS) : 0;
    return fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: ctl ? ctl.signal : undefined })
      .then(function (r) { clearTimeout(timer); return r.json(); }, function (e) { clearTimeout(timer); throw e; });
  }

  function transport(request) {
    if (!ENDPOINT) return MockAPI.chat(request);
    var ctl = typeof AbortController === "function" ? new AbortController() : null;
    var timer = ctl ? setTimeout(function () { ctl.abort(); }, TIMEOUT_MS) : 0;
    return fetch(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(request),
      signal: ctl ? ctl.signal : undefined
    }).then(function (r) { clearTimeout(timer); return r.json(); }, function (e) { clearTimeout(timer); throw e; });
  }

  // 返回聊天面板用的 Reply（和 ai.js 的格式一致，再加 nextStep / safety / fallback）
  function chat(messages, context) {
    var last = messages.length ? messages[messages.length - 1].text : "";
    var req = buildRequest(last, context && context.lang || "zh", messages);
    return transport(req)
      .then(function (raw) {
        // 被限流：global = 全站今天的额度用完了；ip = 这个人发得太快 / 今天太多
        if (raw && raw.limited === "global") return tired();
        if (raw && raw.limited === "ip") return fallBack("fast", 60 * 1000);
        if (raw && raw.fallback) return fallBack("error", 10 * 60 * 1000);     // 后端说模型出错 / 超时
        var ok = AISchema.dropOldWins(AISchema.validate(raw), req.wins, req.text);
        return ok ? toReply(ok) : fallBack("error", 10 * 60 * 1000);           // 格式不对
      }, function () { return fallBack("error", 10 * 60 * 1000); });           // 连不上 / 超时
  }

  // 全站额度用完：今天改用练习模式，记下日期（明天可以再回 AI 模式）
  var TIRED_KEY = "winslog-ai-tired";
  function tired() {
    try { localStorage.setItem(TIRED_KEY, Store.dayKey()); } catch (e) {}
    document.dispatchEvent(new CustomEvent("aimode:change", { detail: get() }));
    return { usePractice: true, note: I18n.t("ai.note.tired") };
  }
  // 暂时退回练习模式：这一句交给练习模式回答（ai.js 看到 usePractice 就用规则回复），回复下面带一句轻提示
  function fallBack(why, ms) {
    degradedUntil = Date.now() + ms; degradedWhy = why;
    document.dispatchEvent(new CustomEvent("aimode:change", { detail: get() }));
    setTimeout(function () { document.dispatchEvent(new CustomEvent("aimode:change", { detail: get() })); }, ms + 50); // 时间到了：标签自动变回 AI
    return { usePractice: true, note: I18n.t("ai.note." + why) };
  }
  function tiredToday() { try { return localStorage.getItem(TIRED_KEY) === Store.dayKey(); } catch (e) { return false; } }

  function toReply(r) {
    if (r.safety) return { reply: "", safety: true, plan: null, intent: "mine" };
    var out = { reply: r.reply, plan: null, safety: false, fallback: !!r.fallback, intent: r.intent || "mine" };
    // intent=todo：用户明确说要做某件事。这件事由网页直接放进今日清单（js/ai/intent.js），
    // 所以这里只带一句鼓励，不带清单、不带步骤、不带下一小步。
    if (out.intent === "todo") { if (r.tasks && r.tasks.length) out.tasks = r.tasks; return out; }
    if (r.wins.length) out.plan = { mode: "done", items: r.wins.map(function (w) { return { text: w.text, note: w.note }; }) };
    // 拆了任务：显示步骤卡片（「换更小的」作用在第一步上）；没拆：显示「下一小步」卡片
    if (r.steps.length) out.steps = { items: r.steps, smaller: r.smaller_step };
    else if (r.next_step) out.nextStep = { text: r.next_step, smaller: r.smaller_step };
    return out;
  }

  return { get: get, set: set, isAI: isAI, pref: pref, fallenBack: fallenBack, chat: chat, buildRequest: buildRequest, tiredToday: tiredToday, post: post };
})();
