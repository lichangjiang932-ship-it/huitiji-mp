# AGENTS.md · 错题匠（huitiji-mp）

> 改这个项目前必读。生成于 2026-05-24（按 `skills/claw-code-mode/SKILL.md` 阶段 0 模板）。

## 一句话定位

微信小程序 · 错题收集 + AI 讲解 + 试卷擦手写 + 组卷导出。B 档完整版（带云开发后端）。
仓库：`https://github.com/lichangjiang932-ship-it/huitiji-mp`，主分支 `main`，活跃 `fix/post-deploy-polish`。

## 目录骨架

- `miniprogram/` — 小程序前端（36 pages + 10 components + utils + assets）
- `cloudfunctions/` — 25 个云函数 + `common/lib/` 共享模块（**只改 common/lib，再 `npm run sync`**；`aiDeepSeekSolve` 已停用勿部署）
- `cloudfunctions/common/lib/` — 单一真源（account-guard / err-msg / path-guard / rate-limit / brand 等）
- `cloudfunctions/<fn>/_shared/` — 由 sync 脚本从 common/lib 复制，**禁手改**（git untrack，CI 校验 diff）
- `tests/` — 126 个 node-style test 文件 + `run-node-tests.js`（无 jest runtime）
- `scripts/` — sync / check / deploy / init-db / set-env / smoke-cloud
- `docs/` — ARCHITECTURE / DATA_FLOW / DEPLOY_CHECKLIST / DEPS_UPGRADE / SCHEMA / SMOKE_TEST / STORAGE_KEYS
- 根 `RELEASE_NOTES*` — 发版说明；历次审查/修复报告已清理（见 git 历史），新报告不长期留仓库

## 测试 / lint / build

- 测试：`npm test` — 跑 check-sync + check-cf-deps + lint + 126 个 test 文件全过（约 15 秒，逐文件 spawn node）
- lint：`.eslintrc.json`（eslint 8）；CI 与 `npm test` 均跑 `eslint --max-warnings 0`，新代码遵循已有风格（见下"风格约定"）
- typecheck：纯 JS 项目，无 ts；用 `tests/no-console.test.js` 等静态扫描守住
- build：小程序无 webpack；微信开发者工具直接打开 `miniprogram/`；上传走 `scripts/deploy-all.sh`
- 部署：`npm run deploy`（25 个云函数一键，需先 `npm run init-db`）
- 环境切换：`node scripts/set-env.js local|prod|status`
- smoke：`bash scripts/smoke-cloud.sh staging` + 人工走 `docs/SMOKE_TEST.md`（15-20 分钟）

## 禁区（不要乱动）

- `cloudfunctions/<fn>/_shared/` — sync 脚本生成，手改会被 CI 拒
- `cloudfunctions/common/` 的版本号 — `wx-server-sdk` 升 3.x 是 deferred 议题，独立分支 `chore/wx-server-sdk-3` 才能动
- `miniprogram/env.local.js` — 用户本地状态，`.gitignore` 中
- `vipOrder.confirm` 的 `ALLOW_MOCK_CONFIRM` 闸门 — **保留 mock confirm 是产品决策**（MEMORY §1.1），不要"修正"成强制真支付
- `preview.js` behaviors 拆分 — deferred 到 v0.5，触动面太大

## 风格约定

- ES2017 CommonJS（云函数 node 12 runtime），不引入 TS / ESM
- 错误处理：服务端 throw `{ code: 'ERR_CODE', msg: '...' }`；前端走 `utils/err-msg.js`（code-only contract，msg 在前端字典）
- 日志：用 `utils/log.js` / `cloudfunctions/common/lib/log.js`，**禁 console.\***（`no-console.test.js` 守）
- 注释：复杂逻辑前一句"为什么"；不写"赋值给变量"这种噪声
- 中文文案：所有面向用户的字符串走 `brand.js`（cloud）/ `utils/brand.js`（mp），不要硬编码"错题匠/小布"
- 测试文件命名：`<feature>-<aspect>.test.js`，纯 node `assert`，单文件 self-contained

## Commit 规范

观察 git log：`<type>(<scope>): <desc>` 格式

- `feat:` / `fix:` / `refactor:` / `chore:` / `docs:` / `merge:`
- scope 多用阶段名（如 `audit2-p3.6`）或文件域（`post-deploy-polish`）
- 中文 desc 可用，但要带"做了什么 + 为什么"

## 已知坑 / 历史教训（写代码前默念）

- **云函数不能跨目录 require** → 共享代码必须 sync 到 `_shared/`，改完跑 `npm run sync`
- **行尾别让 autocrlf 弄乱 `_shared`** → check-sync 用 `diff -q` 逐字节比 `common/lib` vs `_shared`；`core.autocrlf=true` 会把两边检出成不同行尾（CRLF/LF/mixed），误报 DRIFT、`npm test` 第一步就挂（内容其实一模一样）。已加根 `.gitattributes` 钉死 `common/lib/*.js` 与 `*/_shared/*.js` 为 `eol=lf`（提交 blob 本就 LF，零 index 改动），新增云函数的 `_shared` 自动适用，**不要删 `.gitattributes`**；真遇到 DRIFT 先 `npm run sync` 再看 `git diff --ignore-cr-at-eol` 确认是否纯行尾差异
- **子代理跑长任务结果可能丢** → 让子代理写报告文件再回报 "DONE: 路径"（MEMORY §1.1）
- **VIP 是 mock confirm**（产品决策）— 不要"修正"，加 `INTENTIONAL MOCK` 注释保留
- **rate-limit 必须走 `rate_limit` 集合**（多实例可靠），不要用 in-memory Map
- **写云函数必须先过 account-guard**（注销中防写污染）+ path-guard（fileID 越权）
- **AI 输出必须 secCheck**（区分异常类型 + 配额回滚）
- **未成年人「零打扰」**（2026-06-04 产品决策，勿改回双闸门）：所有用户默认放行 AI，无年龄选择 / AI 授权二次勾选 / 服务端 minor 闸门；`ageGroup`/`aiConsent` 是遗留字段、不控权限（`verifyConsent` 恒放行）。合规靠隐私协议告知 + 监护人指导（见 agreement 儿童隐私政策），不是代码闸门
- **PDF 默认 fileID 鉴权下载**，`ALLOW_TEMP_URL=1` 才放 tempURL
- **wxss 改 home/shoot 注意 safe-area** — 灵动岛/华为顶端贴脸是真 bug（5-24 修过）
- **CSS animation 切换要 `wx.nextTick` 强制重建**（setData false → nextTick → true）

## 当前活跃分支 / PR

- `main` — 稳定基线（与 origin/main 同步）

## 上架前生产侧 TODO（非代码）

1. 微信公众平台开通 `security.imgSecCheck` + `security.msgSecCheck`
2. `npm run init-db` 建集合 + 索引（含 `_openid` 唯一索引）
3. 云函数环境变量：`DEEPSEEK_API_KEY/DEEPSEEK_BASE_URL/DEEPSEEK_MODEL/DEEPSEEK_PROVIDER`（AI 链路只走 DeepSeek Vision，见 `DEEPSEEK_VISION_SETUP.md`；旧 `XIAOMI_MIMO_*`/`OPENAI_*` 已废弃须删除）/ `ERASE_PROVIDER=jimp` / `ADMIN_OPENIDS`
4. 类目：教育-在线教育 或 工具

> （原 5 项 "agreement.js 开发演示版本文案" 已修，2026-05-24 review 复查 0 命中。）

## 接到任务怎么开始

1. `cd projects/huitiji-mp-audit && git status && git log -5 --oneline`
2. 改 common 共享模块 → 必须 `npm run sync && npm test`
3. 改云函数业务 → 改完 `npm test`，部署前 `bash scripts/smoke-cloud.sh staging`
4. 改前端页面 → `npm test`（no-console / lazy-loading / page-perf 会守）+ 微信开发者工具真机预览
5. 完成前必跑 Lens 2（攻击者视角 + 边界值），bucao-mp 第二轮多扫 14 bug 就是证据
