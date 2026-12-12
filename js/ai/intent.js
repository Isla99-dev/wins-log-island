/*
 * 小助手的「意图分流」（js/ai/intent.js）
 *
 * AI 每句话都会带一个 intent（在 worker/src/prompt.js 里定的，网页这边在 js/ai/schema.js 校验）：
 *
 *   "todo" —— 用户明确说了今天要做的事（「今天要出门」「下午写报告」「继续做核心项目」）
 *             → 网页直接把它放进今日清单，回复下面给两个小按钮（「拆小一点」「聊聊今天」）
 *             → 一口气说了好几件（「第一个……第二个……」）：AI 在 tasks 里一件一条列出来（后端没部署新版时，
 *               网页自己按「第一、第二、1.2.3.」拆），每一件都放进清单；「拆小一点」从第一件开始一件接一件拆，
 *               拆完一件出现「接着拆：XX」，打字说「继续拆 / 下一个 / 拆第二个」也行（由网页记着顺序，不靠 AI 回想）
 *   "mine" —— 其他情况：迷茫、倾诉、说自己已经做了什么
 *             → 照常挖 Wins；如果助手问「要把 XX 放进清单吗？」，旁边给一个「放进清单」按钮
 *   判断不了按 "mine" 处理。
 *
 * 这个模块只管分流，不碰 3D 画面，也不碰聊天面板的渲染：
 *   - AIIntent.onReply(msg, userText)  AI 回完一句之后：要不要把事情放进清单、给哪些小按钮
 *   - AIIntent.act(action, msg)         用户点了小按钮之后：拆小一点 / 接着拆 / 聊聊今天 / 放进清单
 *   - AIIntent.rewrite(text)            用户打字说「继续拆 / 下一个」：换成明确的「帮我把「XX」拆小一点」发给 AI
 *   - AIIntent.splitTasks(text)         一段话里有几件事，拆成一条一条
 *   - AIIntent.pluck(reply)             从「要把 XX 放进清单吗？」里把 XX 摘出来
 *
 * 界面文字都在 js/ui/i18n.js 里；这个文件里不写死任何中文或英文。
 */
var AIIntent = (function () {

  // ---------- 从用户这句话里，找出「要做的那件事」 ----------
  var ZH_TIME = /^(?:今天|今日|明天|后天|今天上午|今天下午|今天晚上|上午|下午|晚上|早上|中午|待会|待会儿|等下|等会儿|一会儿)\s*/;
  var ZH_I = /^(?:我(?:今天|明天|要|想|打算|准备|需要)?)\s*/;
  var ZH_MODAL = /^(?:要|想做|想要|想|打算|计划|准备|准备要|需要|得去|该|我会|我将)\s*/;
  var ZH_TAIL = /(?:吧|了|啊|呀|哦|呢|嘛|喔|咯)\s*$/;
  var EN_TIME = /^(?:today|tonight|tomorrow|this (?:morning|afternoon|evening))\s+/i;
  var EN_I = /^i\s+/i;
  var EN_MODAL = /^(?:need to|need|want to|want|wanna|going to|gonna|have to|got to|gotta|should|plan to|planning to|will|would|'m|am)\s+/i;
  var EN_TAIL = /[.!?,;:]+$/;

  function zhTask(text) {
    var s = String(text || "").trim();
    if (!s) return "";
    s = s.replace(/^[，,、。.\s]+/, "");
    for (var i = 0; i < 2; i++) {
      var before = s;
      s = s.replace(ZH_TIME, "").replace(ZH_I, "").replace(ZH_MODAL, "").trim();
      if (s === before) break;
    }
    return s.replace(ZH_TAIL, "").trim();
  }

  function enTask(text) {
    var s = String(text || "").trim();
    if (!s) return "";
    s = s.replace(EN_TIME, "").replace(EN_I, "").replace(EN_MODAL, "").trim();
    return s.replace(EN_TAIL, "").trim();
  }

  // 从用户这句话里抽出「要做的那件事」。抽不干净就退回原话。
  function taskFrom(text, lang) {
    var s = (lang === "en" ? enTask(text) : zhTask(text)) || "";
    if (s.length < 2 || s.length > 40) s = String(text || "").trim().slice(0, 40);
    return s;
  }

  // ---------- 一段话里有好几件事：一条一条拆开 ----------
  // 只认「说得很明确」的列举：第一个 / 第二件 / 首先 / 其次 / 1. 2. 3. / first, second。
  // （「第二天」「第一次」不算；「然后」「最后」太容易出现在一件事的描述里，也不算——这些交给 AI 的 tasks 字段。）
  var ZH_MARK = /第\s*[一二三四五六七八九十\d]{1,3}\s*(?:个|件|项|条)?(?![天次名周年章季期节课轮步])|首先|其次|(?:^|[\s，,。；;、：:])[（(]?\d{1,2}\s*[）).、．](?!\d)/g;
  var EN_MARK = /\b(?:first(?:ly)?|second(?:ly)?|third(?:ly)?|fourth|fifth|sixth)\b(?!\s+(?:day|time|class|week|year))|(?:^|[\s,;.])\(?\d{1,2}[).](?=\s)/gi;
  var MAX_TASKS = 8;

  // 一条任务太长时，在逗号处截断，别切在半句上
  function clip(s, max) {
    s = String(s || "").trim();
    max = max || 48;
    if (s.length <= max) return s;
    var cut = s.slice(0, max);
    var i = Math.max(cut.lastIndexOf("，"), cut.lastIndexOf(","), cut.lastIndexOf("、"));
    return (i >= 12 ? cut.slice(0, i) : cut).trim();
  }

  function cleanList(arr) {
    var out = [], seen = {};
    (Array.isArray(arr) ? arr : []).forEach(function (t) {
      if (out.length >= MAX_TASKS) return;
      var s = clip(String(t || "").replace(/\s+/g, " ").trim());
      var k = s.toLowerCase().replace(/[\s，,。.！!了'"]/g, "");
      if (s.length < 2 || seen[k]) return;
      seen[k] = 1;
      out.push(s);
    });
    return out;
  }

  // 按列举的记号把一段话切成几件事；少于 2 件就当没找到（返回空数组）
  function cutList(text, markRe, lang) {
    var s = String(text || ""), marks = [], m;
    markRe.lastIndex = 0;
    while ((m = markRe.exec(s))) {
      var lead = /^[\s，,。；;、：:]/.test(m[0]) ? 1 : 0; // 记号前面顺带匹配到的标点不算记号
      marks.push({ s: m.index + lead, e: m.index + m[0].length });
      if (m[0].length === 0) markRe.lastIndex++;
    }
    if (marks.length < 2) return [];
    var out = [];
    for (var i = 0; i < marks.length; i++) {
      var seg = s.slice(marks[i].e, i + 1 < marks.length ? marks[i + 1].s : s.length);
      seg = seg.replace(/^[\s，,、:：]*(?:就是|是|要|想)?[\s，,、:：]*/, "").replace(/[\s，,。.；;、！!]+$/, "");
      seg = lang === "en" ? enTask(seg) : zhTask(seg);
      if (seg.length >= 2) out.push(clip(seg));
    }
    return out.length >= 2 ? cleanList(out) : [];
  }

  // 用户这句话里「今天要做的事」是哪几件。优先用 AI 给的 tasks；AI 少列了（或后端还没更新）就用网页自己按列举拆的；
  // 都没有就当一件事。
  function splitTasks(text, lang, aiTasks) {
    var explicit = cutList(text, lang === "en" ? EN_MARK : ZH_MARK, lang);
    var fromAI = cleanList(aiTasks);
    if (fromAI.length && fromAI.length >= explicit.length) return fromAI;
    if (explicit.length) return explicit;
    if (fromAI.length) return fromAI;
    var one = taskFrom(text, lang);
    return one ? [one] : [];
  }

  // ---------- 从助手的回复里，摘出「要把 XX 放进清单吗？」里的 XX ----------
  var ASK_ZH = /(清单|放到今天|加到今天|加进今天|记到今天)/;
  var ASK_EN = /(on your list|to your list|in your list|on the list|to the list)/i;

  function quoted(text) {
    var s = String(text || "");
    var re = /[「『]([^「」『』]{1,40})[」』]|“([^”]{1,40})”|"([^"]{1,40})"/g;
    var last = null, m;
    while ((m = re.exec(s))) last = (m[1] || m[2] || m[3] || "").trim();
    return last || "";
  }

  // 助手在问「要不要放进清单」吗？是的话把 XX 摘出来
  function pluck(reply, lang) {
    var s = String(reply || "");
    var asking = lang === "en" ? ASK_EN.test(s) : ASK_ZH.test(s);
    if (!asking) return "";
    var q = quoted(s);
    if (!q || q.length > 40) return "";
    return q;
  }

  // ---------- 放进今日清单（顺便让小岛冒一棵小苗） ----------
  function addToList(text) {
    if (!text) return null;
    var exist = Tasks.findByText ? Tasks.findByText(text) : null;
    var id = exist ? exist.id : Tasks.addOne(text);
    if (window.Island && Island.sprout) Island.sprout(text + id); // 小岛上的「种下」小动画
    return id;
  }

  // 一次放进好几件：已经在清单里的不重复加，新的一起加（只响一声），小岛上依次冒出小苗。返回每件的 id（和 texts 一一对应）
  function addAll(texts) {
    var ids = [], fresh = [], slots = [];
    texts.forEach(function (t, i) {
      var exist = Tasks.findByText ? Tasks.findByText(t) : null;
      if (exist) ids[i] = exist.id;
      else { slots.push(i); fresh.push(t); }
    });
    if (fresh.length) {
      var newIds = Tasks.addList ? Tasks.addList(fresh) : fresh.map(function (t) { return Tasks.addOne(t); });
      slots.forEach(function (pos, k) { ids[pos] = newIds[k]; });
    }
    ids.forEach(function (id, i) {
      if (window.Island && Island.sprout) setTimeout(function () { Island.sprout(texts[i] + id); }, i * 450);
    });
    return ids;
  }

  // ---------- AI 回完一句之后：决定这一句要做什么 ----------
  var pendingSplit = null; // 「拆小一点」之后，等着把小步骤变成子项：{ task, taskId, qi }（qi = 在 queue 里是第几件）
  var queue = null;        // 一口气说了好几件之后，按顺序一件一件拆：{ ids, texts, i（下一件）, t }
  var QUEUE_MS = 60 * 60 * 1000;

  function brief(t) { t = String(t || ""); return t.length > 14 ? t.slice(0, 14) + "…" : t; }

  // 开始拆第 i 件：记下「等着把步骤挂到哪件事下面」，返回要发给 AI 的那句话
  function startSplit(i) {
    if (!queue || i < 0 || i >= queue.texts.length) return "";
    pendingSplit = { task: queue.texts[i], taskId: queue.ids[i], qi: i };
    queue.t = Date.now();
    return I18n.t("tasks.splitRequest", { text: queue.texts[i] });
  }

  var CN_NUM = { "一": 1, "二": 2, "两": 2, "三": 3, "四": 4, "五": 5, "六": 6, "七": 7, "八": 8, "九": 9, "十": 10 };

  // 用户打字说「继续拆 / 下一个 / 拆第二个」：队列里还有没拆的，就返回要拆的是第几件（0 开始）；不是就 -1
  function wantsNext(text) {
    if (queue && Date.now() - queue.t > QUEUE_MS) queue = null;
    if (!queue || queue.i >= queue.texts.length) return -1;
    var s = String(text || "").trim();
    if (!s || s.length > 16) return -1;
    var m = s.match(/第\s*([一二两三四五六七八九十\d]+)\s*(?:个|件|项|条)?/);
    if (m) {
      var n = /^\d+$/.test(m[1]) ? parseInt(m[1], 10) : CN_NUM[m[1]];
      if (n >= 1 && n <= queue.texts.length) return n - 1;
    }
    if (/^(?:好的?|嗯+|那|行|可以|请)?[\s，,。]*(?:继续|接着|下一|再来|再拆|然后呢|拆吧|next|continue|go on|keep going)/i.test(s)) return queue.i;
    return -1;
  }

  // 用户打字的话如果是「继续拆」这一类，换成明确的拆分请求（聊天里仍显示用户自己打的字）；不是就返回 null
  function rewrite(text) {
    var i = wantsNext(text);
    return i < 0 ? null : (startSplit(i) || null);
  }

  function onReply(msg, userText, lang) {
    if (!msg || msg.safety) return;
    var intent = msg.intent === "todo" ? "todo" : "mine";
    msg.intent = intent;

    // 「拆小一点」之后回来了：把步骤直接变成那件事的小步骤（子项），不用再点一次。
    // 这一句是在拆任务，不管 AI 说它是 todo 还是 mine，都不再当成新任务放进清单。
    if (pendingSplit) {
      var sp = pendingSplit, got = !!(msg.steps && msg.steps.items && msg.steps.items.length);
      pendingSplit = null;
      msg.intent = "mine";
      if (got) {
        var texts = msg.steps.items.map(function (s) { return s.text; });
        if (sp.taskId) Tasks.addSubItems(sp.taskId, texts);
        else Tasks.addMany(texts);
        msg.steps.added = true;
      }
      msg.task = sp.task;
      msg.taskId = sp.taskId || null;
      // 一口气说了好几件的：拆完这一件，轻轻问要不要接着拆下一件（没拆成就留着「再拆这一件」）
      if (queue && sp.qi != null) {
        if (got) queue.i = Math.max(queue.i, sp.qi + 1);
        var next = got ? queue.i : sp.qi;
        if (next < queue.texts.length) {
          msg.actions = [{ id: "splitNext", i: next, label: I18n.t("ai.actSplitNext", { text: brief(queue.texts[next]) }) }];
        } else {
          msg.note = I18n.t("ai.splitAllDone");
          queue = null;
        }
      }
      return;
    }

    if (intent === "todo") {
      // 用户明确说要做某些事：直接放进今日清单（一件或好几件），回复下面给两个小按钮
      var list = splitTasks(userText, lang, msg.tasks);
      if (list.length) {
        var ids = addAll(list);
        msg.tasks = list;
        msg.taskIds = ids;
        msg.task = list[0];
        msg.taskId = ids[0];
        if (list.length > 1) {
          msg.note = I18n.t("ai.addedN", { n: list.length });
          queue = { ids: ids.slice(), texts: list.slice(), i: 0, t: Date.now() };
        }
      }
      msg.actions = msg.task ? [
        { id: "split", label: I18n.t(list.length > 1 ? "ai.actSplitAll" : "ai.actSplit") },
        { id: "talk", label: I18n.t("ai.actTalk") }
      ] : [];
      return;
    }

    // intent = mine：照常挖 Wins。助手问「要把 XX 放进清单吗？」就给一个按钮
    var ask = pluck(msg.text, lang);
    if (ask) {
      msg.task = ask;
      msg.actions = [{ id: "add", label: I18n.t("ai.actAdd"), task: ask }];
    }
  }

  // ---------- 用户点了小按钮 ----------
  // 返回 null = 不用改按钮；返回 { label, done } = 把按钮改成这个样子
  function act(action, msg, lang) {
    if (!action || !msg) return null;
    if (action.id === "split") {
      // 好几件事：从第一件开始，一件接一件拆（顺序记在 queue 里，不靠 AI 回想前面说了什么）
      if (msg.taskIds && msg.taskIds.length > 1 && msg.tasks && msg.tasks.length === msg.taskIds.length) {
        queue = { ids: msg.taskIds.slice(), texts: msg.tasks.slice(), i: 0, t: Date.now() };
        document.dispatchEvent(new CustomEvent("wins:ask", { detail: { text: startSplit(0) } }));
        return { label: I18n.t("ai.splitStarted"), done: true };
      }
      var task = msg.task || "";
      if (!task) return null;
      pendingSplit = { task: task, taskId: msg.taskId || null };
      // 走「请助手把这件事拆小」的既有通道：助手回了步骤，onReply 会自动收成子项
      document.dispatchEvent(new CustomEvent("wins:ask", { detail: { text: I18n.t("tasks.splitRequest", { text: task }) } }));
      return null;
    }
    if (action.id === "splitNext") {
      var ask = startSplit(typeof action.i === "number" ? action.i : (queue ? queue.i : 0));
      if (!ask) return null;
      document.dispatchEvent(new CustomEvent("wins:ask", { detail: { text: ask } }));
      return { label: I18n.t("ai.splitStarted"), done: true };
    }
    if (action.id === "talk") {
      // 切到挖掘 Wins：问助手今天已经做到了什么
      document.dispatchEvent(new CustomEvent("wins:ask", { detail: { text: I18n.t("ai.talkTodaySend") } }));
      return null;
    }
    if (action.id === "add") {
      var t = action.task || msg.task;
      if (!t) return null;
      addToList(t);
      msg.actions = [];
      return { label: I18n.t("ai.added"), done: true };
    }
    return null;
  }

  return {
    onReply: onReply,
    act: act,
    rewrite: rewrite,
    splitTasks: splitTasks,
    taskFrom: taskFrom,
    pluck: pluck,
    pendingSplit: function () { return pendingSplit; }
  };
})();
