# 质量审查 backlog（2026-06-24，资深视角）

> 一次全仓库质量审查的结论 + 跟进状态。已落地项标注 PR，未落地项标注「为何先不做 / 何时做」。
> **次序原则**：先把在途 5 个 PR 合入 main（清掉分支债），再在干净基线上做剩余项——
> 现在并行做会与在途分支改同一批文件、或全仓库 lint 规则冲突。

## 强项（基线，勿误改）
后端 `vip-gate` / `path-guard`(段精确) / `rate-limit`(DB 多实例) / `quota`(原子+退款) / `text-sec`(NFKC+注入防御+msgSecCheck) / 支付幂等成熟；前端竞态守护(`_loadSeq`/`_refreshSeq`)、本地缓存+云端降级、routes/brand 单源；`console.*`=0、无密钥泄漏、CI 跑 lint+sync+测试。

## 已落地
- **#5 error.js 死代码**（`friendly/handle/wrap` 是 err-msg.js 的劣化死副本）→ PR #31。
- **#6 错因名映射**：经核 `export-wrongs.js` 已 delegate `knowledge-data.errorNameOf` 单源，`mastery` 的是惩罚值非名字副本——**无真重复，不需改**。
- **#7 列表 rawList 移出 data**（wrong/book，避免大数组过 IPC）→ PR #33。
- **path-guard `answer` 前缀**（否则 AI 答案比对/题库永不触发）→ PR #29。

## 待办（合并 5 个 PR 后做）

### P1
- **#1 错误可观测性**：全项目 414 个 `catch` 仅 ~7% 有日志，144 个完全空 `catch(e){}`。线上故障静默。
  - 修：降级路径至少 `reportLocal`/`Log.warn`；可加一个读取 `__err_log` 的简易错误看板。
  - 为何先不做：涉及的文件大量与在途分支（shoot/preview/detail/aiAnalyzeWrong…）重叠，合并前做会冲突；且应在最终合并树上一次做完，避免两遍。
- **#2 测试金字塔倒置**：156 测试约 61% 是 `readFileSync`+正则断言源码，UI/E2E 零覆盖（核心 pure utils 已有行为测试；缺的是页面 setData 流程 + 云函数行为）。
  - 修：核心云函数逻辑补行为测试；UI 关键路径加开发者工具自动化或人工冒烟清单；静态断言降为接线检查。
- **#3 巨型单文件**：detail.js 820 / generatePaper 722 / preview.js 694 / wrong.js 646 / home.js 563（aiAnalyzeWrong 已拆 1115+693 见 PR #30）。
  - 修：按职责拆（detail 的 AI/图片/复习排期；preview 的 crop/annotate/save——AGENTS 已 defer，债在）。

### P2
- **#4 无设计令牌**：wxss 211 个 hex 硬编码、零 CSS 变量（主色 #3ec28f 116 次）。
  - 修：app.wxss 抽颜色/圆角/阴影变量单源（step1 定义可先做，但 step2 替换各 wxss 与在途分支冲突，须合并后）。
- **#8 `_shared` 重复 360 份**（15 lib × 24 函数）：微信云函数限制使然，改 1 个 common = 24+ 文件 diff（CI check-sync 兜）。长期可构建期打包。
- **#11**：14 处 `==/!=`（多为 `!=null`）→ 开 eslint `eqeqeq` 并修全仓库。**必须合并后做**：提前开规则会让在途分支 CI 因其代码里的松散相等而红。答案图 base64 前无尺寸上限（compressed 照片风险低）。

## 非代码（上线前法务/运营闭环）
- **#10**：「零打扰」+ AI 默认对未成年人全开（《未成年人网络保护条例》风险敞口，产品/法务复核）；`utils/contact.js` `ICP:''` 空（小程序需备案）。

## 在途 PR 合并次序
`#31 → #32 → #33 → #29 →（#29 合后 #30 base 自动切 main）→ #30`。前 4 个互不重叠、顺序随意；#30 最后。
