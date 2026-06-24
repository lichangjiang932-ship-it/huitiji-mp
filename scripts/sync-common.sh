#!/usr/bin/env bash
# sync-common.sh: 把 cloudfunctions/common/lib/*.js 同步到各云函数的 _shared/
#
# 微信云开发不支持跨云函数 require，所以共享模块只能通过复制下发。
# 每次部署前（或修改 common/lib 后）跑一次本脚本。
#
# 用法：
#   bash scripts/sync-common.sh

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
SRC="$ROOT/cloudfunctions/common/lib"

if [ ! -d "$SRC" ]; then
  echo "ERROR: source dir not found: $SRC" >&2
  exit 1
fi

# 需要同步的云函数列表（按需扩展）
TARGETS="addWrong listMine searchWrongs bookOps updateWrong updateWrongMany aiAnalyzeWrong eraseHandwriting quarkRecognize moveWrong delWrong delPaper migrateGrade composeAndSave generatePaper markRead vipOrder setProfile cleanupExpiredExports deleteAccount quickstart secCheck syncStreak questionBank"

count=0
for fn in $TARGETS; do
  dst="$ROOT/cloudfunctions/$fn"
  if [ ! -d "$dst" ]; then
    echo "skip: $fn (not found)"
    continue
  fi
  mkdir -p "$dst/_shared"
  cp "$SRC"/*.js "$dst/_shared/"
  count=$((count + 1))
done

echo "synced common/lib → $count cloud function(s)"
