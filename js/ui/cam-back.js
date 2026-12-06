/* 右下角「回到我」按钮（M5 室外手势这一轮加的）
   —— 镜头被平移带离小人之后才出现；点一下镜头平滑回到小人身上（方向和距离都不变）。
   —— 样式沿用现有的玻璃胶囊（.togo.glass 那套颜色和圆角），不新增美术资源。
   —— 只在室外出现：进屋了（IndoorV3.active）就藏起来。 */
(function () {
  var W = window;
  var btn = null, timer = 0;

  function label() {
    return (W.I18n && W.I18n.isEn && W.I18n.isEn()) ? "Back to me" : "回到我";
  }
  function ensure() {
    if (btn) return btn;
    btn = document.createElement("button");
    btn.type = "button";
    btn.className = "camback glass";
    btn.id = "camback";
    btn.setAttribute("aria-label", label());
    var ico = W.Icons ? Icons.svg("compass", 15) : "";
    btn.innerHTML = ico + "<b>" + label() + "</b>";
    btn.addEventListener("click", function (e) {
      e.preventDefault();
      e.stopPropagation();
      if (W.IslandV3 && W.IslandV3.focusPerson) W.IslandV3.focusPerson();
    });
    document.body.appendChild(btn);
    return btn;
  }
  function tick() {
    var on = false;
    if (W.IslandV3 && W.IslandV3.camAway) {
      on = !!W.IslandV3.camAway();
      // 屋里不显示（屋里是另一套相机）
      if (on && W.IndoorV3 && W.IndoorV3.active && W.IndoorV3.active()) on = false;
    }
    var b = ensure();
    if (on) b.classList.add("is-on"); else b.classList.remove("is-on");
  }
  function start() {
    ensure();
    if (timer) return;
    timer = W.setInterval(tick, 120);
    tick();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
