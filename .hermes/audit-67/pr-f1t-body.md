# fix(audit3): utils 清理 + 测试网兜（PR-F1 + PR-T 合并）

本 PR 完成 audit-67 修复计划中**路 C**（utils 清理 + 测试网兜）的合并交付，对应 `plan-addendum.md §3` 主代理拍板的"PR-F1 + PR-T 合并一条分支"决策。

## 关联审计项

| 编号 | 类别 | 文件 | 一句话说明 |
|---|---|---|---|
| H16 | 前端去重 | `miniprogram/utils/constants.js` + `miniprogram/utils/grade.js` | `NO_TERM_GRADES` 真源统一到 `grade.js`，constants 改为 re-export |
| H1  | 前端兜底 | `miniprogram/utils/image-cache.js` | `wx.cloud.getTempFileURL` 返回空 `fileList` 时的解构防御 |
| H13 / PR-T | 测试网兜 | `tests/*.test.js` (5 个新文件) | 把曾经踩过坑的行为/静态约束钉死，回归靠它守住 |

## 改动清单

### 1. `miniprogram/utils/constants.js`（H16）

去掉本文件就地定义的 `NO_TERM_GRADES = new Set([...])`，改成：

```js
const { NO_TERM_GRADES } = require('./grade.js');
module.exports = { SUBJECTS, GRADES, TERMS, NO_TERM_GRADES, SUBJECTS_ALL };
```

**为什么**：原本两个文件各定义一份相同集合，将来一处加"大五"另一处忘改，立刻会出现"某个入口要选学期，另一个入口不要"的诡异 bug。re-export 保持 `subject-picker/index.js` 等历史调用方 `require('../../utils/constants.js')` 完全不需改动（已验证 import 路径未变）。

### 2. `miniprogram/utils/image-cache.js`（H1）

```diff
- url = r.fileList[0].tempFileURL;
+ const first = (r && r.fileList && r.fileList[0]) || {};
+ url = first.tempFileURL || idOrUrl;
```

**为什么**：`wx.cloud.getTempFileURL` 在配额耗尽、fileID 不存在、或后端策略变更时偶发 `{ fileList: [] }`。原写法直接 `r.fileList[0].tempFileURL` 抛 `TypeError: Cannot read property 'tempFileURL' of undefined`，整个图片图层 promise 链断裂，详情页/复习页直接白屏。改后空数组 / 缺字段都安全降级回原 `idOrUrl`（让下层 `wx.downloadFile` 自己 fail，走已有 `fail: () => resolve(idOrUrl)` 兜底）。

未使用 `?.` 可选链，是因为本仓库其他文件全部使用 ES2017 CommonJS 兼容写法，全局 grep 命中 `?.` 为 0；保持风格统一。

### 3. 新增测试 5 个

**PR-F1 配套（2 个）：**

- `tests/grade-noterm-single-source.test.js` — 全仓静态扫描，断言 `miniprogram/` 内只有 `utils/grade.js` 一处 `NO_TERM_GRADES = new Set(...)` 定义。再 require 两个文件验证 `constants.NO_TERM_GRADES === grade.NO_TERM_GRADES`（同一 Set 引用，证明是 re-export 而非复制）。**云函数侧 `_shared/grade.js` 允许重复**（每个云函数独立部署单元，靠 sync 同步），不在本测试范围。
- `tests/image-cache-empty-filelist.test.js` — mock `wx.cloud.getTempFileURL` 分别返回 `{fileList: []}` / `{fileList: [{fileID:...无 tempFileURL}]}` / `undefined` 三种异常形态，断言 `localOf(idOrUrl)` 都不抛、都回落到原 `idOrUrl`。

**PR-T 测试网兜（3 个）：**

- `tests/messages-page-render.test.js` — 消息中心 `miniprogram/packageMore/messages/messages.js` 行为 mock：
  - 云返回空 → `list = []`、`rawList = []`、空态分支可正确触发
  - 云返回 3 条（2 系统 + 1 互动）→ `switchTab` 后真过滤（曾犯：只改高亮不重算 list）
- `tests/splash-no-interaction.test.js` — `miniprogram/pages/splash/splash.wxml` 静态扫描：
  - 禁所有交互绑定（`bindtap`/`catchtap`/`bind*touch*` 等 11 种）
  - 禁所有原生交互组件（`<button>`/`<input>`/`<form>` 等 7 种）
  - `splash.js` 必须用 `setTimeout`（1000~3000ms 区间）+ `wx.reLaunch` 跳转
  - 历史教训：曾经 splash 加了"立即开始"按钮，用户点击跳 home，1.5s 后 setTimeout 又 reLaunch 一次，造成首屏双跳
- `tests/onboarding-flow.test.js` — `miniprogram/pages/onboarding/onboarding.js` 流程 mock：
  - slides 必须 3 张（产品基线）
  - `swipe(e)` 必须把 `e.detail.current` 写进 `data.current`
  - `next()` 走完最后一张必须调 `finish()` → 写 `onboardingDone` + `reLaunch` 到 home
  - `skip()` 同样必须写 `onboardingDone`（少了 storage 标记会死循环回 onboarding）

## 验收

```
$ node tests/run-node-tests.js
...
All 112 node-style test files passed
```

107 → 112 全绿（+5 新增），单跑 5 个新测试均通过。

> ⚠️ `npm test` 当前在 `check-sync` 阶段早退，原因是 `cloudfunctions/common/lib/image-mime.js` 在主分支未 sync 到 22 个云函数的 `_shared/`，这是 main 基线就有的问题（**不是本 PR 引入**，已 `git stash` 验证 main 上 `npm test` 同样失败），由路 A（PR-B 后端原子化）配套修复。本 PR 不动 `cloudfunctions/`，符合 plan-addendum §3 路 C 边界。

## 硬约束自检

- [x] 不动 `cloudfunctions/`
- [x] 不动 `miniprogram/pages/` 或 `components/`（PR-F2 在做）
- [x] 不动 `vipOrder/ALLOW_MOCK_CONFIRM`
- [x] 不动 `AGENTS.md` / `AUDIT*` / `RELEASE_NOTES*` / `REPAIR_PLAN*`
- [x] 不 push main、仅在 `fix/audit3-utils-and-tests` 分支
- [x] `.hermes/audit-67/` 未进 commit（被 stash 隔离）
- [x] PAT 未写入 `.git/config`（push 时 inline credential helper）
