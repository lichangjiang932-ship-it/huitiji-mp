# 质量审查 backlog

> **本文在 2026-09 按实测数字重写。** 旧版（2026-06-24）的数字与状态已系统性过期
> （例如「156 测试」「`catch` 414 个」「detail.js 820 行」「wxss 211 处 hex」「在途 5 个 PR」），
> 会误导排期。数字口径：**改本文前先跑下面三条命令重取**，不要凭印象改。
>
> ```bash
> node -e "const{COLLECTIONS,INDEXES}=require('./scripts/db-schema');console.log(COLLECTIONS.length,INDEXES.length)"
> node tests/run-conventions.js && node tests/run-node-tests.js
> node -e "const fs=require('fs');const w=f=>fs.readFileSync(f,'utf8').split('\n').length;
>   ['miniprogram/pages/detail/detail.js','miniprogram/pages/preview/preview.js',
>    'miniprogram/pages/wrong/wrong.js','miniprogram/pages/home/home.js',
>    'cloudfunctions/generatePaper/index.js','cloudfunctions/aiAnalyzeWrong/index.js']
>   .forEach(f=>console.log(w(f),f))"
> ```

## 强项（基线，勿误改）

后端 `vip-gate`（含墓碑防试用重置）/ `path-guard`（段精确 + 父目录白名单）/
`rate-limit`（DB 滑动窗口 + 内存兜底）/ `quota`（事务 + 幂等退款）/ `text-sec`
（NFKC + prompt 注入防御 + msgSecCheck 分块）/ `vipOrder` 支付幂等（grantExpireAt 绝对锚点）；
前端竞态守护（`_loadSeq`/`_refreshSeq`）、本地缓存 + 云端降级、`routes`/`brand`/`constants` 单源；
`console.*`=0、无密钥泄漏；云函数 openid 全部取自 `getWXContext()`、`where` 均带 `_openid`、
路径归属全走严格版、未发现注入 / 原型污染 / IDOR。

## 已落地（2026-09 一轮修复）

- **P0-1 AI 判定学科静默丢弃** → `updateWrong` 白名单加 `subject` + `SUBJECTS` 枚举校验；
  测试锁同步（`update-wrong-allow` / `quota-vip-ai-privacy` / `detail-rotate`）。
- **P0-2 部分保存静默丢题** → `save-pipeline` 三条路径统一走 `addOneWrong`，回传
  `expected` / `failures`；`preview.js` 按差额弹「部分错题未保存」，且**仅全部成功才清草稿**。
- **P0-3 删除/移动假成功** → 新增 `C.callOk`（判 `r.ok !== true` 即抛）；`wrong.js` /
  `detail.js` / `book.js` / `newbook.js` / `change-cover.js` 六处改用它，去掉「联网后同步」空头承诺。
- **P1 安全一致性** → `updateWrongMany` 补 `failClosed`（原先 7 个送审点里唯一漏的）；
  `updateWrong` / `updateWrongMany` 删掉送审前的 `.slice(0, 2500)`（字段上限 12000，尾部原本永久免审）。
- **P1 超时配置** → 11 个云函数补 `config.json` 的 `timeout`（原先只有 14 个显式配了，其余吃云端默认）。
- **P1 健壮性** → `error.js#reportLocal` 整体包 try（原先会顶替原始错误、破坏 `withCloud` 契约）；
  `analysis.js` 的 `_fetching` 锁改 `try/finally`（`C.ready()` 在隐私未同意时会 reject，原先锁死）；
  `preview.js` 草稿写失败不再静默；`deleteAccount` 的 `deleteBatch` 容忍「集合不存在」
  （原先手工建表环境必炸且不释放注销锁）。
- **P2 死代码清理** → 删「试题提取」通道约 130 行（零调用方）、`knowledge-picker` 组件（零引用）、
  `packageTool/erase` 页面（无导航入口）、`callDetached` / `isCanonicalPath` / `getReviewMessage` /
  `initialReviewPlan` / `getBadgeList` / `editMultiPagesSequential`；`package.json` 去掉
  零引用的 `jest` 与 `ws`。测试相应收口（126 → 125 个 node 测试文件 + 约定检查）。
- **P2 文档** → `cloudfunctions/SCHEMA.md`（fail-open 写成 fail-closed 的安全语义错误、集合 16 个不是 15、
  手抄索引清单删掉改为指向 `db-schema.js`、`ERASE_ENABLED` 是总开关却漏写、`ai_jobs` 被误标为历史集合、
  vipOrder 被误标为 mock）、`docs/ARCHITECTURE.md`（不存在路径）、`docs/STORAGE_KEYS.md`（漏登记 7 个在用 key）、
  `DEEPSEEK_VISION_SETUP.md`（模型名 / pipeline 版本 / 47s→40s+50s/54s+57s）。模型名统一为 `deepseek-flash`。

## 待办

### P1

- **#1 错误可观测性**：`catch` 数量已增长到 ~590（不含 `_shared`），空 `catch(e){}` 已降到个位数
  （2026-09 一轮修复中修掉的是一部分），但**大部分降级路径仍只有静默 return**。
  - 修：降级路径至少 `Log.warn`；可加一个读 `__err_log` 的简易错误看板（现在只写不读）。
  - 为何仍未做：涉及面广（40+ 文件），且要先定「哪些降级是预期内的」否则日志会淹。
- **#2 测试金字塔倒置**：216 个测试文件里 **88 个（40.7%）是纯静态源码断言**，从不执行项目代码
  （改文案就红、改语义保留字符串就绿）。
  - mutation 实测暴露两个真洞：① 把 `isOwnedPathStrict` 的段精确改成 `startsWith`，
    **`path-guard-strict.test.js` 实测 GREEN 未检出**（只有 `path-guard.test.js:60` 一条防线），
    而严格版才是高权限 API 用的那份；② 把 `quota.js` 事务里的 `_.inc(1)` 换成读改写，全绿零检出。
  - 零行为覆盖的入口：`generatePaper`（6 个文件 require 了但 `exports.main` 调用 = 0）、
    `eraseHandwriting`、`quarkRecognize`。
  - 修：优先补 `isOwnedPathStrict` 前缀越权用例、事务内原子性用例、`generatePaper` 入口用例。
- **#3 巨型单文件**：`detail.js` 947 / `preview.js` 940 / `generatePaper` 813 / `wrong.js` 587 /
  `home.js` 513 / `aiAnalyzeWrong` 2498（已拆 `text-ops` / `paper-diagnose` / `answer-consistency`）。
  - 修：按职责拆（detail 的 AI / 图片 / 复习排期；preview 的 crop / annotate / save）。改动面大，单独分支。
- **#4 `.doc(id).where(cond).update()` 待验证**：`common/lib/quota.js` 等 **7 处**原子记账用了这种链式写法。
  本地 `node_modules/@cloudbase/database@0.6.2` 的 `document.d.ts` 里 `DocumentReference` **没有 `where`**
  （只有 `set/update/remove/get/field/watch`）；但 `wx-server-sdk` 自带的是**另一个** `@cloudbase/database`
  版本，仓库里没装，无法离线判定。若运行时确实不支持，这 7 处的异常会被 `.catch(()=>{})` 吞掉 →
  每日 AI / 组卷配额上限、`papers_quota` 记账、退款扣减全部失效。
  - 修：在测试环境跑一条 `db.collection('x').doc('x').where({}).update({data:{}})`（5 秒即可判定）。
    为真则改为 `collection.where({_id,...}).update()` 并校验 `stats.updated`；为假则从 backlog 划掉。
  - **注意**：项目自己的 `tests/integration-composeAndSave.test.js:65-66` 注释断言「现网支持」，
    说明作者认为验证过——所以这更可能是**误报**，但值得花 5 秒确认。

### P2

- **#5 无设计令牌**：全仓 wxss 硬编码十六进制色值约 **1440 处 / 315 个色值**，`var(--)` **0 处**；
  `app.json` 无 `darkmode` / `themeLocation`；无 `prefers-color-scheme`。
  - 修：`app.wxss` 抽颜色 / 圆角 / 阴影变量单源 → 再逐文件替换（第二步与在途分支冲突大，放最后）。
- **#6 `_shared` 重复约 600 个文件**（24 lib × 25 函数）：微信云函数不能跨目录 require，只能复制；
  CI `check-sync` 逐字节兜底。长期可做构建期打包。
  - 附带：`npm run sync` 与 `check-sync` 对**单个文件**写入失败的处理已加固
    （原先一处 EPERM 就中断整轮，后面的云函数静默拿不到新代码）。
- **#7 `eqeqeq` 已落地**（`.eslintrc.json` 为 `["error","smart"]`），无需再做。
- **#8 代码体积告警只在 CI 跑**：`scripts/check-size.js` 未进 `npm test` 串。
- **#9 云存储权限**：`DEPLOY.md` 要求「所有用户可读，仅创建者可读写」（预设封面需要），
  意味着 `wrong/` `answer/` `exports/` 下的学生图片与组卷 PDF 只要有 fileID 就能跨用户读。
  fileID 含随机段，实际可利用性低，但这是隐私面上的既定取舍，值得在产品/法务侧确认。

## 非代码（上线前法务 / 运营闭环）

- **#10**：「零打扰」+ AI 默认对未成年人全开（《未成年人网络保护条例》风险敞口，产品/法务复核）；
  `miniprogram/utils/contact.js` 的 `ICP: ''` 仍为空（小程序需备案，备案通过后回填）。
- **#11**：`cleanupExpiredExports` 需要人工在控制台配每日 Cron；`rate_limit.exp` 建议的 TTL 索引
  `init-db.js` 也建不了（SDK 无该能力），需控制台手配，否则 `rate_limit` 文档只涨不落。
- **#12**：`docs/DEPLOY_CHECKLIST.md` 的「注销回滚预案」写了一个**不存在**的环境变量
  （`GUARD_BYPASS=1`，全仓 0 处读取）；真回滚手段是 `account-guard` 的 30 分钟 TTL 兜底。预案已订正。
