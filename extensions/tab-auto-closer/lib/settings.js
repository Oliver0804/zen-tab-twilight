// 設定的預設值、驗證與讀寫（背景頁、popup、options 共用，以全域變數提供）

const DEFAULT_SETTINGS = Object.freeze({
  enabled: true,
  timeoutMinutes: 120, // 關閉門檻；0 = 不關閉
  discardMinutes: 0, // 休眠門檻；0 = 不休眠，需小於關閉門檻才生效
  notifyBeforeClose: true, // 關閉前發系統通知
  warnMinutes: 5, // 關閉前幾分鐘發通知
  extendMinutes: 60, // 「延長」一次加多久
  tabColors: true, // 在 Zen 分頁列顯示顏色（需安裝 userchrome 腳本）
  pauseWhenIdle: true, // 電腦閒置、睡眠或瀏覽器關閉時暫停計時
  idleMinutes: 5, // 多久沒操作算閒置
  excludePinned: true, // 釘選分頁（含 Zen Essentials）不處理
  excludeAudible: true, // 正在播放聲音的分頁不處理
  excludeHidden: false, // 隱藏分頁（Zen 其他 workspace 的分頁）不處理
  minTabsPerWindow: 1, // 每個視窗至少保留幾個分頁
  whitelist: [], // 網域白名單，"github.com" 也會比對 "gist.github.com"
  domainRules: [], // 依網域的關閉門檻 [{ domain, minutes }]，minutes = 0 代表不關閉
  historyLimit: 50, // 「最近關閉」最多保留幾筆
});

const MAX_MINUTES = 60 * 24 * 30;

function clampInt(value, min, max, fallback) {
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function normalizeDomain(entry) {
  return String(entry)
    .trim()
    .toLowerCase()
    .replace(/^[a-z]+:\/\//, "")
    .replace(/^\*\./, "")
    .replace(/[/:].*$/, "");
}

function sanitizeRules(list) {
  if (!Array.isArray(list)) return [];
  const byDomain = new Map();
  for (const r of list) {
    const domain = normalizeDomain(r?.domain ?? "");
    if (!domain) continue;
    byDomain.set(domain, { domain, minutes: clampInt(r.minutes, 0, MAX_MINUTES, 0) });
  }
  return [...byDomain.values()];
}

// 驗證並補齊設定，避免 storage 內有壞資料
function sanitizeSettings(raw = {}) {
  const d = DEFAULT_SETTINGS;
  const bool = (v, f) => (typeof v === "boolean" ? v : f);
  const list = Array.isArray(raw.whitelist) ? raw.whitelist : d.whitelist;
  return {
    enabled: bool(raw.enabled, d.enabled),
    timeoutMinutes: clampInt(raw.timeoutMinutes, 0, MAX_MINUTES, d.timeoutMinutes),
    discardMinutes: clampInt(raw.discardMinutes, 0, MAX_MINUTES, d.discardMinutes),
    notifyBeforeClose: bool(raw.notifyBeforeClose, d.notifyBeforeClose),
    warnMinutes: clampInt(raw.warnMinutes, 0, 120, d.warnMinutes),
    extendMinutes: clampInt(raw.extendMinutes, 1, MAX_MINUTES, d.extendMinutes),
    tabColors: bool(raw.tabColors, d.tabColors),
    pauseWhenIdle: bool(raw.pauseWhenIdle, d.pauseWhenIdle),
    idleMinutes: clampInt(raw.idleMinutes, 1, 120, d.idleMinutes),
    excludePinned: bool(raw.excludePinned, d.excludePinned),
    excludeAudible: bool(raw.excludeAudible, d.excludeAudible),
    excludeHidden: bool(raw.excludeHidden, d.excludeHidden),
    minTabsPerWindow: clampInt(raw.minTabsPerWindow, 0, 100, d.minTabsPerWindow),
    whitelist: [...new Set(list.map(normalizeDomain).filter(Boolean))],
    domainRules: sanitizeRules(raw.domainRules),
    historyLimit: clampInt(raw.historyLimit, 0, 500, d.historyLimit),
  };
}

async function getSettings() {
  const raw = await browser.storage.local.get(Object.keys(DEFAULT_SETTINGS));
  return sanitizeSettings(raw);
}

async function saveSettings(partial) {
  const merged = sanitizeSettings({ ...(await getSettings()), ...partial });
  await browser.storage.local.set(merged);
  return merged;
}

function hostnameOf(url) {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return "";
  }
}

function domainMatches(host, domain) {
  return host === domain || host.endsWith("." + domain);
}

function isWhitelisted(url, whitelist) {
  const host = hostnameOf(url);
  return !!host && whitelist.some((d) => domainMatches(host, d));
}

// 找出最具體（最長）的網域規則
function matchDomainRule(url, rules) {
  const host = hostnameOf(url);
  if (!host) return null;
  return rules
    .filter((r) => domainMatches(host, r.domain))
    .sort((a, b) => b.domain.length - a.domain.length)[0] ?? null;
}

// "30m" / "2h" / "3d" / "never" ↔ 分鐘數
function parseDuration(text) {
  const t = String(text).trim().toLowerCase();
  if (t === "never" || t === "0" || t === "不關閉") return 0;
  const m = t.match(/^(\d+)\s*(m|min|h|d)?$/);
  if (!m) return null;
  const unit = { m: 1, min: 1, h: 60, d: 1440 }[m[2] ?? "m"];
  return Number(m[1]) * unit;
}

function formatDurationShort(minutes) {
  if (minutes === 0) return "never";
  if (minutes % 1440 === 0) return `${minutes / 1440}d`;
  if (minutes % 60 === 0) return `${minutes / 60}h`;
  return `${minutes}m`;
}

function formatDuration(ms) {
  const min = Math.max(0, Math.round(ms / 60000));
  if (min < 1) return "不到 1 分鐘";
  if (min < 60) return `${min} 分鐘`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (h < 24) return m ? `${h} 小時 ${m} 分` : `${h} 小時`;
  const days = Math.floor(h / 24);
  const rh = h % 24;
  return rh ? `${days} 天 ${rh} 小時` : `${days} 天`;
}
