#!/usr/bin/env bash
# scripts/deploy-all.sh · 一键部署
#
# 做的事 (按序):
#   1. 预检   : env.local.js 存在 / npm test 通过 / sync 已跑
#   2. 同步   : npm run sync 把 cloudfunctions/common/lib/* 推到 _shared/
#   3. 部署   : tcb fn deploy 推全部云函数 (数量见 CLOUD_FUNCTIONS 数组)
#   4. 后置清单: 列出仍需到云开发控制台 + 公众平台手动做的 6 件事
#
# 用法:
#   # A. 装好 tcb 后真部署
#   export CB_ENV_ID=cloud1-d1g5fya62f7319918
#   bash scripts/deploy-all.sh
#
#   # B. 只看清单不真部署 (无需 tcb)
#   bash scripts/deploy-all.sh --list-only
#
#   # C. 跳过测试 (紧急补丁)
#   SKIP_TESTS=1 bash scripts/deploy-all.sh
#
# 退出码: 0 成功 / 1 预检失败 / 2 部署失败

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

LIST_ONLY=0
if [[ "${1:-}" == "--list-only" ]]; then LIST_ONLY=1; fi

# 颜色 (终端不支持时降级)
if [[ -t 1 ]]; then
  BOLD=$'\e[1m'; GREEN=$'\e[32m'; YELLOW=$'\e[33m'; RED=$'\e[31m'; CYAN=$'\e[36m'; NC=$'\e[0m'
else
  BOLD=""; GREEN=""; YELLOW=""; RED=""; CYAN=""; NC=""
fi

step() { echo; echo "${BOLD}${CYAN}==> $*${NC}"; }
ok()   { echo "  ${GREEN}✓${NC} $*"; }
warn() { echo "  ${YELLOW}!${NC} $*"; }
die()  { echo "  ${RED}✗${NC} $*"; exit 1; }

# ============================================================================
# 部署清单 (与 SCHEMA.md / DEPLOY_CHECKLIST.md 同步)
# ============================================================================

# 所有要部署的云函数 (按依赖顺序: setProfile/secCheck 先, 再业务函数)
CLOUD_FUNCTIONS=(
  # 基础设施
  quickstart
  secCheck
  setProfile
  submitReport

  # 写路径 (走 account-guard)
  addWrong
  updateWrong
  updateWrongMany
  delWrong
  delPaper
  moveWrong
  bookOps
  composeAndSave
  generatePaper
  markRead
  syncStreak

  # 读路径
  listMine
  searchWrongs
  questionBank

  # 增强
  aiAnalyzeWrong
  eraseHandwriting
  quarkRecognize

  # VIP / 注销
  vipOrder
  deleteAccount

  # 管理员
  migrateGrade
  cleanupExpiredExports
)

# 新增 / 必建的数据库集合
NEW_COLLECTIONS=(
  "error_log     · 云函数错误落盘 (audit2-p1新增)              · 仅云函数可写"
  "rate_limit    · 多实例可靠限频桶 (audit2-p1.2新增)          · 仅云函数可写"
  "papers_quota  · 组卷原子上限 (audit2-p0.6新增)              · 仅云函数可写"
  "vipOrders     · 订单流水 (SCHEMA 已有, 没建过的需补)         · 仅创建者可写"
  "consent_tombstones · 注销试用墓碑 (防注销重建刷新试用)         · 仅云函数可写"
  "ai_jobs      · 历史 AI 临时任务兼容集合 (30 分钟过期)       · 仅云函数可写"
  "question_bank · 校验后的共享题库                             · 仅云函数可写"
  "paperAnalyses · 单次试卷分析报告                             · 仅云函数可写"
)

# 必建索引
INDEXES=(
  "wrongs       _openid:1, grade:1, subject:1, createdAt:-1"
  "wrongs       _openid:1, grade:1, bookId:1, createdAt:-1"
  "wrongs       _openid:1, bookId:1, createdAt:-1"
  "wrongs       _openid:1, subject:1, createdAt:-1"
  "wrongs       _openid:1, gradeBase:1, createdAt:-1"
  "wrongs       _openid:1, lastPracticeAt:-1"
  "wrongs       _id:1, _openid:1"
  "books        _openid:1, grade:1, sort:1, createdAt:-1"
  "books        _openid:1, name:1"
  "papers       _openid:1, grade:1, createdAt:-1"
  "papers       _openid:1, subject:1, createdAt:-1"
  "papers       _id:1, _openid:1"
  "messages     _openid:1, read:1, createdAt:-1"
  "users        _openid:1"
  "vipOrders    _openid:1, status:1, createdAt:-1"
  "ai_quota     _openid:1, date:1"
  "ai_jobs      _openid:1, status:1, createdAt:-1"
  "ai_jobs      _openid:1, expiresAt:1"
  "ai_jobs      expiresAt:1"
  "rate_limit   exp:1"
  "error_log    _openid:1, at:-1"
  "error_log    type:1, at:-1"
  "papers_quota _openid:1"
  "consent_tombstones _openid:1"
  "question_bank hash:1 (UNIQUE)"
  "question_bank subject:1, verifiedCount:-1, createdAt:-1"
  "paperAnalyses _openid:1, createdAt:-1"
)

# 环境变量 (云函数控制台配)
CF_ENVS=(
  "aiAnalyzeWrong   CLOUDBASE_ENV / DEEPSEEK_API_KEY / DEEPSEEK_BASE_URL / DEEPSEEK_MODEL / DEEPSEEK_PROVIDER"
  "migrateGrade     ADMIN_OPENIDS (逗号分隔, 不填则任何人不能跑)"
  "eraseHandwriting (可选) ERASE_PROVIDER=baidu + BAIDU_API_KEY + BAIDU_SECRET_KEY"
)

# ============================================================================
# 预检
# ============================================================================

step "1/4 预检"

# 1.0 部署清单一致性: CLOUD_FUNCTIONS 数组必须 == cloudfunctions/ 实际目录 (除 common)
# 防“加了云函数忘了登记部署” (syncStreak 曾漏部署导致打卡 FunctionNotFound)
ACTUAL_FNS=()
while IFS= read -r d; do ACTUAL_FNS+=("$d"); done < <(
  # aiDeepSeekSolve 是已停用的兼容源码；同步链路全由 aiAnalyzeWrong 完成，不再部署旧 worker。
  find cloudfunctions -maxdepth 1 -mindepth 1 -type d ! -name common ! -name aiDeepSeekSolve -exec basename {} \; | sort
)
DECLARED_FNS=()
while IFS= read -r d; do DECLARED_FNS+=("$d"); done < <(printf '%s\n' "${CLOUD_FUNCTIONS[@]}" | sort)
MISSING=$(comm -23 <(printf '%s\n' "${ACTUAL_FNS[@]}") <(printf '%s\n' "${DECLARED_FNS[@]}"))
EXTRA=$(comm -13 <(printf '%s\n' "${ACTUAL_FNS[@]}") <(printf '%s\n' "${DECLARED_FNS[@]}"))
if [[ -n "$MISSING" ]]; then
  die "CLOUD_FUNCTIONS 漏登记云函数 (实际有但数组无): $(echo "$MISSING" | tr '\n' ' ') → 补进 scripts/deploy-all.sh 的数组"
fi
if [[ -n "$EXTRA" ]]; then
  die "CLOUD_FUNCTIONS 多了不存在的云函数 (数组有但目录无): $(echo "$EXTRA" | tr '\n' ' ') → 从数组删除或补目录"
fi
ok "部署清单一致 (${#ACTUAL_FNS[@]} 个云函数, 数组与目录完全匹配)"

# 1.1 env.local.js
if [[ ! -f miniprogram/env.local.js ]]; then
  die "miniprogram/env.local.js 不存在 → 先跑: node scripts/set-env.js prod"
fi
ok "env.local.js 存在"

# 1.2 sync 是否最新（npm 脚本为跨平台 Node 实现）
if npm run check-sync --silent > /dev/null 2>&1; then
  ok "_shared/ 已同步 (npm run check-sync PASS)"
else
  warn "_shared/ 检测漂移, 将自动 npm run sync 修复"
fi

# 1.3 npm test (可跳)
if [[ "${SKIP_TESTS:-0}" == "1" ]]; then
  warn "SKIP_TESTS=1 → 跳过 npm test (紧急补丁模式)"
else
  step "2/4 npm test"
  if npm test --silent; then
    ok "全部测试通过"
  else
    die "npm test 失败. 修复后重跑, 或紧急情况设 SKIP_TESTS=1"
  fi
fi

# 1.4 sync 触发一次 (即便 check 过也跑, 幂等)
step "3/4 同步 _shared/"
npm run sync --silent
ok "_shared/ 已同步到所有云函数"

# ============================================================================
# 真部署 / list-only
# ============================================================================

step "4/4 部署云函数 (${#CLOUD_FUNCTIONS[@]} 个)"

if [[ "$LIST_ONLY" == "1" ]]; then
  warn "list-only 模式 - 不真部署, 仅打印 DevTools 右键清单"
  echo
  echo "${BOLD}在微信开发者工具中, 对下列每个目录右键 → 上传并部署: 云端安装依赖${NC}"
  echo
  for fn in "${CLOUD_FUNCTIONS[@]}"; do
    echo "  cloudfunctions/$fn"
  done
else
  # 真部署: 需要 tcb 和 CB_ENV_ID
  # Windows (Git Bash) 上 npm 装的全局命令带 .cmd 后缀,
  # 且自定义 npm prefix (如 D:\usr\local) 可能不在 Git Bash 的 PATH 里 → 主动找
  TCB=""

  # 第 1 道: PATH 里直接找
  for cand in tcb tcb.cmd cloudbase cloudbase.cmd; do
    if command -v "$cand" > /dev/null 2>&1; then
      TCB="$cand"
      break
    fi
  done

  # 第 2 道: 问 npm 要全局 prefix, 再到那个目录里找
  if [[ -z "$TCB" ]] && command -v npm > /dev/null 2>&1; then
    NPM_PREFIX=$(npm prefix -g 2>/dev/null | tr -d '\r\n')
    if [[ -n "$NPM_PREFIX" ]]; then
      # Git Bash 上 Windows 路径需转 MSYS 风格
      if command -v cygpath > /dev/null 2>&1; then
        NPM_PREFIX_UNIX=$(cygpath -u "$NPM_PREFIX" 2>/dev/null || echo "$NPM_PREFIX")
      else
        NPM_PREFIX_UNIX="$NPM_PREFIX"
      fi
      # Windows 直接放 prefix 下, Unix 放 prefix/bin 下
      for sub in "" "/bin"; do
        for cand in tcb.cmd tcb cloudbase.cmd cloudbase; do
          candpath="${NPM_PREFIX_UNIX}${sub}/${cand}"
          if [[ -f "$candpath" ]]; then
            TCB="$candpath"
            break 2
          fi
        done
      done
    fi
  fi

  if [[ -z "$TCB" ]]; then
    die "tcb 未安装或找不到. 试: npm i -g @cloudbase/cli  / 或确认 npm 全局目录 (\$(npm prefix -g)) 里有 tcb.cmd"
  fi
  : "${CB_ENV_ID:?需要设环境变量 CB_ENV_ID=<云开发环境ID>}"

  ok "tcb 已装 ($TCB), 目标环境: $CB_ENV_ID"
  echo

  # Windows 下 /tmp 可能不存在, 用 mktemp 兼容
  LOG_DIR="${TMPDIR:-/tmp}"
  [[ -d "$LOG_DIR" ]] || LOG_DIR="."

  failed=()
  for fn in "${CLOUD_FUNCTIONS[@]}"; do
    if [[ ! -d "cloudfunctions/$fn" ]]; then
      warn "skip $fn (目录不存在)"
      continue
    fi
    log="$LOG_DIR/tcb-$fn.log"
    echo "  ${CYAN}deploying${NC} $fn ..."
    # 安全策略:
    #   1) 优先 `tcb fn code update` —— 只更代码不动配置 (环境变量/超时/内存 全保留)
    #   2) code update 失败 (通常是函数还不存在) → 回退到 fn deploy 全量部署 (新函数无配置可丢)
    # 关键: 从项目根调用 tcb (有 cloudbaserc.json 锚点), 避免 tcb 向上爬到 D:\ 撞 Config.Msi
    # 函数目录用绝对路径; Windows 上要转成 Windows 风格 (D:\... 而非 /d/...) 否则 tcb 认不出
    fn_dir_unix="$(pwd)/cloudfunctions/$fn"
    if command -v cygpath >/dev/null 2>&1; then
      fn_dir=$(cygpath -w "$fn_dir_unix")
    else
      fn_dir="$fn_dir_unix"
    fi
    if yes "" 2>/dev/null | "$TCB" fn code update "$fn" -e "$CB_ENV_ID" --dir "$fn_dir" > "$log" 2>&1; then
      ok "$fn (代码更新, 配置未动)"
    elif yes "" 2>/dev/null | "$TCB" fn deploy "$fn" --force -e "$CB_ENV_ID" --dir "$fn_dir" >> "$log" 2>&1; then
      ok "$fn (新建函数)"
    else
      echo "    ${RED}部署失败${NC} (log: $log)"
      tail -5 "$log" | sed 's/^/      /'
      failed+=("$fn")
    fi
  done

  if [[ ${#failed[@]} -gt 0 ]]; then
    echo
    warn "${#failed[@]} 个函数部署失败:"
    for f in "${failed[@]}"; do echo "    - $f"; done
    warn "可到开发者工具里手动右键这几个目录补部署"
    EXIT=2
  else
    ok "全部 ${#CLOUD_FUNCTIONS[@]} 个云函数部署成功"
    EXIT=0
  fi
fi

# ============================================================================
# 后置 checklist (无法自动化的部分)
# ============================================================================

echo
echo "${BOLD}${CYAN}=================== 后置手动检查清单 ===================${NC}"
echo
echo "${BOLD}A. 云开发控制台 → 数据库: 建集合 (没建过的)${NC}"
for c in "${NEW_COLLECTIONS[@]}"; do
  echo "  □ $c"
done

echo
echo "${BOLD}B. 云开发控制台 → 数据库 → 索引${NC}"
for ix in "${INDEXES[@]}"; do
  echo "  □ $ix"
done
echo "  (建议建立索引时控制台会给 cloud://createindex?... 链接, 点开一键建)"

echo
echo "${BOLD}C. 云开发控制台 → 云函数 → 环境变量${NC}"
for e in "${CF_ENVS[@]}"; do
  echo "  □ $e"
done
echo "  □ aiAnalyzeWrong  仅使用 deepseek-v4-flash-vision-exp；删除旧 MiMo/OpenAI 环境变量"

echo
echo "${BOLD}D. 微信公众平台 → 开发管理 → 接口设置${NC}"
echo "  □ 申请 cloud.openapi.security.msgSecCheck  (文本内容安全)"
echo "  □ 申请 cloud.openapi.security.imgSecCheck  (图片内容安全)"

echo
echo "${BOLD}E. 上架前红线 (生产环境不能开)${NC}"
echo "  □ aiAnalyzeWrong  TEXT_SEC_ALLOW_RISKY 必须未设或 != 1"
echo "  □ vipOrder        ALLOW_MOCK_CONFIRM   必须未设或 != 1"
echo "  □ 业务云函数      VIP_GATE_DISABLED    必须未设或 != 1"
echo "  □ generatePaper   ALLOW_TEMP_URL       必须未设或 != 1"

echo
echo "${BOLD}F. 协议主体${NC}"
echo "  □ miniprogram/utils/contact.js: ENTITY_NAME / CONTACT_EMAIL / ICP_NUMBER 不再是占位"
echo "  □ EFFECTIVE_DATE 已更新"

echo
echo "${BOLD}${GREEN}部署阶段完成. 跑 docs/SMOKE_TEST.md 8 条手工链路验证.${NC}"
echo

exit "${EXIT:-0}"
