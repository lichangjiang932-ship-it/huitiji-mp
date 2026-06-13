# Release Notes · fix/grade-subject-bugs (PR #3)

> 修复 32 个逻辑 Bug，分 5 个 commit。

## TL;DR

用户反馈「错题保存后科目/年级和实际对不上」。审查后发现这是冰山一角，共找出 32 个相关 Bug，覆盖：

- 前后端 grade/subject 规范化口径不一致
- picker 默认值固定不读上下文
- AI 解析结果未持久化
- 查询条件漏 OR(gradeBase)
- VIP 重复扣月
- erase 越权 / 孤儿文件
- 消息空数组被本地 mock 污染
- accuracy 统计被 10k 上限截断
- 等等

修复后：32 / 32 全清，13 个测试全过。

---

## 必须知晓的行为变化

1. **VIP 续费基于现有到期日叠加**，不再每次从 now 起算（少送时间，更符合常理）
2. **subject-picker 不再有「初一/初二/初三」**：自动通过 GRADE_ALIAS 映射成「七/八/九年级」，历史数据查询透明兼容
3. **detail 默认显示擦除后的图**，右上角有「看原图 / 看擦除图」切换按钮
4. **bookOps 同名跨年级 book 不再 reused**：(name, subject, grade) 三元组才算同本
5. **空消息列表不再 fallback 到默认 mock**：用户云端真没消息时会看到空白
6. **DB schema 新增字段**：`wrongs.erasedFileID` —— 向后兼容

---

## Bug 清单（按 commit 分组）

### Commit A · 主线（用户原始诉求）`b3303c8`

| # | 描述 |
|---|---|
| #1 | preview.js picker 默认值固定「政治/高一/上学期」，不读 book / 全局年级 |
| #2 | detail.js aiAnalyze 不回写 AI 判定的 subject/title |
| #4 | addWrong 不以 book.subject/grade 为准 |
| #6 #16 | subject-picker 用「初一/二/三」与 grade-picker 不一致；默认值改「语文/七年级」 |

### Commit B · 查询一致性 `9790e86`

| # | 描述 |
|---|---|
| #3 #12 | bookOps add/rename 仅按 name 去重 → 改三元组 |
| #5 | book.js 学科 tab 切换不生效；缺「信息技术/其他」 |
| #7 | whereClause 严格等 → OR(grade, gradeBase) |
| #10 | searchWrongs subject=「全部」未兜底 |
| #11 | delWrong / moveWrong 不同步 book.count |

### Commit C+D · 杂项 `987ffbf`

| # | 描述 |
|---|---|
| #8 | 混合卷 paper.gradeBases 不被 home 查询命中 |
| #14 | generatePaper sort fallback 999 上限 |
| #17 | analysis mastery 推断未考虑 lastCorrect |
| #18 | shortLabel(不限年级) 显示空 |
| #19 | cleanRect 冗余 label |

### Commit E · 安全/数据 `79332d3`

| # | 描述 |
|---|---|
| #20 | markRead `r.stats.updated` 可能 undefined |
| #21 | **eraseHandwriting 完全缺权限校验**（越权下载/上传） |
| #22 | erased 图永远不清理（云存储孤儿） |
| #23 | print.js `_.in(wrongIds)` 100 条上限 |
| #24 | print.js 顺序与 paper.wrongIds 不一致 |
| #25 | messages 云端空时被本地 mock 污染 |
| #26 | vip 重复点击重复创建订单 |
| #27 | vipOrder.confirm 不校验过期 + 反复续费白送时间 |
| #28 | markRead 未登录场景没拦截 |
| #30 | aiAnalyzeWrong hint 无 prompt-injection 防护 |
| #31 | 擦除结果未回写 wrong，关闭页面就丢 |
| #32 | markRead 把本地 mock id 发到云端浪费调用 |
| #33 | listMine accuracy 统计被 skip<10000 截断 |

---

## 测试

```
$ for t in tests/*.test.js; do node "$t"; done
addWrong book override ok
book applyFilter ok
cloud call ok
cloud getAll pagination ok
detail AI persistence patch ok
detail AI subject patch ok
e1 security ok
e2-e5 ok
grade alias ok
grade ok
lazy loading config ok
preview picker init ok
where + bookOps + sync ok
```

13 / 13 PASS。新增 8 个测试覆盖本次修复。

---

## 部署步骤

### 小程序端

微信开发者工具「上传」→ 发体验版/正式版即可（无需额外步骤）。

### 云函数端（必须重新部署的 14 个）

```bash
export CB_ENV_ID=<你的云开发环境 ID>
./scripts/redeploy-cloudfunctions.sh
```

或者手动在开发者工具里 `cloudfunctions/` 目录右键 → 上传并部署：云端安装依赖。

涉及函数：
`addWrong, aiAnalyzeWrong, bookOps, composeAndSave, deleteAccount, delWrong, eraseHandwriting, generatePaper, listMine, markRead, moveWrong, searchWrongs, updateWrong, vipOrder`

---

## 数据迁移

无须迁移。所有兼容逻辑（GRADE_ALIAS、gradeBases OR 查询）在代码层兜底，历史脏数据可继续读出，新写入自动规范化。

如果想做一次性数据清理（推荐但非必须），可在云开发控制台执行：

```js
// 把所有 wrongs.grade 字段重新规范化
const _ = db.command;
await db.collection('wrongs').where({ grade: '初一上' })
  .update({ data: { grade: '七年级上', gradeBase: '七年级' } });
// 同理 '初二上' / '初三上' / '初一下' / '初二下' / '初三下' / '初一' / '初二' / '初三'
// books 集合同样处理
```

---

## Batch F · 第三轮 13 项（commit `89d5d2d`）

第二轮 perspective-taking 复盘后再扫，分 3 个子批。

### F-α 安全 + 数据一致性

| # | 描述 |
|---|---|
| F2 | detail.js AI 解析云写失败时本地 wrongList 同步补副本 |
| F6 | generatePaper 上传前清旧 exportFileID（云存储孤儿） |
| F7 | generatePaper 严格 `paper._openid === openid`，拒匿名 |
| F8 | addWrong 校验 imageFileID 路径含调用者 openid 或 tmp/，防链式越权读图 |
| F13 | composeAndSave 拒匿名 |

配套：`utils/cloud.uploadImage` 改 cloudPath 嵌 openid + `readyOpenid` 等首次 quickstart。

### F-α 性能

| # | 描述 |
|---|---|
| F1 | 新增 `updateWrongMany` 云函数，preview.bgOcr N 次串行 → 1 次 |
| F3 | image-cache 内存层 + 200ms debounce flush，setStorageSync → 异步 setStorage |
| F4 | home/profile/vip-privilege onShow 不再阻塞等 vipOrder.status |
| F5 | 新增 `utils/vip-cache.js` 5min TTL；vip.pay 成功后 clearVipCache |

### F-β 体验 + 假象清理

| # | 描述 |
|---|---|
| F9 | scan 删"查看批改"假饼按钮 |
| F10 | home 未读数同步云端 `messages.count({read:false})` |
| F11 | report 真写入 `reports` 集合 + 图片上传；失败本地 `__reports_pending` 兜底 |
| F12 | newbook 删死值 `trialLeft: 2` 假 UI |

### 新增云函数

- `cloudfunctions/updateWrongMany/` — 必须随 F1 部署

---

## Batch G · 第四轮 4-lens（commit pending）

新视角：视障 / 离线 7 天 / 微信审核员 / 6 个月后的新工程师

### 修复

| # | 修复 |
|---|---|
| G1 | 21 个 wxml 文件的图标按钮加 `aria-label`，视障用户可读 |
| G2 | home 增加消息入口（铃铛 + 未读红点 + `.sr-only` 文本），未读数终于有 UI 绑定（F10 漏修补完） |
| G5 | app.js 启动 3s 后自动 `flushPendingReports`，离线举报队列重传 |
| G6 | vip.js 加合规警告注释：上架前必须接 `wx.requestPayment` |
| G9 | 新增 `cloudfunctions/README.md`，列全 18 个函数职责/入参/出参/校验 |
| G11 | app.js env 字段注释切环境约定 |

### 新增工具

- `cloudfunctions/migrateGrade/` — 一次性数据迁移
  - 老 `'初一/初二/初三'` → `'七年级/八年级/九年级'`，补 gradeBase
  - **部署前必须把管理员 openid 加进 `ADMIN_OPENIDS`** 否则任何人都不能跑（安全默认）
  - 用法：控制台「云函数测试」`{ "op": "dry" }` 看 hit；`{ "op": "run" }` 真跑
- `miniprogram/utils/perf.js` — 性能埋点
  - dev/trial 自动 install，release 自动 noop
  - 拦截 `wx.cloud.callFunction` + `wx.setStorageSync` 计耗时
  - settings 长按版本号弹 Top12 报表
- `tests/E2E_CHECKLIST.md` — 真机回归清单（15 章节）

### 部署

```bash
export CB_ENV_ID=cloud1-d1g5fya62f7319918
./scripts/redeploy-cloudfunctions.sh  # 现在含 updateWrongMany + migrateGrade
```

### 测试

新增 `tests/g-perspective.test.js`，全部 **18/18 通过**。
