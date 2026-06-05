# PROGRESS.md · 汇题辑（huitiji-mp）

> 最后更新：2026-06-05 by main session（audit-67 round-2 全收口）
> 用途：跨会话的状态入口。新会话第一件事读这个文件，避免与上次冲突。
> **冲突以代码为准**：本文件 ↔ git 不一致时以 git 为真，回头修本文件。

## 已完成

- [x] **audit-67 round-1 + round-2 全收口**（2026-06-05） — 第三方模型 67 项报告，三省六部 + git worktree + claude-c 并行修
  - round-1 PR #10/#11/#12：15 项（H/M 混合，详见 `.hermes/audit-67/final-report.md`）
  - round-2 PR #13（docs 核实）/ #14（M8 残）/ #15（M2 wrong refresh seq + M5 preview tMove 节流）/ #16（M18 抽 utils/local-wrong.js + M19 LIST_CAP）
  - 累计 20 项有界修复，0 行为回归，测试 95 → 125（+30）
  - 留尾：16 项 SOURCE_MISSING 之前判定为"原文缺失"，实际 `.hermes/audit-67/input.md` 就在仓里（round-2 worktree 看不到主区未提交文件导致误判）—— 归档后可继续推 M21-M33 + Low 项
- [x] **P0-A 三视角安全审计收口**（2026-05-31） — 4 云函数改动 + 配套测试/集合登记
  - delPaper：quota 扣减 `_.gt(0)` → `_.gte(removed)`，防「越扣越下溢」
  - deleteAccount：注销 minor 写 `consent_tombstones` 墓碑；清 `ai_quota/papers_quota/rate_limit/error_log/reports` 残留（任一缺失不阻断主链）
  - quickstart：冷启重建 users doc 前查墓碑，恢复 minor 锁
  - setProfile：墓碑兜底，历史注销过 minor 拒绝改 adult
  - 新集合 `consent_tombstones`（`_openid` UNIQUE）登记进 SCHEMA.md + db-schema.js + deploy-all.sh
  - 新测试：`deleteaccount-minor-tombstone`（绕过链全路径 + 非 minor 反例）/ `deleteaccount-residual-cleanup`（残留清理 + 缺表不阻断）；修 `del-paper` mock 补 `gte`
  - 测试 52 → 54

- [x] **v1.0 首轮 67 项审计** — `fix/audit-67` 合 main
- [x] **v2.0-rc1 第二轮 4-lens 审计 42 项** — `fix/audit2-p0..p5` 全合 main
- [x] **错题本封面 8 套设计** — `504142e`
- [x] **一键部署脚本** — `scripts/deploy-all.sh` + `init-db.js` + `cloudbaserc.json`
- [x] **shoot 沉浸式相机** — `70d8dea`
- [x] **post-deploy-polish v1+v2** — home/shoot wxss 清理 + safe-area + 动画 nextTick 重建
- [x] **audit3 第三轮 review** — 拆 `aiAnalyzeWrong.main` 5 段 + 47 tests
- [x] **audit4 第四轮 5 批** — `fix/audit4-followup` 合 main
  - A setProfile 接 account-guard、`scripts/sync-common.sh` + `check-sync.sh` TARGETS 添 setProfile
  - B GitHub Actions CI（`.github/workflows/test.yml`）
  - C `.gitignore` 清账，历史 AUDIT/REPAIR_PLAN/MERGE_REPORT 全入库
  - D 8 写云函数统一 rate-limit
  - E `wrongs` 单用户 10000 上限
  - 测试 47 → 50
- [x] **试题提取重命名 + 自动 AI**（本次） — `feat/extract-rename` 合 main
  - A 壳子：home/shoot/side-drawer/vip/faq 统一 '试题提取'，flag extract:true，老 url mode=erase 转发
  - B 功能：preview 入库后串行调 aiAnalyzeWrong，单条提取直跳 detail
  - 云函数 eraseHandwriting 保留不删（向后兼容）
  - 测试 50 → 52

## 进行中

- P0-A 收口改动在工作区未提交（4 云函数 + 2 新测试 + SCHEMA/db-schema/deploy-all/PROGRESS），待用户审后一次性提交。

## 待办（按优先级）

- [ ] **P0 · push main 到 origin** — 6 commits 待推（audit4 5 批 + merge）
- [ ] **P1 · 上架前生产侧 TODO**（需用户操作）
  - [ ] 微信公众平台开通 `security.imgSecCheck` + `security.msgSecCheck`
  - [ ] `npm run init-db` 在 prod 环境建集合 + 索引（含 `_openid` 唯一）
  - [ ] 云函数环境变量：`XIAOMI_MIMO_API_KEY/BASE_URL/MODEL` / `ERASE_PROVIDER=jimp` / `ADMIN_OPENIDS`
  - [ ] `miniprogram/utils/contact.js` 填真实 `ENTITY_NAME` / `CONTACT_EMAIL` / `ICP`（agreement.js 启动阻断）
  - [ ] 类目：教育-在线教育 或 工具
  - [ ] 真机走一遍 `docs/SMOKE_TEST.md`（15-20 分钟）
- [ ] **P1 · Batch B 测试网兜**（AUDIT3 P1） — `preview.js` 499 行 + `utils/cloud.js` + `utils/perf.js`，为 v0.5 behaviors 拆分铺垫
- [ ] **P2 · Batch D `_shared` per-target sync**（AUDIT3 P2） — `quota-tier.js` / `constants.js` 依赖少但同步 16 份
- [ ] **P3 · ESLint/Prettier** — 装新依赖触发"先问"红线

## 已知问题 / 已推迟

- **VIP 走 mock confirm（产品决策）** — `ALLOW_MOCK_CONFIRM=1` 闸门 + `INTENTIONAL MOCK` 注释保留
- **`preview.js` behaviors 拆分推迟到 v0.5** — 触动面大、先在 Batch B 加测试网兜
- **`wx-server-sdk` 2.6 → 3.x 升级推迟** — 独立分支 `chore/wx-server-sdk-3` 再做
- **`miniprogram/pages` 平铺 31 目录** — 微信 MP 不支持嵌套，不做

## 当前活跃分支 / PR

- `main` — 稳定基线（本次 audit4 后 HEAD = 合并 commit `83b4f37`）
- 已合：`refactor/code-cleanup` / `feat/home-ui-and-all-wrong` / `fix/audit-67` / `fix/audit2-p0..p5` / `fix/post-deploy-polish` / `fix/audit4-followup`

## Harness 自检（每次会话开头默念）

- **指令** AGENTS.md 完备
- **环境** package-lock 在、`scripts/` 齐
- **反馈** `npm test` 54/54 ≈ 2 秒；GHA CI 跑于远端；smoke 需 staging envId 真机
- **状态** 本文件
- **工具** 红线在 AGENTS.md "禁区"
