# Audit-67 Round-2 · 顶层汇总

> 生成于 2026-06-05。基线 `main @ 898cad4`（PR #10/#11/#12 已合，122/122 测试绿）。
> 仅核实不修改。详见 `medium-survey.md` / `low-survey.md` / `m21-m33-source-missing.md`。

## 一句话结论表

| # | 锚点 | 结论 | 备注 |
|---|---|---|---|
| **M2** | wrong.js | **CONFIRMED** | refresh 无 seq 守护，切科目竞态 |
| M4 | shoot/erase.js | FALSE-POSITIVE | ctx 直接赋值非 setData |
| **M5** | preview.js:361 | **CONFIRMED** | tMove 每帧 setData |
| **M8 残** | save-pipeline.js | **CONFIRMED（P1）** | 收集路径无 paperId 来源 |
| M12/M13/M15 | — | SOURCE_MISSING | 67 项原文不在仓 |
| M14 | generatePaper | 已修 | paperId 三段校验齐全 |
| M16 | packageTool | 已修 | 3 分包已抽 |
| M17 | utils | PARTIAL | 主包驻留合理，可选瘦身 |
| **M18** | detail.js | **CONFIRMED** | 本地降级逻辑重复 3 处 |
| **M19** | 全仓 | **CONFIRMED** | 500/200/86400 魔法数 |
| M20 | image-cache.js | FALSE-POSITIVE | 设计取舍已文档化 |
| M21–M33 | — | SOURCE_MISSING | 13 项无描述 |
| L1/L2/L6+12 | 多处 | Low-no-action | 无升级 |
| L3/L4 | detail/settings | 已修 | round-1 顺手修 |
| L5 | setProfile | FALSE-POSITIVE | 字段白名单 |

## 计数

- **CONFIRMED（Medium+Low）**：**5** — M2、M5、M8残、M18、M19（Low 0 项）
- **FALSE-POSITIVE / 已修**：**7** — M4、M14、M16、M20、L3、L4、L5
- **PARTIAL**：1 — M17
- **SOURCE_MISSING**：16 — M12、M13、M15、M21–M33

## ⚠️ 高优先级提示

- **M8 残留升 P1**：错题收集成功页「去打印」在收集链路下必然缺 paperId →
  print 报「试卷不存在」。属可见功能缺陷，需 round-2 做设计决策（隐藏入口 or 自动组卷）。
  其余 CONFIRMED 项均为性能/码味，无安全或数据丢失。

## 推荐 round-2 修复批次

### 批次 R2-A · 前端竞态与性能（`miniprogram/pages/`）
- **M2** wrong.js refresh 加 `_refreshSeq` 守护（仿 detail.js M1）
- **M5** preview.js tMove 节流（与 v0.5 preview behaviors 拆分合并做）
- 验收：`npm test` + 真机走 wrong 切科目 / preview 拖拽

### 批次 R2-B · 收集页打印入口收口（P1，须先定产品）
- **M8 残** success.js paperId 空时隐藏 goPrint 入口（方案 A 最小改动）
  或收集后自动 composeAndSave 透传 paperId（方案 B，待产品定）

### 批次 R2-C · 纯重构清理（低优先，可选）
- **M18** 抽 `utils/local-wrong.js` 统一本地降级
- **M19** constants.js 增 `LIST_CAP/BOOK_CAP/DAY_MS` 替换魔法数

### 不做 / 阻塞
- M4/M14/M16/M20、L3/L4/L5：FALSE-POSITIVE 或已修，**不做**
- M17：主包驻留合理，**不做**
- M12/M13/M15/M21–M33（16 项）：**SOURCE_MISSING**，须先取回 67 项原文方可推进
