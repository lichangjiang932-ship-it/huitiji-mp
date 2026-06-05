# Audit-67 Round-2 · Medium 留尾核实（13 项）

> 生成于 2026-06-05。基线 `main @ 898cad4`（PR #10/#11/#12 已合）。
> 仅读源核实，不改业务代码。行号以当前仓库为准。

## 结论速览

| # | 锚点 | 结论 | 一句话 |
|---|---|---|---|
| M2 | wrong.js | **CONFIRMED** | refresh 无 seq 守护，快速切科目旧响应可覆盖新页 |
| M4 | shoot.js / erase.js | **FALSE-POSITIVE** | ctx 走直接赋值非 setData，无序列化损耗 |
| M5 | preview.js:361 | **CONFIRMED** | tMove 每帧 setData |
| M8 残留 | save-pipeline.js | **CONFIRMED（升 P1）** | 收集路径无 paperId 来源，success→print 拿不到卷 |
| M12 | — | **SOURCE_MISSING** | 67 项原文不在仓内，plan 无单项描述 |
| M13 | — | **SOURCE_MISSING** | 同上 |
| M14 | generatePaper | **已修 / FALSE-POSITIVE** | paperId 三段校验齐全 |
| M15 | — | **SOURCE_MISSING** | 同 M12 |
| M16 | packageTool | **已修** | 3 个分包已抽出 |
| M17 | utils | **PARTIAL** | 主包仍 28 utils/144K，残余可接受 |
| M18 | detail.js | **CONFIRMED** | 云写失败→本地 wrongList 降级逻辑重复 3 处 |
| M19 | 全仓 | **CONFIRMED** | 500/200/86400/50 等魔法数高频 |
| M20 | image-cache.js | **FALSE-POSITIVE（设计取舍）** | 注释已明示依赖 wx 临时区自动回收 |

---

## M2 — wrong.js 切换科目竞态 · **CONFIRMED**

`pickSubject`（`wrong.js:292-295`）切 tab 即 `this.refresh()`：

```
292  pickSubject(e) {
293    this.setData({ activeSubject: e.currentTarget.dataset.s });
294    this.refresh();
```

`refresh()`（`wrong.js:127-175`）在 `await C.ready()` + `C.getAll(...)` 网络段之后无条件
`this.setData({ rawList: list })`（`174`），全程**无 `_loadSeq`/generation 守护**
（`grep _loadSeq wrong.js` 空）。对比 detail.js M1 已加 seq 守护——此处缺失。

> 快速点「语文→数学」：语文请求若晚到，会把 `rawList` 刷回语文数据，而
> `activeSubject` 已是数学 → 列表与 tab 错位。窗口 = 一次网络往返。

**建议修复路径**：仿 detail.js `_loadSeq` 写法——`refresh` 入口 `const seq = ++this._refreshSeq`，
`await` 后 `if (seq !== this._refreshSeq) return` 再 setData；缓存命中分支同样校验。

---

## M4 — camera context 序列化损耗 · **FALSE-POSITIVE**

锚点 `pages/erase/erase.js` 已迁至 `packageTool/erase/erase.js`。两处都用**直接属性赋值**，
不经 setData：

```
shoot.js:44   this.data.ctx = wx.createCameraContext();
erase.js:53   this.data.cameraCtx = wx.createCameraContext();
```

`data` 里仅声明 `ctx: null` 占位，camera context 从不进入 setData → **无 data bridge 序列化**。
这正是规避序列化的正确反模式，审计描述与现状相反。无需修复。

---

## M5 — preview.js tMove 每帧 setData · **CONFIRMED**

`tMove`（`preview.js:361-370`）在每个 touchmove 帧都 setData：

```
364    if (this.data.mode === 'annotate') {
365      const s = { ...this.data.curStroke, points: [...this.data.curStroke.points, [t.x, t.y]] };
366      this.setData({ curStroke: s });
369    this.setData({ curRect: H.rectFromPoints(...) });
```

annotate 模式还每帧重建整条 points 数组（O(n) 拷贝 × 每帧）。高频拖动时 setData
洪泛是经典卡顿源。

**建议修复路径**：tMove 内节流——用 `this.data` 暂存当前 rect/stroke，配合
`wx.nextTick` 或 16ms 时间戳合并；矩形框选只需 tEnd 落库，移动期可改用 canvas 或
节流 setData（≤30fps）。与 plan 记载的 v0.5 preview behaviors 拆分一并做。

---

## M8 残留 — success→print 无 paperId 来源 · **CONFIRMED（升 P1）**

success.js 已具透传能力（`success.js:18` 读 paperId，`33` goPrint 拼接），但**唯一**
跳转 success 的上游 `save-pipeline.js:137-146 routeAfterSave` 构造的 query 里没有 paperId：

```
144    const q = `?count=${rectCount}&bookId=all&subject=...&grade=...`;
145    wx.redirectTo({ url: '/packageHelp/success/success' + q });
```

错题收集落库链路（`save-pipeline.js`）只存 wrongs，**全程不创建 paper**，故无 paperId
可传。success 页「去打印」在此路径下必然缺卷 → print 页报「试卷不存在」。

> 结论：确认收集路径无 paperId 来源。按任务书要求**升级为 P1 残留**，需 round-2 做产品/
> 架构设计决策：要么收集成功页不出「打印」入口（只保留「去错题本」），要么收集后
> 顺带 composeAndSave 出一份默认卷再透传 paperId。

**建议修复路径**：优先方案 A——success 页在 `paperId` 为空时隐藏 goPrint 按钮（最小改动，
消除白屏）；方案 B 留产品定夺是否自动组卷。

---

## M12 / M13 / M15 — **SOURCE_MISSING**

第三方 67 项审查报告原文**不在仓内**（仓内 AUDIT*.md 均为 audit2/audit3 体系，编号口径
不同）。`verified-plan.md` 把 Medium 第 12-20 项压成一行（§113），从未单列 M12/M13/M15
的文件锚点与描述。无原文可核实。详见 `m21-m33-source-missing.md`。

---

## M14 — generatePaper paperId 校验缺失 · **已修 / FALSE-POSITIVE**

`generatePaper/index.js:348-365` 校验三段齐全：

```
352  if (!paperId) return { ok:false, code:'missing_param', msg:'缺 paperId' };
362  const pr = await db.collection('papers').doc(paperId).get().catch(() => null);
364  if (!paper) return { ok:false, code:'not_found', msg:'paper 不存在' };
365  if (paper._openid !== openid) return { ok:false, code:'permission_denied', msg:'无权限' };
```

缺参、不存在、越权三态都拦。另有 `assertNotDeleting` + rate-limit。无校验缺失。

---

## M16 — packageTool 子包整理 · **已修**

`git log` 证实分包已落地：`7c3b21b`（抽 packageHelp）、`230a1e2`（再抽 packageTool 9 页）、
`5b9761b`（分包整理）、`4b68a75`（补漏删）。`app.json` 现有 3 个 subPackages
（packageHelp / packageTool / packageMore）。子包整理已完成，无残余。

---

## M17 — utils 主包瘦身 · **PARTIAL**

`miniprogram/utils/` 现 **28 个 .js / 144K**，仍全部在主包。部分页面级逻辑已随分包
外迁（preview/helpers、packageTool 各自 helpers），但 utils 公共层未拆。

> 判断：utils 是跨分包共享的契约层（cloud/grade/err-msg/constants 等），**主包驻留是
> 合理的**——分包无法 require 主包外的兄弟分包，公共 util 放主包是平台约束下的正解。
> 144K 体量不触发主包超限风险。结论 PARTIAL：可选瘦身但非必须，优先级低。

---

## M18 — detail.js 重复降级逻辑 · **CONFIRMED**

「云写失败 → 写本地 wrongList」模式在 detail.js 重复 **3 处**，结构高度雷同：

- `313-326`（aiAnalyze catch）：`getStorageSync('wrongList')` → `findIndex` → `list[idx]={...}` → `setStorageSync`
- `392-403`（_recordPractice catch）：同上
- `511-516`（_selfEvalPractice catch）：同上

**建议修复路径**：抽 `utils/local-wrong.js` 暴露 `patchLocalWrong(id, patch)`，三处 catch
统一调用；同时可被 wrong.js batchDelete 本地降级复用。纯重构，行为不变。

---

## M19 — 魔法数字 · **CONFIRMED**

`miniprogram/**/*.js` 高频数字字面量（出现次数）：

| 数值 | 次数 | 含义 |
|---|---|---|
| `500` | 26 | wrongs/papers 列表上限（getAll cap） |
| `50` | 17 | 截断/留白/分页等混用 |
| `200` | 8 | books 上限 / 缓存条数 / limit |
| `86400` | 5 | 一天毫秒数 |

`500`/`200`/`86400` 语义明确且跨文件重复，散落硬编码易漂移。

**建议修复路径**：在 `utils/constants.js` 增 `LIST_CAP=500 / BOOK_CAP=200 / DAY_MS=86400000`，
替换各页硬编码；`50` 含义杂不强求统一。低优先级清理。

---

## M20 — image-cache 磁盘回收 · **FALSE-POSITIVE（设计取舍）**

`image-cache.js:8-13` 注释已明示：TTL 只删内存 url→path 映射，**不调 unlink 清磁盘**，
因 tempFilePath 在 wx 临时区由微信自动回收；TTL 真正作用是远端文件被替换时让端上重拉。
`MAX_CACHE_ITEMS=200` LRU（`38-47`）裁掉一半旧 key。

> 无磁盘泄漏风险（平台托管临时区）。设计取舍已文档化且合理，无需修复。
