// 分頁狀態計算與操作（背景頁與 popup 共用）
//
// 每個分頁的「實際閒置時間」：
//   (現在 − lastAccessed) − 期間內的暫停時段 − 手動延長的時間
// 暫停時段來自電腦閒置、睡眠或瀏覽器關閉（見 background.js）。

const TAB_PROTECTED = "tac-protected";
const TAB_EXTEND = "tac-extend"; // { base: lastAccessed, ms }，分頁被重新使用後自動失效
const TAB_LEVEL = "tac-level"; // { level, at }，給 userchrome 腳本讀取上色

const HISTORY_KEY = "closedHistory";
const PAUSES_KEY = "pauses";
const IDLE_SINCE_KEY = "idleSince";

// ---------- 綁在分頁上的狀態（sessions.setTabValue，重開瀏覽器後仍保留） ----------

async function getTabMeta(tab) {
  try {
    const [isProtected, extend, level] = await Promise.all([
      browser.sessions.getTabValue(tab.id, TAB_PROTECTED),
      browser.sessions.getTabValue(tab.id, TAB_EXTEND),
      browser.sessions.getTabValue(tab.id, TAB_LEVEL),
    ]);
    const extendMs = extend && extend.base === tab.lastAccessed ? extend.ms : 0;
    return { protected: isProtected === true, extendMs, level: level?.level ?? null };
  } catch {
    return { protected: false, extendMs: 0, level: null }; // 例如特殊頁面無法存值
  }
}

async function setTabProtected(tabId, value) {
  if (value) await browser.sessions.setTabValue(tabId, TAB_PROTECTED, true);
  else await browser.sessions.removeTabValue(tabId, TAB_PROTECTED);
}

async function extendTab(tab, minutes) {
  const meta = await getTabMeta(tab);
  await browser.sessions.setTabValue(tab.id, TAB_EXTEND, {
    base: tab.lastAccessed,
    ms: meta.extendMs + minutes * 60_000,
  });
}

// ---------- 暫停時段 ----------

function mergeIntervals(list) {
  const sorted = list.filter((i) => i.end > i.start).sort((a, b) => a.start - b.start);
  const out = [];
  for (const i of sorted) {
    const last = out[out.length - 1];
    if (last && i.start <= last.end) last.end = Math.max(last.end, i.end);
    else out.push({ ...i });
  }
  return out;
}

function overlapMs(intervals, from, to) {
  let total = 0;
  for (const i of intervals) total += Math.max(0, Math.min(i.end, to) - Math.max(i.start, from));
  return total;
}

async function getPauses(settings, now) {
  if (!settings.pauseWhenIdle) return [];
  const { [PAUSES_KEY]: pauses = [], [IDLE_SINCE_KEY]: idleSince = null } =
    await browser.storage.local.get([PAUSES_KEY, IDLE_SINCE_KEY]);
  const list = [...pauses];
  if (idleSince) list.push({ start: idleSince, end: now }); // 目前正在閒置
  return mergeIntervals(list);
}

async function addPause(start, end) {
  if (end - start < 1000) return;
  const { [PAUSES_KEY]: pauses = [] } = await browser.storage.local.get(PAUSES_KEY);
  const keepAfter = end - (MAX_MINUTES + 1440) * 60_000;
  const next = mergeIntervals([...pauses, { start, end }]).filter((i) => i.end > keepAfter);
  await browser.storage.local.set({ [PAUSES_KEY]: next.slice(-500) });
}

// ---------- 計算 ----------

function exemptReason(tab, settings, meta) {
  if (tab.active) return "目前使用中";
  if (meta.protected) return "已手動保護";
  if (settings.excludePinned && tab.pinned) return "釘選分頁";
  if (settings.excludeAudible && tab.audible) return "正在播放聲音";
  if (settings.excludeHidden && tab.hidden) return "隱藏分頁";
  if (isWhitelisted(tab.url, settings.whitelist)) return "白名單網域";
  if (typeof tab.lastAccessed !== "number") return "沒有使用紀錄";
  return null;
}

function thresholdsFor(tab, settings) {
  const rule = matchDomainRule(tab.url, settings.domainRules);
  const closeMin = rule ? rule.minutes : settings.timeoutMinutes;
  let discardMin = settings.discardMinutes;
  if (discardMin && closeMin && discardMin >= closeMin) discardMin = 0; // 會先被關掉，不必休眠
  return { closeMs: closeMin * 60_000, discardMs: discardMin * 60_000, rule };
}

// 載入計算所需的上下文：暫停時段、每個分頁的保護/延長狀態
async function loadContext(tabs, settings, now = Date.now()) {
  const [pauses, metas] = await Promise.all([
    getPauses(settings, now),
    Promise.all(tabs.map(getTabMeta)),
  ]);
  return { now, pauses, meta: new Map(tabs.map((t, i) => [t.id, metas[i]])) };
}

// 回傳 { tab, meta, reason?, idleMs, closeIn, discardIn }；closeIn/discardIn 為 Infinity 代表不會發生
function evaluateTab(tab, settings, ctx) {
  const meta = ctx.meta.get(tab.id) ?? { protected: false, extendMs: 0, level: null };
  const reason = exemptReason(tab, settings, meta);
  if (reason) return { tab, meta, reason, idleMs: 0, closeIn: Infinity, discardIn: Infinity };

  const raw = ctx.now - tab.lastAccessed;
  const paused = overlapMs(ctx.pauses, tab.lastAccessed, ctx.now);
  const idleMs = Math.max(0, raw - paused - meta.extendMs);
  const { closeMs, discardMs, rule } = thresholdsFor(tab, settings);

  const closeIn = closeMs ? closeMs - idleMs : Infinity;
  const discardIn = discardMs && !tab.discarded ? discardMs - idleMs : Infinity;
  const result = { tab, meta, rule, idleMs, closeIn, discardIn };
  if (closeIn === Infinity && discardIn === Infinity) {
    result.reason = rule ? "網域規則：不關閉" : tab.discarded ? "已休眠" : "未設定關閉時間";
  }
  return result;
}

// 閒置比例 0~1（相對於關閉時間）；不會被關閉時回傳 null
function idleRatio(state) {
  if (state.reason || state.closeIn === Infinity) return null;
  return Math.min(1, state.idleMs / (state.idleMs + state.closeIn));
}

// 0 ~ ⅓ 綠、⅓ ~ ⅔ 橘、⅔ 以上紅
function colorLevel(ratio) {
  if (ratio == null) return null;
  if (ratio < 1 / 3) return "green";
  if (ratio < 2 / 3) return "orange";
  return "red";
}

// 使用中的分頁以「離開後」的狀態計算，用來顯示顏色
function levelState(state, settings, ctx) {
  return state.tab.active ? evaluateTab({ ...state.tab, active: false }, settings, ctx) : state;
}

async function evaluateAll(settings) {
  const tabs = await browser.tabs.query({});
  const ctx = await loadContext(tabs, settings);
  return { tabs, ctx, states: tabs.map((t) => evaluateTab(t, settings, ctx)) };
}

// ---------- 關閉紀錄與還原 ----------

async function getHistory() {
  const { [HISTORY_KEY]: history = [] } = await browser.storage.local.get(HISTORY_KEY);
  return history;
}

async function setHistory(history) {
  await browser.storage.local.set({ [HISTORY_KEY]: history });
}

// 優先用 sessions.restore（保留上一頁/下一頁紀錄），失效時改開新分頁
async function restoreEntry(entry, { active = true } = {}) {
  if (entry.sessionId) {
    try {
      await browser.sessions.restore(entry.sessionId);
      return;
    } catch {
      // sessionId 已過期（超過復原上限或重開過瀏覽器）
    }
  }
  await browser.tabs.create({ url: entry.url, active });
}

async function restoreHistoryAt(index) {
  const history = await getHistory();
  const entry = history[index];
  if (!entry) return;
  await restoreEntry(entry);
  history.splice(index, 1);
  await setHistory(history);
}

async function restoreLastBatch() {
  const history = await getHistory();
  if (!history.length) return 0;
  const batch = history[0].closedAt;
  const entries = history.filter((h) => h.closedAt === batch);
  for (const e of entries.reverse()) await restoreEntry(e, { active: false });
  await setHistory(history.filter((h) => h.closedAt !== batch));
  return entries.length;
}

async function focusTab(tab) {
  await browser.tabs.update(tab.id, { active: true });
  await browser.windows.update(tab.windowId, { focused: true });
}
