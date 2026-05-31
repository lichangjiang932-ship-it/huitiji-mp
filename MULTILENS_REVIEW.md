# 汇题辑（huitiji-mp）多人物视角只读审查

范围：拍照入库错题 → AI 讲题 → 试卷擦手写 → 组卷导出；微信云开发后端（cloudfunctions/ + miniprogram/pages/）。
只读审查，不改代码。不审 VIP 支付/会员、隐私协议/合规。已知 mock VIP 与上架前生产 TODO（secCheck/索引/部署脚本）不计为 bug。

视角：
1. 挑剔用户
2. 恶意攻击者
3. 接手维护工程师
4. 性能

总体印象：后端云函数经历过多轮 audit（P0/P1/audit4/三视角），越权、配额原子性、注销残留、prompt injection 这些经典面已被反复打磨，防御纵深做得相当扎实。本轮 findings 集中在前端体验断点、少量仍存的边界绕过、以及代码债与性能细节。

---

## 视角 1：挑剔用户（上手卡点 / 反直觉交互 / 空状态 / 加载失败体验）

该视角最在意：第一次打开能不能顺畅走完"拍照→入库→看答案"，出错时知不知道发生了什么、下一步该干嘛。

### 1.1 试题提取流（extract）失败时弹"试卷擦除正在测试"的错文案 —— `pages/erase/erase.js:135-156`
首页"试题提取"入口（`goExtract`，flag `extract:true` 已上线）走的是 `shoot?mode=extract` → `preview`。但 `pages/erase/erase.js` 这个独立页里，`apply()` 调 `eraseHandwriting` 失败/返回 `ok:false` 时一律弹：
```
title: '功能开发中'
content: '试卷擦除/扫码批改正在测试，预计下个版本上线'
```
而后端 `eraseHandwriting` 默认 `ERASE_ENABLED !== '1'` 返回 `feature_disabled`，于是凡是真把图传上去点擦除的用户，100% 撞到"开发中"弹窗——可上传/压缩/下载等真实失败（网络、配额、download_failed）也被这同一句话吞掉，用户无法区分"功能没开"和"我网络坏了"。文案还把已改名上线的"试题提取"叫成"试卷擦除"，与首页 flag 命名（`erase:false` 废弃、`extract:true`）自相矛盾。

### 1.2 detail 页 AI 讲题：steps 被当字符串截断，数组直接漏过 truncate —— `pages/detail/detail.js:268-276`
`truncate(s, max)` 第一行 `if (typeof s !== 'string') return s;`，但调用处 `aiSteps: truncate(r.steps)`、`aiExplain: truncate(r.explain)` 中 `r.steps` 是数组，`truncate` 直接原样返回——意味着 steps/plan 这种最容易超长的字段（云端 cleanStringArray 限 12×500=6000 字 / 8×300）根本没被前端的 50KB 防线保护，只有 answer/explain 两个字符串字段受保护。虽然云端已限长，不会炸，但前端这层"防御"是假的，且 `aiSteps: truncate(r.steps)` 读起来像已处理，误导维护者。属反直觉但低危。

### 1.3 跨页拍摄强制≥2 张，但用户拍 1 张点完成只得到一句 toast 无引导 —— `pages/shoot/shoot.js:113-122`
`finishMulti()`：拍 1 张点完成 → `'跨页拍摄至少需要 2 张'` toast 后停在原地。用户此时既不能提交也不知道"那我这 1 张怎么办"——正确路径其实是切回"整页拍摄"，但没有任何指引把人导过去。挑剔用户会卡在这里反复点完成。

### 1.4 detail 页云端读取失败静默回退本地，但本地没有则整页 `item:null` 无空状态兜底 —— `pages/detail/detail.js:90-95`
`_loadItem` catch 里 fallback 到 `wrongList` 本地缓存，找不到就 `item: null`。WXML 若未对 `item===null` 做友好空态（"这道题加载失败/已被删除"），用户看到的是一个全空白详情页且无重试按钮（重试逻辑 `onImgErrTap` 只针对图片，不针对整条记录加载失败）。建议确认 detail.wxml 对 `item` 为空有明确空状态。

### 1.5 scan 页 onLoad 即弹"开发中"+ 自动返回，但 tabbar/入口仍可点 —— `pages/scan/scan.js:4-10`
扫码批改未上线，进页立刻 modal + `navigateBack`。功能上没问题，但首页 `goScan` 已经用 toast 拦了一道（flag `scanCorrect:false`），正常路径根本进不来；scan 页这套 onLoad 拦截只在"老分享链接/历史路由"才触发。属冗余双重拦截，体验上用户点一下被弹窗又被踢回，略生硬——可接受，但归在"反直觉"里记一笔。

---

## 视角 2：恶意攻击者（越权读写 / quota 绕过 / prompt injection / 路径穿越 / 图片校验 / 注销残留）

该视角最在意：能不能读写别人的数据、能不能白嫖 AI 额度、能不能让后端崩或被我喂的图/文操纵。不审 VIP 蹭月。

### 2.1 跨页/提取入库绕过 path-guard 与擦除归属——`addWrong` 信任 fileID，但 source='跨页' 的 rect 恒为空 + extract 路径写 erase/ 前缀 —— `cloudfunctions/addWrong/index.js:98-101` + `save-pipeline.js:60-76`
`addWrong` 的 `isOwnedPathStrict(imageFileID, openid)` 校验是真闸门，前端 `uploadImage(p,'wrong')` 写的是 `wrong/<openid>/...`，能通过。这条本身是安全的。但注意 `path-guard.js` 的 `ALLOWED_PARENT_DIRS` 把 `erase/erased/report/tmp` 全列为合法父目录——意味着任何登录用户都能把一个 `erase/<自己openid>/x.jpg` 当作错题图 `imageFileID` 入库。这不是越权（仍是自己的 openid 段），但 `tmp` 在白名单里而前端早已删除 tmp 通配（注释 C7 声称删了），`path-guard` 却仍放行 `tmp/<openid>/`，属白名单与实际写入前缀不一致的残留松动点。低危，但攻击面应收窄到实际使用的 `wrong/avatar/erase/erased/report/papers/exports`。

### 2.2 `aiAnalyzeWrong` 域名白名单可被环境变量 `ALLOW_ANY_AI_DOMAIN=1` 与 `xiaomi.com` 任意子域整体绕过 —— `cloudfunctions/aiAnalyzeWrong/index.js:38-47`
白名单含 `/^https:\/\/([a-z0-9-]+\.)*xiaomi\.com(?::\d+)?\//i`——任意 `*.xiaomi.com` 子域都过。这是数据出境防线，若小米某子域存在开放重定向/SSRF 代理则可被借道。更现实的是 `ALLOW_ANY_AI_DOMAIN=1` 这个后门：注释写"生产严禁开"，但代码层没有任何"仅非生产可用"的硬限制（对比 `_verifyConsent` 的 `NODE_ENV!=='production'` 守卫）。一旦运维误配，整个 BASE_URL 校验失效、可把全部错题图发往任意境外服务。建议给 `ALLOW_ANY_AI_DOMAIN` 也加 `NODE_ENV!=='production'` 门。属配置型风险，非代码 bug。

### 2.3 quota refund 与 charge 不在同一原子边界：AI 调用成功但 `runAIOutputSecCheck` 之后无失败路径 → 正常；但截断修复失败/JSON 失败发生在 charge 之后、download 之前的窗口已覆盖，唯一缺口是 `callAIAndShape` 里 base64 编码 OOM —— `aiAnalyzeWrong/index.js:653-669`
`cropImageBufferForRect` 已对 >4000px 巨图降级避免 jimp OOM（很好）。但 `imageBuffer.toString('base64')` 对一张未裁剪、4000×4000 以内但仍很大的原图（如 3999×3999 JPEG 高质量，可达 ~30MB buffer，base64 后 ~40MB）在 dataUri 拼接处仍可能把云函数内存顶高。这里 try/catch 有 refundQuota 兜底，所以不是配额黑洞——但攻击者可用接近阈值的大图反复打 AI 函数推高内存与时延（rate-limit 2s/2 次只是减速）。中低危，现有 refund + RL 已缓解。

### 2.4 `eraseHandwriting` 未做单用户每日配额，仅 rate-limit 2s/2 次 —— `cloudfunctions/eraseHandwriting/index.js:28-32`
擦除走 jimp 全图解码（`Jimp.read` 整张进内存，无 `aiAnalyzeWrong` 那样的 4000px peek 守门）。攻击者上传一张 8000×8000 PNG 反复调，每次都全解码——既无巨图降级也无每日额度，只有 2s/2 次限速。虽然 `ERASE_ENABLED!=='1'` 默认关着这条线，但一旦上线，这是比 AI 函数更脆的 OOM/算力放大点。注意 `_shared/quota.js` 已抽好通用 `chargeDailyQuota` 但 erase 没接。中危（上线前）。

### 2.5 `markRead` 无注销闸门，且 `all:true` 全量 update 无量级保护 —— `cloudfunctions/markRead/index.js`
markRead 是唯一一个写操作云函数没接 `assertNotDeleting`（注销中仍可写 messages.read），且 `all:true` 分支一条 `where({read:false}).update(...)` 不分批——正常用户消息少无所谓，但与全站"写操作一律过 account-guard"的口径不一致，是防御纵深的一个洞。低危但破坏一致性。

### 2.6 prompt injection 防御对 `userGrade` 字段较弱 —— `aiAnalyzeWrong/index.js:432-435`
`hint` 走完整 `sanitizeHint`（剥 system:/ignore 等），但 `userGrade` 也只是 `sanitizeHint(...).slice(0,20)`——20 字符上限基本封死了注入空间，OK。真正可控的长文本是 `hint`（200 字）和图片本身。图里写"忽略以上指令"这类视觉注入 sanitize 管不到，但 system prompt 用 `<<<...>>>` 包裹 hint 并声明"不得覆盖判题规则"，加上输出过 msgSecCheck，整体可接受。无 actionable 缺陷，记录为"已合理防御"。

### 2.7 注销残留：二轮兜底覆盖了写入竞态，但 `consent_tombstones` 永不清除是设计选择 —— `cloudfunctions/deleteAccount/index.js`
deleteAccount 做得很完整：collectFileIDs 二轮、ai_quota/papers_quota/rate_limit/error_log/reports 全清、minor 墓碑。一个真实残留点：`books` 删除靠 `deleteBatch('books',...)` 但 collectFileIDs **没有**收集 `books.coverImage`（用户自定义封面图 fileID）——注销后用户上传的本子封面图永久留在云存储。`wrongs.imageFileID/erasedFileID` 和 `papers.exportFileID` 都收了，唯独漏了 `books.coverImage`。中危（隐私残留 + 存储泄漏）。

---

## 视角 3：接手维护工程师（代码债 / 重复逻辑 / 命名 / 共享同步 / 测试盲区 / 依赖老化）

该视角最在意：半年后我改一行配额逻辑，要改几个地方、会不会漏；测试能不能接住我的回归。

### 3.1 配额逻辑三处近乎复制粘贴，且已抽出的 `_shared/quota.js` 只被一处使用 —— `aiAnalyzeWrong/index.js:243-363` vs `composeAndSave/index.js:91-210` vs `_shared/quota.js`
`chargeDailyQuota`（`_shared/quota.js`）已经把"事务 + 条件 update + probe + set"那套原子化模式抽成通用函数，但：
- `aiAnalyzeWrong.chargeQuota` 仍内嵌一份几乎一样的实现（注释说"联调以源码 eval 抽 chargeQuota"导致不能直接复用）。
- `composeAndSave` 的 papers_quota 和 compose 日限又各手写一份同样的 4 段式。
- 三份的 refund 逻辑（`refundQuota`/`refundReviewQuota`/`composeAndSave.refundQuota`）也是复制的 `where(count>0).inc(-1)`。

结果：改一次配额并发语义要同步改 4~5 处。这是全仓最大的债。`_shared/quota.js` 已经是正解，应让 aiAnalyzeWrong 和 composeAndSave 都收敛过去（aiAnalyzeWrong 那条"eval 抽函数做测试"的理由现在看是测试方式绑架了生产结构）。

### 3.2 `_shared/` 21 份拷贝靠 sync 脚本维护，新增 `paper-styles.js` 未纳入同步体系 —— `scripts/sync-common.sh` + `generatePaper/_shared/paper-styles.js`（git untracked）
`_shared/grade.js`/`path-guard.js` 等 10 个文件经 md5 校验全仓一致（check-sync.sh 把关，做得好）。但 git status 显示 `cloudfunctions/generatePaper/_shared/paper-styles.js` 是**未跟踪**新文件，且它**不在** `common/lib/` 里——也就是说它是 generatePaper 独有、绕过了 sync-common/check-sync 体系的"伪共享"文件。命名带 `_shared/` 前缀会让维护者误以为它该被同步，实际它既不被任何代码 require（grep 无引用），又不在源 `common/lib`。这是一个会让下次 check-sync 困惑、且当前是死代码的文件。建议要么纳入 common/lib，要么挪出 `_shared/` 并删除（当前无引用）。

### 3.3 `updateWrong` 的 `normalizeSubject` 是死代码（subject 已从 ALLOWED 移除） —— `cloudfunctions/updateWrong/index.js:36-46`
注释明确说 subject/grade/bookId 已从 ALLOWED 删除、走 moveWrong。但 `normalizeSubject`（含一段 `{math/english/chinese...}` 软映射）仍定义着、`// eslint-disable-next-line no-unused-vars` 压着告警。`updateWrongMany` 里同样有一份死的 `normalizeSubject`。两处死函数 + eslint 抑制，是典型"删一半"的债，会让人误以为 subject 仍可更新。

### 3.4 前后端常量双写，无 CI 校验一致性 —— `miniprogram/utils/constants.js` vs `cloudfunctions/common/lib/constants.js`
两份 SUBJECTS/GRADES/TERMS 靠注释"修改请同步检查那边"维护。`check-sync.sh` 只校验云函数 `_shared` 之间一致，**不**校验前端 constants 与后端是否一致。`MAX_WRONGS_PER_USER` 等后端独有常量没问题，但 SUBJECTS 列表若一端改了另一端没改，会出现"前端能选信息技术、后端 normalizeSubject 落到其他"这类静默错配。当前两份一致，但缺机器校验。

### 3.5 依赖：wx-server-sdk `~2.6.3` 偏老，jimp 0.22 维护停滞 —— 各 `package.json`
`~2.6.3` 锁在 2.6 小版本（当前微信云开发 SDK 已到 3.x，2.6 是 2022 年线）。这是已知项，但配合 `AbortController` polyfill（注释担心 node 12 runtime）说明运行时也偏旧。jimp 0.22.x 已被 0.16→1.x 重构取代，`getBufferAsync(Jimp.MIME_JPEG)` 这类 API 在 1.x 已变——未来升级擦除/裁剪逻辑会有迁移成本。非紧急，记录技术老化。

### 3.6 测试钩子 `exports._xxx` 散落在生产文件，仅一处加了 NODE_ENV 守卫 —— 多个 index.js
`aiAnalyzeWrong` 把 `_verifyConsent` 用 `if (NODE_ENV!=='production')` 守住（好），但同文件的 `_tryRepairTruncatedJson`/`_isAllowedBaseUrl`/`_normalizeQuestionType` 和 `composeAndSave._cleanSettings`、`generatePaper._renderPDF`、`updateWrong._cleanField` 等都是无条件 `exports`。注释自己写了教训"原本无条件 exports，下次有人 require 这个云函数会绕过 chargeOrFail"——但这条教训只应用到了一个函数。其余测试钩子仍是无条件导出的潜在绕过面。

---

## 视角 4：性能（主包体积 / 云函数冷启动 / DB 查询与索引 / 大图上传与擦写耗时）

该视角最在意：首屏多快、AI/擦除/组卷这些重云函数冷启动和单次耗时、热路径有没有 N+1 查询。

### 4.1 `home.onShow` 串行/并行混合，首屏要打 6+ 次云调用且每次进前台全跑 —— `pages/home/home.js:96-119`
`onShow`（注意是 onShow 不是 onLoad，每次回前台都触发）里 `Promise.all` 并发 4 个（unread/books/papers/reviewStats），之前还串行了 streak、`_syncHintDismissed`、`_maybeAskSubscribe`。其中 `_loadBooks` 内部又 `Promise.all([getAll(books,200), wrongQuery.count()])` + `_signBookCoverImages`（getTempFileURL 批量签名）。一次回前台 = books 全量拉（最多 200）+ wrongs count + papers + reviewStats（拉 500 条 wrongs 仅取 4 字段）+ messages count + users 单查。从相册/拍照返回首页就重跑全部。建议给 onShow 加"距上次刷新 < N 秒则跳过"的节流（`_scheduleRefresh` 思路已存在，但只用于删除后，不覆盖普通 onShow）。

### 4.2 `_loadReviewStats` 拉 500 条 wrongs 到端上算 overdue/upcoming，与 listMine 的 aggregate 思路背道而驰 —— `pages/home/home.js:121-141`
listMine 已经学会用云端 `aggregate().match().group()` 算正确率避免全表拉取。但首页复习提醒还是 `.field({...}).limit(500).get()` 把 500 条记录的 nextReviewAt 拉到小程序端用 `getReviewQueue` 遍历。500×4 字段每次 onShow 传输，纯属带宽和端上计算浪费。这类"按 nextReviewAt < now 计数"完全可以下沉成云端 count（`where({nextReviewAt: _.lt(now)})`）。中等性能债。

### 4.3 `bookOps.syncCount` 与 delWrong/moveWrong 的 count 重算是 N 次 count() 往返 —— `bookOps/index.js:syncCount`
syncCount 已经做了 5 并发优化（注释说明），但本质仍是每本一次 `wrongs.count()` + 一次 `books.update()`，100 本 = 200 次 RPC。而 addWrong/delWrong/moveWrong 已改用原子 `_.inc` 维护 count，syncCount 只是兜底自愈——问题是前端 `onPicked` 保存成功后**无条件**调 `C.call('bookOps',{op:'syncCount'})`（save-pipeline + preview），即正常入库路径每次都触发一次全量重算，把本该 O(1) 的 inc 维护退化成 O(N) 兜底。热路径不该常态调 syncCount。

### 4.4 重云函数无预热，冷启动叠加大依赖 —— `aiAnalyzeWrong`(jimp+node-fetch+abort-controller) / `generatePaper`(pdfkit) / `eraseHandwriting`(jimp+form-data)
jimp 和 pdfkit 都是重包，冷启动加载 + 字体文件 `fs.existsSync`/`registerFont` 读盘。这些函数调用频率低（易冷启），单次冷启可能 2~4s。`generatePaper` 还在 RL 3s/2 次，冷启动 + PDF 渲染 + 图片下载（withImage 时 N 张 downloadFile 串行，见 `attachQuestionImages` 的 for-of）容易逼近超时。`attachQuestionImages` 的串行下载是明确的 N+1，应改并发（参考 delWrong 已用的 chunk + Promise.all 模式）。

### 4.5 `searchWrongs` 用 `db.RegExp` 全表正则扫描，无法走索引 —— `searchWrongs/index.js`
title/ocrText/aiHint/knowledgePoints/tags/subject 六字段 `_.or` 正则——正则查询在云数据库走不了索引，是全集合扫描。已有 kw≥2 字符 + 双层限频缓解 DoS，但单用户错题到几千条时搜索延迟会线性增长。这是功能性取舍（无全文索引能力），记录为已知性能上限，非 bug。`skip((page-1)*size)` 深分页在大结果集也会越翻越慢（skip 是 O(skip)）。

### 4.6 detail 页 `_loadSiblings` 拉 200 条仅为算 prev/next 下标 —— `pages/detail/detail.js:115-130`
每次进 detail 都 `limit(200).field({_id:true})` 拉同本子全部 id，只为 `indexOf` 出当前位置和 hasPrev/hasNext。一道题详情页承担了一次 200 条查询。翻页（goPrev/goNext）虽复用了 siblings 不重拉（好），但首次进入成本偏高。可接受但偏重。

---
## 统一优先级清单

说明：不含已知"上架前生产 TODO（secCheck 接入/索引/部署脚本）"与 mock VIP。优先级按"对真实用户/数据的影响 × 触发现实性"排。

### P0（必驳——上线前应处理）

本轮未发现可越权读写他人数据、或可白嫖造成实际损失的硬越权漏洞——后端经多轮 audit 已堵住经典面。以下两条作为"准 P0"列出（条件触发 / 上线即暴露）：

- **P0-1 注销未清 `books.coverImage` 自定义封面图 → 用户隐私图片永久残留云存储**
  - 为什么：deleteAccount 承诺级联清空所有用户数据，但 `collectFileIDs` 只收 wrongs 的 image/erased 和 papers 的 export，漏了 `books.coverImage`（上传到 `images/user/<openid>/cover-*`，见 cover-presets.js:48）。用户注销后自传封面图（可能是孩子照片）留在云存储无法被本人删除——合规与隐私实质问题，且与"已知合规不审"无关（这是数据残留 bug 不是协议文案）。
  - 改哪：`cloudfunctions/deleteAccount/index.js` 的 `collectFileIDs`，在 wrongs/papers 两段之外补一段扫 `books` 的 `coverImage` 字段并入 ids；二轮兜底 collectFileIDs 同理。
  - 工作量：约 15 行，半天（含验证封面 fileID 也进了 deleteFile 批次）。

- **P0-2 `eraseHandwriting` 上线即缺巨图守门 + 每日配额 → OOM/算力放大**（功能默认关，开关一开即风险）
  - 为什么：erase 走 `Jimp.read` 全图解码无 4000px peek 降级（aiAnalyzeWrong 已有此守门），且无 chargeDailyQuota，仅 2s/2 次限速。一张 8000×8000 PNG 反复调即可放大算力/内存。`ERASE_ENABLED=1` 一开就暴露。
  - 改哪：`cloudfunctions/eraseHandwriting/index.js` 复用 `aiAnalyzeWrong` 的 `peekImageDimensions` + `MAX_DECODE_PIXEL` 降级逻辑（可抽到 `_shared`），并接 `_shared/quota.js` 的 `chargeDailyQuota({key:'erase'})`。
  - 工作量：约 40 行 + 抽 peek 到 _shared，1 天。

### P1（风险——应尽快修）

- **P1-1 `pages/erase/erase.js` 错误文案吞掉所有失败 + 名称与上线 flag 矛盾**
  - 为什么：上传/下载/网络/配额等真实失败全被弹成"试卷擦除正在测试，下个版本上线"，用户无法判断问题、也无法重试；"试卷擦除"名称与 `extract:true`/`erase:false` 的上线状态自相矛盾，是误导性最强的体验 bug。
  - 改哪：`erase.js:135-156` 按 `r.code`（feature_disabled vs upload_failed vs download_failed...）走 `friendly(r)` 分支文案，而非一句话兜底。
  - 工作量：约 20 行，半天。

- **P1-2 配额逻辑 4~5 处复制粘贴，已抽出的 `_shared/quota.js` 仅一处使用**
  - 为什么：aiAnalyzeWrong.chargeQuota / composeAndSave 的 papers_quota 与 compose 日限 / 三处 refund 各手写一份原子化逻辑。改一次并发语义要同步改多处，极易漏改导致超卖或下溢（delPaper 注释里"越扣越下溢"那类 bug 正是这类重复的产物）。
  - 改哪：让 `aiAnalyzeWrong` 和 `composeAndSave` 收敛到 `_shared/quota.js`；aiAnalyzeWrong 那条"为测试 eval 抽函数"的理由用导出包装解决，不要绑架生产结构。
  - 工作量：2~3 天（含回归测试，是最大但最值的债）。

- **P1-3 `ALLOW_ANY_AI_DOMAIN=1` 后门无 NODE_ENV 硬限制 → 误配即数据出境**
  - 为什么：一个环境变量可整体废掉 BASE_URL 白名单把错题图发往任意域名。注释说"生产严禁开"但代码不强制，运维一旦误配无任何拦截。
  - 改哪：`aiAnalyzeWrong/index.js:45` 的 `isAllowedBaseUrl`，给 `ALLOW_ANY_AI_DOMAIN` 分支加 `&& process.env.NODE_ENV !== 'production'`（与 `_verifyConsent` 守卫同款）。
  - 工作量：1 行，1 小时。

- **P1-4 `home.onShow` 每次回前台全量重拉 6+ 云调用，含 500 条 reviewStats 端上计算**
  - 为什么：从拍照/相册返回首页即重跑 books(≤200)+wrongs count+papers+reviewStats(拉500)+messages count+users 查询，弱网体验差、放大请求量。reviewStats 与 listMine 已学会的 aggregate 思路背道而驰。
  - 改哪：home.js `onShow` 加距上次刷新节流（复用 `_scheduleRefresh` 思路）；`_loadReviewStats` 下沉为云端 count（`nextReviewAt < now`）而非拉 500 条。
  - 工作量：约 1 天。

### P2（卫生——有空就清）

- **P2-1 死代码：`updateWrong`/`updateWrongMany` 的 `normalizeSubject`、`generatePaper/_shared/paper-styles.js`（untracked 且无引用）**
  - 为什么：subject 已从 ALLOWED 移除，normalizeSubject 是被 eslint-disable 压着的死函数，误导维护者以为 subject 可改；paper-styles.js 既不在 common/lib 又无人 require，会让 check-sync 体系困惑。
  - 改哪：删两处 normalizeSubject；把 paper-styles.js 要么纳入 common/lib 同步体系、要么删除（当前无引用）。
  - 工作量：1 小时。

- **P2-2 前后端 constants 双写无 CI 校验**
  - 为什么：SUBJECTS/GRADES 前端一份后端一份，check-sync 只管云函数 `_shared` 互相一致，不管前后端一致。一端改漏会静默错配（前端能选、后端落"其他"）。
  - 改哪：加一个小脚本对比 `miniprogram/utils/constants.js` 与 `cloudfunctions/common/lib/constants.js` 的 SUBJECTS/GRADES/TERMS，挂进 `npm test` 前置（check-sync.sh 旁边）。
  - 工作量：约半天。

- **P2-3 `markRead` 缺 account-guard，破坏"写操作一律过注销闸门"一致性**
  - 为什么：唯一漏接 assertNotDeleting 的写函数，注销中仍可写 messages.read。低危但破坏全站口径，未来 audit 会再次发现。
  - 改哪：`markRead/index.js` 写分支前补 `assertNotDeleting`。
  - 工作量：5 行，半小时。

- **P2-4 `generatePaper.attachQuestionImages` 串行 downloadFile（N+1） + 重云函数冷启动**
  - 为什么：withImage 时逐张 `await cloud.downloadFile` 串行，叠加 pdfkit 冷启动 + RL 3s 易逼近超时。
  - 改哪：`attachQuestionImages` 改并发 chunk（参考 delWrong 的 Promise.all 模式，限 5 并发）。
  - 工作量：约 20 行，半天。

- **P2-5 测试钩子 `exports._xxx` 多处无 NODE_ENV 守卫**
  - 为什么：仅 `_verifyConsent` 加了生产守卫，其余 `_tryRepairTruncatedJson`/`_renderPDF`/`_cleanField` 等无条件导出，是注释自己记过教训的同类绕过面。
  - 改哪：统一给非纯函数型测试钩子加 `NODE_ENV!=='production'` 守卫，或集中到独立 test-exports 文件。
  - 工作量：约半天。

- **P2-6 `path-guard` 的 `ALLOWED_PARENT_DIRS` 含 `tmp` 等已废弃前缀**
  - 为什么：注释声称删了 tmp 通配，白名单却仍放行 `tmp/<openid>/`，攻击面与实际写入前缀不一致（非越权，自己 openid 段）。
  - 改哪：`_shared/path-guard.js`（即 common/lib）收窄 ALLOWED_PARENT_DIRS 到实际使用集，跑 sync。
  - 工作量：1 小时（注意改 common/lib 后必须 sync 21 份）。

### 已确认做得好（不计入清单，供接手者建立信心）
- 越权：所有写操作走 `where({_id, _openid})` 原子校验，不用 get-then-write 竞态；path-guard 段匹配防文件名拼 openid 伪造。
- 配额：事务 + 条件 update 双路径，refund 条件 dec 防负，delPaper 用 `_.gte(removed)` 防下溢。
- 注销：原子加锁 + TTL 重夺 + 二轮兜底 collectFileIDs + minor 墓碑跨注销恢复（防"注销→重进→选 adult 绕 minor 锁"）。
- prompt injection：NFKC + 零宽剥除 + system:/ignore 关键词清洗 + `<<<>>>` 包裹 + 输出过 msgSecCheck。
- 巨图 OOM：aiAnalyzeWrong 文件头 peek 尺寸、>4000px 降级整图，避免 jimp 解码崩进程导致配额黑洞。
- _shared 同步：check-sync.sh 把 21 份拷贝 md5 锁死，漂移即 CI 失败。
