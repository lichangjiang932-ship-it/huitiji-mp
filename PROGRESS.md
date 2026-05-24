# PROGRESS.md · 汇题辑（huitiji-mp）

> 最后更新：2026-05-24 by main session（接到"再看一遍"任务首次建档）
> 用途：跨会话的状态入口。新会话第一件事读这个文件，避免与上次冲突。
> **冲突以代码为准**：本文件 ↔ git 不一致时以 git 为真，回头修本文件。

## 已完成

- [x] **v1.0 首轮 67 项审计** — `fix/audit-67` 已合 main（`bd16eb6..ba1eef1`，`AUDIT_SUMMARY.md` + `REPAIR_PLAN.md`）
- [x] **v2.0-rc1 第二轮 4-lens 审计 42 项收口** — `fix/audit2-p0..p5` 全合 main（合规 A 组 / 安全 B 组 / 工程债 C 组 / UX D 组 / 收口 E 组 / smoke F 组，详见 `RELEASE_NOTES_V2.md`）
- [x] **错题本封面 8 套笔记本设计** — `504142e`（cream/mint/kraft/paper/sky/pill/ocean/leaf，纯 wxss + COVER_MIGRATE 兼容旧值）
- [x] **一键部署脚本** — `scripts/deploy-all.sh` 19 云函数（cygpath/yes ""/`fn code update` 回退 `fn deploy`）+ `scripts/init-db.js`（manager-node SDK 建集合+索引，幂等 + `--prune`）+ `cloudbaserc.json`
- [x] **shoot 沉浸式相机** — `70d8dea`（取景器铺满 + 渐变顶/底栏叠加）
- [x] **post-deploy-polish v1+v2** — `7ebcb4d` + `0e06198`（home.wxss 死代码清理、shoot 顶栏 safe-area、模式提示 nextTick 强制重建动画）；v2 4-lens 又修两个真 bug
- [x] **audit3 第三轮 review** — `d529e5b`（拆 `aiAnalyzeWrong.main` 5 段 + 补 4 套测试网兜 + 沉淀 AGENTS/AUDIT3/BATCH_D，43 → 47 tests）

## 进行中

- 无活跃改动分支。`fix/post-deploy-polish` 已并入 main，工作区干净。

## 待办（按优先级）

- [ ] **P0 · 推 3 个本地 commit 到 origin/main**（`d529e5b` / `0e06198` / `7ebcb4d`） — 本次会话即做
- [ ] **P1 · 上架前生产侧 TODO**（非代码，需用户操作）
  - [ ] 微信公众平台开通 `security.imgSecCheck` + `security.msgSecCheck`
  - [ ] `npm run init-db` 在 prod 环境建集合 + 索引（含 `_openid` 唯一）
  - [ ] 云函数环境变量：`XIAOMI_MIMO_API_KEY/BASE_URL/MODEL` / `ERASE_PROVIDER=jimp` / `ADMIN_OPENIDS`
  - [ ] 类目：教育-在线教育 或 工具
  - [ ] 真机走一遍 `docs/SMOKE_TEST.md`（15-20 分钟）
- [ ] **P1 · Batch B 测试网兜**（AUDIT3 P1） — `preview.js` 499 行 + `utils/cloud.js` + `utils/perf.js` 加测试网兜，为 v0.5 behaviors 拆分铺垫
- [ ] **P2 · Batch D `_shared` per-target sync**（AUDIT3 P2） — `quota-tier.js` 只 1 个引用、`constants.js` 只 4 个，现同步 15 份；改 `sync-common.sh` 按 target 过滤
- [ ] **P3 · ESLint/Prettier 配置** — 装新依赖触发"先问"红线，需用户批准

## 已知问题 / 已推迟

- **VIP 走 mock confirm（产品决策）** — `ALLOW_MOCK_CONFIRM=1` 闸门保留，`vipOrder/index.js` 有 `INTENTIONAL MOCK` 注释。不要"修正"成强制真支付（MEMORY §1.1）
- **`preview.js` behaviors 拆分推迟到 v0.5** — 触动面大、测试覆盖薄，先在 Batch B 加网兜
- **`wx-server-sdk` 2.6 → 3.x 升级推迟** — 风险点见 `docs/DEPS_UPGRADE.md`，独立分支 `chore/wx-server-sdk-3` 再做
- **22 云函数各自的 `wx-server-sdk` 版本** — 跟 SDK 3.x 升级绑定，`check-cf-deps.sh` 守住底线
- **`miniprogram/pages` 平铺 31 目录** — 微信 MP 不支持嵌套，ROI 太低，不做

## 当前活跃分支 / PR

- `main` — 稳定基线，本地领先 origin/main **3 commit 待推**
- 已合并：`refactor/code-cleanup` / `feat/home-ui-and-all-wrong` / `fix/audit-67` / `fix/audit2-p0..p5` / `fix/post-deploy-polish`

## Harness 自检（每次会话开头默念）

- **指令** AGENTS.md 完备
- **环境** package-lock 在、`scripts/` 齐
- **反馈** `npm test` 47/47 ≈ 2 秒；smoke 需 staging envId 真机
- **状态** 本文件
- **工具** 红线在 AGENTS.md "禁区"
