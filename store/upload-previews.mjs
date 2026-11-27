// 上傳商店截圖到 AMO：node store/upload-previews.mjs [--replace]
// 金鑰讀自環境變數 WEB_EXT_API_KEY / WEB_EXT_API_SECRET（npm run store:upload 會載入 .env）
import { createHmac, randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ADDON = "tab-twilight";
const API = "https://addons.mozilla.org/api/v5";
const DIR = join(dirname(fileURLToPath(import.meta.url)), "screenshots");
const REPLACE = process.argv.includes("--replace");

const CAPTIONS = {
  "1-countdown": {
    "en-US": "Every tab fades from green to orange to red before it is closed.",
    "zh-TW": "每個分頁在關閉前會由綠轉橘再轉紅。",
  },
  "2-restore": {
    "en-US": "Recently closed tabs: restore the last batch with history intact.",
    "zh-TW": "最近關閉清單：一鍵還原整批，保留瀏覽紀錄。",
  },
  "3-settings": {
    "en-US": "Per-site timers, whitelist, and tabs that are never touched.",
    "zh-TW": "依網域設定時間、白名單、不處理的分頁類型。",
  },
};

const { WEB_EXT_API_KEY: KEY, WEB_EXT_API_SECRET: SECRET } = process.env;
if (!KEY || !SECRET) throw new Error("缺少 WEB_EXT_API_KEY / WEB_EXT_API_SECRET");

const b64url = (buf) => Buffer.from(buf).toString("base64url");
function jwt() {
  const iat = Math.floor(Date.now() / 1000);
  const head = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = b64url(JSON.stringify({ iss: KEY, jti: randomUUID(), iat, exp: iat + 60 }));
  const sig = createHmac("sha256", SECRET).update(`${head}.${body}`).digest("base64url");
  return `${head}.${body}.${sig}`;
}

async function api(path, { method = "GET", json, form } = {}) {
  let res;
  for (;;) {
    res = await fetch(`${API}${path}`, {
      method,
      headers: { Authorization: `JWT ${jwt()}`, ...(json ? { "Content-Type": "application/json" } : {}) },
      body: json ? JSON.stringify(json) : form,
    });
    if (res.status !== 429) break;
    // 被限流：照 AMO 提示的秒數等待後重試
    const wait = Number((await res.text()).match(/(\d+) seconds?/)?.[1] ?? 60) + 2;
    console.log(`  被限流，等待 ${wait} 秒…`);
    await new Promise((r) => setTimeout(r, wait * 1000));
  }
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

const addon = await api(`/addons/addon/${ADDON}/?lang=en-US`);
const name = typeof addon.name === "string" ? addon.name : addon.name?.["en-US"];
console.log(`附加元件：${name}（狀態 ${addon.status}），目前截圖 ${addon.previews.length} 張`);

if (addon.previews.length) {
  if (!REPLACE) {
    console.log("已經有截圖，要覆蓋請加 --replace");
    process.exit(0);
  }
  for (const p of addon.previews) await api(`/addons/addon/${ADDON}/previews/${p.id}/`, { method: "DELETE" });
  console.log(`已刪除舊截圖 ${addon.previews.length} 張`);
}

const files = readdirSync(DIR).filter((f) => f.endsWith(".png")).sort();
for (const [position, file] of files.entries()) {
  const form = new FormData();
  form.append("image", new Blob([readFileSync(join(DIR, file))], { type: "image/png" }), file);
  form.append("position", String(position));
  const preview = await api(`/addons/addon/${ADDON}/previews/`, { method: "POST", form });

  const caption = CAPTIONS[file.replace(/\.png$/, "")];
  if (caption) {
    await api(`/addons/addon/${ADDON}/previews/${preview.id}/`, { method: "PATCH", json: { caption } });
  }
  console.log(`✓ ${file}（#${preview.id}）`);
}
