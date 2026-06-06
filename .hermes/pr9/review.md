# PR #9 三向对比报告

## 概述
- PR base (merge-base): `d1f37b7`（fork 自 audit-67 **之前**的老 commit）
- PR head: `b6d6a82`
- main HEAD: `8875748`（audit-67 全收口完成，base→main 间 8 个 PR：#10~#17）
- PR 文件总数（name-status）: **125**
- 关键背景：`git diff main..HEAD` 显示 **+1876 / -5719**，其中 **绝大多数删除是假象** —— PR 的 base 在 audit-67 之前，diff 把"main 后续 audit-67 新增的 80+ 文件（`.hermes/audit-67/*`、各云函数 `_shared/image-mime.js`、`utils/local-wrong.js`、十几个新测试）"算成了 PR 的删除。**PR 自己只有 6 个功能 commit + 3 个 docs commit**，真实改动很小。
- 判定方法：对每个被 PR 触碰的文件，用 `git diff d1f37b7..main -- <file>` 看 main 自 base 起是否动过 → 没动=PR 改动是纯新增无冲突；动过=冲突区，逐段对比。

### 分类汇总（按"逻辑变更单元"计，非按文件）
**N=9  R≈80(假删除)  C=4  W=0  U=1**

- N = 9 个功能单元全部带来 main 没有的新价值（PR 与 audit-67 各自啃了不相交的 audit 项）。
- 其中 4 个单元的接线落在 main 也改过的文件里 → 产生 C（home.js / report.js / detail.js / preview.js）。
- R 几乎全是 base 落后造成的"假删除"：抛弃 PR 的删除 = **保留 main 的 audit-67 成果**。
- U = 1 个产品决策（隐私模型砍 ageGroup/aiConsent）。

---

## NEW-VALUE（值得 cherry-pick，按推荐顺序）

### 1. practice 出题归属校验（安全修复，最该拿）
- 文件: `cloudfunctions/aiAnalyzeWrong/index.js`（`handlePractice` +8 行）+ `tests/practice-question.test.js` + `miniprogram/pages/detail/detail.js`（传 `wrongId`）
- 自包含度: **高**。扣配额前加 `_openid+_id` 归属校验，缺/越权拒绝。
- 与 main 冲突: 无（main `handlePractice` 只有 `verifyConsent`，**唯一缺 ownership 的 AI op**，确认 main 没修）。
- 推荐: **直接 cherry-pick**（detail.js 那行 `wrongId` 接线在 main 未触碰的 hunk）。
- 一句话评估: 真实安全洞——任何人直接调云函数、不持有任何错题即可白嫖出题额度，PR 堵上了。

### 2. review「还要练」排期修复
- 文件: `miniprogram/utils/review-scheduler.js`（`refreshReviewPlan(item, correct)`）+ `detail.js`（`_recordPractice` 传 correct）+ `tests/review-still-practicing.test.js`
- 自包含度: **高**（review-scheduler 自 base 起 main 未动 → 纯新增）。
- 与 main 冲突: review-scheduler 无冲突；detail.js `_recordPractice` 与 main M18 同函数不同段（轻微）。
- 推荐: **cherry-pick**，detail.js 接线手工贴。
- 一句话评估: 修复"还要练"误走"会了"的 +1/拉长间隔逻辑（连点 5 次甚至误解锁「完全掌握」），与教程承诺相反。**PR #8 是这同一修复的子集**（见末尾）。

### 3. client `.get()` 20 行上限 → `C.getAll` 分页
- 文件: `home.js`（待复习数）/ `detail.js`（上下题 siblings）/ `wrong.js`（知识点筛选）/ `subject-list.js` / `book.js` / `newbook.js` / `messages.js` + `tests/client-get-cap.test.js`
- 自包含度: **中**（逻辑简单但散在 7 个文件，多个被 main audit-67 也改过）。
- 与 main 冲突: 有——home.js/detail.js/wrong.js 是 main 改过的文件（接线落点冲突，非语义冲突）。**已确认 main 仍用 `.limit(500).get()` / `.limit(200).get()`，未修此 bug**。
- 推荐: **重做接线**（在 audit-67 后的文件上重新把 `.limit(N).get()` 换 `C.getAll`），逻辑照搬 PR。
- 一句话评估: 真实正确性 bug——小程序端单次 `.get()` 硬上限 20，旧 `.limit(500).get()` 被平台静默截断，错题多的用户"待复习数"严重低估、详情页上/下题翻不过 20 道。

### 4. paper-cache 离线镜像
- 文件: `miniprogram/utils/paper-cache.js`（new, 75 行）+ `tests/paper-cache-mirror.test.js` + 接线 `home.js/wrong.js/print.js/analysis.js/subject-list.js`
- 自包含度: **高（核心 util）** / 中（接线散在多文件）。
- 与 main 冲突: util 无冲突（main 无此文件）；接线里 home.js/wrong.js 是 main 改过的 → 冲突。
- 推荐: **cherry-pick util + 重做接线**。
- 一句话评估: main 现在 6+ 处裸 `wx.getStorageSync('paperList')`，PR 收口成单入口（dedup/merge/cap 500）。纯增量，方向对。

### 5. profile-sync 头像清理 + 字段同步
- 文件: `miniprogram/utils/profile-sync.js`（new, 84 行）+ `tests/profile-sync-avatar.test.js` + `setProfile/index.js` + `profile.js` + `profile-edit.js`
- 自包含度: **高**（这些文件自 base 起 main **全部未动** → 纯新增无冲突）。
- 与 main 冲突: **无**。
- 推荐: **直接 cherry-pick**（注意：whitelist 砍掉了 ageGroup/aiConsent，见 U 段决策）。
- 一句话评估: main 换头像后旧 avatar cloud 文件不清理（确认 main profile.js 只 setData tempAvatar）；PR 加白名单补丁 + 上传后清旧文件 + 失败待重试。真实新功能。

### 6. preview 多页草稿持久化
- 文件: `miniprogram/pages/preview/helpers/draft.js`（new, 130 行）+ `rect.js`(+16) + `preview.js`(+100) + `shoot.js`(+22) + `tests/preview-draft-persistence.test.js`
- 自包含度: **中**（draft.js 自包含；preview.js 大改但与 main M5 不同函数）。
- 与 main 冲突: preview.js 被 main M5（tMove 节流）改过，但 **M5 动 tStart/tMove/tEnd，PR 动 onLoad/onHide/_saveMultiDraft，不同函数**→ 低冲突可共存。`rect.js` 的 `snapshotPageState/restorePageState` 已存在于 base（main 未动），PR 基于其上扩展，干净。
- 推荐: **cherry-pick**，preview.js 三向贴（大概率自动合，不同行区）。
- 一句话评估: 把进程回收后的逐页标注 rect 也持久化恢复（base 仅恢复 pages 数组）。增量功能。

### 7. routes.js 补 `book()/scan()` + home 6 处硬编码路径改 `R.*`
- 文件: `miniprogram/utils/routes.js`(+book/scan) + `home.js`(6 处) + `tests/routes-single-source.test.js`
- 自包含度: **高**（routes.js 自 base 起 main 未动 → 纯新增 2 个 helper）。
- 与 main 冲突: routes.js 无；home.js 接线落在 main H14 重构区附近 → 冲突。
- 推荐: **cherry-pick routes.js 两个 helper + 重做 home 接线**。
- 一句话评估: 单源路由收口的延续，低风险小增量。

### 8. report 截图跨重传保留
- 文件: `miniprogram/utils/report-queue.js`(+43) + `app.js`(+27, flush) + `report.js`(+34) + `tests/report-image-retry.test.js`
- 自包含度: **中**（report-queue/app.js flush 自 base 起 main 未动 → 新增；report.js 与 main M6 撞）。
- 与 main 冲突: **report.js 直接冲突**（见 C 段）。
- 推荐: **cherry-pick report-queue + app.js，report.js 手工合并保留 main M6 反馈**。
- 一句话评估: 上报失败时 `wx.saveFile` 持久化未传截图、记已传 fileID，下次只补缺失部分。比 main 现状（失败丢 temp 路径，重启 temp 已失效）更稳。

### 9. 隐私闸门硬化（cloud SDK init 也纳入门控）
- 文件: `app.js`（`enableCloudAfterPrivacy`）+ `cloud.js`（`assertPrivacy` on db/_/callRaw/uploadImage）+ `privacy-modal/index.js` + `agreement.js`/`tutorial.js`/`contact.js`/`streak.js`
- 自包含度: **中-高**（**app.js / cloud.js 自 base 起 main 完全未动** → 这部分纯新增）。
- 与 main 冲突: app.js/cloud.js 无冲突；**home.js `onPrivacyAgreed`/`onShow` 与 main H14/M3 重构撞**（见 C 段）。
- 推荐: **cherry-pick app.js + cloud.js + privacy-modal，home.js 手工合**。
- 一句话评估: 把"同意前不 init 云 SDK、db/callRaw/uploadImage 全部 assertPrivacy 抛错"做实，比 base/main 仅靠 `_initSession` 跳过更彻底。**含产品决策（U）**。

---

## REDUNDANT（建议抛弃 = 保留 main）
- **PR diff 里 ~80 个"删除"全是假象**：`.hermes/audit-67/*`、各云函数 `cloudfunctions/*/_shared/image-mime.js`（17 份）、`cloudfunctions/common/lib/image-mime.js`、`miniprogram/utils/local-wrong.js`、十余个被删测试（`wrong-refresh-race`/`preview-tmove-throttle`/`move-wrong-atomic`/`detail-load-race`/`success-*` 等）。这些都是 **main 在 #10~#17 新增/抽取的成果，PR base 落后所以"看起来被删"**。→ 全部 **保留 main，丢弃 PR 的删除**。
- 文档类改动 `FIX_REPORT.md / PROGRESS.md / AGENTS.md / SCHEMA.md / docs/*`：与 main 文档各自演进，cherry-pick 时重生成即可，无需逐行合。
- `tests/streak-cloud-backup.test.js`/`multi-perspective-audit.test.js`/`cloud-call.test.js` 的小改是配合隐私闸门的预期更新，随对应功能单元一起带。

---

## CONFLICT（撞车，cherry-pick 必撞，要决策）

### C1. `miniprogram/pages/home/home.js`（最重）
- 同改段落: **整个 `onShow`**。main H14/M3 把 onShow 拆成 `_prepareOnShowState` + 4 个 `_loadXxx` 返回值汇总单次 setData + `_syncing` 锁统一收口；PR 在同一 onShow 上叠加（a）隐私闸门前移、（b）`_loadReviewStats` 改 `C.getAll`、（c）`openPaper/goShoot/...` 6 处 `R.*`、（d）paper-cache 接线。
- 取舍建议: **keep main 的 onShow 结构（H14 更优，合并 setData）**，把 PR 的 4 个增量逐一 port 进去：闸门前移那行放 `onShow` 顶部；getAll 换进 `_loadReviewStats`；R.* 换 6 处导航；paper-cache 接 `_loadPapers`。约 1 个子代理 0.5h。

### C2. `miniprogram/packageHelp/report/report.js`
- 同改段落: **`submit()` 的图片上传循环 + catch + toast**。main M6 加 `imgFailedAll` 全失败用户反馈；PR 改成 `imageRefs`/任一张失败即 throw 进重传队列。
- 取舍建议: **port PR 的 imageRefs 重传 + 保留 main M6 的"图片上传失败"toast**。两者互补：PR 管重传、M6 管用户可见反馈。注意 **PR 当前版本丢了 M6 的 toast**——直接 cherry-pick 会吞掉用户反馈（这是唯一接近"退步"的点，见 W）。

### C3. `miniprogram/pages/detail/detail.js`
- 同改段落: main M18 把 fallback 抽成 `LocalWrong.*` 并加 M1 seq 守护（动 onLoad/_loadItem/_recordPractice catch）；PR 动 `_loadSiblings`(getAll)、`_recordPractice`(correct 透传 + `correct && practiced>=5` + toast 文案)、practice `wrongId`。
- 取舍建议: **多数 hunk 不同区可自动合**；仅 `_recordPractice` 同函数需手工贴（PR 的 correct 透传逻辑叠到 main 的 LocalWrong.updateById 之上）。port PR 三处增量即可。

### C4. `miniprogram/pages/preview/preview.js`
- 同改段落: main M5 改 `tStart/tMove/tEnd`（节流）；PR 改 `onLoad(multi)/onHide/onUnload/_saveMultiDraft/_clearMultiDraft`（草稿）。**不同函数**。
- 取舍建议: **大概率自动合**（不同行区），按草稿单元 cherry-pick 后跑测试确认即可。低风险。

---

## WORSE（PR 方案差，抛弃 / 注意）
- **无整体更差的单元**。唯一需警惕：**C2 report.js 若直接 cherry-pick 会丢掉 main M6 的"图片上传失败，请检查网络"用户提示**（PR 重写 submit 时未保留）。→ 合并时务必把 M6 toast 贴回，否则相对 main 是体验退步。

---

## UNCLEAR（要上游决策）
- **隐私模型砍掉 `ageGroup` / `aiConsent` 字段**（贯穿 privacy-modal/index.js、home.js `onPrivacyAgreed`、setProfile 调用、profile-sync 白名单）。PR 的"零打扰"设计：当前协议是唯一云能力闸门，AI 由用户主动使用触发、不再设独立授权开关与年龄分组，存储不再写 `ageGroup:'adult'/aiConsent:true`。
  - 看不懂/要决策的原因: main 的 `setProfile` 仍**完整支持** `ageGroup/aiConsent`（白名单 + 审计 auditFrom/auditTo）。这是**产品/合规决策**，不是纯技术：是否真要在前端彻底移除年龄分组与 AI 授权字段？老用户已存的 `ageGroup` 如何处理？→ 需上游确认后再决定是否带走功能单元 #9 的这部分。技术接线本身（enableCloudAfterPrivacy/assertPrivacy）与该决策**可解耦**，可先拿闸门硬化、暂留字段。

---

## 总评 / 建议
- **整体建议：a) 关掉 PR #9，把 9 个功能单元单独 cherry-pick / 重做**。理由：PR base 落后 audit-67 8 个 PR，直接 rebase 会撞上 80+ 假删除 + 4 个真冲突文件，rebase 噪声远大于价值；而 9 个单元本身都是 main 没有的真增量，逐项搬更干净可控。
- **优先级排序（按价值/风险比）**:
  1. practice 归属校验（安全，自包含，0 冲突）★最高
  2. review「还要练」修复（自包含，仅 detail 轻接线）
  3. client `.get()` 20 上限 → getAll（真 bug，但散 7 文件需重做接线）
  4. profile-sync 头像清理（自包含，0 冲突）
  5. paper-cache util（自包含 util + 重做接线）
  6. report 截图重传（注意保留 main M6 toast）
  7. preview 草稿持久化（低冲突）
  8. routes book/scan + home R.*（低风险小增量）
  9. 隐私闸门硬化（技术部分可拿；ageGroup/aiConsent 砍除待上游决策）
- **估计 cherry-pick 工作量**: 自包含项（1/2/4/5-util/8）≈ 1 个子代理 1h；冲突重做项（home.js / report.js / detail.js / preview.js 四文件 + getAll 散点重接线）≈ 1~2 个子代理 2~3h。**合计 ≈ 2 子代理 / 3~4h**。
- **不要做**: 不要尝试 rebase 整个 PR、不要让 PR 的删除生效（会回退 audit-67 成果）。

---

## 附：PR #8 结论
- merge-base `c362422`（比 PR #9 更老）；真实改动仅单 commit `9dca71e`（同样被 audit-67 假删除淹没）。
- 核心改动 = `review-scheduler.js refreshReviewPlan(item, correct)` 的「还要练」修复 + detail 接线 + home 待复习提醒 + `tests/review-still-practicing.test.js`。
- **与 PR #9 的功能单元 #2 实质相同**（PR #9 的 d3a4897 是同一修复的等价/超集版本）。
- **PR #8 单字母判定: N（但被 PR #9 覆盖）** —— 相对 main 是真新价值（main review-scheduler 自 base 起未动、确认无 `correct` 参数、未修此 bug）；但相对 PR #9 冗余。
- 建议: **关 PR #8**，该修复随 PR #9 单元 #2 一次性带走即可（取其一，别重复 port）。
