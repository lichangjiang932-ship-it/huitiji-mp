#!/usr/bin/env bash
# scripts/check-cf-deps.sh · P3-6
# 校验云函数依赖一致性，避免：
#   1. wx-server-sdk 版本漂移（A 用 2.6.3 / B 用 2.7.0 → 调用差异）
#   2. require('./_shared/...') 但 _shared/ 没同步（sync-common.sh 漏跑）
#   3. require('xxx') 但 package.json 没声明（部署后 cannot find module）

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

bad=0

# === 1. wx-server-sdk 版本统一 ===
echo "[check-cf-deps] 1/3  wx-server-sdk 版本统一"
versions=$(grep -h '"wx-server-sdk"' cloudfunctions/*/package.json | sed -E 's/.*"wx-server-sdk":\s*"([^"]+)".*/\1/' | sort -u)
count=$(echo "$versions" | wc -l)
if [ "$count" -gt 1 ]; then
  echo "  [FAIL] wx-server-sdk 版本不统一："
  echo "$versions" | sed 's/^/    /'
  bad=1
else
  echo "  [ok]  统一版本：$versions"
fi

# === 2. _shared/ 引用必须存在 ===
echo "[check-cf-deps] 2/3  _shared/ 引用 vs 文件存在"
while IFS= read -r line; do
  src=$(echo "$line" | cut -d: -f1)
  imp=$(echo "$line" | sed -E "s/.*require\(['\"]\.\\/_shared\\/([^'\")]+)['\"]\).*/\1/")
  dir=$(dirname "$src")
  if [ ! -f "$dir/_shared/$imp.js" ] && [ ! -f "$dir/_shared/$imp" ]; then
    echo "  [FAIL] $src → 引用 ./_shared/$imp 但文件不存在（跑 npm run sync）"
    bad=1
  fi
done < <(grep -rn "require(['\"]\\./_shared/" cloudfunctions/*/index.js 2>/dev/null || true)

# === 3. require('npm-pkg') 必须在 package.json ===
echo "[check-cf-deps] 3/3  npm 依赖 declared check"
for pkg in cloudfunctions/*/package.json; do
  fn=$(dirname "$pkg")
  idx="$fn/index.js"
  [ -f "$idx" ] || continue
  # 抓所有 require('xxx')，过滤本地路径 + node 内置
  deps=$(grep -hoE "require\(['\"][a-zA-Z@][^'\"./]+[^'\"]*['\"]\)" "$idx" 2>/dev/null \
    | sed -E "s/require\(['\"]([^'\"]+)['\"]\)/\1/" \
    | grep -vE "^(fs|path|crypto|http|https|util|stream|url|zlib|child_process|os|querystring|buffer)$" \
    | sort -u || true)
  for d in $deps; do
    # 取顶层包名（@scope/x 或 x）
    top=$(echo "$d" | awk -F/ '{ if ($1 ~ /^@/) print $1"/"$2; else print $1 }')
    if ! grep -q "\"$top\"" "$pkg"; then
      echo "  [FAIL] $idx → require('$d') 但 $pkg 未声明 \"$top\""
      bad=1
    fi
  done
done

if [ "$bad" -ne 0 ]; then
  echo "[check-cf-deps] FAILED"
  exit 1
fi
echo "[check-cf-deps] all ok"
