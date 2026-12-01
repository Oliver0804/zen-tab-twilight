const $ = (id) => document.getElementById(id);
const SOON_MS = 10 * 60_000;

let settings;
let currentTab;
let currentState;

// 動作後立即重新掃描，讓分頁列顏色同步更新
async function refresh() {
  await browser.runtime.sendMessage({ type: "tick" }).catch(() => {});
  await render();
}

function el(tag, props = {}, children = []) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function faviconOf(url) {
  return url?.startsWith("http") || url?.startsWith("data:image") ? url : "../icons/icon-48.png";
}

function describeState(s) {
  if (s.reason) return s.reason;
  const parts = [];
  if (s.tab.discarded) parts.push("已休眠");
  else if (s.discardIn !== Infinity) parts.push(`${formatDuration(s.discardIn)}後休眠`);
  if (s.closeIn !== Infinity) parts.push(`${formatDuration(s.closeIn)}後關閉`);
  if (s.rule) parts.push(`規則 ${s.rule.domain}`);
  if (s.meta.extendMs) parts.push(`已延長 ${formatDuration(s.meta.extendMs)}`);
  return parts.join(" · ");
}

async function render() {
  settings = await getSettings();
  [currentTab] = await browser.tabs.query({ active: true, currentWindow: true });
  const { tabs, ctx, states } = await evaluateAll(settings);

  $("enabled").checked = settings.enabled;
  $("notifyBeforeClose").checked = settings.notifyBeforeClose;

  const managed = states.filter((s) => !s.reason);
  const soon = managed.filter((s) => s.closeIn <= SOON_MS).length;
  const closeText = settings.timeoutMinutes
    ? `${formatDuration(settings.timeoutMinutes * 60_000)}未使用即關閉`
    : "不自動關閉";
  $("summary").textContent = settings.enabled
    ? `${closeText} · ${tabs.length} 個分頁中 ${managed.length} 個受管理${soon ? `，${soon} 個 10 分鐘內關閉` : ""}`
    : "已暫停，不會自動處理分頁";

  // 目前分頁一定是 active，改成「離開後」的狀態來顯示
  currentState = evaluateTab({ ...currentTab, active: false }, settings, ctx);
  const isProtected = currentState.meta.protected;
  $("current").textContent = currentState.reason
    ? `此分頁不會被關閉：${currentState.reason}`
    : `此分頁離開後：${describeState(currentState)}`;
  $("currentCard").dataset.level = colorLevel(idleRatio(currentState)) ?? "none";
  $("protect").textContent = isProtected ? "取消保護" : "保護此分頁";
  $("extend").textContent = `延長 ${formatDuration(settings.extendMinutes * 60_000)}`;
  $("extend").disabled = !!currentState.reason;

  const host = hostnameOf(currentTab.url);
  $("whitelistSite").disabled = !host || isWhitelisted(currentTab.url, settings.whitelist);
  $("whitelistSite").title = host ? `將 ${host} 加入白名單` : "";

  renderUpcoming(states);
  await renderClosed();
}

function renderUpcoming(states) {
  const list = states
    .filter((s) => !s.reason && s.tab.id !== currentTab.id)
    .sort((a, b) => Math.min(a.closeIn, a.discardIn) - Math.min(b.closeIn, b.discardIn));

  $("emptyUpcoming").hidden = list.length > 0;
  $("upcomingList").replaceChildren(
    ...list.map((s) => {
      const info = el("div", { className: "info", title: `${s.tab.url}\n點擊切換到此分頁` }, [
        el("div", { className: "title", textContent: s.tab.title || s.tab.url }),
        el("div", {
          className: `meta${s.closeIn <= SOON_MS ? " soon" : ""}`,
          textContent: describeState(s),
        }),
      ]);
      info.addEventListener("click", async () => {
        await focusTab(s.tab);
        window.close();
      });

      const extend = el("button", { textContent: "+", title: "延長" });
      extend.addEventListener("click", async () => {
        await extendTab(s.tab, settings.extendMinutes);
        refresh();
      });
      const protect = el("button", { textContent: "🔒", title: "保護此分頁" });
      protect.addEventListener("click", async () => {
        await setTabProtected(s.tab.id, true);
        refresh();
      });

      const ratio = idleRatio(s);
      const bar = el("div", { className: "bar" }, [
        el("span", { style: `width:${Math.round((ratio ?? 0) * 100)}%` }),
      ]);
      info.append(bar);

      return el("li", { className: `lvl-${colorLevel(ratio) ?? "none"}` }, [
        el("img", { src: faviconOf(s.tab.favIconUrl), alt: "" }),
        info,
        el("div", { className: "actions" }, [extend, protect]),
      ]);
    }),
  );
}

async function renderClosed() {
  const history = await getHistory();
  $("emptyClosed").hidden = history.length > 0;
  $("restoreBatch").disabled = history.length === 0;

  $("closedList").replaceChildren(
    ...history.map((item, index) => {
      const info = el("div", { className: "info", title: `${item.url}\n點擊重新開啟` }, [
        el("div", { className: "title", textContent: item.title }),
        el("div", {
          className: "meta",
          textContent: `${formatDuration(Date.now() - item.closedAt)}前關閉${item.sessionId ? "" : " · 不含瀏覽紀錄"}`,
        }),
      ]);
      info.addEventListener("click", async () => {
        await restoreHistoryAt(index);
        window.close();
      });
      return el("li", {}, [el("img", { src: faviconOf(item.favIconUrl), alt: "" }), info]);
    }),
  );
}

function selectPanel(name) {
  document.querySelectorAll(".tabs button").forEach((b) => {
    const on = b.dataset.panel === name;
    b.setAttribute("aria-selected", String(on));
    $(b.dataset.panel).hidden = !on;
  });
  try {
    localStorage.setItem("panel", name);
  } catch {}
}

document.querySelectorAll(".tabs button").forEach((b) =>
  b.addEventListener("click", () => selectPanel(b.dataset.panel)),
);

$("enabled").addEventListener("change", async (e) => {
  await saveSettings({ enabled: e.target.checked });
  await browser.runtime.sendMessage({ type: "tick" });
  render();
});

$("notifyBeforeClose").addEventListener("change", async (e) => {
  await saveSettings({ notifyBeforeClose: e.target.checked });
  render();
});

$("protect").addEventListener("click", async () => {
  await setTabProtected(currentTab.id, !currentState.meta.protected);
  refresh();
});

$("extend").addEventListener("click", async () => {
  await extendTab(currentTab, settings.extendMinutes);
  refresh();
});

$("whitelistSite").addEventListener("click", async () => {
  const host = hostnameOf(currentTab.url);
  if (!host) return;
  await saveSettings({ whitelist: [...settings.whitelist, host] });
  refresh();
});

$("restoreBatch").addEventListener("click", async () => {
  await restoreLastBatch();
  render();
});

$("clearHistory").addEventListener("click", async () => {
  await setHistory([]);
  renderClosed();
});

$("sweepNow").addEventListener("click", async () => {
  const { closed, discarded } = await browser.runtime.sendMessage({ type: "tick" });
  const parts = [];
  if (closed) parts.push(`關閉 ${closed} 個`);
  if (discarded) parts.push(`休眠 ${discarded} 個`);
  $("sweepNow").textContent = parts.length ? parts.join("、") : "沒有需要處理的";
  setTimeout(() => ($("sweepNow").textContent = "立即掃描"), 2000);
  render();
});

$("openOptions").addEventListener("click", () => {
  browser.runtime.openOptionsPage();
  window.close();
});

browser.commands.getAll().then((cmds) => {
  const key = cmds.find((c) => c.name === "restore-last-batch")?.shortcut;
  $("shortcut").textContent = key ? `${key} 還原最後一批` : "";
});

try {
  const saved = localStorage.getItem("panel");
  if (saved === "closed") selectPanel("closed");
} catch {}

render();
