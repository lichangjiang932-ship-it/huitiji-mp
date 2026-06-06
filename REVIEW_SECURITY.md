# 安全审查 — huitiji-mp（review/remote-head, HEAD=5b9761b, diff main..HEAD）

审查范围：cloudfunctions/ 逻辑 + miniprogram 调用云函数入参。聚焦 streak 云备份、AI 复习计划/一图多题、export PDF 缓存、_openid 越权/归属校验。已排除 VIP 支付与隐私协议合规（用户明确要求）。

---

## 必驳条件

**本轮未发现必驳项。** 以下任一成立则应升级为必驳（当前均不成立）：
1. 云函数从 `event` 取 openid 而非 `cloud.getWXContext().OPENID`，导致可冒充他人 —— 未发现，全部从 WXContext 取。
2. export PDF 缓存 key 不含用户归属、可跨用户串读他人题目/PDF —— 未发现，缓存挂在 paper doc 上且已校验 `paper._openid === openid`。
3. AI 域名白名单在生产可被 `ALLOW_ANY_AI_DOMAIN` 绕过导致数据出境 —— 未发现，已加 `NODE_ENV!=='production'` 双闸。
4. 写库无归属校验 / 缺 assertNotDeleting 且造成实际越权或资损 —— 未发现实质越权（syncStreak 缺闸已说明无副作用，见风险 R1）。

---

## Findings

### [风险] R1 — syncStreak 客户端可伪造 badges/streak「刷成就」
- 文件：`cloudfunctions/syncStreak/index.js:22-42, 56-58`
- 问题：incoming.badges/subjects 只做**长度+条数清洗**（`sanitizeArray` 仅校验 string、长度 ≤40/≤20、去重、截断 100/50），**未对照已知 BADGES 白名单**；数值字段 `currentStreak/longestStreak/totalPractice` 只 clamp 到 [0, 1e6]。客户端可直接 `callFunction('syncStreak', { patch: { badges:['allRounder','streak30',...], currentStreak: 999, totalPractice: 999999 } })` 伪造任意成就与连续天数。服务端取大并集 + 永不删除 → 伪造值永久落库、跨设备同步。
- 影响评级：**仅虚荣/展示层**。已确认 badges/streak **不**解锁 VIP、不放配额、不触发任何服务端奖励（grep cloudfunctions 全量 index.js 无 badges/streak→vip/quota/reward 关联）。属"刷成就"但无资损、无越权、无他人数据影响。
- 建议（择一，非阻断）：
  1. badges 入库前过白名单：`const KNOWN=new Set(['firstWrong','streak7','streak30','kill50','kill100','master','composer','allRounder']); cleanIncoming.badges = sanitizeArray(...).filter(x=>KNOWN.has(x))`。
  2. 数值上限收紧到业务真实量级（如 totalPractice ≤ 1e5、streak ≤ 3650），降低离谱脏值。
  3. 若未来 badges 要挂任何权益，必须改为服务端按 wrongs/papers 真实数据重算，不可信客户端。

### [风险] R2 — syncStreak「无 users doc」回退分支可在并发下建重复 doc
- 文件：`cloudfunctions/syncStreak/index.js:84-92`
- 问题：`where({_openid}).limit(1).get()` 查不到 doc 时走 `users.add(...)`。两次并发首调（新用户冷启 + 防抖上行同时到）都读到空 → 各 add 一条，产生**重复 users doc**。后续 quickstart/setProfile 也用 `limit(1)`，会随机命中其一，streak/vip 可能落在"另一条"上表现为偶发丢失。
- 影响评级：低概率（需 users doc 尚未由 quickstart 建好 + 并发上行）、无越权、无资损，仅数据卫生。注：正常路径 quickstart 在 onLaunch 已建 doc，此分支是兜底。
- 建议：该兜底分支用 upsert 语义或先 `where(...).update()`、命中 0 行再 add 并捕获唯一冲突；或干脆移除 add 分支，无 doc 直接返回 `{ok:false,'no_user_doc'}`（streak 等下次 quickstart 建好 doc 再同步）。

### [卫生] H1 — syncStreak 刻意不接 account-guard
- 文件：`cloudfunctions/syncStreak/index.js:6-8 注释 + 全文无 assertNotDeleting`
- 说明：与其他写库云函数（addWrong/generatePaper/aiAnalyzeWrong 均有 `assertNotDeleting`）不一致。代码注释已说明理由：注销路径单独删 users doc，注销中偶发上行只是写入一个即将被删的 doc，无副作用。**结论：可接受**，但建议在注销「加锁→删除」之间若 syncStreak 重建/更新该 doc，最坏导致一条残留 streak 字段写回正被删的 doc；deleteAccount 的 collectFileIDs 二轮清理 + doc remove 会覆盖，无残留泄漏。维持现状即可，记一笔以便未来若 streak 拆独立集合时补闸。

---

## 未发现的问题（明确结论）

- **未发现 _openid 信任客户端传入**：syncStreak / aiAnalyzeWrong（单题 + reviewPlan）/ generatePaper / quickstart 全部 `cloud.getWXContext().OPENID`，未见从 `event.openid` 取值的越权面。
- **未发现 export PDF 缓存跨用户串缓存**：缓存（`exportFileID`/`exportHash`）存于 papers doc，`computeExportHash` 含 wrongIds+settings+每题 updatedAt；命中前已校验 `paper._openid !== openid → permission_denied`，wrongs 查询带 `_openid: openid`。缓存天然按用户隔离，无串读。
- **未发现 PDF 临时文件清理缺失**：generatePaper 旧 `exportFileID` 在重建前 `cloud.deleteFile` 清理；并发下载用固定 CONCURRENCY=5 worker 池，无临时落盘文件泄漏（buffer in-memory）。
- **未发现 AI 域名白名单生产后门**：`isAllowedBaseUrl` 的 `ALLOW_ANY_AI_DOMAIN` 绕过被 `process.env.NODE_ENV !== 'production'` 守住；白名单仅 xiaomi/mi/xiaomimimo/miopenai 四个国内域；加载期 fail-fast，调用前两处（单题 + reviewPlan）均再次 `isAllowedBaseUrl` 返回 `ai_domain_blocked`。生产守得住。
- **未发现 reviewPlan 配额绕过**：handleReviewPlan 顺序为 assertNotDeleting → 限频 3s → consent 闸 → vip 闸（env `REVIEW_PLAN_REQUIRE_VIP` 控制，默认关；开启时 `vip && vipExpireAt>now` 双条件，已修旧「永久 VIP」漏洞）→ buildReviewDigest（服务端按 openid 聚合，不信客户端统计）→ chargeDailyQuota（独立 review 桶）。配额扣减在 AI 调用前、失败 refund，无绕过。
- **未发现一图多题 prompt 注入新增面**：改动仅扩 system prompt 文案（多题逐题作答）与输出 JSON 结构（goal/stages/risks）。用户侧输入仍是 `hint/userGrade` 经 `sanitizeHint` + 截断，图片经 image 安全检查；新增 `sanitizeStages` 对 AI 输出做 label≤60/items≤6×260 清洗 + `reviewOutputSecCheck` 文本安全过审。未见把未净化客户端文本拼进 prompt 的新注入点。
- **未发现写库无归属校验（本轮改动范围内）**：generatePaper wrongs 查询带 `_openid: openid`；attachQuestionImages 经 `pickOwnedImageFileID(w, openid)` 仅下本人 fileID；syncStreak 按 WXContext openid 写本人 doc。

---

DONE
