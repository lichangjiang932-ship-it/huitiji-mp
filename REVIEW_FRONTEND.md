# 前端 Feature 审查 — review/remote-head (HEAD=5b9761b)

审查范围：仅 `miniprogram/`（云函数安全由他人审）。基线：`git log main..HEAD` 8 commit。
方法：读 review-plan / method / streak / knowledge-picker / detail 的 js/wxml/wxss；`npm test`（**106 文件全绿**）；grep setData 查大对象写入。

---

## 必驳条件（一行）

**无必驳项。** 8 个 commit 的前端改动逻辑自洽、测试覆盖充分、空态/降级齐全；下列均为「风险/卫生」级，可合入后再迭代。

---

## 风险

### [风险] streak `Math.max` 合并会复活已断的连续打卡 — `utils/streak.js:172-191`
`mergeFromCloud` 对 `currentStreak` 取 `Math.max(local, remote)`，`lastActiveDate` 取字典序较大者。
- 场景：用户连续 30 天（云端=30），然后断签数日，本地按 `dailyCheckin` 逻辑本应在下次打卡 reset 到 1。但 onLaunch 先 `mergeFromCloud` 把 `currentStreak` 拉回 30、`lastActiveDate` 拉回云端较新日期 → 若该日期恰为「昨天」，`dailyCheckin` 走 `+1` 分支变 31，**断掉的 streak 被复活**。
- 根因：`currentStreak` 是「依赖 `lastActiveDate` 连续性」的派生量，不该和 `longestStreak`（真·单调）一样无脑取 max。
- 注释里写明这是「永不回退」的有意设计，且偏向用户、不涉及计费，故列风险不列必驳。
- 建议：合并后用 `lastActiveDate` 校正一次 `currentStreak`——若 `merged.lastActiveDate` 既非 today 也非 yesterday，则把 `currentStreak` 归 0（或 1），让 `dailyCheckin` 重新起算；`longestStreak` 仍保留 max。或至少在注释中显式承认「跨设备断签会被宽容地续上」这一已知行为，避免后续误判为 bug。

### [风险] AI 多题「步骤」双重编号 — `pages/detail/detail.wxml:94-96` × prompt `aiAnalyzeWrong`
新 prompt 要求 `steps` 数组「多题时每条前标明第几题，如『第1题：…』」，但 `detail.wxml` 仍按 `{{index+1}}. {{item}}` 给每条 step 自动连续编号。
- 结果：多题时渲染成 `1. 第1题：… / 2. 第1题：… / 3. 第2题：…`——前缀「第N题」与前端连续序号「1.2.3.」并存，且前端序号是跨题连续的，视觉上易误读为「第1题有3步、其中第3步属于第2题」。
- 注意 prompt 同时又写「前端已自动编号,不要自己写第几步」，两条指令对 AI 自相矛盾（既要标第几题、又说别写第几步），AI 输出不稳定。
- 建议：`steps` 改为按题分组渲染（如服务端返回 `steps` 为 `[{q, items[]}]`），或前端检测到 step 文本以「第N题」开头时不再叠加 `index+1.` 前缀；`answer`/`explain` 走 `white-space:pre-wrap` 已正确（`detail.wxss:60`），只有 `steps` 这条编号链路没对齐新排版。

### [风险] 知识点选择器：键盘弹起时底部「确定」按钮 / 列表被遮挡 — `components/knowledge-picker/index.wxml:18`
改为 `adjust-position={{false}}` 后页面不再上移（修了透明 bug，方向正确）。但 sheet 锚定 `flex-end` 底部、`max-height:70vh`，键盘弹起会盖住 sheet 底部的 `.foot`（已选计数 + 确定按钮）和 `scroll-view` 下半部分。
- 输入框在 sheet 上方仍可见（达成原修复目标），但用户输入完想点「确定」必须先收起键盘，多一步。
- 建议：可接受（收键盘是自然操作），如要更顺，把 `.foot` 用 `position` 跟随或在 `bindconfirm`（已设 `confirm-type="search"`）后自动 blur；最低限度记入已知体验取舍即可。

---

## 卫生

### [卫生] review-plan 缓存命中 `done` 但 `_buildInsight` 异步未完时，hero 副标短暂缺失 — `review-plan.js:46-49,103-108`
`onLoad` 只 `_buildInsight()`（async）。进页面到 `C.ready()`+`getAll` 返回前，`insight` 为 null，`hero-sub`（基于 `insight.total`）和整块 `insight` 卡不渲染；这期间若 storage 里已有 plan 缓存，理论可先同步读缓存渲染、再异步补 insight。当前实现把 cache 读取塞在 `_buildInsight` 末尾一起 setData，导致「有缓存也要等网络/DB 拉完才显示方案」。
- 影响：弱网下进页面会先白屏/idle 一下才跳出已生成方案，体感像没缓存。
- 建议：onLoad 先同步 `_readCache` setData 出方案骨架，再异步 `_buildInsight` 补 insight；两次 setData 字段不重叠，无闪烁。

### [卫生] review-plan 整对象 `setData({ plan })` — `review-plan.js:111,189-194`
`plan` 是含 stages/priorities/risks/tips 多数组的整对象，每次生成/读缓存整体 setData。单次、非高频、对象不大（AI 文本 < 3.5KB），可接受；**未发现**大列表 windowing 或 onPageScroll 里的高频整对象写入。`_buildInsight` 也是一次性 setData，无浪费。

### [卫生] streak 上行防抖 timer 用模块级单例 — `utils/streak.js:131-139`
`_cloudSyncTimer` / `_unlockFlushScheduled` 是模块级状态，小程序单实例 OK；测试已覆盖「2s 内多次 saveStreak 合并 1 次上行」「mergeFromCloud 不触发回环」（`tests/streak-cloud-backup.test.js` ①②③⑤⑥ 全绿）。`_suspendCloudSync` 同步置真/置假窗口正确包住 `_silentSave`。**未发现**离线/首次/冲突时天数错乱回退（除上面 Math.max 复活那条）。

### [卫生] 知识点选择器同层渲染层级/关闭时机 — 已正确
`mask` z-index:200，`always-embed` 使原生 input 进同层渲染（解决透明）。`scroll-view scroll-y` 滚动正常，`catchtap=""` 阻止 sheet 内点击穿透到 mask 关闭。撤回了之前失败的 sheet-lift（test `picker-aitext-paper` 断言残留已清干净）。**未发现**滚动/关闭时机 bug。

### [卫生] AI 多题长文本溢出 / 富文本转义 — 基本安全
`answer`/`explain` 走 `<view>` + `white-space:pre-wrap`（`detail.wxss:60,75`），换行符 `\n` 保留、长文本自动折行不溢出。非 `rich-text`，无 HTML 注入面；公式走纯文本（prompt 严禁 LaTeX）。**未发现**溢出或转义问题（仅 steps 编号见上方风险条）。

### [卫生] free-phase 解锁边界清晰 — 已覆盖
`REQUIRE_VIP=false` 前端开关 + 云端 `REVIEW_PLAN_REQUIRE_VIP` env 同源，闸门代码保留可恢复（`tests/review-plan-free.test.js` 断言齐全）。免费用户：能看到完整 insight + 生成 + 全部 plan 字段；儿童 AI 授权闸门（`privacyAgreed.ageGroup==='minor' && !aiConsent`）独立于 VIP 闸门，先校验，正确。`state` 机：idle/loading/done/error/empty 五态齐全，empty 提前 return 不被 cache 覆盖。**未发现** setData 时序 bug。

### [卫生] 测试覆盖缺口（建议补，非阻断）
现有 `review-plan-page` / `review-plan-free` 覆盖：四件套存在、子包注册、闸门开关、缓存 key、新字段消费、routes 单源。**未覆盖**：
- `_normalizePlan` 对缺字段/`stages` 缺失回退 `plan` 合成 1 段的纯函数行为（可单测，无需 wx）。
- 按年级分桶 cache key（`cacheKeyFor`）切学段时 stale 判定 + 老 `__review_plan_cache` 一次性回退迁移逻辑。
- streak `mergeFromCloud` 的「断签复活」边界（即上方风险条，建议加一条断言锁定预期行为）。

---

## 结论
8 个 commit 前端实现质量高：状态机/空态/降级齐全，缓存分桶有迁移兜底，streak 防抖+回环抑制设计扎实，去 emoji/去硬编码路由（routes.js 单源）等卫生工作到位。**0 必驳**。优先处理：①streak Math.max 断签复活（确认是否有意）②detail steps 双重编号对齐新排版。
