#!/usr/bin/env bash
# 重新部署所有云函数（PR #3 修改过的）
# 使用：
#   1. 安装微信云开发 CLI：npm i -g @cloudbase/cli  或  npm i -g miniprogram-ci
#   2. 设置环境变量：CB_ENV_ID=<你的云开发环境 ID>
#   3. ./scripts/redeploy-cloudfunctions.sh
#
# 或者：直接在「微信开发者工具」cloudfunctions/ 目录右键 → 上传并部署：云端安装依赖（不上传 node_modules）
set -e
ENV_ID="${CB_ENV_ID:?need CB_ENV_ID env var}"

# PR #3 中修改过的 12 个云函数
FUNCS=(
  addWrong          # #4 #19
  aiAnalyzeWrong    # #30
  bookOps           # #3 #6 #12
  composeAndSave    # （未改但有兼容性需求，保险起见也部署）
  deleteAccount     # #22
  delWrong          # #11 #22
  eraseHandwriting  # #21
  generatePaper     # #14
  listMine          # #7 #33
  markRead          # #20 #28 #32
  moveWrong         # #11
  searchWrongs      # #7 #10
  updateWrong       # #2 patch 字段新增
  updateWrongMany   # F1 (新增)
  migrateGrade      # G batch (一次性, 部署后控制台调 op:dry/run)
  secCheck          # I batch (内容安全检测)
  vipOrder          # #27
  quickstart        # 2026-06-01 返回 streak 用于换设备恢复
  syncStreak        # 2026-06-01 新增 streak 云端持久化
)

for fn in "${FUNCS[@]}"; do
  echo ">>> deploy $fn"
  cd "cloudfunctions/$fn"
  # 依赖云端装，不上传 node_modules
  tcb fn deploy "$fn" --force -e "$ENV_ID" --dir . || {
    echo "!!! $fn 部署失败，请手动到开发者工具部署"
  }
  cd ../..
done
echo "全部部署完成"
