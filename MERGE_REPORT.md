# MERGE REPORT — fix/audit-67 + feat/home-ui-and-all-wrong → main

**日期**: 2026-05-24
**执行者**: subagent (merge-and-verify)
**.gitignore'd**: 是

## SHA 摘要

| 项 | SHA |
|---|---|
| main 起点 (origin/main) | `ba1eef1` chore: update huitiji miniprogram |
| feat/home-ui-and-all-wrong tip | `47c3986` feat(home): redesign top bar + 全部 subject tab |
| fix/audit-67 tip | `22bc0fb` refactor(audit-stage4.2): preview.js fallback 拆分 |
| **feat 合并 commit** | `61f3186` merge: feat/home-ui-and-all-wrong UI 重设计 |
| **audit 合并 commit** | `42289e9` merge: fix/audit-67 67 项审计修复（阶段 1-4） |
| **main HEAD** | `42289e9` |

## 合并顺序

1. `main` ← `origin/feat/home-ui-and-all-wrong`：`git merge --no-ff`，**零冲突**（main 没改过 4 文件）
2. `main` ← `fix/audit-67`：`git merge --no-ff`，**4 文件触碰、2 冲突**

## 冲突解决

| 文件 | 类型 | 解决方案 |
|---|---|---|
| `miniprogram/pages/home/home.js` | auto-merge | git 自动合并成功，已校验 audit 安全逻辑 (`booksLoaded`/`FLAGS`/`goErase`/`goScan` 拦截) 全部保留 |
| `miniprogram/pages/home/home.wxss` | auto-merge | git 自动合并成功，`.card-disabled` + `.feat-soon` 样式已在 audit 分支加入，feat 视觉保留 |
| `miniprogram/pages/home/home.wxml` | **冲突** | 扫码按钮：用 feat 新 class `top-action`/`ta-icon`/`ta-label`（UI 重设计），叠加 audit 的 `{{flags.scanCorrect ? '' : 'card-disabled'}}` 灰态 + `wx:if="{{!flags.scanCorrect}}" class="feat-soon">开发中</view>` 角标 |
| `miniprogram/pages/wrong/wrong.js` | **冲突** | `subjects` 初始化：feat 加 `'全部'` 永远置首，audit 改成 `require('../../utils/constants.js').SUBJECTS`。结果：`subjects: ['全部', ...baseSubjects]` 且 `baseSubjects = ... || SUBJECTS` |

冲突解决原则：**UI 视觉以 feat 为准；逻辑/安全/合规以 audit 为准；硬编码 → constants.js 单源**。所有解决均手工 merge，无 `--ours`/`--theirs`。

## 测试结果

```
node tests/run-node-tests.js
All 33 node-style test files passed
```

新增 3 个 audit 测试 (path-guard / quota-atomic / update-wrong-allow) 全过。

## Grep 验证（全 0 命中）

| 检查 | 结果 |
|---|---|
| BUCAO / 布抄 | OK 0 |
| 立即购买 / 原价 / 限时立减 / 学习神器 / 提分 / 省一半 / 开发演示版本 | 仅 1 个 audit 注释文档说明，无用户可见文案 |
| 剩 1 次体验（假徽章） | OK 0 |
| filePath.includes(openid) | OK 0 |
| /^tmp\\/.test | OK 0 |

## Home 关键安全/合规保留验证

```
home.js:13   booksLoaded: false, // U4: 首次拉完后才允许骨架消失
home.js:107  setData({ books: [allBook, ...books], wrongCount, booksLoaded: true })
home.js:235  goScan() { if (!FLAGS.scanCorrect) wx.showModal('功能开发中', ...) }
home.js:242  goErase() { if (!FLAGS.erase) wx.showModal('功能开发中', ...) }
home.wxml:9  <view class="top-action {{flags.scanCorrect ? '' : 'card-disabled'}}">
home.wxml:35 <view class="func-card {{flags.erase ? '' : 'card-disabled'}}">
home.wxml:56 <skeleton wx:if="{{!booksLoaded && !books.length}}">
```

## 改动总览（vs origin/main 起点）

```
151 files changed, 4728 insertions(+), 630 deletions(-)
```

共 27 commits（25 audit + 1 feat + 2 merge）。

## 真机走查清单（建议人工）

- [ ] `splash` 启动页 → 首次进入触发 privacy-modal
- [ ] `onboarding` 引导流程
- [ ] `home`：**新 UI top bar**（扫码 + 消息 + VIP 三按钮），灰态："试卷擦除" 半透明 + "开发中" 角标，扫码也是灰态 + 角标
- [ ] `home` 骨架屏：首屏 books 加载前显示，加载后消失不闪回
- [ ] `home` 点击试卷擦除/扫码 → 弹"功能开发中"模态
- [ ] `wrong`：**"全部" tab 永远置首**，点击切换不带 subject 过滤；其他 subject tabs 正常工作
- [ ] `shoot` 拍照（错题模式）→ 跨页 → preview 标注 → save
- [ ] `preview`：旋转/缩放/标注不丢失，无"剩 1 次体验"假徽章
- [ ] `vip` 体验版开通：UI 显示"体验版 · 免费开通"，无价格/原价/限时立减
- [ ] `mywrong` → `detail`：AI 答案/解释友好错误兜底
- [ ] `compose` → `print`：500 题上限，tempURL 600s 内可用
- [ ] `settings` → 注销账号 → 幂等锁，重复点击不双写

## 推送状态

见主消息。
