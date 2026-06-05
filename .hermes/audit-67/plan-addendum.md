# Plan 附加决策（主代理 2026-06-05 拍板）

门下省 `APPROVE-WITH-FIXES` 后，主代理对 3 个补齐项 + 2 个提示项的处置：

## 1. H9/H10 atomic update 命中 0 行返码 — 决策：统一 `permission_denied`
执行子代理实现 bookOps del/rename 时：
- 把"先 get 校验归属，再 update/remove"合并为单步 `where({_id: id, _openid: openid}).update(...)` 或 `.remove()`
- 命中 0 行（`updated === 0` / `removed === 0`）统一返回：
  ```js
  return { ok: false, code: 'permission_denied', msg: '本子不存在或无权限' }
  ```
- 沿用 moveWrong 第 46 / 64 行已有合并文案，**不要**区分 `book_not_found` vs `permission_denied`
- 测试 `bookops-atomic-update.test.js` 必须验证：不存在 id → permission_denied；他人 _openid → permission_denied

## 2. H8 moveWrong `_.inc` 替换 — 决策：放弃自愈、只保未来不再腐
- 用 `_.inc(+1)` / `_.inc(-1)` 替换 `count() + update({count: realCount})`
- **不保留** count() 回正 fallback（不再扫存量 wrongs 表纠正历史腐烂值）
- PR 描述里**明确说明**："本 PR 牺牲历史 count 自愈能力换原子性。若发现存量 count 已严重偏差，下一轮单独出一个 `chore/repair-book-count` 一次性修复脚本。"
- 测试 `move-wrong-atomic.test.js` 验证：并发 10 次 move → count 增减总和 = ±10（不需要等于真实 wrongs 数）

## 3. PR 拆分调整 — H1 image-cache.js 挪入 PR-F1
**采纳门下省方案 ①**。

### PR-F1 修订后改动清单（原 2 文件 + H1 共 3 文件）
- `miniprogram/utils/constants.js` — H16 NO_TERM_GRADES 改为 re-export
- `miniprogram/utils/grade.js` — H16 保持权威定义
- `miniprogram/utils/image-cache.js` — H1 解构防御写法 `(r.fileList?.[0]||{}).tempFileURL`
- 测试新增：`tests/grade-noterm-single-source.test.js` + `tests/image-cache-empty-filelist.test.js`

### PR-F2 修订后改动清单（去掉 H1）
- `miniprogram/components/knowledge-picker/index.js` — H2 onQuickAdd ≥5 闸门
- `miniprogram/pages/home/home.js` — H14 + M3
- `miniprogram/pages/detail/detail.js` — M1
- `miniprogram/packageMore/newbook/newbook.js` — M7
- `miniprogram/packageHelp/success/success.js` — M8
- `miniprogram/packageHelp/report/report.js` — M6
- 调起 success 的上游页面（grep 定位） — M8 transit paperId
- 测试新增：`tests/knowledge-picker-quickadd-cap.test.js`、`tests/home-onshow-setdata-budget.test.js`、`tests/detail-load-race.test.js`、`tests/newbook-fallback-id.test.js`、`tests/success-print-paperid.test.js`

## 4. M21-33 完全未审 — 决策：本轮跳过、下一轮补
- 本轮已批的 Medium 项（M1/M3/M6/M7/M8/M9/M10）都已核实
- M12-20 + M21-33 共 22 项未深核，留待**下一轮**（命名 `audit-67-round-2`）
- 不阻塞本轮交付

## 5. PR-B 描述模板（必须包含）
PR-B 工部子代理写 PR description 时，**必须**包含：
> 本 PR 内 `_shared/*/image-mime.js` 出现在多个云函数子目录均为 `npm run sync && bash scripts/check-sync.sh` 自动同步产物，非手改。已通过 check-sync 验证（0 exit）。

---

# 派工部执行须知（尚书省请直接照办）

## 并行三路（无文件冲突，可同时跑）
- **路 A**：PR-B 后端原子化（cloudfunctions/）
- **路 B**：PR-F2 页面 Bug（miniprogram/pages + components + packageXxx）
- **路 C**：PR-F1 utils 清理 + PR-T 测试网兜（合并一个分支：`fix/audit3-utils-and-tests`）

## 验收门槛（每条路必过，缺一不可）
1. `npm test` 全绿（基线 107，路 A 后 ≥112，路 B 后再 ≥117，路 C 后再 ≥120）
2. 路 A 额外：`npm run sync && bash scripts/check-sync.sh` 0 exit
3. 不动 `_shared/` 手改、不动 vipOrder/ALLOW_MOCK_CONFIRM、不升 wx-server-sdk、不动 AUDIT*/RELEASE_NOTES*/REPAIR_PLAN*
4. commit message + PR description **中文**
5. PR title 前缀：`fix(audit3): ...` 或 `test(audit3): ...`

## 凭证 / Push
- Remote：`https://github.com/lichangjiang932-ship-it/huitiji-mp.git`
- 凭证 inline 注入（PAT 在 MEMORY，**禁止写入 .git/config**）
- 每路推自己的 fix 分支，**不直接 push main**
- 用 `gh pr create` 开 PR；body 写明本 PR 关联 audit-67 哪几个 H/M 编号
