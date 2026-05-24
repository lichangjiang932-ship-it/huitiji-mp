# 第二轮审查 · Lens 3（3 个月后接手者视角）

> 视角：一个新工程师 clone 仓库，要在 1 天内跑通本地 + 修 bug + 加小功能。  
> 范围：67 项修复**之后**的代码（HEAD ff81087）。  
> 不重复 AUDIT_SUMMARY.md E1–E11。

---

## Lens 3 · 接手者（第二轮）

### [major] 新 clone 的默认行为 = 静默写生产云环境
- 接手痛点：第一天 clone 仓库，导入到微信开发者工具，按一下「编译」就完事了。`miniprogram/env.local.js` 是 git-ignored，不存在；`miniprogram/app.js:6` 的兜底逻辑直接套用 **prod 的 envId `cloud1-7g56gaj702c99bfd`**，只在 console 打了一行 `warn` 就放行。`project.config.json` 里的 `appid` 也是真的 (`wx0d38e5fc47689cdc`)。结果：新人的开发动作直接打到线上 books/wrongs 集合。
- 位置：`miniprogram/app.js:6-12`、`project.config.json:38`、`scripts/set-env.js:11`。
- 一年后会怎样：必然出现"我以为是测试数据，结果污染了 30 万条线上错题"的事件。warn 信息混在小程序启动百行日志里，没人会注意到。
- 建议：
  1. `app.js` 没有 `env.local.js` 时直接 `throw`（或 `wx.showModal` 拦截 + 不调用 `wx.cloud.init`），强制用户先跑 `set-env.js`。  
  2. 默认值应该是**空字符串**或 `local`，不是 prod envId。  
  3. `project.config.json` 的 `appid` 也走模板：用占位符 `__APPID__`，跟 `set-env.js` 一起生成；现仓库不能直接打开就连真小程序后台。

### [major] `sync-common.sh` 是潜在的"版本漂移定时炸弹"
- 接手痛点：13 份 `_shared/` 副本，单源是 `cloudfunctions/common/lib/`。但是：
  - DEPLOY.md 全文不提 `sync-common.sh`（grep 0 命中），新人按部署指南走完全不会跑它。
  - `cloudfunctions/SCHEMA.md` 也没提。
  - 没有 pre-commit hook、没有 CI、没有 `package.json` script、没有 `npm run sync` 别名。
  - 没有漂移检测脚本（我用 `diff` 跑了一遍，目前是同步的——但下次改 `grade.js` 谁来保证？）
- 位置：`scripts/sync-common.sh`、`DEPLOY.md`（缺失）、`package.json`（缺 script）。
- 一年后会怎样：一定会出现"前端报权限错，因为某个云函数的 `_shared/path-guard.js` 落后了三个月、还在用旧的 substring 判定"。debug 时间 = 4 小时起跳，因为新人不知道 `_shared/` 是副本，会以为是 lib bug。
- 建议：
  1. `package.json` 加 `"sync": "bash scripts/sync-common.sh"` 和 `"check-sync": "bash scripts/check-sync.sh"`（漂移检测脚本：跑 `diff` 报 non-zero）。  
  2. `npm test` 链上 `check-sync`，跑 67 测试前先确认副本一致。  
  3. `.git/hooks/pre-commit` 提示模板：碰 `common/lib/` 就提醒跑 sync。  
  4. DEPLOY.md 第 5 节加"修改共享模块后必跑"段落，与"上传云函数"步骤并列。

### [major] 错误返回 schema 半 enum 半中文，前端 `err-msg.js` 只能猜
- 接手痛点：grep `cloudfunctions/*/index.js` 的 `return { ok: false, msg: ... }`，发现 `msg` 字段两种用法混在一起：
  - enum 风格：`'quota_busy'`、`'already_deleting'`、`'compose_over_limit'`、`'content_blocked'`
  - 直接中文：`'未登录'`、`'订单已超时'`、`'本子数量已达上限 (200)，请清理后重试'`、`'fileID 不属于当前用户'`、`'无权限'`、`'目标错题本不存在或无权限'`
  
  前端 `err-msg.js` 的 `ENUM_MAP` 只覆盖前者 7 条；后者直接漏到用户面前。文案改一个字，需要同时改云函数 + ENUM_MAP，没人会同步。
- 位置：`miniprogram/utils/err-msg.js:5-13` vs `cloudfunctions/*/index.js`（含 bookOps、moveWrong、updateWrong、deleteAccount、vipOrder 等 12 处中文 msg）。
- 一年后会怎样：i18n（家长版 vs 学生版话术）、AB 测文案、运营客服话术统一——任何一个需求都要回头重构所有 `return { ok: false, msg: ... }`。
- 建议：
  1. **strict schema**：云函数一律返回 `{ ok: false, code: 'enum_string', detail?: '...' }`。`msg` 字段废弃或仅用于 debug。  
  2. 前端只看 `code`，文案完全由 `err-msg.js` 维护。  
  3. 一次性把所有 `return { ok: false, msg: '中文'}` 改成 `code` enum；加 lint 规则：云函数 `msg` 字段中文字符 → 报警。  
  4. `cloudfunctions/SCHEMA.md` 加 "ErrorCodes" 表作为契约。

### [major] `log.js` 只迁了 2 个文件，新人不知道该用哪个
- 接手痛点：`utils/log.js` 是 4.7 新加的统一日志入口，但全仓库 `git grep require.*utils/log` 只命中 2 处（detail.js、settings.js），而 `console.log/warn/error` 还有 16 处直接调用。新人改代码看到老文件全用 `console`，自然继续 copy；加新页面时也不知道该用 `Log` 还是 `console`。
- 位置：`miniprogram/utils/log.js`、`miniprogram/pages/detail/detail.js:5`、`miniprogram/pages/settings/settings.js:5`、其余 ~29 个 page 文件。
- 一年后会怎样：永远的"半迁移"状态——`log.js` 的 release 静默逻辑名存实亡，因为 90% 的 console 调用根本没走它。后人 grep `console.log` 一片，没人敢说"删了不影响"。
- 建议：
  1. 要么立即批量替换（`sed -i 's/console\.log/Log.info/g'` + import 注入），一次性完成迁移。  
  2. 要么承认这是 opt-in 工具，把 `log.js` 顶部注释改成"仅在 detail.js / settings.js 使用，老页面保持 console.*"。  
  3. 加 ESLint rule（或 grep 检测脚本）禁止新代码用 `console.log`。  
  4. 顺便修：`_isRelease` 在 module 顶层求值一次就缓存，wx API 在 require 时机若没 ready 会卡成 `false` 永久，单测也 mock 不进去——改成函数内每次读 `wx.getAccountInfoSync()`。

### [minor] `feature-flags.js` 是 hardcode 常量，未来灰度上线得整文件改
- 接手痛点：现在 `flags.erase = false`。当 PM 说"先对 10% 用户开放试卷擦除"——这是 hardcode 常量，唯一方式是改源码 → 重新提审 → 全量。无法走云配置、无法按 openid hash 灰度。
- 位置：`miniprogram/utils/feature-flags.js`。
- 一年后会怎样：第一次需要灰度时，发现 `FLAGS.erase` 是个常量，紧急重写：要么改成 `getFlags()` 异步 + 云函数 + 默认值；要么继续 hardcode 然后小步全量，丢掉灰度能力。
- 建议：
  1. 第一阶段：把接口改成 `getFlag(name)` / `getFlags()`（同步函数，但内部从云函数 + 本地缓存读），保留默认 hardcode 兜底。所有调用方今天就走函数，未来后端接上去不用改业务代码。  
  2. 第二阶段：加 `cloudfunctions/getFlags`（5 分钟缓存 + 按 openid 灰度规则）。  
  3. 顺便修 bug：`pages/scan/scan.js:5-9` 和 `pages/erase/erase.js` 完全没看 `FLAGS.scanCorrect / FLAGS.erase`——scan.js 自己 hardcode 了"功能开发中"弹窗，erase.js 一进去就开摄像头。home 拦的是入口卡片，但 deeplink / 历史路由都绕过了。flag 设计被破坏。

### [minor] `app.js` / preview.js 的 1 字母 alias 命名（C/G/H/GT/PR）
- 接手痛点：preview.js（683 行）顶部：
  ```
  const C = require('cloud.js');
  const G = require('grade-state.js');
  const H = require('rect.js');
  const GT = require('grade-text.js');
  const PR = require('print-render.js');
  ```
  新人读到 `H.snapshotPageState(this.data)` 在第 88 行的时候，得回滚到第 5 行查 H 是 rect。在 683 行的文件里这是常见痛点。`G` 和 `GT` 视觉相似度高，容易写错。
- 位置：`miniprogram/pages/preview/preview.js:1-7`（其他页面也有类似 `C` / `Auth` 混搭风格）。
- 一年后会怎样：搜索体验差（grep `H.` 命中 200 处无关字符）、IDE 跳转混乱、code review 看不懂。
- 建议：统一用见名知意的命名：`cloud`、`Grade`、`Rect`、`GradeText`、`PrintRender`；或全部走解构 `const { snapshotPageState } = require('./helpers/rect.js')`。preview.js 既然已经拆 helpers，索性走解构最干净。

### [minor] 33 个测试文件几乎都是单元测试 + 路径 mock，零集成 / 零云端契约
- 接手痛点：`tests/path-guard.test.js`、`tests/quota-atomic.test.js` 看似覆盖了 C7/C1 关键修复，但全部是"本地 require 共享 lib 再断言"，**云函数本体（`aiAnalyzeWrong/index.js` 等）没被任何测试覆盖**。`quota-atomic.test.js` 的 `dbStub` 是手写假的 transaction，并不能保证微信云的 `runTransaction` 行为一致。
- 位置：`tests/quota-atomic.test.js`（dbStub L40-78 全 mock）、`tests/path-guard.test.js`（只测 lib）、`tests/run-node-tests.js`。
- 一年后会怎样：新人改云函数主流程（比如 aiAnalyzeWrong 加白名单），跑完 33 测试全绿就上线，结果云端崩。"测试是好的"反而成了误导。
- 建议：
  1. 至少给 3-5 个核心云函数（aiAnalyzeWrong、bookOps、composeAndSave）写"加载 index.js + mock wx-server-sdk 调 main()"的集成测试，看返回 shape。  
  2. 在 `tests/E2E_CHECKLIST.md` 之外，加 `scripts/smoke-cloud.sh`（部署到 staging env 后跑 5 个 callFunction），CI 或上线前必跑。  
  3. README 注明"33 测试 ≠ 云端正确性"，避免新人误判。

### [minor] 缺架构图 / 数据流图 / 部署 checklist
- 接手痛点：`docs/` 目前只有 `STORAGE_KEYS.md` + `DEPS_UPGRADE.md`。新接手者要回答"拍照后图片走哪条路径到云端、错题数据在 4 个集合间怎么流转、首页骨架屏从哪 3 处数据源拼出来"——只能逐文件 read。`cloudfunctions/SCHEMA.md` 是数据库 schema，不是数据流。
- 位置：缺 `docs/ARCHITECTURE.md`、`docs/DATA_FLOW.md`、`docs/DEPLOY_CHECKLIST.md`（DEPLOY.md 是叙述，不是 checklist）。
- 一年后会怎样：每个新人入职第一周浪费 2 天画自己的脑图，离职后这张图也带走。架构知识在脑子里，不在仓库。
- 建议：
  1. `docs/ARCHITECTURE.md` 1 张 mermaid 图：21 云函数分组 + books/wrongs/papers/users 4 集合 + 前端 3 tab 路由。  
  2. `docs/DATA_FLOW.md` 3 张图：拍照→保存、错题→组卷→PDF、注销→级联删除。  
  3. `docs/DEPLOY_CHECKLIST.md` 把 DEPLOY.md 摘成 30 行复选框，含「跑 sync-common.sh」「跑 set-env.js prod」「上传 21 个云函数」「db 索引检查」「envId 校验」。

### [minor] `set-env.js` 没有"当前状态"概念，rollback 全靠自觉
- 接手痛点：跑 `node scripts/set-env.js prod`，写完 `env.local.js`。下次想知道"我现在是不是 prod"——脚本没有 `status` 子命令，只能手 cat `env.local.js`。误把 prod 推到 staging 测试机后没有 rollback 路径（其实 `set-env.js local` 就行，但不写文档没人知道）。`ENVS.staging.envId = 'cloud1-staging-xxxxx'` 是占位符，谁手贱跑了 staging 直接坏。
- 位置：`scripts/set-env.js:13`（staging 占位 envId）、`scripts/set-env.js`（无 status / no list）。
- 一年后会怎样：上线前一晚跑 staging 验证，发现 envId 占位坏了，又改不进 git（git-ignored 设计），临时 hack 一通。
- 建议：
  1. 加 `node scripts/set-env.js`（无参数）→ 打印当前 env + 可选列表 + 上次切换时间。  
  2. `staging` 不要留假 envId，改成 `null` + 校验"未配置则报错并提示『请编辑 set-env.js 的 ENVS 表』"。  
  3. README "环境配置"段加"如何回到 local"。

### [minor] `_shared/` 副本既在 git 又被 `sync-common.sh` 改写，diff 永远脏
- 接手痛点：13 份 `_shared/*.js` 进 git tracking。每次跑 `sync-common.sh`，如果 `common/lib/` 改了，13 份副本全 dirty。`git status` 一片红，commit message 怎么写？多人协作时 merge conflict 概率乘 13。
- 位置：`cloudfunctions/*/＿shared/`（13 个目录）、`.gitignore`（未排除 `_shared/`）。
- 一年后会怎样：要么 commit 噪音爆炸（每次共享改动 = 13 文件 diff），要么有人把 `_shared/` 加 .gitignore 然后忘了在 CI 跑 sync 导致部署用旧代码。
- 建议：
  1. **方案 A（推荐）**：`_shared/` 加 .gitignore；`sync-common.sh` 在每次 cloud function 部署前必跑（pre-deploy hook），CI 也跑。Single source = `common/lib/`。  
  2. **方案 B**：保留 git tracking，但写一个 commit hook 自动检测 `common/lib/` 改动时帮你跑 sync 并 `git add _shared/`，user 不能手忘。  
  3. 当前状态（既跟踪又靠脚本同步）是最差的。

### [minor] 云函数 21 个 `package.json` 各自管 `wx-server-sdk` 版本，没有统一 lock
- 接手痛点：每个 `cloudfunctions/<fn>/package.json` 单独写 `wx-server-sdk: ^2.6.x`，没有 monorepo lock、没有 root 强约束。`DEPS_UPGRADE.md` 说不强升 3.x，但任何人在新写云函数时随手填了 `^3.x` 也没有 lint 拦截。
- 位置：`cloudfunctions/*/package.json` × 21。
- 一年后会怎样：3 个云函数偷偷升到 3.x，行为不一致——`msgSecCheck` 的 `secCheck/aiAnalyzeWrong` 走 v2 接口，剩下还在 v1，回归测试看不出来。
- 建议：
  1. 加 `scripts/check-cf-deps.sh`：grep 所有 `package.json` 的 `wx-server-sdk` version，全部相同才放过；接到 `npm test`。  
  2. `DEPS_UPGRADE.md` 顶部加"统一版本规则"段。

### [minor] preview.js 拆完 helpers 还剩 683 行，主流程仍乱
- 接手痛点：本轮把 `rect / grade-text / print-render` 抽出来（共 226 行）后，preview.js 还剩 683 行。grep `^\s+[a-zA-Z]+(` 数到 ~30+ 个 method 挤在一个 Page 对象里。`onLoad` 单函数 30 行处理"跨页/单页/编辑回填"3 分支；`completeCropFlow` 里夹着保存、上传、调云函数、跳页 4 件事。helpers 抽得对，但 page 主体没拆。
- 位置：`miniprogram/pages/preview/preview.js`（683 行）。
- 一年后会怎样：新人加"标注颜色切换"会再加 80 行进同一个 Page，文件突破 800。任何修改都得通读整个文件因为 setData 状态散到 30+ 处。
- 建议：
  1. 继续拆：`helpers/flow.js`（onLoad/completeCropFlow 分发）、`helpers/save-pipeline.js`（标签 → 学科 → bookId → 云函数 → success）。  
  2. 把 `data:` 按域分组并写注释（imaging / annotation / picker / multi-page / flow）；至少视觉上能扫到。  
  3. 加 page 内 jsdoc：每个 method 一句注释说"被谁调 / setData 改了什么"。

---

## 小计

- 12 条新工程债（未在 AUDIT_SUMMARY E1–E11 出现）。
- 严重度：4 major + 8 minor。
- 共同主题：**修复了功能，但工具链/契约/文档没跟上**。
  - sync-common.sh、set-env.js、log.js、feature-flags.js、err-msg.js ENUM_MAP 都是"机制就位但没人用 / 文档没写 / 没工具守护"的半成品。
  - 67 项修复 ≈ 治标；本轮 12 条是治本前的最后一公里。
- 优先级建议：先做 [major] 1（生产环境兜底）+ [major] 2（sync-common 自动化）+ [major] 3（错误 schema 统一）。这 3 条不修，6 个月内必出一次线上事故。
