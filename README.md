# Zen 瀏覽器插件

給 [Zen Browser](https://zen-browser.app/) 用的插件集合。Zen 以 Firefox 為基礎，所以這裡的插件都是標準 Firefox WebExtension（Manifest V3），在 Firefox 上也能用。

## 目錄結構

```
extensions/
  tab-auto-closer/   自動關閉太久沒用的分頁
userchrome/          Zen 介面腳本（插件 API 做不到的介面修改）
scripts/             安裝工具
```

新增插件時，在 `extensions/` 下開新資料夾，並在 `package.json` 的 scripts 加上對應的指令。

## 插件

### Tab Twilight（`extensions/tab-auto-closer`）

太久沒用的分頁自動休眠、關閉，避免分頁越堆越多。

**判斷方式**
- 以瀏覽器記錄的「最後存取時間」為準，扣掉電腦閒置、睡眠、瀏覽器關閉的時段（可關閉此功能）
- 每分鐘掃描一次；兩階段處理：先休眠（釋放記憶體、保留分頁），再關閉
- 可依網域設定不同的關閉時間，例如 `youtube.com 30m`、`notion.so 3d`
- 不處理：使用中、釘選（含 Zen Essentials）、播放聲音、白名單網域、手動保護的分頁；可選擇不處理 Zen 其他 Workspace 的分頁
- 每個視窗可設定至少保留幾個分頁

**提醒與操作**
- 關閉前幾分鐘發系統通知，點通知就把這些分頁延長
- **分頁列顏色**：依閒置時間佔關閉時間的比例，在 Zen 分頁列左側畫色條：0 ~ ⅓ 綠、⅓ ~ ⅔ 橘、⅔ 以上紅（需安裝介面腳本，見下方）
- 工具列圖示：橘色數字 = 10 分鐘內會關閉的分頁數，紅色 = 剛關閉的數量
- popup：目前分頁狀態、所有分頁的倒數清單（可延長/保護）、最近關閉清單
- 分頁右鍵選單：保護此分頁、延長、立即休眠、加入白名單
- 快捷鍵：`Ctrl+Shift+Z`（macOS 是 Control 鍵；其他系統 `Alt+Shift+Z`）還原最後一批被關閉的分頁；「保護目前分頁」預設沒綁鍵，可到 `about:addons` → 齒輪 →「管理擴充套件快捷鍵」設定
- 還原時優先用瀏覽器的 session 還原，會保留上一頁/下一頁紀錄

**實作備註**
- 保護、延長狀態用 `sessions.setTabValue` 綁在分頁上，重開瀏覽器後仍有效
- 暫停時段來源：`idle` API（閒置），以及兩次掃描相隔超過 3 分鐘（睡眠或瀏覽器關閉）
- 核心計算在 `lib/engine.js`，背景頁與 popup 共用

預設值：120 分鐘關閉、不休眠、關閉前 5 分鐘通知、延長 60 分鐘、閒置 5 分鐘起暫停計時、每視窗至少保留 1 個。

## Zen 介面腳本（分頁列顏色）

插件 API 無法修改分頁列外觀，所以分頁列上色由 `userchrome/tab-auto-closer-colors.uc.js` 負責：插件每分鐘用 `sessions.setTabValue` 把顏色等級寫在分頁上，腳本以 `SessionStore.getCustomTabValue` 讀取並上色。插件必須用 manifest 裡固定的 ID 載入，腳本才讀得到資料。

腳本需要一個能執行 JS 的載入器，二選一（不要同時裝，雖然腳本會避免重複執行）：

### 方法一：Sine（建議，裝好後在 Zen 裡點幾下）

1. 安裝 [Sine](https://github.com/CosmoCreeper/Sine/releases/latest)（Zen 的 mod 管理器，照它的說明執行安裝程式，然後重開 Zen）
2. Zen「設定 → Sine Mods」，打開 Sine 設定裡的 **Enable installing JS from unofficial sources**
3. 在商店下方的輸入框貼上，按安裝：

   ```
   Oliver0804/zen-tab-twilight/tree/master/userchrome
   ```

之後 Sine 會自動更新；在 Sine 裡關掉這個 mod，色條會立即消失，不用重開。

### 方法二：fx-autoconfig（手動）

```bash
npm run install:userchrome   # 安裝載入器到 Zen.app，並複製腳本到預設設定檔
```

裝完到 `about:support` 按「清除啟動快取」（會自動重啟）。

- **Zen 更新後**：App 內的 `config.js` 會被覆蓋，色條會消失，重新執行上面的指令即可
- **移除**：刪掉 `/Applications/Zen.app/Contents/Resources/config.js` 和 `defaults/pref/config-prefs.js`，以及設定檔 `chrome/` 下的 `utils/`、`JS/`

### 發布腳本更新

改完 `userchrome/tab-auto-closer-colors.uc.js` 後，把 `userchrome/theme.json` 的 `updatedAt` 改成現在時間（Sine 用它判斷有沒有新版）再 push。

## 安裝與開發

### 暫時載入（最快）

1. 在 Zen 網址列輸入 `about:debugging#/runtime/this-firefox`
2. 點「載入暫用附加元件」（Load Temporary Add-on）
3. 選 `extensions/tab-auto-closer/manifest.json`

暫時載入的插件在重開瀏覽器後會消失。

### 用 web-ext 開發

```bash
npm install
npm run dev     # 開一個載入插件的 Zen 測試設定檔，改檔案會自動重載
npm run lint    # 檢查 manifest 與程式碼
npm run build   # 打包成 dist/*.zip
```

`npm run dev` 預設 Zen 安裝在 `/Applications/Zen.app`，路徑不同的話請改 `package.json`。

### 長期安裝

Firefox 系瀏覽器的正式版只允許安裝簽署過的插件，有兩種做法：

- **自行簽署（建議）**：到 [addons.mozilla.org](https://addons.mozilla.org/developers/) 申請 API key，用 `web-ext sign --channel unlisted` 取得簽署過的 `.xpi`，不會公開上架
- **關閉簽署檢查**：在 `about:config` 把 `xpinstall.signatures.required` 設為 `false`，再從 `about:addons` →「從檔案安裝附加元件」安裝 `dist/` 裡的 zip。這個設定是否生效要看 Zen 的建置方式
