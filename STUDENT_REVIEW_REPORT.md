# 错题匠 · 学生视角审查报告

> 审查日期：2026-06-14  
> 审查范围：D:\destok\huitiji 全部前端代码（31页 + 8组件 + 33工具模块）  
> 审查视角：以中学生日常使用场景出发，从体验感、审美、流畅感、便捷感四个维度审查

---

## 一、体验感问题

### 1.1 首页信息过载

`home.wxml` 首页同时堆叠了：离线提示、试用横幅、复习提醒横幅、三功能卡、提示横幅、错题本横滚、组卷记录、打卡条、FAB按钮。学生打开首页时要消化的信息量太大，核心操作（拍错题）被层层横幅挤压到视线之外。

提示横幅 `hintDismissed` 只能关闭一次，但 `reviewBannerDismissed` 按天恢复——两个横幅的关闭逻辑不一致，学生会困惑"为什么有时候出现有时候不出现"。

### 1.2 错题详情页信息密度过高

`detail.wxml` 单页承载了：标签行、标题、掌握度进度条、知识点标签、错因+难度、复习提醒、图片、统计、答案折叠、OCR原文、AI同类题自测、底部三按钮。学生需要大量滚动才能看完一道题的信息，核心操作（AI讲题/会了/还要练）被推到很远的底部。

### 1.3 拍照流程缺少引导反馈

`shoot.wxml` 模式提示 `showModeTip` 2.4秒后自隐，但拍照后没有任何过渡动画直接跳到preview页，学生不知道"拍完了→下一步该干什么"。

跨页拍摄的进度提示 `已拍N页·至少需要2页` 非常简陋，缺少视觉引导（如缩略图计数、进度条）。

### 1.4 VIP试用体验割裂

`access.js` 中 `ensureAccess()` 弹窗文案 "免费试用已结束" 直接打断操作流程，学生正在做题/组卷时被弹窗中断，体验很差。

首页 `accessBanner` 同时可能显示离线提示、试用横幅、复习提醒三个横幅，视觉嘈杂。

### 1.5 空状态设计单薄

`empty-state` 组件只有一个图标+文案+按钮，缺少插画或动效。`wrong.wxml` 的空态是 `icon="mascot"` 但实际渲染的是一个静态icon，没有亲和力。

`book.wxml` 的空态用 `∅` 符号，对低年级学生不友好。

---

## 二、审美问题

### 2.1 色彩体系不统一

主色 `#3ec28f`（绿色）、`#e3504e`（红色）、`#8b5cf6`（紫色）、`#f97316`（橙色）、`#b76e00`（金色）五种强调色散落在不同页面，没有统一的设计语言。例如 detail 页底部三个按钮分别用紫/红/橙渐变，视觉上像三个不同App的按钮拼在一起。

8套封面（cream/mint/kraft/paper/sky/pill/ocean/leaf）的色板风格差异大，有的写实（kraft螺旋环），有的抽象（ocean渐变），缺乏统一的插画语言。

### 2.2 字体层级混乱

品牌名 `56rpx font-weight:800` vs 正文 `28rpx` vs 辅助 `24rpx`，层级跳跃太大。

- `wrong.wxss` 中列表项标题 `30rpx font-weight:500`
- `detail.wxss` 中标题 `32rpx font-weight:600`
- `home.wxss` 中功能卡名 `26rpx font-weight:600`

同类信息的字号和字重不一致。

### 2.3 圆角不统一

没有统一的圆角系统：

| 元素 | 圆角值 |
|------|--------|
| 按钮 | `48rpx` |
| 卡片 | `16rpx ~ 20rpx` |
| 封面 | `8rpx ~ 12rpx` |
| 弹窗 | `24rpx ~ 40rpx` |
| badge | `6rpx ~ 24rpx` |

### 2.4 阴影使用不一致

阴影深度没有语义化规则：

| 元素 | 阴影值 |
|------|--------|
| 功能卡 | `0 4rpx 14rpx rgba(0,0,0,0.05)`（轻） |
| 笔记本封面 | `0 6rpx 18rpx rgba(0,0,0,0.12)`（中） |
| FAB | `0 8rpx 24rpx rgba(0,0,0,0.35)`（重） |

### 2.5 图标系统不专业

图标用CSS伪元素 `.icon-camera` 等实现（`assets/icons.wxss`），是纯文字/unicode图标，缺乏统一的视觉重量。对比原生icon或SVG图标库，显得粗糙。

顶部导航的返回键 `‹` 和 `›` 字符在不同页面字号不同（detail `52rpx`，其他页面无统一规范）。

---

## 三、流畅感问题

### 3.1 页面跳转缺乏过渡

- `wx.reLaunch` 用于 onboarding 跳转（`home.js:46`），没有页面转场动画。
- 从 home → wrong → detail 的三级跳转链，每级都是 `wx.navigateTo`，没有预加载，学生看到白屏+骨架屏的时间较长。

### 3.2 列表性能隐患

- `wrong.js` 的虚拟滚动是手动 windowSize=30/windowStep=30，但 `setData` 仍然传整个 `list` 数组（`_filtered` 只读不走setData，但最终还是要 setData list）。大量错题时 setData payload 会很大。
- `home.js` 的 `_prepareOnShowState` 合并了多个数据源到单个 setData（`home.js:84`），这个优化思路对，但 `VipCache.getVipQuick` 的回调会再次触发独立 setData（`home.js:94`），导致一次 onShow 最多 2 次 setData。

### 3.3 拍照→预览链路卡顿

- `shoot.wxml` 用的是 `<camera>` 组件而非 `wx.chooseMedia`，拍照后需要手动处理图片路径转换，没有看到预加载 preview 页的逻辑。
- `preview.wxml` 的 canvas-stage 根据 mode 切换 padding-top（crop `140rpx`，editor `122rpx`，annotate `122rpx`，select `112rpx`），切换模式时整个画布会跳动。

### 3.4 弹窗动画缺失

所有底部 sheet（来源/时间/练习次数/知识点/错因/难度）都是 `wx:if` 控制显示隐藏，没有过渡动画。学生点击筛选时弹窗瞬间出现/消失，缺乏平滑感。

`subject-picker` 用 `wx:if="{{visible}}"` 控制，同样没有 slide-up 动画。

### 3.5 搜索体验差

`search` 页面在 `packageTool` 分包中，从首页到达需要额外加载分包。搜索结果用 `cloud RegExp` 查询，没有防抖，输入一个字就触发云端查询。

---

## 四、便捷感问题

### 4.1 筛选操作繁琐

`wrong.wxml` 的筛选条有5个筛选器（年级/来源/时间/练习次数/知识点），全部用底部 sheet 实现。学生想按"数学+七年级+本周"筛选，需要打开3个弹窗、各选一次，操作步骤太多。

快筛 chips（全部/待复习/薄弱/还要练/会了/未解析）虽然快捷，但与5个筛选器功能重叠，学生不清楚该用哪个。

### 4.2 组卷流程步骤过多

从错题列表到生成试卷需要：进入选择模式 → 逐个勾选错题 → 点击组卷 → 试卷设置弹窗 → 确认 → 预览。至少6步操作。"智能组卷"按钮虽然存在但默认只选20题（`SMART_PICK_N=20`），学生无法自定义数量。

### 4.3 返回操作不统一

- 详情页 `detail.wxml` 有自定义返回按钮 `‹`，但同时保留了系统导航栏返回。
- 某些页面用 `wx.navigateBack`，某些用 `wx.reLaunch`，学生按左上角返回和系统手势返回的结果可能不一致。

### 4.4 批量操作入口隐蔽

错题列表的"选择错题并组卷"按钮在底部固定栏，但"管理"入口在 book 页的 hero 区域（`hero-act ghost`），两个批量操作入口位置差异大，学生找不到批量管理。

### 4.5 设置页功能发现性差

`settings.wxml` 有5个分组（帮助/隐私/数据/账号/通用），共15个菜单项。"导出错题（备份）"藏在"数据"分组里，文案 `hint` 字号太小容易忽略。

"重新显示首页功能介绍"这个功能藏在通用分组里，学生想再看引导时找不到。

### 4.6 错题详情操作路径长

想给一道错题设置"错因"和"难度"，需要：进入详情 → 点击错因区域 → 弹窗选择 → 关闭 → 点击难度区域 → 弹窗选择 → 关闭。两个独立弹窗，不能一次性设置完。

### 4.7 消息中心入口不明显

消息入口在首页右上角，用小红点提示。但 `messages` 页面在 `packageMore` 分包中，学生可能从未点进去看过。消息内容（系统/互动）缺乏预览，学生不知道里面有什么。

---

## 五、其他问题

### 5.1 无障碍支持不完整

- 虽然有 `aria-label`（如返回按钮、FAB），但列表项 `wrong.wxml` 的 `.item` 没有 `aria-label`，屏幕阅读器只能读到文字内容，无法知道"这是一道错题"。
- 颜色对比度问题：辅助文字 `#8a8f99` 在白色背景上对比度约 3.5:1，低于 WCAG AA 标准 4.5:1。

### 5.2 错误提示过于笼统

`error.js` 的 `friendly` 函数只处理了4种错误模式（网络/权限/云未就绪/配额），其余统一返回"操作失败，请重试"。学生遇到问题时得不到有用的指引。

### 5.3 离线体验不完善

首页有离线提示横幅，但错题详情页、预览页等没有离线状态提示。学生在地铁等无网环境下可能看到空白页面却不知道原因。

### 5.4 成就系统存在感弱

`profile.wxml` 的成就卡片只显示已获得的 badge chip，没有进度条、没有即将解锁的提示。学生缺乏持续使用的动力。

### 5.5 复习分析页功能单薄

`docs.wxml` 的复习分析卡只有三个数字（错题数/组卷数/正确率），没有趋势图、没有学科对比、没有薄弱点分析。对学生的实际复习帮助有限。

---

## 六、优先级总结

### P0 必改

| 问题 | 涉及文件 | 影响 |
|------|----------|------|
| 首页信息过载 | `home.wxml` | 学生打开App第一印象差，找不到核心功能 |
| 筛选操作繁琐 | `wrong.wxml` | 高频操作效率低，学生放弃使用筛选 |
| 弹窗无动画 | 所有 `pop-sheet` / `sheet` | 操作生硬，缺乏品质感 |
| 组卷步骤过多 | `wrong.wxml` + `paper-settings` | 核心功能路径过长，转化率低 |

### P1 应改

| 问题 | 涉及文件 | 影响 |
|------|----------|------|
| 色彩/字体/圆角不统一 | 全局 WXSS | 视觉杂乱，缺乏品牌感 |
| 拍照引导缺失 | `shoot.wxml` | 新手不知道怎么用 |
| 批量操作入口隐蔽 | `book.wxml` | 管理功能难发现 |
| 错误提示笼统 | `utils/error.js` | 学生遇到问题不知所措 |
| VIP弹窗打断流程 | `utils/access.js` | 正在学习时被打断，体验极差 |

### P2 建议

| 问题 | 涉及文件 | 影响 |
|------|----------|------|
| 空状态设计优化 | `components/empty-state` | 空态缺乏亲和力 |
| 成就系统增强 | `profile.wxml` | 缺乏持续使用动力 |
| 复习分析丰富 | `docs.wxml` | 功能单薄，价值感低 |
| 无障碍补全 | 多个页面 | 视障学生无法使用 |
| 离线提示完善 | `detail.wxml` 等 | 离线场景体验断裂 |
| 搜索防抖 | `search` 分包 | 频繁触发云端查询 |
| 返回操作统一 | 多个页面 | 操作预期不一致 |

---

## 七、涉及关键文件索引

| 文件路径 | 问题关联 |
|----------|----------|
| `miniprogram/pages/home/home.wxml` | 信息过载、横幅逻辑不一致 |
| `miniprogram/pages/home/home.wxss` | 字体/阴影不统一 |
| `miniprogram/pages/wrong/wrong.wxml` | 筛选繁琐、组卷步骤多 |
| `miniprogram/pages/wrong/wrong.wxss` | 字体层级不一致 |
| `miniprogram/pages/detail/detail.wxml` | 信息密度过高、操作路径长 |
| `miniprogram/pages/detail/detail.wxss` | 色彩杂乱（紫/红/橙三色按钮） |
| `miniprogram/pages/preview/preview.wxml` | 模式切换画布跳动 |
| `miniprogram/pages/preview/preview.wxss` | 弹窗无动画 |
| `miniprogram/pages/shoot/shoot.wxml` | 拍照引导缺失 |
| `miniprogram/pages/book/book.wxml` | 批量操作入口隐蔽、空态不友好 |
| `miniprogram/pages/profile/profile.wxml` | 成就系统存在感弱 |
| `miniprogram/pages/docs/docs.wxml` | 复习分析功能单薄 |
| `miniprogram/pages/settings/settings.wxml` | 功能发现性差 |
| `miniprogram/pages/onboarding/onboarding.wxml` | 引导页缺乏记忆点 |
| `miniprogram/components/empty-state/index.wxml` | 空状态设计单薄 |
| `miniprogram/components/skeleton/index.wxml` | 骨架屏类型有限 |
| `miniprogram/utils/error.js` | 错误提示笼统 |
| `miniprogram/utils/access.js` | VIP弹窗打断流程 |
| `miniprogram/app.wxss` | 全局样式规范缺失 |

---

> 审查完成。以上问题均为只读审查，未修改任何代码。
