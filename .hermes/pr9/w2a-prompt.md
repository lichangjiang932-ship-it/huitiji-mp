# W2-A：隐私闸门硬化 + getAll 散点收尾

## 你是谁、你在哪
你是 huitiji-mp（错题本微信小程序）项目 Wave 2 第一棒子代理（**W2-A**）。
- **工作目录**: `/mnt/data/projects/huitiji-w2a/`（git worktree，独占）
- **分支**: `cherry/pr9-w2a-utils`，基于 main `40ae54d`（W1-A/B/C 已合）
- **node_modules**: 软链到主 worktree，可以直接 `npm test`
- **沙箱**: claude-c 锁死 cwd 到本 worktree；**严禁** `cd` 出本目录、**严禁** 读 `/tmp/`
- **测试基线**: `npm test` 当前 126 个 node-style test files 全绿

## 背景：你接的是 PR #9 哪部分
项目用三省六部多代理流程把 PR #9 拆成 9 个功能单元，分三波 cherry-pick。
- Wave 1 已完成（3 个 PR 已合 main）：#18 practice 归属校验、#19 routes book/scan helper、#20 profile-sync 头像清理
- **你做 Wave 2 第一棒**：单元 **#9 隐私闸门硬化**（技术接线部分） + 单元 **#3 getAll 散点**最后一处残留
- 你之后还有 W2-B（home.js 一站式接线）和 W2-C（detail.js 一站式接线）会接力，**不要碰 home.js / detail.js**

参考 `.hermes/pr9/review.md` 看完整 9 单元分析（你的任务对应 §"NEW-VALUE #9 隐私闸门硬化" + §"NEW-VALUE #3 getAll" 的尾巴）。

## 你要改的文件（5 个，逐一明确）

### 1. `miniprogram/app.js` — 加 enableCloudAfterPrivacy（核心）
**当前状态**：W1-B（PR #20）已动过 app.js，加了 `flushPendingPatch` 调用 + `_mergeCloudProfile` 用 hasOwnProperty。**不要重做、不要回退**这两段。

**你要加的**：
- `onLaunch` 末尾加 `_readPrivacyAgreed()` 读取 + 若已同意则 `enableCloudAfterPrivacy()` 异步启动
- 新方法 `_readPrivacyAgreed()`：读 storage `privacyAgreed`，比 `CONTACT.POLICY_VERSION`
- 新方法 `enableCloudAfterPrivacy()`：包 Promise 防并发，里面做 `wx.cloud.init` + `_initSession` + 延迟 3s `flushPendingReports`
- 把 `wx.cloud.init(initOptions)` 从 `onLaunch` 当前位置**移到** `enableCloudAfterPrivacy`（这样未同意协议前不 init 云 SDK）
- `globalData` 新增字段 `_cloudEnablePromise: null`（或私有属性挂 this）

**参考 PR 原版实现**：`git show pr9-ref:miniprogram/app.js | sed -n '35,110p'`
**导入**：顶部已有 `const CONTACT = require('./utils/contact.js');`（确认下）

### 2. `miniprogram/utils/cloud.js` — assertPrivacy 守门
照 PR diff 全盘接入（main 自 base 起未动过此文件，纯新增无冲突）：
- 加内部辅助：`hasPrivacyConsent()` / `privacyError()` / `assertPrivacy()`
- `ready()`：开头加 `if (!hasPrivacyConsent()) return Promise.reject(privacyError());`
- `db()` / `_()`：调用前 `assertPrivacy()`
- `callRaw()`：开头 `assertPrivacy()`
- `uploadImage()`：开头 `assertPrivacy()`
- `module.exports`：新增导出 `hasPrivacyConsent, privacyError`

**参考**：`git diff d1f37b7..pr9-ref -- miniprogram/utils/cloud.js`（完整 diff 直接照搬即可）

### 3. `miniprogram/components/privacy-modal/index.js` — 仅接闸门、**保留** ageGroup/aiConsent
**严格禁区**：**不要砍** `ageGroup: 'adult'` / `aiConsent: true` 写入 storage 的逻辑。U 段决策（零打扰隐私模型）推到独立 PR，W2-A 与 W1-B 严格对齐"保留为 main 既有功能的严格超集"路线。

**你要改的**：
- 用户点同意后，除了已有 `wx.setStorageSync('privacyAgreed', ...)`，**额外**调用 `getApp().enableCloudAfterPrivacy()` 触发云能力开门
- 注释从「用户零打扰：成年默认可用 AI，不再有年龄三屏 / 监护人勾选 / AI 授权开关」改为「当前协议是唯一云能力闸门；AI 处理仅由用户主动使用对应功能触发，不另设授权开关」（与 PR 一致，描述新模型但保留兼容字段）

**不要改的**：
- 不动 `notes` 数组 / 弹窗 UI 结构
- 不动 ageGroup/aiConsent 字段写入

### 4. `miniprogram/utils/streak.js` — _flushCloudSync 加闸门
照 PR diff 加 3 行：在 `_flushCloudSync` 函数开头，确认云开发可用 + `wx.cloud.callFunction` 之后、`getStreak()` 之前，加：
```js
let app
try { app = getApp() } catch (e) { return }
if (!app || !app.globalData || app.globalData.privacyAgreed !== true) return
```
**参考**：`git diff d1f37b7..pr9-ref -- miniprogram/utils/streak.js`

### 5. `miniprogram/pages/wrong/wrong.js` — getAll 散点最后一处
当前 line 394 仍是：
```js
const r = await C.db().collection('wrongs').field({ knowledgePoints: true }).limit(500).get()
```
改成 `C.getAll`（同文件 line 159 附近已经用过 `C.getAll`，照那个风格写）。**只动这一处**，**不动 wrong.js 其它任何地方**。

签名参考：`utils/cloud.js` 的 `getAll(query, maxTotal = 500, pageSize = 20)`。

## 严格禁区（违反直接 PR 不合）
- **不动 `home.js`** — 留给 W2-B 一站式接线（PR #9 单元 #9 home.js 的 onPrivacyAgreed/onShow 改动**不归你**）
- **不动 `detail.js`** — 留给 W2-C
- **不动 `report.js`** — 留给 W3-B
- **不动 `preview.js`** — 留给 W3-A
- **不动 W1-B 已改的 `app.js` 两段**：`flushPendingPatch` 调用、`_mergeCloudProfile` 的 hasOwnProperty 段
- **不动 `miniprogram/utils/contact.js`** — POLICY_VERSION 3→4 是产品决策，推 U 段独立 PR
- **不砍 ageGroup/aiConsent** — 与 W1-B 路线一致（U 段独立 PR）
- **不动 `_shared/`** — 全项目硬约束（云函数共享代码由生成器同步）
- **不动 `vipOrder.ALLOW_MOCK_CONFIRM`** — VIP mock confirm 全项目硬保留
- **不接 PR 的 `agreement.js`/`tutorial.js`** — diff 显示 0 行，不需要改
- **禁止 `git cherry-pick <commit>` 整个 commit** — PR commit 含 80+ 假删除会回退 audit-67 成果。逐文件手工接入。

## 验收标准（你必须自检通过才能停）

1. **node --check** 五个改动文件全过：
   ```bash
   node --check miniprogram/app.js
   node --check miniprogram/utils/cloud.js
   node --check miniprogram/components/privacy-modal/index.js
   node --check miniprogram/utils/streak.js
   node --check miniprogram/pages/wrong/wrong.js
   ```

2. **npm test 全绿**：126 个 node-style test files 全部 pass，不退步。
   - 如果有测试因为 `assertPrivacy` 抛错而失败：检查测试是否需要先 mock `globalData.privacyAgreed = true`。**如果是测试问题**，修测试（用 `getApp().globalData.privacyAgreed = true` 或类似 mock）；**如果是真实功能 break**，停下来报告，不要硬过测试。
   - 已知可能受影响的测试：`tests/cloud-call.test.js`、`tests/streak-cloud-backup.test.js`、`tests/multi-perspective-audit.test.js`（review.md 提到）。可以 grep 它们看是否需要 mock 调整。

3. **eslint** 不引入新错（项目用 `npm run lint` 或类似，自己探一下）

4. 显式 grep 确认你**没动**禁区文件：
   ```bash
   git status --short
   ```
   只能看到这 5 个文件（或 +1 个测试如果你加了新测试）。

## 提交 + 推 + PR
分支已经在 `cherry/pr9-w2a-utils`。

```bash
git add -A
git commit -m "feat(privacy): 云能力受隐私协议闸门 + getAll 散点收尾（cherry-pick PR #9 单元 #9 + #3 尾）

cherry-pick PR #9 单元 #9（隐私闸门技术部分）+ 单元 #3 残留：
- app.js: 加 enableCloudAfterPrivacy() / _readPrivacyAgreed()，onLaunch
  推迟 wx.cloud.init 到协议同意后；W1-B 已加的 flushPendingPatch /
  _mergeCloudProfile hasOwnProperty 段保留不动。
- cloud.js: db/_/callRaw/uploadImage/ready 全部 assertPrivacy 守门，
  导出 hasPrivacyConsent/privacyError 供组件判断。
- privacy-modal/index.js: 用户同意后 enableCloudAfterPrivacy() 触发开门；
  保留 ageGroup/aiConsent 字段写入（U 段零打扰决策推独立 PR）。
- streak.js: _flushCloudSync 增 privacyAgreed 闸门，未同意不发请求。
- wrong.js: 知识点筛选查询 .limit(500).get() → C.getAll，与 line 159
  风格一致。

不带：contact.js POLICY_VERSION 升级（产品决策推 U 段独立 PR）；
home.js / detail.js / report.js / preview.js 接线（留 W2-B/W2-C/W3）。

Closes-Part-Of: #9 单元 #9 / 单元 #3"

# 凭证由主代理 inline 注入；不要把 token 写进任何文件
git -c credential.helper='!f(){ echo username=lichangjiang932-ship-it; echo password=$GH_TOKEN_FROM_ENV; };f' push -u origin cherry/pr9-w2a-utils
```

**注**：实际 push 时 `$GH_TOKEN_FROM_ENV` 用环境变量，**不要把 token 字面值留在 shell history / 任何文件**。如果不能拿到 env，给主代理报告"已 commit，待 push"，主代理来 push。

PR 创建：
```bash
gh pr create --base main --head cherry/pr9-w2a-utils \
  --title "feat(privacy): 云能力受隐私协议闸门 + getAll 散点收尾（cherry-pick PR #9 单元 #9 + #3 尾）" \
  --body "见 commit body。Wave 2 第一棒，不动 home/detail/report/preview。保留 ageGroup/aiConsent。"
```

## 报告
完成后**必须**写 `.hermes/pr9/w2a-done.md`：
- 改了哪些文件 + 行数
- 测试结果（126 → ?）
- PR 编号 + CI 链接
- 偏离任务书的任何决定 + 理由
- 留给 W2-B 的任何注意事项（特别是 home.js 调 `app.enableCloudAfterPrivacy()` 的接线建议）

## 工作节奏建议
1. 先 `cat .hermes/pr9/review.md` 看完整背景（特别 §C1/C2/C3/C4 冲突段说明）
2. 再 `git show pr9-ref:miniprogram/app.js | head -120` 参考 PR 原版 app.js
3. 然后 `git diff d1f37b7..pr9-ref -- miniprogram/utils/cloud.js` 看 cloud.js 完整 diff
4. 按 1→2→3→4→5 顺序改文件（cloud.js 先于 privacy-modal，因为后者要调前者；app.js 提供方法，组件调用）
5. 跑 `node --check` + `npm test` 自检
6. 必要时调测试 mock（cloud-call/streak-cloud-backup/multi-perspective-audit）
7. 提交 + PR + done.md

加油，开干。
