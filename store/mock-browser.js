// 產生商店截圖用：以示範資料模擬 WebExtension 的 browser API，讓 popup / options 原始碼直接渲染
(() => {
  const MIN = 60_000;
  const now = Date.now();
  const params = new URLSearchParams(location.search);

  const icon = (letter, bg) =>
    "data:image/svg+xml," +
    encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" rx="4" fill="${bg}"/><text x="8" y="12" font-size="10" font-family="Arial" font-weight="bold" text-anchor="middle" fill="#fff">${letter}</text></svg>`,
    );

  let id = 0;
  const tab = (title, url, idleMin, extra = {}) => ({
    id: ++id,
    windowId: 1,
    title,
    url,
    favIconUrl: icon(title[0].toUpperCase(), extra.color ?? "#6e6e73"),
    lastAccessed: now - idleMin * MIN,
    active: false,
    pinned: false,
    audible: false,
    hidden: false,
    discarded: false,
    ...extra,
  });

  const tabs = [
    tab("Tab Twilight — README", "https://github.com/example/tab-twilight", 0, { active: true, color: "#24292f" }),
    tab("Inbox (3) — Mail", "https://mail.example.com/", 300, { pinned: true, color: "#d93025" }),
    tab("Lo-fi beats to code to", "https://music.example.com/", 90, { audible: true, color: "#1db954" }),
    tab("Array.prototype.flatMap() — MDN", "https://developer.mozilla.org/docs/flatMap", 6, { color: "#1b1b1b" }),
    tab("Quarterly planning — Docs", "https://docs.example.com/q4-planning", 28, { color: "#1a73e8" }),
    tab("How do I debounce in JS? — Q&A", "https://stackoverflow.com/q/123", 49, { color: "#f48024" }),
    tab("Conference talk — Video", "https://www.youtube.com/watch?v=demo", 22, { color: "#ff0000" }),
    tab("Design system — Figma", "https://www.figma.com/file/demo", 72, { color: "#a259ff", discarded: true }),
    tab("Hacker News", "https://news.ycombinator.com/", 96, { color: "#ff6600", discarded: true }),
    tab("Rust ownership explained", "https://blog.example.dev/rust-ownership", 111, { color: "#b7410e", discarded: true }),
    tab("Team wiki — Onboarding", "https://wiki.example.com/onboarding", 116, { color: "#00897b", discarded: true }),
  ];

  const local = {
    enabled: true,
    timeoutMinutes: 120,
    discardMinutes: 60,
    warnMinutes: 5,
    extendMinutes: 60,
    tabColors: true,
    pauseWhenIdle: true,
    idleMinutes: 5,
    excludePinned: true,
    excludeAudible: true,
    excludeHidden: false,
    minTabsPerWindow: 1,
    whitelist: ["calendar.example.com"],
    domainRules: [
      { domain: "youtube.com", minutes: 30 },
      { domain: "notion.so", minutes: 4320 },
    ],
    historyLimit: 50,
    pauses: [],
    closedHistory: [
      { title: "Weekend trip ideas", url: "https://travel.example.com/", favIconUrl: icon("W", "#0288d1"), closedAt: now - 4 * MIN, sessionId: "a" },
      { title: "Old PR review #482", url: "https://github.com/example/pull/482", favIconUrl: icon("O", "#24292f"), closedAt: now - 4 * MIN, sessionId: "b" },
      { title: "Coffee grinder comparison", url: "https://shop.example.com/", favIconUrl: icon("C", "#795548"), closedAt: now - 4 * MIN, sessionId: "c" },
      { title: "Release notes 2.3", url: "https://blog.example.com/2-3", favIconUrl: icon("R", "#5b5bd6"), closedAt: now - 75 * MIN, sessionId: null },
      { title: "Async iterators deep dive", url: "https://blog.example.dev/async", favIconUrl: icon("A", "#455a64"), closedAt: now - 190 * MIN, sessionId: null },
    ],
  };

  const tabValues = { 5: { "tac-extend": { base: tabs[4].lastAccessed, ms: 0 } } };

  const pick = (store, keys) => {
    if (keys == null) return { ...store };
    const list = typeof keys === "string" ? [keys] : Array.isArray(keys) ? keys : Object.keys(keys);
    return Object.fromEntries(list.filter((k) => k in store).map((k) => [k, structuredClone(store[k])]));
  };
  const area = (store) => ({
    get: async (k) => pick(store, k),
    set: async (o) => Object.assign(store, structuredClone(o)),
    remove: async () => {},
  });
  const noopEvent = { addListener() {} };

  window.browser = {
    storage: { local: area(local), session: area({}), onChanged: noopEvent },
    tabs: {
      query: async (q = {}) => (q.active ? tabs.filter((t) => t.active) : tabs).map((t) => ({ ...t })),
      update: async () => {},
      create: async () => {},
    },
    windows: { update: async () => {} },
    sessions: {
      getTabValue: async (tabId, key) => tabValues[tabId]?.[key],
      setTabValue: async () => {},
      removeTabValue: async () => {},
      restore: async () => {},
    },
    runtime: {
      sendMessage: async () => ({ closed: 0, discarded: 0 }),
      openOptionsPage: () => {},
      getURL: (p) => p,
    },
    commands: { getAll: async () => [{ name: "restore-last-batch", shortcut: "⌃⇧Z" }] },
  };

  // 截圖用的版面調整：?list=列表高度&scroll=元素 id
  if (params.get("list")) {
    document.head.insertAdjacentHTML("beforeend", `<style>.list{max-height:${params.get("list")}px !important}</style>`);
  }
  if (params.get("scroll")) {
    window.addEventListener("load", () =>
      setTimeout(() => document.getElementById(params.get("scroll"))?.scrollIntoView({ block: "end" }), 50),
    );
  }

  if (params.get("panel") === "closed") {
    window.addEventListener("load", () =>
      setTimeout(() => document.querySelector('[data-panel="closed"]')?.click(), 50),
    );
  }
})();
