/*
 * 线条图标（v3）：界面上的按钮图标都用这里的细线 SVG，不再用彩色 emoji。
 *   Icons.svg("sun")             → 一段 <svg> 字符串（颜色跟着文字走：currentColor）
 *   <button data-ico="list">…    → Icons.decorate() 会在按钮最前面放上图标（文字可以照常用 data-i18n 换）
 * 规则：24×24 画布、1.8 粗细、圆角线头；颜色默认 #6b5848（由 CSS 的 color 决定）。
 */
var Icons = (function () {
  var P = {
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8"/>',
    // 时间按钮用的白天图标：地平线上的太阳（和设置按钮的齿轮形状区分开）
    daysun: '<path d="M3.5 17.5h17M7 17.5a5 5 0 0 1 10 0M12 6.5v2M5.6 9.6l1.4 1.4M18.4 9.6 17 11M3.5 14h1.5M19 14h1.5"/>',
    moon: '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>',
    clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
    sunrise: '<path d="M4 18h16M7 18a5 5 0 0 1 10 0M12 4v4M9.5 6.5 12 4l2.5 2.5M4.5 13.5l1.5 1M19.5 13.5l-1.5 1"/>',
    sunset: '<path d="M4 18h16M7 18a5 5 0 0 1 10 0M12 9V4M9.5 6.5 12 9l2.5-2.5M4.5 13.5l1.5 1M19.5 13.5l-1.5 1"/>',
    // 天气三选一用的图标（晴/雨/雪）
    wclear: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8"/>',
    wrain: '<path d="M7.2 15.2a4 4 0 0 1 .7-7.93 5.4 5.4 0 0 1 10.4 2.2 3.3 3.3 0 0 1-.8 5.73z"/><path d="M9 18.2l-.9 2.6M13 18.2l-.9 2.6M17 18.2l-.9 2.6"/>',
    wsnow: '<path d="M7.2 14.4a4 4 0 0 1 .7-7.93 5.4 5.4 0 0 1 10.4 2.2 3.3 3.3 0 0 1-.8 5.73z"/><path d="M12 17.2v5M9.8 18.6l4.4 2.2M14.2 18.6l-4.4 2.2"/>',
    // 商店的三个分类（建筑 / 围栏 / 动物）
    shopbuild: '<path d="M3.5 11.5 12 4l8.5 7.5"/><path d="M5.5 11.5V20h13v-8.5"/><path d="M10 20v-5h4v5"/><path d="M2.5 20h19"/>',
    shopfence: '<path d="M4 8v12M9 6v14M15 6v14M20 8v12"/><path d="M2.5 11h19M2.5 16h19"/>',
    shopanimal: '<path d="M4.5 12.5c0-3 2.4-5 5.5-5s5.5 2 5.5 5-2.4 5-5.5 5-5.5-2-5.5-5z"/><path d="M6 8.5 4 5.5M14 8.5 16 5.5"/><circle cx="8.5" cy="11.5" r=".8"/><circle cx="11.5" cy="11.5" r=".8"/>',
    battery1: '<rect x="3" y="7.5" width="16" height="9" rx="2.2"/><path d="M21 10.5v3"/><path d="M6 10.5v3" stroke-width="2.6"/>',
    battery2: '<rect x="3" y="7.5" width="16" height="9" rx="2.2"/><path d="M21 10.5v3"/><path d="M6 10.5v3M9.5 10.5v3" stroke-width="2.6"/>',
    battery3: '<rect x="3" y="7.5" width="16" height="9" rx="2.2"/><path d="M21 10.5v3"/><path d="M6 10.5v3M9.5 10.5v3M13 10.5v3M16 10.5v3" stroke-width="2.6"/>',
    battery0: '<rect x="3" y="7.5" width="16" height="9" rx="2.2"/><path d="M21 10.5v3"/>',
    list: '<path d="M9 6.5h11M9 12h11M9 17.5h11"/><circle cx="4.5" cy="6.5" r=".9"/><circle cx="4.5" cy="12" r=".9"/><circle cx="4.5" cy="17.5" r=".9"/>',
    cart: '<path d="M3 4h2.5l2.2 10.5h10.5L20 8H6.5"/><circle cx="9.5" cy="19" r="1.4"/><circle cx="16.5" cy="19" r="1.4"/>',
    calendar: '<rect x="3.5" y="5" width="17" height="15" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
    book: '<path d="M4 5.5A2 2 0 0 1 6 3.5h5v16H6a2 2 0 0 0-2 2zM20 5.5a2 2 0 0 0-2-2h-5v16h5a2 2 0 0 1 2 2z"/>',
    map: '<path d="M3.5 6.5 9 4l6 2.5 5.5-2.5v13.5L15 20l-6-2.5-5.5 2.5zM9 4v13.5M15 6.5V20"/>',
    compass: '<circle cx="12" cy="12" r="8.5"/><path d="m15.5 8.5-2 5-5 2 2-5z"/>',
    printer: '<path d="M7 9V3.5h10V9M7 17H4.5v-6.5A1.5 1.5 0 0 1 6 9h12a1.5 1.5 0 0 1 1.5 1.5V17H17"/><rect x="7" y="14" width="10" height="6.5" rx="1"/>',
    chat: '<path d="M4 5h16v11H9l-5 4z"/>',
    chair: '<path d="M7 3.5h10v8H7zM5.5 11.5h13M7.5 11.5 6.5 20.5M16.5 11.5l1 9M7 16h10"/>',
    sprout: '<path d="M12 21v-9M12 12c0-4 3-6.5 7-6.5 0 4-3 6.5-7 6.5zM12 14.5c0-3-2.5-5-6-5 0 3 2.5 5 6 5z"/>',
    building: '<path d="M5 21V4.5h9V21M14 9h5v12M3 21h18M8 8h3M8 11.5h3M8 15h3"/>',
    check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
    scissors: '<circle cx="6.5" cy="7" r="2.5"/><circle cx="6.5" cy="17" r="2.5"/><path d="M8.6 8.4 20 17M8.6 15.6 20 7"/>',
    cup: '<path d="M5 9h11v6a4.5 4.5 0 0 1-4.5 4.5h-2A4.5 4.5 0 0 1 5 15zM16 10.5h1.5a2.5 2.5 0 0 1 0 5H16M8.5 3.5c-.8 1 .8 2-.1 3M12 3.5c-.8 1 .8 2-.1 3"/>',
    save: '<path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M4.5 19.5h15"/>',
    folder: '<path d="M3.5 6.5a2 2 0 0 1 2-2h4l2 2.5h7a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>',
    phone: '<rect x="3" y="7" width="18" height="10" rx="2.2"/><path d="M18 10.5v3"/>',
    eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>',
    play: '<path d="M8 5.5v13l10-6.5z"/>',
    sparkle: '<path d="M12 3.5 13.8 10 20.5 12l-6.7 2L12 20.5 10.2 14 3.5 12l6.7-2zM18.5 3.5v3M17 5h3"/>',
    island: '<path d="M3 17.5c3 1.5 6 1.5 9 0s6-1.5 9 0M6 15c1.5-4 4-6 6-6s4.5 2 6 6M12 9V4.5M12 4.5c2 0 3.5 1 4 2.5M12 4.5c-2 0-3.5 1-4 2.5"/>',
    close: '<path d="M6 6l12 12M18 6 6 18"/>',
    // 出门：门框 + 往外走的箭头（和「进去坐坐」的门点区分：这里是框 + 箭头）
    doorout: '<path d="M13.5 4.5H18a1.5 1.5 0 0 1 1.5 1.5v12a1.5 1.5 0 0 1-1.5 1.5h-4.5"/><path d="M3.5 12h9"/><path d="m9 8.5 3.5 3.5L9 15.5"/>'
  };
  function svg(name, size) {
    var s = size || 18;
    return '<svg class="ico" width="' + s + '" height="' + s + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (P[name] || "") + "</svg>";
  }
  // 给带 data-ico 的元素补上图标（文字被 I18n 换掉以后也会补回来）
  function decorate(root) {
    (root || document).querySelectorAll("[data-ico]").forEach(function (el) {
      var first = el.firstElementChild;
      if (first && first.classList && first.classList.contains("ico") && first.dataset.name === el.dataset.ico) return;
      if (first && first.classList && first.classList.contains("ico")) first.remove();
      el.insertAdjacentHTML("afterbegin", svg(el.dataset.ico, +el.dataset.icoSize || 18));
      el.firstElementChild.dataset.name = el.dataset.ico;
    });
  }
  return { svg: svg, decorate: decorate };
})();
