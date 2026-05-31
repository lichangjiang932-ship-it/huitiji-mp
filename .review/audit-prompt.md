你是 10 年资深全栈工程师 + 微信小程序架构师，正在做**最后一轮上线前代码审查**。

## 任务

审查 huitiji-mp 仓库从 `6f89603` 到 `HEAD (aa0ebbe)` 这 5 个 commit 的所有改动，找出**残留问题**。重点是上线风险、回归隐患、与项目铁律的冲突。**不要复述代码做了什么**，只列 issue。

## 工作目录

`/home/azureuser/projects/huitiji-mp`（已 `git pull` 到 origin/main）。

## 必读（按顺序）

1. `AGENTS.md`（项目硬规则、禁区、风格约定、历史教训）
2. `.review/recent-commits.log`（5 个 commit 的标题 + 正文）
3. `.review/recent-changes.diff`（完整 2096 行 diff，最高优先级）
4. `.batch-report.md`（最近一批修复的自我说明，含决策变更）
5. 对每个改动文件，**用 Read 工具读完整文件**理解上下文（不要只看 diff hunk）

## 评审维度（每项独立打分，每个问题必须举证 file:line）

### A. 与 AGENTS.md 铁律的冲突
- `cloudfunctions/<fn>/_shared/` 是否被手改？（应只由 `npm run sync` 生成）
- 新云函数是否进了 `scripts/sync-common.sh` 的 TARGETS？
- 服务端是否还用 `throw { code, msg }` 契约？前端有没有用 `friendly()`？
- 新错误 code 是否同步加进了 `miniprogram/utils/err-msg.js` 的 CODE_MAP？
- 有没有新增 `console.*`（eslint --max-warnings 0 会拦）？
- 限流是否走 `rate_limit` 集合，没用 in-memory Map？
- AI 输出有没有过 `secCheck`？minor + aiConsent 双层闸门有没有破？

### B. 后端云函数（cloudfunctions/addWrong、aiAnalyzeWrong、composeAndSave、delWrong）
- 事务/原子性：`book.count` 原子更新、批量删除是不是真原子？失败回滚有没有？
- 并发/幂等：同一用户并发调用会不会重复扣 / 重复加 / 脏写？
- 越权：openid 校验、path-guard、fileID 鉴权下载是不是都过了？
- 错误传播：catch 里有没有吞异常变 silent fail？
- DB 索引前提：新查询用了什么字段过滤，集合上有没有索引？

### C. 前端页面（detail / home / preview / profile / settings / wrong）
- 删除 `pages/hint/` 后，有没有别的页面/组件还 `wx.navigateTo` 引到？`app.json` 同步了吗？
- 新增 `miniprogram/utils/export-wrongs.js` 的实现：内存峰值、URL revoke、错误兜底？
- `image-cache.js` / `streak.js` 改动：缓存失效逻辑、首次启动、降级路径？
- 死按钮、死卡修复有没有引入新的死链？wxml 删 block 后样式有无孤儿？
- 「我的成就可点开」交互：弹窗 / 跳转目标页面是否存在？无网络/未登录态怎么表现？

### D. 测试新增（7 个新 .test.js）
- 覆盖是不是真的覆盖（不是 mock 一切再断言 mock 自己）？
- `tests/sync-common-targets.test.js` 之前的空目录 bug（见 SKILL.md huitiji-mp-project）现在还存在吗？
- 新测试有没有 happy-path-only？边界 / 异常分支覆没覆？
- `tests/where-bookops-sync.test.js` 改了 2 行，改了什么、合理吗？

### E. 跨区域一致性
- 后端新 code → 前端字典同步了吗？
- 共享 lib (`common/lib/`) 改了 → 所有 `_shared/` 镜像都跟新了吗？跑 `bash scripts/check-sync.sh` 验证
- 服务端 schema 变化（如 book.count 字段）有没有 docs/SCHEMA.md 同步？

### F. 上线风险
- 有没有埋藏的硬编码 URL / 测试 openid / TODO / `// TEMP` 注释？
- 灰度/回滚路径：这批改动如果出问题，能不能只回滚云函数侧或只回滚前端侧？
- 性能：新增的查询/循环里有没有 O(n²)、未限流的并发 wx.cloud.callFunction？

## 输出格式（严格遵守，写到 `.review/audit-report.md`）

```markdown
# 上线前代码审查报告

**审查范围**：`6f89603..aa0ebbe`（5 commits, 38 files, +1331/-155）
**审查日期**：2026-05-31
**审查人**：claude-opus-4-7（headless 审查）

## 结论速览

- **P0（必修，会炸生产）**：N 个
- **P1（强烈建议，影响体验/可维护性）**：N 个
- **P2（可延后，技术债 / 风格）**：N 个
- **测试结论**：(npm test 跑过结果 + 信心度)
- **上线建议**：GO / NO-GO，一句话理由

## P0 问题

### P0-1 [标题]
- **文件**：`path/to/file.js:LINE`
- **现象**：（一两句，含证据代码片段 3-10 行）
- **风险**：（具体后果，不要"可能会出问题"这种废话）
- **修复**：（具体改法，几行 diff 草图）

### P0-2 ...

## P1 问题

(同上格式)

## P2 问题

(同上格式，可以稍简)

## 与 AGENTS.md 铁律的偏离

(按铁律逐条核对，符合的说"OK"，违反的说明)

## 测试覆盖盲区

(列举 diff 中未被新测试或现有测试覆盖的关键分支)

## 上线 checklist 建议

- [ ] ...
- [ ] ...
```

## 强制要求

- **每个问题必须 file:line + 原代码片段**（5-10 行）作为证据
- **至少举出 8 个 issue**（P0/P1/P2 加起来）；如果代码真的几乎没问题，明确说"未发现 P0/P1，仅 N 个 P2"
- **报告字数 2500-5000 字**
- **不要复述 commit 做了什么**，只列遗留问题
- **若发现某条 AGENTS.md 铁律没违反，简短说"OK"即可**，不要展开夸赞
- 不要瞎编：举证必须能在文件里查到

写完文件，最后回复 `DONE: .review/audit-report.md`。
