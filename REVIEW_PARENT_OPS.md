# REVIEW_PARENT_OPS — 家长 + 运维/安全 双视角审查（汇题辑 huitiji-mp）

**必驳条件（一行）：未发现必驳项。会员体验版无付费误导文案、无蹭权益绕过；鉴权/归属/配额/AI 域名白名单/内容安全均到位；可提审。**

审查范围：miniprogram/ 前端 + cloudfunctions/ 25 个云函数。方法：read 源码逐路径推演 + grep 关键词定位 + 正则/并发 case 手工演算。复核了既有 REVIEW_SECURITY.md / FIX_REVIEW.md / REVIEW_FRONTEND.md / REVIEW_SUBPACKAGE.md 并独立验证，未照搬。

---

## 一、必驳（阻断上架）

**无。** 逐项排查后未发现资损、越权、数据出境、合规硬伤级别的阻断问题。下方「风险」项均为可上架后跟进的卫生/合规优化，非闸门。

---

## 二、风险（建议上架前或紧接修，非阻断）

### R1 · eraseHandwriting 配额「白扣」——擦除失败不退额 〔轻微资损·体验〕
- **文件:行号**：`cloudfunctions/eraseHandwriting/index.js:92`（`chargeDailyQuota` 扣额）→ `:96-100`（provider 抛错直接 `return`，无 refund）、`:101`（`!outBuf` 也直接 return 不退）。
- **触发场景**：扣额成功后，`eraseByJimp/eraseByBaidu/eraseByOpenAI` 抛异常（jimp 未装、百度 token 失败、OpenAI 报错）或返回空 buffer → 函数返回 `internal/pending`，但当天那 1 次额度已扣且**永不退回**。
- **对比证据**：同仓 `aiAnalyzeWrong` 对**每一条**失败路径都调 `refundQuota`（`index.js:508/530/535/660/691/703/708/718/725/731/745/749/799/814`，且注释明确「图片下载/内容安全拦/AI 出错」都退）。erase 路径独缺这套补偿。`eraseHandwriting/_shared/quota.js` 只有 `chargeDailyQuota`，无退额函数。
- **影响评级**：轻微。erase 是**免费功能**（无真金白银），上限 30/日，server 端故障才会白扣，且当前 `ERASE_ENABLED!=='1'` 默认整功能关闭（`index.js:21`）。无越权、无跨用户、无真实资损。属体验瑕疵 + 与 AI 路径不一致的卫生问题。
- **建议**：provider 抛错 / 空返回的两个 return 前补一个 `refundDailyQuota`（对 `ai_quota` doc `openid_erase_YYYY-MM-DD` 做 `count: _.inc(-1)`，并 guard 不减成负）。

### R2 · eraseByOpenAI 走 OPENAI_BASE_URL，绕过 AI 域名白名单——潜在作业图出境 〔数据出境·条件触发〕
- **文件:行号**：`cloudfunctions/eraseHandwriting/index.js:182`（`const base = process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1'`）→ `:195` 把**学生作业原图**整张 POST 到 `${base}/images/edits`。
- **触发场景**：运维设 `ERASE_PROVIDER=openai` 时，擦除会把孩子的错题/试卷照片上传到 OPENAI_BASE_URL；该路径**没有** `aiAnalyzeWrong` 那套 `isAllowedBaseUrl` 白名单 + `NODE_ENV==='production'` 双闸（对比 `aiAnalyzeWrong/index.js:37-47` 的 `BASE_URL_WHITELIST`）。默认值是境外 `api.openai.com`。
- **影响评级**：中（条件触发）。默认 `ERASE_PROVIDER='jimp'`（纯本地算法，零出境）且 `ERASE_ENABLED` 默认关，所以**默认安全**；但一旦运维为了效果切到 openai 档，孩子照片即出境且无任何域名守卫拦截，与产品「数据存腾讯云境内服务器」声明（agreement.js:38「存储于腾讯云境内服务器」）相冲突。
- **建议**：给 eraseByOpenAI 的 base 也套 `isAllowedBaseUrl`（或显式 require `ALLOW_ANY_AI_DOMAIN` 非生产闸）；或在 README/SCHEMA 标红「openai 档会出境，生产禁用」。

### R3 · syncStreak 注销窗口期 upsert 残留 users doc——注销未必清干净 〔隐私/合规残留〕
- **文件:行号**：`cloudfunctions/syncStreak/index.js`：无 `assertNotDeleting` 闸（已和 `addWrong:57` 等对比，syncStreak 是唯一**正常使用中会写 users**却没接 guard 的函数）；`:88-93` 的 `if (cur) update else add` upsert 兜底。
- **触发场景**：syncStreak 前端 2s 防抖高频上行。若 deleteAccount 已执行到 step 3（`deleteAccount/index.js:208` 删 users doc），紧接着一条 syncStreak 落地、查 `cur` 为 null → 走 `else` 分支 **add 一条新的 `{_openid, vip:false, streak:{...}}`**。deleteAccount 的 P0-5 二轮兜底（`:240-262`）只重收 fileID + 重删 wrongs/papers，**不重删 users doc**，故这条迟到 add 的 users doc 残留。
- **影响评级**：低。残留内容仅 streak（打卡数/连续天数/lastActiveDate/badges/subjects）——**不含图片、不含姓名/头像/年级等 PII**（那些字段不在 syncStreak 白名单）。无越权、无资损。但对「注销=云端清干净」的家长预期是个**数据删除不完整**的合规瑕疵；且该残留 doc 会让下次同 openid 重进时被 quickstart 当成老用户（`quickstart:34` 读到 doc 就不重建，顺带下发旧 streak）。
- **代码自述**：syncStreak 头注释承认「注销过程中即便偶发上行也只是写入一个马上要被删的 doc，无副作用」——但实际 deleteAccount 二轮**没有覆盖 users doc 的二次删除**，所以「马上要被删」这个前提在「syncStreak 晚于 step3」的时序下不成立。
- **建议**：① syncStreak 接 `assertNotDeleting`（拒掉删除窗口内的上行）；或 ② deleteAccount 二轮兜底里把 `users` doc 也再删一次（已有 wrongs/papers 重删，补一行 users 重删即可闭合）。

### R4 · 未成年监护人同意闸门在产品内事实失效——与儿童隐私政策声明不一致 〔合规·产品决策方向〕
- **文件:行号**：`miniprogram/components/privacy-modal/index.js:37`、`miniprogram/pages/home/home.js:52,61` 三处**硬编码 `ageGroup:'adult'`**；`cloudfunctions/setProfile/index.js:7` 注释「前端已无 AI 授权开关 / 年龄选择」。全仓**无任何 UI 路径能把用户置成 `minor`**（grep 确认）。
- **后果链**：因此 deleteAccount 的 minor 墓碑（`:175-225`）、quickstart 的 minor 恢复（`:14-31`）、profile.js 的 `isMinor` 禁分享（`profile.js:36,140`）这套未成年保护机制**永不触发**（无人会是 minor）——属**死防御代码**，逻辑本身正确（墓碑确实能挡「注销→重进→选 adult→开 AI」绕过），只是没有入口去激活。
- **不一致点**：agreement.js 同时声明「面向中小学生使用」「保护儿童（未满 14 周岁）个人信息」「未满 14/18 周岁应取得监护人同意」（`agreement.js:43-44,76` 及 child 政策），但产品把所有人默认成成年人、删掉了年龄/监护人确认交互，**没有任何实际的监护人同意闸门**。
- **影响评级**：合规风险（非技术 bug）。这是用户拍板的产品方向（AI 零打扰、去未成年交互），不是代码错误；但**面向中小学生的应用 + 声明保护儿童信息 + 实际零监护人闸门**，提审时审核员可能质疑「未成年人保护措施缺失」。VIP mock 是有意决策不必驳，此项同理列风险供产品/法务确认，而非阻断。
- **建议**：要么补一个轻量监护人确认勾选（哪怕只在 onboarding 一次），要么和合规确认「定位为家长侧工具、由家长账号操作」并据此调整 agreement 措辞，消除「声明保护儿童却无闸门」的落差。

### R5 · 隐私同意闸门仅前端 storage 判定，云函数侧不校验 consent 〔轻微·合规纵深〕
- **文件:行号**：`miniprogram/app.js:71-73,80-86`（`_readPrivacyAgreed` 读 `wx.getStorageSync('privacyAgreed')` 决定是否 `_initSession`→调 quickstart）；`cloudfunctions/aiAnalyzeWrong/index.js:469-472` `verifyConsent` 已被改成**恒返回 null（no-op）**。
- **触发场景**：清缓存 / 直连云函数可绕过前端同意 gate 调用云函数；服务端无 consent 二次闸。
- **影响评级**：轻微。前端 gate 拦住了正常 UI 流（未同意不会触发拉档/AI），这是行业常见做法；无 UGC、无对外发布，绕过后也只是用自己 openid 调自己的数据。属合规纵深的「锦上添花」，非阻断。当前 `verifyConsent` no-op 是配合「AI 零打扰」决策，与 R4 同源。

---

## 三、卫生（可选优化，纯一致性/可读性，不影响上架）

- **H1 · addWrong 错题数上限 count() 存在 TOCTOU**：`addWrong/index.js:64-67` 自注释承认并发可多建 3-5 条、不致命。可接受。
- **H2 · secCheck 文本仅截前 500 字 / AI 输出走 fail-open**：`secCheck/index.js:34`、`aiAnalyzeWrong/index.js:795,827,968,1180` 教育类无 UGC 默认 fail-open，真检出违规（87014）任何模式都拒（`:514-520` 图片、`:756-766` 文本）。策略对教育场景合理；接外部 UGC 或审核期可设 `STRICT_SEC=1` 转 fail-closed，已留开关。卫生提示而非问题。
- **H3 · cropImageBuffer jimp 缺失降级整图「不退款不拒答」**：`aiAnalyzeWrong/index.js:604` 是有意 fail-open（保证老版本云函数冷启不批量失败退款），合理。

---

## 四、逐条正确性结论（对照任务 7 条排查路线）

1. **会员体验版**：✔ 正确无误。`vipOrder/index.js` confirm 路径生产默认拒（`:81` `ALLOW_MOCK_CONFIRM!=='1'` → `mock_disabled`）、有 `INTENTIONAL MOCK` 标记（`:77`）、跨用户订单拒（`:88` `_openid!==openid`→`permission_denied`）、幂等防重发（`:90-99` alreadyPaid）、rate-limit（`:24-27`）、`assertNotDeleting` 闸（`:22`）、两阶段写补事务防权益黑洞（`:120-140`）。前端 `vip.wxml` 已去全部价格/原价/月均，改「体验版·免费开通」「支付方式（暂未开放）·disabled」「立即开通（体验版）」（`vip.wxml:10,33-44,62-68`）。**无付费误导、无蹭月绕过**。`vipSource:'mock_trial'` 与真 `paid` 配额分档（`_shared/quota-tier.js:15`），蹭到的也只是体验档配额。**普通用户能用全部功能**：唯一 VIP 闸 `verifyReviewVip` 默认放行（`aiAnalyzeWrong/index.js:976` `REVIEW_PLAN_REQUIRE_VIP!=='1'`→null），全功能免费，符合体验版定位。
2. **隐私 + 未成年合规**：⚠ 见 R4/R5。隐私 gate 真实存在（app.js 未同意不拉档）；agreement/child 政策齐全且声明境内存储；**「开发演示/开发版」残留文案已彻底清零（grep 全仓无命中）**。但监护人同意闸门事实失效、与儿童政策声明有落差（R4），consent 仅前端判定（R5）。
3. **注销清数据**：✔ 主体正确，⚠ 一处残留（R3）。`deleteAccount/collectFileIDs` 覆盖全面：wrongs 的 imageFileID/erasedFileID、papers 的 exportFileID、books 私有段封面（`:73-95` 只收 `/images/user/<openid>/` 段，**预设共享封面被正确排除**，避免误删他人在用预设）、users.avatar（`isOwnedCloudFile` 段校验）、reports.images。各集合 doc（wrongs/books/papers/messages/vipOrders/ai_quota/papers_quota/rate_limit/error_log/reports）均 `_openid` 清空。幂等锁 + TTL 重夺锁（`:148-205`）+ 二轮兜底捡漏（`:240-262`）。minor 墓碑逻辑正确（注销后写、quickstart/setProfile 恢复）。**唯一缺口**：syncStreak 迟到 upsert 可残留 streak-only users doc（R3）。
4. **鉴权 + 归属 + 越权**：✔ 全部正确。**15 个云函数无一处用 `event.openid`，全走 `getWXContext().OPENID`**（grep `event.openid` 全仓 0 命中）。写库函数（addWrong/updateWrong/updateWrongMany/moveWrong/delWrong/bookOps/composeAndSave/generatePaper/setProfile/markRead/delPaper）均有 `assertNotDeleting` 闸；read-only（searchWrongs/listMine）与一次性 migrate 无需。跨用户读改全部 `where({_id, _openid})` 作用域，updated=0→`permission_denied`（updateWrong:114-115、moveWrong:44-46/56/64、delWrong:79-91 含 count 防漂移、composeAndSave:202-214、generatePaper:398/407）。export PDF 缓存 key 含归属：paper 先 `_openid` 校验（`generatePaper:398`），图片用 `pickOwnedImageFileID(w,openid)`（`:110-114`）只取本人 fileID，cloudPath `papers/<openid>/`（`:464`），cache 命中走 `exportHash` 且 paper 已归属校验——**无跨用户缓存泄漏**。
5. **配额/限流/原子性**：✔ 主体正确，⚠ 一处不一致（R1）。aiAnalyzeWrong 配额走事务原子化（`chargeQuota` 事务版，`:279-301` 失败不降级 inc+rollback 防超卖）+ 全路径 refund。erase 配额扣减原子但**失败缺退额**（R1）。rate-limit 覆盖全部敏感云函数（vipOrder/eraseHandwriting/aiAnalyzeWrong/secCheck/generatePaper/composeAndSave 各有 `RL.allow`）。book 计数 `_.inc(1)` 原子 + `where({_id,_openid})` 守门 + syncCount 重算兜底（addWrong:140-153）。compose/papers 配额 `where({count:_.lt(limit)})` 条件 update 原子（composeAndSave:149-176）。
6. **AI 安全**：✔ 正确（erase 的 openai 档除外 R2）。`aiAnalyzeWrong` BASE_URL 白名单（`:37-47`，4 个国内域名正则）+ `ALLOW_ANY_AI_DOMAIN` 生产双闸（`:46` `NODE_ENV!=='production'` 才放行）——**正则经手工演算抗后缀攻击**：`xiaomi.com.evil.com/`、`evil-xiaomi.com/` 均不匹配（需以 `xiaomi.com[:port]/` 结尾）。加载期 fail-fast（`:49-52`）+ 每入口 `isAllowedBaseUrl` 复查（`:455,999,1189`）。prompt injection：`sanitizeHint`（`:90-104`）做 NFKC + 零宽/控制字符剥除 + 角色标记（system/assistant:）剥除 + ignore/忽略 以上/前面 模式剥除，仅处理用户 hint/grade；OCR 文本走 vision 不回注 system prompt，无套提示词路径。secCheck：图片真违规 fail-closed、SDK 异常默认 fail-open（教育无 UGC）可 `STRICT_SEC=1` 转严，AI 输出文本过 msgSecCheck。
7. **刚改动的多题逻辑**：✔ 纯文本处理无副作用，未引入注入/越权面。`generatePaper/formatMultiAnswer`（`:63-90`）仅正则识别连续递增子题号后插 `\n`，输出进 PDFKit `.text()`，**无 eval / 无模板注入 / 无 DB sink**；保守只在 ≥2 连续题号才拆（防 3.14 误判）。detail `_buildAiBlocks` / format-math splitQuestions 同属前端纯文本排版。确认无新增风险面。

---

## 五、明确未发现的问题（已查证为「干净」）

- **未发现** `event.openid` / `event.OPENID` 取 openid 的越权写法（全仓 0 命中，全部 `getWXContext`）。
- **未发现**「开发演示版本 / 开发版 / 演示版」上架残留文案（grep 全仓 0 命中；现存「未上线/内测/敬请期待」均为 scanCorrect/aiChat 等真未上线功能的 feature-flag 灰态文案，合理）。
- **未发现** VIP 体验版的付费误导文案（无价格/原价/限时立减，支付方式 disabled）。
- **未发现** VIP 蹭真权益绕过（confirm 生产默认拒 + 跨用户拒 + 幂等 + mock_trial 配额降档）。
- **未发现** 普通用户被不可购买的 VIP 闸门锁死功能（全功能免费，VIP 闸默认放行）。
- **未发现** 跨用户读/改他人 wrongs/books/papers 的越权（全部 `_openid` 作用域 + 防御纵深 count 守门）。
- **未发现** export PDF 缓存跨用户串号（缓存 key 归属隔离 + per-openid cloudPath）。
- **未发现** AI 域名白名单可被后缀/同形字绕过（正则手工演算通过；生产 ALLOW_ANY_AI_DOMAIN 失效）。
- **未发现** prompt injection 可套出系统提示或越权（hint 净化 + OCR 不回注 + JSON 强约束）。
- **未发现** deleteAccount 误删共享预设封面（私有段 `/images/user/<openid>/` 精确匹配，预设/色值/本地路径均不收）。
- **未发现** minor 墓碑逻辑错误（注销后写、冷启恢复、改 adult 兜底拒，逻辑自洽——尽管当前无入口激活，见 R4）。
- **未发现** addWrong/composeAndSave 并发建重复 doc 的致命问题（count TOCTOU 自述非致命；配额/计数用条件 update 原子）。
- **未发现** generatePaper 多题格式化引入的注入/副作用（纯字符串处理）。

---
**结论**：可提审上架。无必驳。建议优先闭合 R3（注销 streak 残留，一行二删即可）与 R2 文档标红（openai 擦除档出境提示）；R1 退额一致性、R4 监护人合规、R5 consent 纵深为上架后跟进项。VIP mock 体验版为用户拍板的产品决策，已确认无付费误导、无权益绕过，不计入问题。
