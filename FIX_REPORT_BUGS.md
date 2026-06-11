# Bug 修复报告 — 2026-06-11

> 排除 VIP 和隐私协议后，对全量代码审查发现的逻辑问题、UI bug、竞态条件等问题的修复记录。

---

## 高危修复

### H1 — detail.wxml "无图片"始终显示

**文件**: `miniprogram/pages/detail/detail.wxml:71-72`

**问题**: `wx:else` 与上方图片链断裂，`imgLoadErr=false` 时"无图片"永远渲染，即使图片加载成功。

**修复**: `wx:else` → `wx:elif` 检查所有图片源均为空。

```xml
<!-- 修复前 -->
<view wx:if="{{imgLoadErr}}" class="img-err muted">图片加载失败 · 点击重试</view>
<view wx:else class="no-img muted">无图片</view>

<!-- 修复后 -->
<view wx:if="{{imgLoadErr}}" class="img-err muted">图片加载失败 · 点击重试</view>
<view wx:elif="{{!item.localImg && !item.imageFileID && !item.tempPath}}" class="no-img muted">无图片</view>
```

---

### H2 — _selfEvalPractice 不更新艾宾浩斯复习计划

**文件**: `miniprogram/pages/detail/detail.js:594-621`

**问题**: `_selfEvalPractice`（自评练习）只更新 `practiced`/`lastCorrect`，未调用 `refreshReviewPlan`，导致自评题目的 `nextReviewAt`/`reviewIntervalIndex` 不更新，复习时间表完全失效。

**修复**: 添加 `refreshReviewPlan(item, correct)` 调用，将 review 结果写入 patch 和 setData，与 `_recordPractice` 保持一致。

---

### H3 — 离线删除假成功

**文件**: `miniprogram/pages/wrong/wrong.js:418-443`, `miniprogram/pages/book/book.js:156-176`

**问题**: 云调用失败时本地删除但显示"已删除"，联网后数据复活，用户以为删掉了。

**修复**: toast 提示区分云端/本地：
- 云端成功: `"已删除 N 道"`
- 云端失败: `"已从本地删除 N 道，联网后同步"`

---

### H4 — _withCount/_signBookCoverImages 异常崩溃首页

**文件**: `miniprogram/pages/home/home.js:214,253`

**问题**: `_withCount` 和 `_signBookCoverImages` 在 `_loadBooks` 的 try/catch 外，异常通过 `Promise.all` 导致整个首页崩溃。

**修复**: 两个调用各自包裹独立 try/catch，异常时降级保留原始数据。

```js
// 修复前
books = await this._withCount(books);
await this._signBookCoverImages(allList);

// 修复后
try { books = await this._withCount(books); } catch (_) {}
try { await this._signBookCoverImages(allList); } catch (_) {}
```

---

### H5 — book.js 移动错题 .get() 截断20条

**文件**: `miniprogram/pages/book/book.js:182`

**问题**: `openMoveSheet` 使用 `.get()`（默认限制20条），20+笔记本用户找不到目标笔记本。

**修复**: 改用 `C.getAll()` 分页获取全部。

---

### H6 — newbook.js 排序列表截断20条

**文件**: `miniprogram/packageMore/newbook/newbook.js:132`

**问题**: `openSort` 同样使用 `.get()` 截断20条，20+笔记本用户无法排序。

**修复**: 改用 `C.getAll()` 分页获取全部。

---

## 中等修复

### M1 — "全选"只选窗口30条

**文件**: `miniprogram/pages/wrong/wrong.js:462-471`, `wrong.wxml:76`

**问题**: `toggleAll` 操作 `this.data.list`（窗口子集），用户有200条但只选30条。

**修复**: `toggleAll` 改为操作 `this._filtered`（全集），WXML 按钮文本改为 `filteredCount` 判断，JS 新增 `filteredCount` data 字段。

---

### M2 — _todayKey() 日期未补零

**文件**: `miniprogram/pages/home/home.js:167-170`

**问题**: 输出 `"2026-6-5"` 而非 `"2026-06-05"`，与 `streak.js` 的 `localDateKey()` 格式不一致，跨模块对比会失败。

**修复**: 添加 `String(...).padStart(2, '0')` 补零。

---

### M3 — reviewOverdue 离线残留旧值

**文件**: `miniprogram/pages/home/home.js:158-159`

**问题**: `_loadReviewStats` 失败返回 `{}`，`merged` 不含 `reviewOverdue`，旧值残留导致复习横幅显示过时数据。

**修复**: catch 返回 `{ reviewOverdue: 0, reviewUpcoming: 0, reviewMsg: '' }`。

---

### M4 — profile.js VipCache 回调竞态

**文件**: `miniprogram/pages/profile/profile.js:38-40`

**问题**: 每次 `onShow` 触发异步 VipCache 回调，快速切换页面时旧回调覆盖新状态。

**修复**: `_vipSeq` 序列守卫，只有最新 `onShow` 的回调才执行 `setData`。

---

### M5 — preview.js 直接 this.data 赋值

**文件**: `miniprogram/pages/preview/preview.js:142-147`

**问题**: 直接写 `this.data` 不触发渲染。

**修复**: 添加注释说明这是有意的性能优化——所有调用方紧接 `setData`，中间状态不需触发渲染。

---

### M6 — CameraContext 存入 this.data

**文件**: `miniprogram/pages/shoot/shoot.js:45,77,82`

**问题**: 非序列化原生对象存入响应式系统，可能导致性能问题。

**修复**: `this.data.ctx` → `this._ctx`。

---

### M7 — book.js 每次 onShow 全量查询

**文件**: `miniprogram/pages/book/book.js:45-47`

**问题**: 每次页面可见都发起全量云端查询，频繁切换产生明显卡顿。

**修复**: 添加 `_dirty` 脏标记，仅在数据变更后重新查询，返回时直接用缓存渲染。在 `batchDel`/`moveTo` 操作中设置 `_dirty = true`。

---

### M8 — wx.showModal 无 fail 回调

**文件**: `miniprogram/pages/book/book.js:165-170`

**问题**: `wx.showModal` 失败时 Promise 永不 resolve，UI 冻结。

**修复**: 添加 `fail() { res({ confirm: false }); }`。

---

### M9 — secCheck 网络错误静默放行

**文件**: `miniprogram/packageMore/profile-edit/profile-edit.js:61`

**问题**: `.catch(() => null)` 使网络错误时安全检查被绕过。

**修复**: 检测到 `sec` 为 null 时显示 toast `"安全检测暂不可用，联网后将复核"`。

---

### M10 — 报告部分图片失败丢弃全部

**文件**: `miniprogram/packageHelp/report/report.js:88-96`

**问题**: `some(!fileID)` 导致1张失败时全部丢弃（含已成功的 fileID）。

**修复**: 分离逻辑——已成功的 fileID 直接入库，仅失败图片排队重试。

---

### M11 — review-plan 缓存 total=0

**文件**: `miniprogram/packageTool/review-plan/review-plan.js:203`

**问题**: insight 未加载时 `this.data.insight` 为 null，缓存 `total: 0`，后续每次访问都显示"数据过时"。

**修复**: fallback 到 `(wx.getStorageSync('wrongList') || []).length`。

---

### M12 — _loadSiblings 无序列锁

**文件**: `miniprogram/pages/detail/detail.js:203-226`

**问题**: 快速翻页时旧请求覆盖新请求的 siblings 数据。

**修复**: 添加 `_sibSeq` 序列锁，await 后比对序号，落后则丢弃。

---

### M13 — _recordPractice 未 await

**文件**: `miniprogram/pages/detail/detail.js:526-529`

**问题**: 快速连点"会了"/"还要练"导致并发云端写入顺序错乱。

**修复**: 添加 `_practicing` 防抖锁，`finally` 释放。

---

### M14 — 知识点选项不按科目过滤

**文件**: `miniprogram/pages/wrong/wrong.js:393-407`

**问题**: `_loadKpOptions` 不带 subject/grade 过滤，数学页面显示语文/英语知识点。

**修复**: 添加 subject 和 grade where 条件。

---

### M15 — cloud.js ready() 超时返回 undefined

**文件**: `miniprogram/utils/cloud.js:19-31,37-47`

**问题**: 超时时 resolve 空值，调用方不检查直接发云调用产生模糊错误。

**修复**: 超时改为 `reject(new Error('cloud_init_timeout'))`。`readyOpenid` 同理。

---

### M16 — messages.js fmt() 未来时间戳"-1天前"

**文件**: `miniprogram/packageMore/messages/messages.js:39-46`

**问题**: 服务器时钟偏差时 `diff` 为负数，显示荒谬的"-1天前"。

**修复**: `diff < 0` 返回"刚刚"。

---

### M17 — docs.js 无 loading 指示

**文件**: `miniprogram/pages/docs/docs.js:10-14`, `docs.wxml`, `docs.json`

**问题**: `C.ready()` 轮询最长3秒，页面空白无反馈。

**修复**: 添加 `loading` 状态 + skeleton 骨架屏组件。

---

### M18 — ageGroup 可随意切换

**文件**: `cloudfunctions/setProfile/index.js:48-53`

**问题**: 未成年用户可通过 API 直接切换为成年，绕过 tombstone 机制。

**修复**: 当 `cur.ageGroup === 'minor' && event.ageGroup === 'adult'` 时静默拒绝。

---

### M19 — syncStreak 无服务端限频

**文件**: `cloudfunctions/syncStreak/index.js:56-60`

**问题**: 唯一没有服务端限频的写入函数，恶意客户端可无限刷 streak。

**修复**: 添加 `RL.allow(db, 'syncStreak:' + openid, 60_000, 20)` 限频（60秒20次）。

---

### M20 — 退出提示显示"0条反馈"

**文件**: `miniprogram/pages/settings/settings.js:97-101`

**问题**: `pendingReports=0` 时仍显示"0 条未发送反馈"。

**修复**: 按数量条件拼接，0 时不显示该部分。

---

### M21 — 科目名未 URL 编码

**文件**: `miniprogram/packageTool/papers/papers.js:29`

**问题**: 科目名直接拼接 URL，特殊字符会断链。

**修复**: 添加 `encodeURIComponent(name)`。

---

### M22 — analysis.js 日期反转循环91次

**文件**: `miniprogram/packageTool/analysis/analysis.js:95-102`

**问题**: start > end 时 break 条件永远不匹配，产生91条垃圾数据。

**修复**: 循环前添加 `if (start > end) { const tmp = start; start = end; end = tmp; }`。

---

### M23 — home.js VipCache 回调竞态

**文件**: `miniprogram/pages/home/home.js:88-90`

**问题**: 与 M4 相同，VipCache 回调在页面销毁后仍可能触发 setData。

**修复**: 添加 `onUnload() { this._unloaded = true; }`，回调中检查 `!this._unloaded`。

---

## 低危修复

### L2 — side-drawer URL 硬编码

**文件**: `miniprogram/components/side-drawer/index.js`

**修复**: 导入 `routes.js`，使用 `R.shootExtract()` / `R.wrongCompose()`。

### L13 — wrong.js goShoot 硬编码

**文件**: `miniprogram/pages/wrong/wrong.js:416`

**修复**: 导入 `routes.js`，使用 `R.shootWrong()`。

---

## 涉及文件清单（18个）

| 文件 | 修改类型 |
|------|----------|
| `miniprogram/pages/detail/detail.wxml` | H1 修复 |
| `miniprogram/pages/detail/detail.js` | H2, M12, M13 修复 |
| `miniprogram/pages/wrong/wrong.js` | H3, M1, M14, L13 修复 |
| `miniprogram/pages/wrong/wrong.wxml` | M1 修复 |
| `miniprogram/pages/home/home.js` | H3, H4, M2, M3, M23 修复 |
| `miniprogram/pages/book/book.js` | H3, H5, M7, M8 修复 |
| `miniprogram/pages/profile/profile.js` | M4 修复 |
| `miniprogram/pages/shoot/shoot.js` | M6 修复 |
| `miniprogram/pages/docs/docs.js` | M17 修复 |
| `miniprogram/pages/docs/docs.wxml` | M17 修复 |
| `miniprogram/pages/docs/docs.json` | M17 修复 |
| `miniprogram/pages/settings/settings.js` | M20 修复 |
| `miniprogram/pages/preview/preview.js` | M5 注释 |
| `miniprogram/packageMore/newbook/newbook.js` | H6 修复 |
| `miniprogram/packageMore/profile-edit/profile-edit.js` | M9 修复 |
| `miniprogram/packageMore/messages/messages.js` | M16 修复 |
| `miniprogram/packageHelp/report/report.js` | M10 修复 |
| `miniprogram/packageTool/analysis/analysis.js` | M22 修复 |
| `miniprogram/packageTool/papers/papers.js` | M21 修复 |
| `miniprogram/packageTool/review-plan/review-plan.js` | M11 修复 |
| `miniprogram/utils/cloud.js` | M15 修复 |
| `miniprogram/components/side-drawer/index.js` | L2 修复 |
| `cloudfunctions/setProfile/index.js` | M18 修复 |
| `cloudfunctions/syncStreak/index.js` | M19 修复 |

---

## 未修复项（需后续处理）

| 优先级 | 问题 | 原因 |
|--------|------|------|
| H7 | vipOrder mock 旁路 | 代码已有生产保护，需确认部署环境变量 |
| L1 | 云函数静默 catch 块 | 全局性改动，需逐个评估日志策略 |
| L3 | grade-picker/subject-picker 格式不一致 | 需统一两组件输出格式，影响面广 |
| L4 | 无 onUnload 取消异步操作 | 需逐页添加，工作量大 |
| L5 | share-sheet QQ 分享死代码 | 需确认产品是否计划支持 |
| L6 | detail.wxss 死 CSS | 需确认是否有未来计划使用 |
| L7 | contact.js ENTITY_NAME 占位符 | 上线前手动填写 |
| L8-L10 | TypeScript/存储常量/Feature flags | 架构级重构 |
| L14 | Storage 超限未处理 | 需逐处添加 try/catch |
