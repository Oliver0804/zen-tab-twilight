const $ = (id) => document.getElementById(id);
const CHECKBOXES = ["excludePinned", "excludeAudible", "excludeHidden", "pauseWhenIdle", "tabColors", "notifyBeforeClose"];
const NUMBERS = ["minTabsPerWindow", "historyLimit", "warnMinutes", "extendMinutes", "idleMinutes"];

function splitMinutes(minutes) {
  if (minutes && minutes % 1440 === 0) return { value: minutes / 1440, unit: 1440 };
  if (minutes && minutes % 60 === 0) return { value: minutes / 60, unit: 60 };
  return { value: minutes, unit: 1 };
}

function setDuration(prefix, minutes) {
  const { value, unit } = splitMinutes(minutes);
  $(`${prefix}Value`).value = value;
  $(`${prefix}Unit`).value = String(unit);
}

function readDuration(prefix) {
  return Number($(`${prefix}Value`).value) * Number($(`${prefix}Unit`).value);
}

// 回傳 { rules, errors }
function parseRules(text) {
  const rules = [];
  const errors = [];
  text.split("\n").forEach((line, i) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) return;
    const [domain, duration = ""] = trimmed.split(/\s+/);
    const minutes = parseDuration(duration);
    if (minutes === null) errors.push(`第 ${i + 1} 行「${trimmed}」格式不對`);
    else rules.push({ domain, minutes });
  });
  return { rules, errors };
}

async function load() {
  const s = await getSettings();
  setDuration("timeout", s.timeoutMinutes);
  setDuration("discard", s.discardMinutes);
  NUMBERS.forEach((id) => ($(id).value = s[id]));
  CHECKBOXES.forEach((id) => ($(id).checked = s[id]));
  $("whitelist").value = s.whitelist.join("\n");
  syncNotifyInput();
  $("domainRules").value = s.domainRules
    .map((r) => `${r.domain} ${formatDurationShort(r.minutes)}`)
    .join("\n");
}

// 關掉通知時，通知時間欄位一起停用
function syncNotifyInput() {
  $("warnMinutes").disabled = !$("notifyBeforeClose").checked;
}
$("notifyBeforeClose").addEventListener("change", syncNotifyInput);

function showStatus(text, isError = false) {
  $("status").textContent = text;
  $("status").classList.toggle("error", isError);
  if (!isError) setTimeout(() => ($("status").textContent = ""), 4000);
}

$("form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const { rules, errors } = parseRules($("domainRules").value);
  if (errors.length) return showStatus(errors.join("；"), true);

  const saved = await saveSettings({
    timeoutMinutes: readDuration("timeout"),
    discardMinutes: readDuration("discard"),
    whitelist: $("whitelist").value.split(/[\n,]+/),
    domainRules: rules,
    ...Object.fromEntries(NUMBERS.map((id) => [id, $(id).value])),
    ...Object.fromEntries(CHECKBOXES.map((id) => [id, $(id).checked])),
  });
  await load(); // 顯示清理過的值

  const notes = [];
  if (saved.discardMinutes && saved.timeoutMinutes && saved.discardMinutes >= saved.timeoutMinutes) {
    notes.push("休眠時間不短於關閉時間，休眠不會生效");
  }
  if (!saved.discardMinutes && !saved.timeoutMinutes && !saved.domainRules.length) {
    notes.push("休眠與關閉都設為 0，插件不會處理任何分頁");
  }
  showStatus(notes.length ? `已儲存（注意：${notes.join("；")}）` : "已儲存");
  browser.runtime.sendMessage({ type: "tick" }).catch(() => {});
});

load();
