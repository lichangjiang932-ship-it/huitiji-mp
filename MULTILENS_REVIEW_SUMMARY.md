# MULTILENS_REVIEW_SUMMARY — 三视角（教师/学生/家长+运维）审查与修复汇总

> 日期：2026-06（在已提交 67 项 audit + 未提交“多题分块渲染”特性基础上，做老师/学生/家长三视角使用流程级复审）

## 方法
- 三路并行子代理，各按一个真实人设跑使用流程：教师（组卷/打印/讲题/擦卷/筛选/批量）、学生（拍题/看讲解/自测/打卡/弱网异形屏）、家长+运维（会员/隐私/注销/鉴权/配额/AI 安全）。
- 子代理只读 + 写报告，主审复核每条 finding（关键逻辑 node 实跑复现），再决定修/记。
- 报告：`REVIEW_TEACHER.md` / `REVIEW_STUDENT.md` / `REVIEW_PARENT_OPS.md`（另：前序 `REVIEW_FRONTEND/SECURITY/SUBPACKAGE.md`、`FIX_REVIEW.md`）。

## 总判定
本轮发现并修复 **1 个必驳级 bug + 2 个风险**；其余风险为窄触发/产品决策，记录待后续版本。修复后全量回归 **110 测试文件全绿**（lint + check-sync + check-cf-deps + node tests）。

---

## 已修（本次提交）

### [必驳] 多题分块把“单题分步讲解”误判成多题（教师 R1 / 学生同源）
- **症状**：一道**单题**若 AI 把讲解写成「1. 设x 2. 列方程 3. 解得」分步编号（数学/物理极常见），详情页会弹**假的**「本图共 N 道题，已逐题讲解」，答案落进无题号孤块、与「第1题/第2题…」的思路脱节，步骤可能双显。
- **根因**：`detail.js _buildAiBlocks` 判多题用 `ansSegs.length>1 || expSegs.length>1`——`|| explain` 让单题的分步 explain 触发多题。
- **修复**：改为**只看 answer 是否拆出 ≥2 道**（`const multi = ansSegs.length > 1`）。真·多题错题图 answer 必带「第N题」或「1.2.3.」分项，故以 answer 为准最稳；单题的分步讲解交给下方独立「步骤」区渲染。
- **连带修 R4**：`splitQuestions` / `formatMultiAnswer` 的裸数字前缀类补 `：:，,）)`，让「解：1. 甲 2. 乙」「（答案）1…2…」这类带引言的多题答案能正确拆分（前言并入首段、不丢字）。
- **验证**：9/9 自检 + 新增 `tests/detail-buildaiblocks-multi.test.js`（R1/R3/R4 + 真多题配对 + 小数防误判 + 空）+ 扩 `tests/format-math-split.test.js`。小数（3.14 / 1.5）全程不拆已复核。PDF 链路（`formatMultiAnswer`）本就只插换行不丢字、不串题，仍然正确。

### [风险] detail/全站顶栏在灵动岛/高挖孔机型留白不足（学生必驳-1，复核后降级）
- **根因**：共享 `app.wxss page .topbar` 顶距固定 `88rpx`（≈45px），灵动岛/华为高挖孔状态栏 ~54–59px 时不够，返回/标题贴顶。
- **修复**：`88rpx` → `max(88rpx, calc(env(safe-area-inset-top) + 24rpx))`，一处改全站 `.topbar` 页同时受益（含 detail / search）；`.hero > .back` 顶距同步。`tests/back-button-style.test.js` 断言同步更新。

### [风险] 注销窗口期 syncStreak 残留 users doc（家长+运维 R3）
- **根因**：syncStreak 未接 `assertNotDeleting`，其 2s 防抖上行若晚于 deleteAccount 第3步删 users，会 upsert 出一条只含 streak 的残留 users doc；二轮兜底只重删 wrongs/papers、漏 users → 注销不彻底，且下次同 openid 重进被 quickstart 当老用户。
- **修复**：deleteAccount 二轮兜底**无条件再删一次 users**（此刻账号正注销，任何 users doc 都是迟到残留；墓碑在独立集合 consent_tombstones 不受影响）。新增 `deleteaccount-residual-cleanup.test.js` 的“同 openid 两条 users doc 全清 + 不误删他人”用例。

---

## 记录待后续（窄触发 / 产品决策，本轮不改）

| 来源 | 项 | 不改原因 |
|---|---|---|
| 学生 风险-1 | streak 跨设备脏高值虚抬连续天数（场景 E） | 需三条件叠加，单设备不触发；仅虚荣不计费 |
| 学生 风险-2 | 删题后弱网“幽灵题”（wrongList 不清 + list-cache 零失效） | 弱网触发、联网即自愈、无资损 |
| 学生 风险-3 | addWrong 无幂等，弱网“已存误判失败再点”重复入库 | 窄窗口、低频 |
| 家长 R1 | eraseHandwriting 失败白扣额度 | 免费功能、默认 ERASE_ENABLED 关 |
| 家长 R2 | eraseByOpenAI 走 OPENAI_BASE_URL 绕白名单出境 | 默认 jimp 本地、ERASE_PROVIDER=openai 才触发 → 建议 README 标红/生产禁用 |
| 家长 R4 | 未成年监护人闸门事实失效 | 用户拍板的产品方向，非代码 bug，提审前与合规确认 |
| 教师 12 条 | 无教师端/班级码、擦除只擦红蓝墨水不擦黑笔、掌握判定太松、录入不 OCR、AI 无变式题、错题不能单题分享…… | **均为产品功能缺口，非 bug**，不挡本次提交，作为 roadmap |

> 教师视角“打印件正确性”单独核验**通过**（PDF 每题用全卷 idx 编号、formatMultiAnswer 只换行不丢字不拆坏小数不串题），无“打印发错卷”级缺陷。
