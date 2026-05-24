# AGENTS.md · 汇题辑（huitiji-mp）

> 改这个项目前必读。生成于 2026-05-24（按 `skills/claw-code-mode/SKILL.md` 阶段 0 模板）。

## 一句话定位

微信小程序 · 错题收集 + AI 讲解 + 试卷擦手写 + 组卷导出。B 档完整版（带云开发后端）。
仓库：`https://github.com/lichangjiang932-ship-it/huitiji-mp`，主分支 `main`，活跃 `fix/post-deploy-polish`。

## 目录骨架

- `miniprogram/` — 小程序前端（31 pages + 8 components + utils + assets）
- `cloudfunctions/` — 22 个云函数 + `common/lib/` 共享模块（**只改 common/lib，再 `npm run sync`**）
- `cloudfunctions/common/lib/` — 单一真源（account-guard / err-msg / path-guard / rate-limit / brand 等）
- `cloudfunctions/<fn>/_shared/` — 由 sync 脚本从 common/lib 复制，**禁手改**（git untrack，CI 校验 diff）
- `tests/` — 43 个 node-style test 文件 + `run-node-tests.js`（无 jest runtime）
- `scripts/` — sync / check / deploy / init-db / set-env / smoke-cloud
- `docs/` — ARCHITECTURE / DATA_FLOW / DEPLOY_CHECKLIST / DEPS_UPGRADE / SCHEMA / SMOKE_TEST / STORAGE_KEYS / superpowers/
- 根 `AUDIT*` / `RELEASE_NOTES*` / `REPAIR_PLAN*` — 历史审计报告（**只读不改**，新审计另起文件）

## 测试 / lint / build

- 测试：`npm test` — 跑 check-sync + check-cf-deps + 47 test 文件，约 **2.0 秒** 全过（2026-05-24 Batch B+C 后，43 → 47）
- lint：项目无 ESLint 配置；新代码遵循已有风格（见下"风格约定"）
- typecheck：纯 JS 项目，无 ts；用 `tests/no-console.test.js` 等静态扫描守住
- build：小程序无 webpack；微信开发者工具直接打开 `miniprogram/`；上传走 `scripts/deploy-all.sh`
- 部署：`npm run deploy`（19 个云函数一键，需先 `npm run init-db`）
- 环境切换：`node scripts/set-env.js local|prod|status`
- smoke：`bash scripts/smoke-cloud.sh staging` + 人工走 `docs/SMOKE_TEST.md`（15-20 分钟）

## 禁区（不要乱动）

- `cloudfunctions/<fn>/_shared/` — sync 脚本生成，手改会被 CI 拒
- `cloudfunctions/common/` 的版本号 — `wx-server-sdk` 升 3.x 是 deferred 议题，独立分支 `chore/wx-server-sdk-3` 才能动
- `miniprogram/env.local.js` — 用户本地状态，`.gitignore` 中
- `AUDIT*.md` / `RELEASE_NOTES_V*.md` / `REPAIR_PLAN*.md` — 历史报告，新审计另开新文件
- `vipOrder.confirm` 的 `ALLOW_MOCK_CONFIRM` 闸门 — **保留 mock confirm 是产品决策**（MEMORY §1.1），不要"修正"成强制真支付
- `preview.js` behaviors 拆分 — deferred 到 v0.5，触动面太大

## 风格约定

- ES2017 CommonJS（云函数 node 12 runtime），不引入 TS / ESM
- 错误处理：服务端 throw `{ code: 'ERR_CODE', msg: '...' }`；前端走 `utils/err-msg.js`（code-only contract，msg 在前端字典）
- 日志：用 `utils/log.js` / `cloudfunctions/common/lib/log.js`，**禁 console.\***（`no-console.test.js` 守）
- 注释：复杂逻辑前一句"为什么"；不写"赋值给变量"这种噪声
- 中文文案：所有面向用户的字符串走 `brand.js`（cloud）/ `utils/brand.js`（mp），不要硬编码"汇题辑/小布"
- 测试文件命名：`<feature>-<aspect>.test.js`，纯 node `assert`，单文件 self-contained

## Commit 规范

观察 git log：`<type>(<scope>): <desc>` 格式

- `feat:` / `fix:` / `refactor:` / `chore:` / `docs:` / `merge:`
- scope 多用阶段名（如 `audit2-p3.6`）或文件域（`post-deploy-polish`）
- 中文 desc 可用，但要带"做了什么 + 为什么"

## 已知坑 / 历史教训（写代码前默念）

- **云函数不能跨目录 require** → 共享代码必须 sync 到 `_shared/`，改完跑 `npm run sync`
- **子代理跑长任务结果可能丢** → 让子代理写报告文件再回报 "DONE: 路径"（MEMORY §1.1）
- **VIP 是 mock confirm**（产品决策）— 不要"修正"，加 `INTENTIONAL MOCK` 注释保留
- **rate-limit 必须走 `rate_limit` 集合**（多实例可靠），不要用 in-memory Map
- **写云函数必须先过 account-guard**（注销中防写污染）+ path-guard（fileID 越权）
- **AI 输出必须 secCheck**（区分异常类型 + 配额回滚）
- **minor + aiConsent 双层闸门**（前端 detail.js + 服务端 aiAnalyzeWrong + setProfile）
- **PDF 默认 fileID 鉴权下载**，`ALLOW_TEMP_URL=1` 才放 tempURL
- **wxss 改 home/shoot 注意 safe-area** — 灵动岛/华为顶端贴脸是真 bug（5-24 修过）
- **CSS animation 切换要 `wx.nextTick` 强制重建**（setData false → nextTick → true）

## 当前活跃分支 / PR

- `main` — 稳定基线（本地可能领先 origin数个 commit，看 `PROGRESS.md`）
- 已合：`refactor/code-cleanup` / `feat/home-ui-and-all-wrong` / `fix/audit-67` / `fix/audit2-p0..p5` / `fix/post-deploy-polish`
- **任务状态入口：`PROGRESS.md`**（进行中 / 待办 / 已推迟）

## 上架前生产侧 TODO（非代码）

1. 微信公众平台开通 `security.imgSecCheck` + `security.msgSecCheck`
2. `npm run init-db` 建集合 + 索引（含 `_openid` 唯一索引）
3. 云函数环境变量：`XIAOMI_MIMO_API_KEY/BASE_URL/MODEL` / `ERASE_PROVIDER=jimp` / `ADMIN_OPENIDS`
4. 类目：教育-在线教育 或 工具

> （原 5 项 "agreement.js 开发演示版本文案" 已修，2026-05-24 review 复查 0 命中。）

## 接到任务怎么开始

1. `cd projects/huitiji-mp-audit && git status && git log -5 --oneline`
2. 改 common 共享模块 → 必须 `npm run sync && npm test`
3. 改云函数业务 → 改完 `npm test`，部署前 `bash scripts/smoke-cloud.sh staging`
4. 改前端页面 → `npm test`（no-console / lazy-loading / page-perf 会守）+ 微信开发者工具真机预览
5. 完成前必跑 Lens 2（攻击者视角 + 边界值），bucao-mp 第二轮多扫 14 bug 就是证据
