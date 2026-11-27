// 產生 AMO 商店截圖（1280×800）：node store/build.mjs
// popup / options 直接載入插件原始碼，browser API 由 mock-browser.js 提供示範資料。
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const STORE = dirname(fileURLToPath(import.meta.url));
const EXT = resolve(STORE, "../extensions/tab-auto-closer");
const BUILD = join(STORE, "build");
const OUT = join(STORE, "screenshots");
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
mkdirSync(BUILD, { recursive: true });
mkdirSync(OUT, { recursive: true });

// 把插件頁面複製一份：加上 <base> 指回原始目錄，並在原本的 script 前注入 mock
function mockPage(relPath, name) {
  const src = readFileSync(join(EXT, relPath), "utf8");
  const base = pathToFileURL(join(EXT, dirname(relPath)) + "/").href;
  const mock = pathToFileURL(join(STORE, "mock-browser.js")).href;
  const html = src
    .replace("<head>", `<head>\n    <base href="${base}" />`)
    .replace(/(\s*<script src="\.\.\/lib\/settings\.js">)/, `\n    <script src="${mock}"></script>$1`);
  writeFileSync(join(BUILD, name), html);
  return pathToFileURL(join(BUILD, name)).href;
}

const popupUrl = mockPage("popup/popup.html", "popup.html");
const optionsUrl = mockPage("options/options.html", "options.html");

const frame = ({ title, subtitle, bullets, iframe, width, height }) => `<!doctype html>
<html lang="zh-Hant"><head><meta charset="utf-8" />
<style>
  * { box-sizing: border-box; }
  body {
    margin: 0; width: 1280px; height: 800px; overflow: hidden;
    font-family: -apple-system, BlinkMacSystemFont, "PingFang TC", sans-serif;
    background: linear-gradient(135deg, #1b1f3b 0%, #3b2a5a 45%, #b8574a 80%, #f0a050 100%);
    display: flex; align-items: center; gap: 64px; padding: 0 80px; color: #fff;
  }
  .text { flex: 1; }
  h1 { font-size: 46px; line-height: 1.2; margin: 0 0 16px; letter-spacing: -0.5px; }
  p { font-size: 22px; line-height: 1.5; margin: 0 0 28px; color: rgba(255,255,255,.82); }
  ul { list-style: none; padding: 0; margin: 0; display: grid; gap: 14px; font-size: 19px; }
  li { display: flex; gap: 12px; align-items: center; }
  .dot { width: 12px; height: 12px; border-radius: 50%; flex: none; }
  .shot {
    flex: none; width: ${width}px; height: ${height}px; border: 0; border-radius: 14px;
    background: #fff; box-shadow: 0 30px 80px rgba(0,0,0,.45);
  }
</style></head>
<body>
  <div class="text">
    <h1>${title}</h1>
    <p>${subtitle}</p>
    <ul>${bullets.map(([c, t]) => `<li><span class="dot" style="background:${c}"></span>${t}</li>`).join("")}</ul>
  </div>
  <iframe class="shot" src="${iframe}"></iframe>
</body></html>`;

const shots = [
  {
    name: "1-countdown",
    title: "Tabs fade out<br>like twilight",
    subtitle: "分頁像黃昏一樣漸漸淡出，太久沒用就自動休眠、關閉。",
    bullets: [
      ["#30a46c", "Green — recently used　剛用過"],
      ["#f5a524", "Orange — idle for a while　閒置一段時間"],
      ["#e5484d", "Red — closing soon　即將關閉"],
    ],
    iframe: `${popupUrl}?list=380`,
    width: 404,
    height: 690,
  },
  {
    name: "2-restore",
    title: "Nothing is lost",
    subtitle: "被關閉的分頁都留在清單裡，一鍵還原整批，連上一頁 / 下一頁紀錄都保留。",
    bullets: [
      ["#9b9bff", "Restore the last batch with ⌃⇧Z"],
      ["#9b9bff", "Keeps back / forward history"],
      ["#9b9bff", "Notification before closing — click to extend"],
    ],
    iframe: `${popupUrl}?panel=closed`,
    width: 404,
    height: 560,
  },
  {
    name: "3-settings",
    title: "Your rules",
    subtitle: "依網域設定時間、閒置與睡眠時暫停計時、先休眠再關閉。",
    bullets: [
      ["#9b9bff", "Per-site timers: youtube.com 30m"],
      ["#9b9bff", "Timers pause while you're away"],
      ["#9b9bff", "Pinned, playing & protected tabs are safe"],
    ],
    iframe: `${optionsUrl}?scroll=historyLimit`,
    width: 620,
    height: 700,
  },
];

for (const shot of shots) {
  const page = join(BUILD, `${shot.name}.html`);
  writeFileSync(page, frame(shot));
  const out = join(OUT, `${shot.name}.png`);
  execFileSync(CHROME, [
    "--headless=new",
    "--disable-gpu",
    "--hide-scrollbars",
    "--allow-file-access-from-files",
    "--force-device-scale-factor=1",
    "--window-size=1280,800",
    "--virtual-time-budget=3000",
    `--screenshot=${out}`,
    pathToFileURL(page).href,
  ], { stdio: "ignore" });
  console.log("✓", out);
}
