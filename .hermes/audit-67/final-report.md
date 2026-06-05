# Audit-67 修复最终报告

**周期**：2026-06-05  
**主代理**：Hermes（claude-opus-4.7-xhigh / copilot）  
**执行方式**：三省六部（中书出方案 → 门下封驳 → 尚书派子代理 → 复审 → 合并）  
**子代理**：claude-c（Claude Opus 4.8 1M context，Copilot proxy 走 medium effort）

---

## 1. 总览

第三方模型基于陈旧 snapshot 给出的 67 项审查报告（16 High + 33 Medium + 18 Low）经核实，**真正有效 11 H + 11 M = 22 项**，其余为 FALSE-POSITIVE / 已修 / 设计取舍 / 未深核。

本轮交付：**3 PR / 15 项修复 / 测试 107 → 122**。

| PR | 标题 | Audit 项 | 测试增量 | 状态 |
|---|---|---|---|---|
| [#10](https://github.com/lichangjiang932-ship-it/huitiji-mp/pull/10) | utils 清理 + 测试网兜（PR-F1 + PR-T 合并） | H1、H16 | +5（107→112） | ✅ Merged `becd4d2` |
| [#11](https://github.com/lichangjiang932-ship-it/huitiji-mp/pull/11) | 后端原子化收口（PR-B） | H5、H8、H9、H10、M9、M10 | +5（112→117） | ✅ Merged `465c40f` |
| [#12](https://github.com/lichangjiang932-ship-it/huitiji-mp/pull/12) | 前端页面竞态与上限收口（PR-F2） | H2、H14、M1、M3、M6、M7、M8 | +5（117→122） | ✅ Merged `898cad4` |

**main HEAD**：`898cad4` · **测试**：122/122 全绿 · **CI**：全程双绿 · **禁区**：vipOrder/ALLOW_MOCK_CONFIRM、wx-server-sdk 3.x、_shared 手改 — 0 触碰

---

## 2. 已修明细（15 项）

### High（9 项）

| 编号 | 位置 | 改法 |
|---|---|---|
| H1 | `miniprogram/utils/image-cache.js` | 解构防御 `(r.fileList?.[0]\|\|{}).tempFileURL`，空 fileList 回落 fileID |
| H2 | `components/knowledge-picker/index.js` | `onQuickAdd` 入口加 ≥5 闸门 + toast |
| H5 | `cloudfunctions/secCheck` + `aiAnalyzeWrong` | 新增 `common/lib/image-mime.js` 按 magic bytes 推断（jpeg/png/webp 三档），替换硬编码 contentType |
| H8 | `cloudfunctions/moveWrong/index.js` | `_.inc(+1)` / `_.inc(-1)` 原子写，**牺牲历史 count 自愈换原子性**（见决策 §1） |
| H9 + H10 | `cloudfunctions/bookOps/index.js` | del/rename 合并 `where({_id,_openid}).update/remove()` 单步 + 命中 0 行统一返 `permission_denied` |
| H14 | `pages/home/home.js` | onShow setData 由 ≥4 次合并为同步态 1 次 + 异步态 1 次 |
| H16 | `utils/constants.js` + `utils/grade.js` | `NO_TERM_GRADES` 单一真源（grade.js），constants 改 re-export 兼容旧 import |

### Medium（6 项）

| 编号 | 位置 | 改法 |
|---|---|---|
| M1 | `pages/detail/detail.js` | `_loadItem` 加 `_loadSeq + currentId` 双校验防异步错位 |
| M3 | `pages/home/home.js` | 首次 onShow 加 `_syncing` 锁，与 retrySync 同源防抖 |
| M6 | `packageHelp/report/report.js` | 全部上传失败时 `wx.showToast` 提示 |
| M7 | `packageMore/newbook/newbook.js` | 本地降级直接报错 + 不写脏 storage（采纳方案 A） |
| M8 | `packageHelp/success/success.js` | 接收 paperId + `goPrint` 透传 `paperId` 到打印页 |
| M9 | `cloudfunctions/syncStreak/index.js` | 服务端校验 `currentStreak ≤ lastActiveDate 间距` |
| M10 | `cloudfunctions/quickstart/index.js` | 补 `assertNotDeleting`，注销过程不重建 users doc |

### 测试（新增 15 个，+15 全部绿）

- `secCheck-mime-infer` / `move-wrong-atomic` / `bookops-atomic-update` / `syncstreak-sanity` / `quickstart-deleting-guard`（PR #11）
- `knowledge-picker-quickadd-cap` / `home-onshow-setdata-budget` / `detail-load-race` / `newbook-fallback-id` / `success-print-paperid`（PR #12）
- `grade-noterm-single-source` / `image-cache-empty-filelist` / `messages-page-render` / `splash-no-interaction` / `onboarding-flow`（PR #10）
- `where-bookops-sync` 更新 +8 行断言（PR #11）

---

## 3. 关键决策

1. **H8 牺牲历史 count 自愈** — 用原子 `_.inc` 换 count+update 的 race。存量偏差留 `chore/repair-book-count` 一次性脚本下一轮做。
2. **H9/H10 统一返 `permission_denied`** — 不区分 `book_not_found`，消除归属探测窗口。
3. **PR-F2 M8 偏离 plan** — 子代理 grep 上游只命中 save-pipeline 路径，而该路径不创建 paper（无 paperId 可传），故仅给 success.js 加透传能力，没改上游。**残留**：M8 真正生效需后续给 save-pipeline 加 paperId（或确认产品路径只能 mock）。
4. **PR-B 子代理把 21 个云函数 `_shared/image-mime.js` 都加进去** — 这是 sync 脚本产物，PR 描述已说明，check-sync 0 exit 验证。
5. **门下省 H5 收口** — 不暴露 `?` 通配（百度 OAuth 文档要求 URL 参数即标准），实际改的是 secCheck/aiAnalyzeWrong 的 contentType 推断。

---

## 4. 已知未做（留下一轮 `audit-67-round-2`）

### Medium 留尾

- **M2** wrong.js 切换科目竞态 — 需先 audit wrong.js 完整流（plan §103）
- **M4** shoot.js / erase.js — camera context 挂 this.data 反模式，未深核
- **M5** preview.js tMove 每帧 setData — preview.js behaviors 拆分推迟到 v0.5（PROGRESS 已记）
- **M8 残留** — success.js 已具透传能力但 save-pipeline 上游未喂 paperId
- **M12-20**（10 项） — 未深核。已知方向：M14 generatePaper paperId 校验、M16 packageTool 子包整理（部分已 done in `5b9761b`/`230a1e2`）、M17 utils 主包瘦身（部分 done）、M18 detail.js 重复降级抽工具函数、M19 魔法数字、M20 image-cache 磁盘回收
- **M21-33**（13 项） — 完全未审，按 plan §40-43 留下一轮

### Low 留尾（18 项）

- **L1** cloud.js ready/readyOpenid 轮询无 cancel — 30 次后自停（3s），影响微
- **L2** splash.js 1.5s 无交互 — 已纳入 PR #10 测试网兜（splash-no-interaction），代码本身未改
- **L3** detail.js AI 解析云写失败 UI 不更新 — CONFIRMED 但低
- **L4** settings.js if-else 链 — 码味无影响
- **L5** setProfile 返回完整 patch — FALSE-POSITIVE，字段全白名单
- **L6** delWrong 批量 catch 空 — 补 error_log 即可
- **其余 12 项** — 命名 / 文档 / 码味，跳过

### 历史一次性脚本

- `chore/repair-book-count` — 扫存量 wrongs 重算 books.count 修复 H8 改 atomic 前积累的偏差

---

## 5. 流程复盘

| 阶段 | 用时 | 效率 |
|---|---|---|
| 中书出方案（plan） | ~10 min | 247 行 plan + 67 项核实表 |
| 门下封驳（addendum） | ~5 min | 3 项补齐 + 2 项提示，addendum 70 行 |
| PR-B 派工 → 合并 | ~45 min | 第二次启动成功；35 文件 / +1371-30 |
| PR-F2 派工 → 合并 | ~12 min | 一次到位；11 文件 / +422-46 |
| PR-F1 + PR-T 派工前发现已被 PR #10 覆盖 | — | 节省一次派工 |

**踩坑总结**（已更新到 MEMORY）：

- claude-c **不接受 `--workdir`** 参数 → 必须 `cd <dir> && claude-c ...`
- delegate_task **只隔离终端不隔离文件系统** → 用 `git worktree` + node_modules 软链独占
- 第一次 PR-B 派工带 `--workdir` 秒退（exit 0 但 0 token），日志为空才发现
- 三省六部 + addendum 双层审议有效：3 PR 0 返工，CI 全绿

---

## 6. 凭证 / 操作记录

- GitHub Token：使用 PAT inline 注入到 `git -c credential.helper`，**未写入 `.git/config`**
- 所有 PR 由 `gh api -X PUT /repos/.../pulls/N/merge -f merge_method=squash` 合并
- 远端分支合并后 `gh api -X DELETE /git/refs/heads/...` 清理
- 本地 worktree 用 `git worktree remove --force` 清理
- main 始终保持 fast-forward，不创建 merge commit

---

**报告完。下一步建议**：开 `audit-67-round-2`，先派核实子代理对 M12-33 + 18 Low 做存活性扫描（不修复，只产出 CONFIRMED/FALSE-POSITIVE/PARTIAL 表），再决定要不要派修复 PR。
