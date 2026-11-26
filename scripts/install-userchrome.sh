#!/usr/bin/env bash
# 安裝 fx-autoconfig 載入器，並把 userchrome/*.uc.js 複製到 Zen 設定檔。
# Zen 更新後 App 內的 config.js 會被覆蓋，重新執行本腳本即可。
#
# 用法：scripts/install-userchrome.sh [設定檔資料夾]
#   不帶參數時，讀 profiles.ini 找 Zen 正在使用的預設設定檔。
set -euo pipefail

REPO_DIR="$(cd "$(dirname "$0")/.." && pwd)"
APP_RES="${ZEN_APP:-/Applications/Zen.app}/Contents/Resources"
ZEN_DIR="$HOME/Library/Application Support/zen"
LOADER_REPO="https://github.com/MrOtherGuy/fx-autoconfig.git"

if [[ $# -ge 1 ]]; then
  PROFILE="$1"
else
  # [Install...] 區段的 Default= 是 Zen 實際使用的設定檔
  REL="$(awk -F= '/^\[Install/{f=1;next} /^\[/{f=0} f&&$1=="Default"{print $2; exit}' "$ZEN_DIR/profiles.ini")"
  PROFILE="$ZEN_DIR/$REL"
fi
[[ -d "$PROFILE" ]] || { echo "找不到設定檔：$PROFILE" >&2; exit 1; }
[[ -d "$APP_RES" ]] || { echo "找不到 Zen：$APP_RES" >&2; exit 1; }

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
echo "→ 下載 fx-autoconfig"
git clone -q --depth 1 "$LOADER_REPO" "$TMP/fx-autoconfig"
SRC="$TMP/fx-autoconfig"

echo "→ 安裝載入器到 $APP_RES"
cp "$SRC/program/config.js" "$APP_RES/config.js"
mkdir -p "$APP_RES/defaults/pref"
cp "$SRC/program/defaults/pref/config-prefs.js" "$APP_RES/defaults/pref/config-prefs.js"

echo "→ 安裝 utils 與腳本到 $PROFILE/chrome"
mkdir -p "$PROFILE/chrome/utils" "$PROFILE/chrome/JS"
cp "$SRC"/profile/chrome/utils/* "$PROFILE/chrome/utils/"
cp "$REPO_DIR"/userchrome/*.uc.js "$PROFILE/chrome/JS/"

echo "✓ 完成。到 Zen 的 about:support →「清除啟動快取」（會自動重啟）讓腳本生效。"
