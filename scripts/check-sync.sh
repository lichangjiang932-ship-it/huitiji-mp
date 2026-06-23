#!/usr/bin/env bash
# check-sync.sh: 校验 cloudfunctions/*/_shared/ 与 cloudfunctions/common/lib/ 完全一致
#
# 在 npm test 入口前跑。任何漂移都直接 exit 1，避免共享模块改了忘 sync 导致云函数行为不一致。
#
# 实现：把 common/lib 同步到一个 tmp 目录树，再 diff 每个目标的 _shared/。

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
SRC="$ROOT/cloudfunctions/common/lib"

if [ ! -d "$SRC" ]; then
  echo "[check-sync] ERROR: source dir not found: $SRC" >&2
  exit 1
fi

# 与 scripts/sync-common.sh 中的 TARGETS 必须一致
TARGETS="addWrong listMine searchWrongs bookOps updateWrong updateWrongMany aiAnalyzeWrong eraseHandwriting quarkRecognize moveWrong delWrong delPaper migrateGrade composeAndSave generatePaper markRead vipOrder setProfile cleanupExpiredExports deleteAccount quickstart secCheck syncStreak questionBank"

bad=0
for fn in $TARGETS; do
  dst="$ROOT/cloudfunctions/$fn/_shared"
  if [ ! -d "$dst" ]; then
    echo "[check-sync] MISSING: cloudfunctions/$fn/_shared/ — 请跑 npm run sync" >&2
    bad=1
    continue
  fi
  for srcfile in "$SRC"/*.js; do
    name="$(basename "$srcfile")"
    dstfile="$dst/$name"
    if [ ! -f "$dstfile" ]; then
      echo "[check-sync] MISSING: cloudfunctions/$fn/_shared/$name" >&2
      bad=1
      continue
    fi
    if ! diff -q "$srcfile" "$dstfile" >/dev/null 2>&1; then
      echo "[check-sync] DRIFT: cloudfunctions/$fn/_shared/$name 与 common/lib/$name 不一致" >&2
      bad=1
    fi
  done
done

if [ $bad -ne 0 ]; then
  echo "" >&2
  echo "[check-sync] 共享模块未同步。请跑：npm run sync" >&2
  exit 1
fi

echo "[check-sync] _shared 与 common/lib 全部一致"
