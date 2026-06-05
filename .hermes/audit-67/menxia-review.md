# 门下省审议报告

> 审议对象：`.hermes/audit-67/verified-plan.md`（中书省 plan，247 行）
> 审议人：门下省 Reviewer（封驳官）
> 基线：`d1f37b7`（main HEAD，与 origin/main 同步，工作区干净，测试 107/107 全绿）
> 审议日期：2026-06-05

## 决定：**APPROVE-WITH-FIXES**

整体方向正确、分级清晰、证据扎实、PR 拆分合规，**未发现硬规则违规**。但有 3 个**实施前需补齐**的具体细节（不阻塞决策，要求中书省/执行者在落地前明确），加 2 个**提示项**（不阻塞，作为下一轮注意事项）。

---

## 问题清单

| # | 严重度 | 问题描述 | 建议处理 |
|---|---|---|---|
| 1 | 🟡 **需补齐** | H9/H10 plan 写"第二步操作直接带 `where({_id, _openid: openid}).update(...)` 一步走"，**但没说命中 0 行（updated===0）时返回什么**。当前旧实现两步走时区分 `book_not_found`（doc 不存在）和 `permission_denied`（归属不对）。合并成 atomic update 后这两类无法区分。 | 在 plan 中明确：`updated===0` 时统一返回 `{ok:false, code:'permission_denied', msg:'本子不存在或无权限'}`（沿用 moveWrong 第 46 / 64 行已有的合并文案），合并语义是"找不到归你的本子"。否则执行者会出现两个分支自由发挥。 |
| 2 | 🟡 **需补齐** | H8 用 `_.inc(±delta)` 替换 `count() + update()`，方向对，但**丢了原代码的"回正"语义**：旧代码每次都从 wrongs 表 `count()` 拿真实值，能纠正之前腐烂的 count；改成 inc 后 count 只会越累积越偏。plan 没提这个 trade-off。 | 在 plan 中补一句：若担心存量已腐烂，可在 `_.inc` 路径后保留一个低频(<1%) 的 fallback 走 count() 回正，或显式接受"放弃自愈、只保证未来不再腐"。请中书省决定哪种语义，写明在 PR 描述里。 |
| 3 | 🟢 **命名提示** | PR-F1 命名"契约层（`miniprogram/utils/`）"，但 PR-F2 内又改了 `miniprogram/utils/image-cache.js`（H1）。这违反 PR-F1 的命名定义。**不违反 AGENTS.md 硬规则**（硬规则只要求"PR-F 仅动 miniprogram/"，未细分 utils/pages），但内部一致性差，会让 reviewer 困惑。 | 二选一：① 把 H1 image-cache.js 挪到 PR-F1（同属 utils/，非常自然）；② 把 PR-F1 改名"NO_TERM_GRADES 去重"避免命名误导。建议方案 ①。 |
| 4 | 🟢 **下一轮提示** | Medium 33 项 plan 只核了 M1-11 + 抽查 M12-20，**M21-33 完全未提及**（11 项）。plan 在第 244 行已写"未深核"备注，但应在"⏸ 建议下一轮做"里也补一句"M21-33 待审"。 | 不阻塞本轮（本轮已批的 M1/M3/M6/M7/M8/M9/M10 都核过了）。下一轮启动时让中书省先把 M21-33 过一遍 input.md 原报告。 |
| 5 | 🟢 **PR 描述提示** | PR-B 改 `cloudfunctions/common/lib/image-mime.js` 新增 + sync-common 会改到多个 `_shared/` 子目录（每个 _shared 都会出现 image-mime.js diff）。AGENTS.md 第 15 行明示 `_shared/` 禁手改但 sync 产物例外。 | 在 PR-B 描述中强调一句："本 PR 内 `_shared/image-mime.js` 出现在 N 个云函数子目录均为 `npm run sync` 自动产物，已通过 `bash scripts/check-sync.sh`"，免得 reviewer 误判为越权改 `_shared/`。 |

---

## 抽查证据

### A. PR 拆分合规性

- **PR-B 文件清单**：6 个 `cloudfunctions/*/index.js` + 1 个新 `cloudfunctions/common/lib/image-mime.js` + sync 产物。**全在 cloudfunctions/ 边界内 ✅**。
- **PR-F1 文件清单**：`miniprogram/utils/constants.js` + `miniprogram/utils/grade.js`。**全在 miniprogram/ 边界内 ✅**。
- **PR-F2 文件清单**：utils/image-cache.js + components/knowledge-picker + 多个 pages/packageXxx。**全在 miniprogram/ 边界内 ✅**，但命名上与 PR-F1"契约层"重叠（见问题 #3）。
- **PR-T 文件清单**：仅 tests/。**纯测试 PR ✅**。

**结论：4 个 PR 均无跨 cloudfunctions/miniprogram 边界违规。**

### B. 核实证据强度

抽查 3 项标 FIXED / FALSE-POSITIVE 的依据：

- **H3 FIXED**：打开 `cloudfunctions/composeAndSave/index.js:103-142`。第 104-106 行确实是 `.where({total: _.lt(500)}).update({data:{total: _.inc(1)}})`，原子条件 inc。plan 描述准确 ✅。
- **H6 FALSE-POSITIVE**：打开 `cloudfunctions/setProfile/index.js`，第 7 行头注释明示"前端已无 AI 授权开关 / 年龄选择，ageGroup/aiConsent 不再受限翻转"。git log 中 commit `23cdd68`（AI 零打扰改造 — 删未成年/AI授权交互）和 `0119b8a`（隐私同意作为真闸门）确实存在 ✅。
- **H11 FALSE-POSITIVE**：打开 `miniprogram/utils/feature-flags.js:11`，确认 `aiChat: false,       // AI 对话暂未上线` ✅。

### C. CONFIRMED/PARTIAL 项的修复方案

- **H2 onQuickAdd 加 ≥5 闸门**：对照 `knowledge-picker/index.js`：onTap 第 58-61 行已有 `Object.keys(selected).length >= 5` + toast `'最多选 5 个知识点'`，可**原样复用**到 onQuickAdd（第 77-84 行）。文案一致 ✅。
- **H8 books schema 是否有可 inc 的 count 字段**：打开 `cloudfunctions/bookOps/index.js:97`，`add` 写入时 `count: 0`，**字段存在可 inc** ✅。但回正语义丢失，见问题 #2。
- **H9/H10 合并归属校验**：方向对，但 update 命中 0 行处理未写，见问题 #1。
- **H16 NO_TERM_GRADES 去重**：搜索全仓发现 utils/constants.js:20、utils/grade.js:5 各定义一份，grade-state.js:4 是从 grade.js re-export。**确为 2 处重复**（plan 第 94 行准确）。subject-picker/index.js:9 从 constants.js 引入——plan 改 constants.js 为 re-export 后 subject-picker 引入不变，向后兼容 ✅。

### D. 漏项 / 误判

- **16 个 H 项点名情况**：H1-H16 全部出现在 plan 第一段 ✅。
- **Medium M11 baidu URL FALSE-POSITIVE**：plan 理由"云函数 → 百度 HTTPS 直连无中间代理日志"+ "密钥在 env 不硬编码" 站得住。Baidu OAuth2 `client_credentials` URL 参数确为官方写法，**判定合理** ✅。
- **Low 抽查**：L5 setProfile 返回 patch — 已查 setProfile/index.js，patch 字段全在白名单（ageGroup/aiConsent/policyVersion/avatar/studentGrade/nickname/region/gender/hintDismissed），**无敏感字段泄漏**，plan 判 FALSE-POSITIVE 准确 ✅。
- **Medium M12-33 完全未深核**：plan 第三段"⏸ 建议下一轮做"提了 M12-20 部分，**M21-33 未列**——见问题 #4。

### E. 验收命令完备性

| PR | npm test | sync-common | 真机预览 | 新增测试 |
|---|---|---|---|---|
| PR-B | ✅ | ✅ `npm run sync && bash scripts/check-sync.sh` | — | 5 个新 test |
| PR-F1 | ✅ | — | — | 1 个新 test（静态扫描） |
| PR-F2 | ✅ | — | ✅ home/detail/success | 5 个新 test |
| PR-T | ✅ | — | — | 3 个新 test |

**全部 PR 都包含 npm test，PR-B 包含 sync 检查，无遗漏 ✅**。

---

## 给尚书省的执行须知（APPROVE 部分）

1. **强制要求在 PR 启动前**让中书省补齐问题 #1、#2 两点：
   - H9/H10：明确 `updated===0` 返回 `permission_denied`。
   - H8：明确"回正语义是否保留"，写入 PR 描述。
2. **建议**采纳问题 #3：把 H1 image-cache.js 从 PR-F2 挪入 PR-F1（PR-F1 改名也可，但更自然的是挪文件）。
3. **PR 顺序**按 plan 已写的 PR-B → PR-F2 → PR-F1 → PR-T 推进；PR-F1 / PR-T 体量小可合并发起。
4. **六部派单建议**：
   - PR-B 工作量最大（6 个云函数 + 新 lib + sync + 5 个测试），单独派一个执行子代理。
   - PR-F2 涉及 7-8 个前端文件 + 5 个测试，可派 1-2 个执行子代理。
   - PR-F1 + PR-T 可合并派给一个子代理。
5. **复审时重点核**：
   - PR-B：检查 `_shared/` diff 是否完全来自 sync 脚本（无手改）；`bash scripts/check-sync.sh` 必须 0 exit。
   - PR-F2：home.js setData 次数实测（新测试 `home-onshow-setdata-budget.test.js` 应有断言上限，比如 ≤2 次）。
   - 所有 PR：`npm test` 必须 107 → ≥112 全绿，且新增测试覆盖到改动点（不要只算行数不验语义）。
6. **禁区复核**：未触及 `vipOrder.ALLOW_MOCK_CONFIRM`、未触及 `wx-server-sdk` 版本号、未手改 `_shared/`、未改 AUDIT*/RELEASE_NOTES*/REPAIR_PLAN* 历史报告。**全部合规** ✅。
7. **AGENTS.md 第 23 行**写测试数是 47——本基线已是 107，远超快照；PR-B 完成后应是 112，PR-F1+F2+T 加齐应达 120 左右。complete 后顺手更新 AGENTS.md 测试数（非阻塞）。

---

## 给中书省的封驳意见（如未来 reject）

本轮不 reject。但若执行过程中发现以下情况，门下省保留二次封驳权：
- 若 PR-B 改 common/lib 后 sync 未跑或 check-sync 失败 → 立即封驳。
- 若任何 PR 出现跨 cloudfunctions/miniprogram 边界改动 → 立即封驳。
- 若新增测试只增加文件数不实际验证语义（如空 describe / 仅 `assert(true)`） → 复审封驳。
- 若 PR-F1 / PR-F2 之间出现同文件双重修改导致 merge 冲突 → 退回让中书省重排顺序。

---

## 备注

- 本审议**未跑 npm test / git diff**，按读 + 抽查证据方式审，符合"门下省只读不写业务代码"约束。
- 抽查 5 个文件（moveWrong/bookOps/setProfile/feature-flags/image-cache/composeAndSave/save-pipeline/knowledge-picker/success/print）+ git log 10 条，覆盖 A/B/C/D/E 五类要点各 1-3 个证据点。
- 报告写于 `/mnt/data/projects/huitiji-mp/.hermes/audit-67/menxia-review.md`。

DONE: .hermes/audit-67/menxia-review.md
