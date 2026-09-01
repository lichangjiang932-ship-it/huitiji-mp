#!/usr/bin/env bash
# check-sync.sh · 兼容壳
#
# 实现已收敛到 scripts/check-sync.js（经 scripts/cf-files.js 自动发现云函数目录，
# 排除 common 与已停用的 aiDeepSeekSolve）。不再手工维护 TARGETS 列表，
# 新增云函数零脚本改动；字节级比较（含行尾）由仓库 .gitattributes 钉死。
#
# 保留此壳是为了兼容旧调用方（bash scripts/check-sync.sh / 文档中的命令）。
set -euo pipefail
exec node "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/check-sync.js" "$@"
