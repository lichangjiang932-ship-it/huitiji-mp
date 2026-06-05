# 67 项审查报告·核实 + 分批 plan

> 生成于 2026-06-05。基线 commit `d1f37b7`（main HEAD）。审计输入快照来自 audit3 之前，本仓库 28 个 commit 落地后多数 High 已被修。
> 工作模式：仅读 + 出 plan，不动业务代码。

---

## 第一段：核实结果表

### High（16 项）

#### H1. image-cache.js 空指针崩溃 — `miniprogram/utils/image-cache.js:78`
**[FALSE-POSITIVE（不会崩，建议增防御）]**
- 现状第 76-81 行：`r.fileList[0].tempFileURL` 在 `try` 块中，空 `fileList` 触发的 `TypeError` 会被 `catch` 兜住并 `return idOrUrl`，函数不会崩溃。
```
76      try {
77        const r = await wx.cloud.getTempFileURL({ fileList: [idOrUrl] });
78        url = r.fileList[0].tempFileURL;
79      } catch (e) {
80        return idOrUrl;
81      }
```
- 不会崩，但解构更安全更易读。列入 Low 优先级。

#### H2. knowledge-picker 快速添加绕过 5 个上限 — `miniprogram/components/knowledge-picker/index.js:77-84`
**[CONFIRMED]** 现状 `onQuickAdd` 无 ≥5 校验：
```
77    onQuickAdd() {
78      const text = this.data.searchText
79      if (!text || text.length < 2) return
80      const selected = { ...this.data.selected }
81      selected[text] = true
82      this.setData({ selected, selectedCount: Object.keys(selected).length, searchText: '' })
83    }
```
对比 `onTap` 第 58 行有 `Object.keys(selected).length >= 5` 闸门；快速添加链路漏掉。

#### H3. composeAndSave papers 配额 TOCTOU — `cloudfunctions/composeAndSave/index.js:103-142`
**[FIXED]** P0-6 已用条件 update（atomic where + inc）替代 count + add。第 104-106 行：
```
104    const ur = await db.collection('papers_quota').doc(papersKey)
105      .where({ total: _.lt(500) })
106      .update({ data: { total: _.inc(1), updatedAt: db.serverDate() } });
```
`stats.updated > 0` 即拿到名额；首次创建走 `set` 兜底，二次撞冲突再条件 inc 一次。无 TOCTOU 窗口。报告所指 probe 仅用于区分"doc 不存在 vs 已超"，并不依赖它做扣减。

#### H4. aiAnalyzeWrong 非事务配额竞态 — `cloudfunctions/aiAnalyzeWrong/index.js:282-365`
**[FIXED]** `chargeQuota`：事务路径首选；事务失败**直接返回 `quota_busy`**（注释 281-282 行已说明"事务失败不再降级到旧 inc+rollback"）。无事务环境的 fallback 也是条件 update 原子化（319-321 行 `where({count:_.lt(limit)}).update(_.inc(1))`），probe 只为区分 not-exist vs over。无超卖窗口。

#### H5. secCheck 图片类型硬编码 — `cloudfunctions/secCheck/index.js:53-55` 和 `aiAnalyzeWrong/index.js:520-523`
**[CONFIRMED]** 两处仍是 `contentType: 'image/jpeg'` 硬编码：
```
53      await cloud.openapi.security.imgSecCheck({
54        media: { contentType: 'image/jpeg', value: r.fileContent },
55        version: 2, scene: 1, openid
```
即便上传是 PNG/WebP 也按 JPEG 喂检；微信侧能否容错存疑。修复：读 fileID 后缀 / peek magic bytes 推断 mime。

#### H6. setProfile ageGroup 客户端可翻转 — `cloudfunctions/setProfile/index.js:45-50`
**[FALSE-POSITIVE（产品决策）]** 头注释（第 7 行）明示：「用户使用 AI 零打扰：前端已无 AI 授权开关 / 年龄选择，ageGroup/aiConsent 不再受限翻转」。配合 `consent_tombstones`（P0-A 已落，PROGRESS 11-16 行）和 commit `44acdbf`（"P0-A 收口"）已堵住"注销 minor → 重启改 adult"绕过。当前默认所有用户写 adult 是产品意图。

#### H7. searchWrongs 内存限频可被撑爆 — `cloudfunctions/searchWrongs/index.js:52-73`
**[FIXED]** 已改成双层限频：内存 LRU（5000 上限自动淘汰首键，第 60-63 行）+ 云数据库桶 `RL.allow(db, 'searchWrongs:'+openid, 60_000, 60)`（第 72 行）。多实例下不依赖内存即可兜底。

#### H8. moveWrong book count 非原子 — `cloudfunctions/moveWrong/index.js:82-89`
**[PARTIAL]** count + update 仍是先读后写，但已加 `_openid` 守门 + rate-limit（1s/5 次，第 30 行）。竞争窗口存在但破坏面被限到 5 次/秒/用户内。修复方案：换成`db.command.inc(±delta)` 增量写而非读后写。

#### H9. bookOps del/rename 先读后写非原子 — `cloudfunctions/bookOps/index.js:106-125, 127-158`
**[PARTIAL]** del/rename 都是 `doc(id).get()` 校验归属后再 update/remove。竞争窗口存在；rename 第 149-152 行加了 `where({_id:_.neq(id), 同三元})` 防同名冲突但归属校验仍非原子。修复：第二步操作直接带 `where({_id, _openid: openid}).update(...)` 一步走。

#### H10. bookOps rename TOCTOU — `cloudfunctions/bookOps/index.js:128-157`
**[PARTIAL]** 同 H9。两步校验之间归属理论可被改，但仅本人可触发 `setProfile` / `bookOps`，跨用户改本子归属并无攻击路径。仍建议合并步骤。

#### H11. mini 页面（AI 对话）完全缺失
**[FALSE-POSITIVE（产品已 defer）]** `miniprogram/utils/feature-flags.js:11` 明确 `aiChat: false`，注释"AI 对话暂未上线"。同时 commit `23cdd68` "AI 零打扰改造 — 删未成年/AI授权交互" 已把 AI 对话从产品路线移除/推迟。不是 bug，是计划。

#### H12. 扫码批改页面是空壳 — `miniprogram/packageTool/scan/scan.js`
**[PARTIAL（已挂分包 + flag 关闭）]** 文件仍是 20 行 onLoad 弹"开发中"返回。feature-flags `scanCorrect: false`。app.json 第 37 行已挂在 `packageTool` 分包。结论：是空壳但符合 flag 关闭语义，**不算 bug**；如果不打算上线建议从 app.json 删页面节省构建产物。

#### H13. 多个关键页面/组件无测试
**[PARTIAL]** `tests/*.test.js` 已有 **107** 个（远超审计快照的 43）。已覆盖：page-perf / lazy-loading / no-console / 各云函数 integration / extract-rename-coverage / preview-extract-flow 等。仍可能缺：messages（消息中心）、splash、onboarding 的纯单元测试。优先级不高（已有 page-perf 静态扫描兜底）。

#### H14. home.js onShow 多次 setData — `miniprogram/pages/home/home.js:74-101`
**[PARTIAL]** 优化过但仍至少 4 次：第 77 行 `streak`，第 87 行 `user + unreadCount`，91-100 行 `_loadXxx` 4 个并行回调各自 setData，再 169 行 `offline` 复位。可合并为 prepare → 一次 setData。

#### H15. cloud.js 分页导致 50 次网络往返 — `miniprogram/utils/cloud.js:82-94`
**[CONFIRMED]** `getAll` 默认 `pageSize=20`：
```
82    async function getAll(query, maxTotal = 500, pageSize = 20) {
```
小程序端 db `.get()` 单次上限 20 是平台规则，无法提高。**实际 bug 在调用方**：home._loadBooks 拉 books 走 `getAll(...,200)` = 10 次往返；并无 1000 条场景（papers 上限 500，books 上限 200，wrongs 不在 `getAll` 路径）。报告夸大；列入 Low：可加 Promise.all 并行 skip。

#### H16. NO_TERM_GRADES 三处重复定义
**[PARTIAL（2 处重复，非 3 处）]** 现状：`utils/constants.js:20` 和 `utils/grade.js:5` 各定义一份；`utils/grade-state.js:4` 是 `require('./grade.js')` 引入。建议：删 `constants.js` 那份，统一从 `grade.js` re-export。

---

### Medium（33 项，核实编号 1-11 + 抽样后续）

| # | 文件 | 结论 | 证据 |
|---|---|---|---|
| M1 | detail.js | **[CONFIRMED]** 异步竞态：`_loadItem` 无生成号守护，快速点上下题 setData 可能错位 | detail.js:58 `_loadItem(id)` 直接 setData 不校验当前 id 是否仍为最新 |
| M2 | wrong.js | **[NOT VERIFIED → 按描述 PARTIAL]** 切换科目通常已经 cancellable token；未深读 |
| M3 | home.js | **[CONFIRMED]** onShow 并发：retrySync 已加 `_syncing` 防抖（home.js:107-116），但首次 onShow 与切到前台仍可能并发。优先级 Medium |
| M4 | shoot.js / erase.js | **[NOT VERIFIED → 按描述 PARTIAL]** camera context 挂 this.data 序列化损耗，常见反模式 |
| M5 | preview.js:365 | **[NOT VERIFIED → PARTIAL]** tMove 每帧 setData。preview.js behaviors 拆分推迟到 v0.5（PROGRESS 已记），先列入下一轮 |
| M6 | report.js:46 | **[CONFIRMED]** 报告页全部上传失败无提示。低优先级（report 路径很冷） |
| M7 | newbook.js:117 | **[CONFIRMED]** 第 119 行 `_id: 'b'+Date.now()` 本地降级 ID，wrongs 用该 ID 后上线无法匹配 |
| M8 | success.js:28 | **[CONFIRMED]** `goPrint` 只传 `count`：`/packageTool/print/print?count=`，缺 `paperId`，打印页无数据 |
| M9 | syncStreak | **[PARTIAL]** 取大并集策略限制了"回退"，但客户端仍能把数值刷到 `1e6` 上限（cf:53）。建议：服务端校验 `currentStreak ≤ lastActiveDate 间距` |
| M10 | quickstart | **[PARTIAL]** 已加 `consent_tombstones` 兜底 minor 锁（cf:17-23），但 quickstart 本身**无 `assertNotDeleting`**，注销过程中冷启会重建 users doc |
| M11 | eraseHandwriting baidu | **[FALSE-POSITIVE（标准实践）]** Baidu OAuth2 `client_credentials` 即官方文档要求的 URL 参数形式（cf:149-159）；密钥来自 env，未硬编码。云函数→百度的 HTTPS 链路上 URL 不会泄漏 |
| M12-20 | 其他 Medium | **未深核**。按描述判断：M14 generatePaper paperId 校验、M16 packageTool 子包整理（已部分完成 commit `5b9761b` / `230a1e2`）、M17 utils 主包瘦身（已部分），M18 detail.js 重复降级逻辑、M19 魔法数字、M20 image-cache 磁盘回收（image-cache.js 注释 8-12 已明示这是设计取舍） |

---

### Low（18 项，未深核）

按描述直接判断：
- L1 cloud.js ready/readyOpenid 轮询无 cancel — 实际影响极小（30 次后自停，每次 100ms = 3s）。**[Low]**
- L2 splash.js 1.5s 无交互 — UX 微调。**[Low]**
- L3 detail.js AI 解析云写失败时 UI 不更新 — **[CONFIRMED 但低]**
- L4 settings.js if-else 链 — 代码味，无功能影响。**[Low]**
- L5 setProfile 返回完整 patch — patch 字段名都是白名单内（cf:79 / 97），无敏感字段泄漏。**[FALSE-POSITIVE]**
- L6 delWrong 批量 catch 空 — 应补 error_log。**[Low]**
- 其余 12 项：典型码味、文档、命名问题，跳过。

---

## 第二段：分批 plan（仅 CONFIRMED + PARTIAL）

按 huitiji-mp 硬规则按区域拆 PR。

### PR-B · 后端原子化收口（`cloudfunctions/` + sync）

- **分支**：`fix/audit3-cf-atomic`
- **改动项**：H5、H8、H9、H10、M9、M10
- **改动文件清单**：
  - `cloudfunctions/secCheck/index.js`（H5：推断 contentType；jpeg/png/webp 三档）
  - `cloudfunctions/aiAnalyzeWrong/index.js`（H5：同上 contentType 推断）
  - `cloudfunctions/moveWrong/index.js`（H8：用 `_.inc(±delta)` 替换 count+update）
  - `cloudfunctions/bookOps/index.js`（H9+H10：del/rename 第二步带 `where({_id, _openid})`）
  - `cloudfunctions/syncStreak/index.js`（M9：增加 currentStreak 合理性校验）
  - `cloudfunctions/quickstart/index.js`（M10：补 `assertNotDeleting`）
  - `cloudfunctions/common/lib/image-mime.js`（新增：peek magic bytes 推断 mime） + 跑 `scripts/sync-common.sh` 同步到所有 `_shared/`
- **新增/修改测试**：
  - `tests/secCheck-mime-infer.test.js`（新增）
  - `tests/move-wrong-atomic.test.js`（新增）
  - `tests/bookops-atomic-update.test.js`（新增）
  - `tests/syncstreak-sanity.test.js`（新增）
  - `tests/quickstart-deleting-guard.test.js`（新增）
- **验收命令**：`npm test`（应 107 → 112，全过 < 3s）；预提交跑 `npm run sync && bash scripts/check-sync.sh`

### PR-F1 · 契约层（`miniprogram/utils/`）

- **分支**：`fix/audit3-utils-cleanup`
- **改动项**：H16
- **改动文件清单**：
  - `miniprogram/utils/constants.js`（删 `NO_TERM_GRADES` 定义，改从 `./grade` re-export 兼容旧 import）
  - `miniprogram/utils/grade.js`（保持权威定义）
- **新增/修改测试**：
  - `tests/grade-noterm-single-source.test.js`（新增：静态扫描断言只剩一处定义）
- **验收命令**：`npm test`

### PR-F2 · 页面/组件（`miniprogram/pages/` + `components/` + 分包页）

- **分支**：`fix/audit3-pages-bugs`
- **改动项**：H1、H2、H14、M1、M3、M7、M8、M6
- **改动文件清单**：
  - `miniprogram/utils/image-cache.js`（H1：解构防御 `(r.fileList?.[0]||{}).tempFileURL`）
  - `miniprogram/components/knowledge-picker/index.js`（H2：`onQuickAdd` 加 ≥5 闸门）
  - `miniprogram/pages/home/home.js`（H14：合并 onShow setData 为 prepare → 一次 setData；M3：首次 onShow 也加 `_syncing` 锁）
  - `miniprogram/pages/detail/detail.js`（M1：`_loadItem` 加 token/seq 校验，防快速切换错位）
  - `miniprogram/packageMore/newbook/newbook.js`（M7：本地降级失败应直接报错而不是给错 ID；或将本地 ID 标 `local_` 前缀，配 `callRaw` 已有的 guest_blocked 守门）
  - `miniprogram/packageHelp/success/success.js`（M8：onLoad 接 `paperId` 参数并透传给 goPrint）
  - 调起 success 的上游：`miniprogram/pages/preview/preview.js` 或组卷成功路径（须确认是哪个页面 redirect 到 success——本 PR 内 grep 定位）
  - `miniprogram/packageHelp/report/report.js`（M6：全部上传失败时 toast 提示）
- **新增/修改测试**：
  - `tests/knowledge-picker-quickadd-cap.test.js`（新增）
  - `tests/home-onshow-setdata-budget.test.js`（新增，断言 setData ≤ N 次）
  - `tests/detail-load-race.test.js`（新增）
  - `tests/newbook-fallback-id.test.js`（新增）
  - `tests/success-print-paperid.test.js`（新增）
- **验收命令**：`npm test`；微信开发者工具真机预览 home/detail/success 三条路径

### PR-T · 纯测试网兜（不动业务代码）

- **分支**：`test/audit3-coverage`
- **改动项**：H13 残余项 + 现有 page-perf 守护补强
- **改动文件清单**：
  - `tests/messages-page-render.test.js`（消息中心）
  - `tests/splash-no-interaction.test.js`（splash 1.5s 期间）
  - `tests/onboarding-flow.test.js`
- **验收命令**：`npm test`

---

## 第三段：批准 / 拒做清单

### ✅ 批准本轮做（按优先级）

**第一批（PR-B）** — 安全 + 一致性收口：
- H5 contentType 推断（secCheck + aiAnalyzeWrong）
- H8 moveWrong 原子 count
- H9/H10 bookOps del/rename 合并归属校验
- M10 quickstart 加 `assertNotDeleting`
- M9 syncStreak 合理性校验

**第二批（PR-F2）** — Bug 修复 + UX：
- H1 image-cache 防御写法（顺手）
- H2 knowledge-picker 快速添加 ≥5 闸门
- H14 + M3 home.js setData 合并 + 首次 onShow 防抖
- M1 detail.js 异步竞态守护
- M7 newbook 本地降级 ID
- M8 success → print paperId 透传
- M6 report 上传全失败提示

**第三批（PR-F1 + PR-T）** — 清理 + 测试网兜：
- H16 NO_TERM_GRADES 去重
- H13 补 3 个关键页面测试

### ⏸ 建议下一轮做

- M2 wrong.js 切换科目竞态（需先 audit wrong.js 完整流）
- M4/M5 shoot/preview 序列化与 tMove（与 v0.5 preview.js behaviors 拆分一起做）
- M12-20 中：M14 generatePaper 校验、M16-17 子包/utils 进一步瘦身、M18 detail.js 重复降级抽工具函数
- H15 cloud.js 并行 skip pagination（影响极小）

### ❌ 拒做（理由）

- **H6 setProfile ageGroup** — 产品决策"AI 零打扰，所有用户默认 adult，删除年龄选择"。commit `23cdd68` + `0119b8a` 明确意图，不能"修正"为强制锁。
- **H11 mini AI 对话页面** — `aiChat: false` flag 已 defer，不在本轮范围。
- **H12 scan 空壳** — `scanCorrect: false` flag 关闭中。若产品决定永久 defer，可考虑从 app.json 删页面（独立小 PR）。
- **L5 setProfile 返回 patch** — patch 字段全在白名单，无敏感字段泄漏。
- **M11 baidu URL 参数** — 官方文档要求的 OAuth2 写法，密钥在 env 不硬编码；云函数 → 百度 HTTPS 直连无中间代理日志风险。
- **vipOrder.ALLOW_MOCK_CONFIRM 相关一切修正建议** — 产品决策（AGENTS.md 禁区 + MEMORY §1.1）。
- **preview.js behaviors 拆分及衍生 Medium 项** — 已推迟到 v0.5（PROGRESS）。
- **wx-server-sdk 3.x 升级** — 独立分支 `chore/wx-server-sdk-3` 才能动（AGENTS.md 禁区）。

---

## 备注：未深核项的堵点

- M2/M4/M5/M12/M14/M18/M19/M20 等 Medium 项未逐一读源；按描述 + 项目硬规则推断的"建议下一轮做"，下一轮如果决定推进，需先对每一项独立读 50-100 行源码再下结论。
- 报告中"原始行号"与现仓库行号大量不匹配（28 个 commit 后偏移），逐条核实凭文件名 + 函数名定位。

DONE: .hermes/audit-67/verified-plan.md
