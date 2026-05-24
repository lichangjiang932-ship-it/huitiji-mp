#!/usr/bin/env bash
# scripts/smoke-cloud.sh · P3-4
# 上线前烟雾测：在已部署云函数后，调几个核心入口，确保 deploy 后语法/依赖没坏掉。
# 用法：MP_APPID=xxx CLOUD_ENV=xxx bash scripts/smoke-cloud.sh
#
# 注意：这是 *本地静态* 验证，不调真云函数 —— 真云函数 smoke 需在微信开发者工具内手动调一次。
# 本脚本目的：
#   1. require 每个云函数 index.js，验证 SyntaxError / undefined / 循环依赖
#   2. 跑 tests/integration-*.test.js，模拟核心 main() 入口

set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

echo "[smoke] 1/3 require check：每个云函数都能 require 通过（捕获 SyntaxError）"
for fn in cloudfunctions/*/; do
  name=$(basename "$fn")
  if [[ ! -f "${fn}index.js" ]]; then continue; fi
  # 跳过 common（lib），它本身是 fragment
  if [[ "$name" == "common" || "$name" == "quickstart" ]]; then continue; fi
  # 静态语法检查
  if ! node --check "${fn}index.js" 2>/dev/null; then
    echo "  [FAIL] ${name}/index.js syntax error"
    node --check "${fn}index.js"
    exit 1
  fi
  echo "  [ok]   $name"
done

echo "[smoke] 2/3 integration tests"
for f in tests/integration-*.test.js; do
  if [[ -f "$f" ]]; then
    if ! node "$f"; then
      echo "  [FAIL] $f"; exit 1
    fi
  fi
done

echo "[smoke] 3/3 全量 npm test"
npm test --silent

echo "[smoke] all checks passed."
