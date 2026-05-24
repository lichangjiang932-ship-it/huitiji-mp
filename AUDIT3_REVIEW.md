# AUDIT3 · review findings · 2026-05-24

按 `skills/claw-code-mode/SKILL.md` §专项 Review 跑的第三轮审计。基线 `fix/post-deploy-polish` HEAD = `0e06198`，测试 43/43 全过 1.9 秒。

## P0 · 必驳
无。两轮 4-lens 后没扫到正确性/安全/数据丢失级问题。

## P1 · 回归风险
- **`cloudfunctions/aiAnalyzeWrong/index.js:262` `exports.main` 单函数 258 行**（占文件一半）。7 段独立责任揉在一起：权限校验 / 儿童闸门 / 路径校验 / 配额 / 调用 AI / secCheck / 结果整形。下次加新规则改动面扩散整个 main → **Batch C 拆 5 段**
- **`miniprogram/pages/preview/preview.js` 499 行 + 51 处 setData**，mp 端最重页面。`DEPS_UPGRADE.md` 把 behaviors 拆分推到 v0.5（理由："触动面大、测试覆盖薄"）。**Batch B 加测试网兜**，v0.5 拆分时才敢动

## P2 · 工程债
- **`_shared/quota-tier.js` 只被 1 个云函数引用却同步 15 份** → Batch D per-target sync
- **`_shared/constants.js` 只被 4 个用到却同步 15 份** → Batch D
- **`utils/cloud.js` 113 行 + `utils/perf.js` 104 行无单测** → Batch B
- **AGENTS.md 上架 TODO #4 已过期**（"agreement 开发演示版本"5 处实际 `rg` 0 命中）→ Batch A 已修
- **`composeAndSave/index.js:91,117` 2 处 `console.warn`** → 复核：`no-console.test.js` 只守 `miniprogram/`，云函数 console 进微信控制台日志，合规。**误判撤回**

## P3 · 风格 / 小优化
- 整个项目缺 ESLint/Prettier 配置 → 不进 batch，单独排期（装新依赖触发"先问"红线）
- `miniprogram/pages` 平铺 31 目录 → WeChat MP 不支持嵌套，ROI 太低，**不做**
- 22 云函数各自 `wx-server-sdk` 版本靠 `check-cf-deps.sh` 守 → 跟 SDK 3.x 升级绑定做，**不做**

## 修复路线
Batch A 文档收口 → B 测试网兜 → C 拆 aiAnalyzeWrong → D _shared per-target

## 已跑验证
- `npm test` 43/43 1.9 秒（review 前后两次）
- `rg '开发演示版本'` 0 命中（确认 AGENTS TODO 已过期）
- 未跑：lint（项目无配置）、smoke（需 staging envId 真机）
