// 每分鐘掃描一次：休眠 / 關閉逾時分頁、發出關閉前通知、更新圖示數字。
// Firefox MV3 背景頁是非常駐的 event page，所有狀態都要存在 storage 或分頁上。

const ALARM_NAME = "tab-auto-closer-sweep";
const LAST_TICK_KEY = "lastTick";
const WARNED_KEY = "warned"; // storage.session：{ tabId: "lastAccessed:extendMs" }
const NOTIFY_KEY = "notifyMap"; // storage.session：{ notificationId: [tabId] }
const GAP_MS = 3 * 60_000; // 兩次掃描間隔超過這麼久，視為電腦睡眠或瀏覽器關閉
const UPCOMING_MS = 10 * 60_000; // 圖示數字顯示幾分鐘內會被關閉的分頁

// ---------- 掃描 ----------

async function recordGap(now, settings) {
  const { [LAST_TICK_KEY]: lastTick } = await browser.storage.local.get(LAST_TICK_KEY);
  if (settings.pauseWhenIdle && lastTick && now - lastTick > GAP_MS) {
    await addPause(lastTick, now);
  }
  await browser.storage.local.set({ [LAST_TICK_KEY]: now });
}

async function tick() {
  const settings = await getSettings();
  await recordGap(Date.now(), settings);
  const { tabs, ctx, states } = await evaluateAll(settings);

  if (!settings.enabled) {
    await syncLevels(states, settings, ctx);
    await browser.action.setBadgeText({ text: "" });
    return { closed: 0, discarded: 0 };
  }

  // 關閉：每個視窗內最久沒用的先關，並遵守最少保留數
  const toClose = [];
  const windowSize = new Map();
  for (const t of tabs) windowSize.set(t.windowId, (windowSize.get(t.windowId) ?? 0) + 1);
  for (const [windowId, size] of windowSize) {
    const expired = states
      .filter((s) => s.tab.windowId === windowId && s.closeIn <= 0)
      .sort((a, b) => b.idleMs - a.idleMs);
    toClose.push(...expired.slice(0, Math.max(0, size - settings.minTabsPerWindow)));
  }
  const closingIds = new Set(toClose.map((s) => s.tab.id));

  // 休眠：到了休眠門檻但還不到關閉的分頁
  const toDiscard = states.filter((s) => s.discardIn <= 0 && !closingIds.has(s.tab.id));
  if (toDiscard.length) {
    await browser.tabs.discard(toDiscard.map((s) => s.tab.id)).catch(console.error);
  }

  if (toClose.length) await closeTabs(toClose.map((s) => s.tab), ctx.now, settings);

  const remaining = states.filter((s) => !closingIds.has(s.tab.id));
  await syncLevels(remaining, settings, ctx);
  await warnUpcoming(remaining, settings);
  await updateBadge(states, toClose.length, settings);
  return { closed: toClose.length, discarded: toDiscard.length };
}

async function closeTabs(tabs, now, settings) {
  await browser.tabs.remove(tabs.map((t) => t.id));

  // 找回剛關閉分頁的 sessionId，之後還原能保留瀏覽紀錄
  const recent = await browser.sessions.getRecentlyClosed({ maxResults: 25 }).catch(() => []);
  const used = new Set();
  const sessionIdFor = (t) => {
    const hit = recent.find((r) => r.tab && r.tab.url === t.url && !used.has(r.tab.sessionId));
    if (!hit) return null;
    used.add(hit.tab.sessionId);
    return hit.tab.sessionId;
  };

  if (settings.historyLimit === 0) return;
  const entries = tabs.map((t) => ({
    url: t.url,
    title: t.title || t.url,
    favIconUrl: t.favIconUrl || "",
    lastAccessed: t.lastAccessed,
    closedAt: now,
    sessionId: sessionIdFor(t),
  }));
  await setHistory([...entries, ...(await getHistory())].slice(0, settings.historyLimit));
}

// ---------- 分頁列顏色（由 userchrome/tab-auto-closer-colors.uc.js 讀取） ----------

async function syncLevels(states, settings, ctx) {
  const show = settings.enabled && settings.tabColors;
  await Promise.all(
    states.map(async (s) => {
      const level = show ? colorLevel(idleRatio(levelState(s, settings, ctx))) : null;
      if (level === s.meta.level) return; // 沒變就不寫，減少 session 寫入
      try {
        if (level) await browser.sessions.setTabValue(s.tab.id, TAB_LEVEL, { level, at: ctx.now });
        else await browser.sessions.removeTabValue(s.tab.id, TAB_LEVEL);
      } catch {
        // 特殊頁面無法存值，略過
      }
    }),
  );
}

// ---------- 關閉前通知 ----------

async function warnUpcoming(states, settings) {
  if (!settings.notifyBeforeClose || !settings.warnMinutes) return;
  const warnMs = settings.warnMinutes * 60_000;
  const { [WARNED_KEY]: warned = {} } = await browser.storage.session.get(WARNED_KEY);

  const fresh = [];
  const nextWarned = {};
  for (const s of states) {
    if (!(s.closeIn > 0 && s.closeIn <= warnMs)) continue;
    const stamp = `${s.tab.lastAccessed}:${s.meta.extendMs}`;
    nextWarned[s.tab.id] = stamp;
    if (warned[s.tab.id] !== stamp) fresh.push(s);
  }
  await browser.storage.session.set({ [WARNED_KEY]: nextWarned });
  if (!fresh.length) return;

  const soonest = Math.min(...fresh.map((s) => s.closeIn));
  const titles = fresh.slice(0, 3).map((s) => `• ${s.tab.title || hostnameOf(s.tab.url)}`);
  if (fresh.length > 3) titles.push(`…還有 ${fresh.length - 3} 個`);

  const id = `warn-${Date.now()}`;
  const { [NOTIFY_KEY]: map = {} } = await browser.storage.session.get(NOTIFY_KEY);
  map[id] = fresh.map((s) => s.tab.id);
  await browser.storage.session.set({ [NOTIFY_KEY]: map });

  await browser.notifications.create(id, {
    type: "basic",
    iconUrl: browser.runtime.getURL("icons/icon-96.png"),
    title: `${fresh.length} 個分頁將在 ${formatDuration(soonest)}內關閉`,
    message: `${titles.join("\n")}\n點這則通知可全部延長 ${formatDuration(settings.extendMinutes * 60_000)}`,
  });
}

browser.notifications.onClicked.addListener(async (id) => {
  const { [NOTIFY_KEY]: map = {} } = await browser.storage.session.get(NOTIFY_KEY);
  const tabIds = map[id];
  if (!tabIds) return;
  delete map[id];
  await browser.storage.session.set({ [NOTIFY_KEY]: map });
  await browser.notifications.clear(id);

  const settings = await getSettings();
  for (const tabId of tabIds) {
    const tab = await browser.tabs.get(tabId).catch(() => null);
    if (tab) await extendTab(tab, settings.extendMinutes);
  }
  await tick();
});

browser.notifications.onClosed.addListener(async (id) => {
  const { [NOTIFY_KEY]: map = {} } = await browser.storage.session.get(NOTIFY_KEY);
  if (!(id in map)) return;
  delete map[id];
  await browser.storage.session.set({ [NOTIFY_KEY]: map });
});

// ---------- 工具列圖示 ----------

async function updateBadge(states, closedNow, settings) {
  if (closedNow) {
    await browser.action.setBadgeBackgroundColor({ color: "#e5484d" });
    await browser.action.setBadgeText({ text: String(closedNow) });
    await browser.action.setTitle({ title: `Tab Twilight：剛關閉 ${closedNow} 個分頁` });
    return;
  }
  const window = Math.max(UPCOMING_MS, settings.warnMinutes * 60_000);
  const upcoming = states.filter((s) => s.closeIn > 0 && s.closeIn <= window).length;
  await browser.action.setBadgeBackgroundColor({ color: "#f5a524" });
  await browser.action.setBadgeText({ text: upcoming ? String(upcoming) : "" });
  await browser.action.setTitle({
    title: upcoming
      ? `Tab Twilight：${upcoming} 個分頁將在 ${formatDuration(window)}內關閉`
      : "Tab Twilight",
  });
}

// ---------- 閒置偵測 ----------

async function applyIdleInterval() {
  const settings = await getSettings();
  browser.idle.setDetectionInterval(settings.idleMinutes * 60);
}

browser.idle.onStateChanged.addListener(async (state) => {
  const settings = await getSettings();
  const now = Date.now();
  const { [IDLE_SINCE_KEY]: idleSince } = await browser.storage.local.get(IDLE_SINCE_KEY);

  if (state === "active") {
    if (idleSince && settings.pauseWhenIdle) await addPause(idleSince, now);
    await browser.storage.local.remove(IDLE_SINCE_KEY);
  } else if (!idleSince && settings.pauseWhenIdle) {
    // 偵測到閒置時，使用者其實已經 idleMinutes 沒有操作了
    await browser.storage.local.set({ [IDLE_SINCE_KEY]: now - settings.idleMinutes * 60_000 });
  }
});

// ---------- 右鍵選單 ----------

function createMenus() {
  browser.menus.removeAll().then(() => {
    const tab = ["tab"];
    browser.menus.create({ id: "protect", type: "checkbox", title: "保護此分頁（不自動關閉）", contexts: tab });
    browser.menus.create({ id: "extend", title: "延長", contexts: tab });
    browser.menus.create({ id: "discard", title: "立即休眠", contexts: tab });
    browser.menus.create({ id: "whitelist", title: "將此網站加入白名單", contexts: tab });
    browser.menus.create({ id: "restore-batch", title: "還原最後一批自動關閉的分頁", contexts: ["action"] });
  });
}

browser.menus.onShown.addListener(async (info, tab) => {
  if (!info.contexts.includes("tab") || !tab) return;
  const settings = await getSettings();
  const ctx = await loadContext([tab], settings);
  const state = evaluateTab({ ...tab, active: false }, settings, ctx);
  const host = hostnameOf(tab.url);
  const extendLabel = formatDuration(settings.extendMinutes * 60_000);
  const remaining =
    state.closeIn === Infinity ? `（${state.reason ?? "不會關閉"}）` : `（剩 ${formatDuration(state.closeIn)}）`;

  browser.menus.update("protect", { checked: state.meta.protected });
  browser.menus.update("extend", {
    title: `延長 ${extendLabel}${remaining}`,
    enabled: !state.reason,
  });
  browser.menus.update("discard", { enabled: !tab.active && !tab.discarded });
  browser.menus.update("whitelist", {
    title: host ? `將 ${host} 加入白名單` : "將此網站加入白名單",
    enabled: !!host && !isWhitelisted(tab.url, settings.whitelist),
  });
  browser.menus.refresh();
});

browser.menus.onClicked.addListener(async (info, tab) => {
  const settings = await getSettings();
  switch (info.menuItemId) {
    case "protect":
      await setTabProtected(tab.id, info.checked);
      break;
    case "extend":
      await extendTab(tab, settings.extendMinutes);
      break;
    case "discard":
      await browser.tabs.discard(tab.id);
      break;
    case "whitelist":
      await saveSettings({ whitelist: [...settings.whitelist, hostnameOf(tab.url)] });
      break;
    case "restore-batch":
      await restoreLastBatch();
      break;
  }
  await tick();
});

// ---------- 快捷鍵 ----------

browser.commands.onCommand.addListener(async (command) => {
  if (command === "restore-last-batch") {
    await restoreLastBatch();
  } else if (command === "toggle-protect") {
    const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
    if (tab) await setTabProtected(tab.id, !(await getTabMeta(tab)).protected);
  }
  await tick();
});

// ---------- 生命週期 ----------

function ensureAlarm() {
  browser.alarms.create(ALARM_NAME, { periodInMinutes: 1 });
}

browser.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_NAME) tick().catch(console.error);
});

browser.runtime.onInstalled.addListener(async () => {
  await saveSettings({}); // 寫入預設值並清理舊格式
  createMenus();
  ensureAlarm();
});

browser.runtime.onStartup.addListener(ensureAlarm);

// 關掉通知時，順便收掉畫面上還沒關閉的通知
async function clearWarnings() {
  const { [NOTIFY_KEY]: map = {} } = await browser.storage.session.get(NOTIFY_KEY);
  await Promise.all(Object.keys(map).map((id) => browser.notifications.clear(id)));
  await browser.storage.session.set({ [NOTIFY_KEY]: {}, [WARNED_KEY]: {} });
}

browser.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if ("idleMinutes" in changes) applyIdleInterval();
  if (changes.notifyBeforeClose?.newValue === false) clearWarnings();
});

browser.runtime.onMessage.addListener((msg) => {
  if (msg?.type === "tick") return tick();
  return undefined;
});

ensureAlarm();
applyIdleInterval();
