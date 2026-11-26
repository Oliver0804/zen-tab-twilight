// ==UserScript==
// @name           Tab Twilight Colors
// @description    讀取 Tab Twilight 插件寫在分頁上的閒置等級，在 Zen 分頁列畫出綠 / 橘 / 紅色條
// @include        main
// ==/UserScript==

// 資料流：插件每分鐘用 sessions.setTabValue 寫入 { level, ratio, at }，
// 這裡用 SessionStore.getCustomTabValue 讀出並設成分頁的 tac-level 屬性，由 CSS 上色。
// 插件寫入的 key 格式是 "extension:<插件 ID>:<key>"，值是 JSON 字串。

(() => {
  const KEY = "extension:tab-auto-closer@goodtools.local:tac-level";
  const POLL_MS = 5000;

  const CSS = `
    .tabbrowser-tab[tac-level] {
      --tac-color: transparent;
    }
    .tabbrowser-tab[tac-level="green"]  { --tac-color: #30a46c; }
    .tabbrowser-tab[tac-level="orange"] { --tac-color: #f5a524; }
    .tabbrowser-tab[tac-level="red"]    { --tac-color: #e5484d; }

    .tabbrowser-tab[tac-level] .tab-background {
      background-image: linear-gradient(to right, var(--tac-color) 0 3px, transparent 3px) !important;
    }
    /* 快被關閉的分頁標題稍微變淡 */
    .tabbrowser-tab[tac-level="red"]:not([selected]) .tab-label-container {
      opacity: 0.75;
    }
  `;

  function injectStyle() {
    const sss = Cc["@mozilla.org/content/style-sheet-service;1"].getService(Ci.nsIStyleSheetService);
    const uri = Services.io.newURI("data:text/css;charset=utf-8," + encodeURIComponent(CSS));
    if (!sss.sheetRegistered(uri, sss.AUTHOR_SHEET)) sss.loadAndRegisterSheet(uri, sss.AUTHOR_SHEET);
  }

  function readLevel(tab) {
    try {
      const raw = SessionStore.getCustomTabValue(tab, KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  function levelFor(tab) {
    const data = readLevel(tab);
    if (!data?.level) return null;
    // 目前選取中，或插件算完之後又被使用過 → 視為剛用過
    if (tab.selected || tab.lastAccessed > data.at) return "green";
    return data.level;
  }

  function paint() {
    for (const tab of gBrowser.tabs) {
      const level = levelFor(tab);
      if (level) {
        if (tab.getAttribute("tac-level") !== level) tab.setAttribute("tac-level", level);
      } else if (tab.hasAttribute("tac-level")) {
        tab.removeAttribute("tac-level");
      }
    }
  }

  function init() {
    injectStyle();
    paint();
    const container = gBrowser.tabContainer;
    for (const ev of ["TabSelect", "TabOpen", "TabAttrModified", "SSTabRestored"]) {
      container.addEventListener(ev, () => paint());
    }
    const timer = setInterval(paint, POLL_MS);
    window.addEventListener("unload", () => clearInterval(timer), { once: true });
  }

  if (gBrowserInit.delayedStartupFinished) {
    init();
  } else {
    const observer = (subject) => {
      if (subject !== window) return;
      Services.obs.removeObserver(observer, "browser-delayed-startup-finished");
      init();
    };
    Services.obs.addObserver(observer, "browser-delayed-startup-finished");
  }
})();
