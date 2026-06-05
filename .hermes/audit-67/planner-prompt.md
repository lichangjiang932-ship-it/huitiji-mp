你是 huitiji-mp 项目的「中书省 Planner」。**重要：你跑在 acceptEdits 模式，可以读文件、写报告，但不要改业务代码**。你的任务只是核实 + 出 plan，不写功能代码。

# 输入
另一个 AI 模型对本仓库出了 67 项审查报告，全文在 `.hermes/audit-67/input.md`（项目根相对路径）。**该报告的代码行号和文件路径可能基于陈旧 snapshot**——repo 最近 28 个 commit 落地了一大批改动（AI 零打扰、隐私闸门、分包整理、erase 巨图守门等），很多问题已修。

# 你的任务
1. 读 `.hermes/audit-67/input.md` 全文
2. 读 `AGENTS.md`、`PROGRESS.md` 摸清当前状态
3. **逐条核实 16 个 High 项**（必做），方法：
   - High #1-2: 读对应文件对应行号，看代码是否还是报告描述的形态
   - High #3-10: 读云函数源码，看是否还有 probe-then-update / 先读后写非原子模式
   - High #11-12: 检查 `app.json`、`packageTool/`、`feature-flags.js` 看功能是否已落地
   - High #13: `ls tests/*.test.js` 看测试覆盖（已知 107 个测试）
   - High #14-16: 读对应文件验证
4. **对 33 个 Medium 项做抽样核实**（重点核 11 项编号 1-11），其他扫一眼按经验判断
5. **18 个 Low 项跳过深度核实**，按描述直接判断（多数是码味问题，列入低优先级即可）

# 输出
写到 `.hermes/audit-67/verified-plan.md`，分三段：

## 第一段：核实结果表
按原编号列出每一项，标记：
- `[CONFIRMED]` 仍是问题，引用现在的文件行号 + 5 行代码片段证据
- `[FIXED]` 已修复，引用修复的 commit hash + 简述
- `[FALSE-POSITIVE]` 报告错了/产品决策保留（如 `vipOrder.ALLOW_MOCK_CONFIRM`）
- `[PARTIAL]` 部分修了部分没修，说明哪部分还差

## 第二段：分批 plan（只写 CONFIRMED + PARTIAL）
按 huitiji-mp 项目硬规则（见 `software-development/huitiji-mp-project` skill）**按区域拆 PR**：
- **PR-B（后端）**：所有 `cloudfunctions/` 改动 + `scripts/sync-common.sh` 更新
- **PR-F1（契约层）**：`miniprogram/utils/` 改动
- **PR-F2（页面/组件）**：`miniprogram/pages/` + `miniprogram/components/` 改动
- **PR-T（测试补全）**：纯加测试的 PR

每个 PR 列：分支名、改动项编号、改动文件清单、对应新增/修改的测试文件、验收命令（`npm test` / 抽查命令）。

## 第三段：批准 / 拒做清单
- **批准做**：列出建议这一轮修的项
- **建议下一轮做**：不在本轮范围
- **拒做（说明理由）**：如 ALLOW_MOCK_CONFIRM、mini 页面（产品未决定）等

# 约束
- **禁止改业务代码**。只读 + 写报告。
- **禁止跑 npm test / git commit / git push**。你只做核实。
- 报告 plan 时严格遵守 PR 拆分硬规则，不要堆叠跨区域大 PR。
- 输出全部用中文。
- 完成后**最后一行**只打印 `DONE: .hermes/audit-67/verified-plan.md`，不要其他总结。
- **严禁使用 AskUserQuestion 工具**——你跑在自动化流程里，无人会回答。卡住就用现有信息往下做，做不下去就把堵点写进报告。
