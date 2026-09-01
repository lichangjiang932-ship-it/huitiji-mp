#!/usr/bin/env bash
# sync-common.sh · 兼容壳
#
# 实现已收敛到 scripts/sync-common.js（经 scripts/cf-files.js 自动发现云函数目录，
# 排除 common 与已停用的 aiDeepSeekSolve）。不再手工维护 TARGETS 列表——
# 新增云函数时不需要改任何脚本，只跑 npm run sync 即可。
#
# 保留此壳是为了兼容旧调用方（bash scripts/sync-common.sh / 文档中的命令）。
set -euo pipefail
exec node "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/sync-common.js" "$@"
