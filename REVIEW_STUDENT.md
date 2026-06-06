# REVIEW_STUDENT.md —— 学生视角使用流程级审查（汇题辑 huitiji-mp）

> 注：本文件由主审汇总学生视角子代理的完整 findings 补录（子代理在写盘前 run 结束，结论经主审复核）。

**必驳条件（一行）**：detail（错题详情 / AI 讲解页，学生最高频页）顶栏在异形屏（刘海 / 灵动岛 / 华为顶端打孔）下被状态栏与挖孔遮挡，「返回 / 删除 / 翻题」点不到、贴脸。

审查人设：中学生本人，拍错题→看 AI 讲解→出同类题自测→标掌握→看打卡。常在弱网 / 异形屏用。
方法：read 源码 + node 实跑 `splitQuestions` / `streak.js` 边界 + 读 wxss safe-area / wxml 空态 / js setData 顺序。

---

## 一、必驳

### 必驳-1 · detail 顶栏异形屏贴脸（已修）
- **现象**：detail 是 `navigationStyle:custom`，顶栏「‹返回 · 错题详情 N/M · ‹ › · 删除」未给状态栏/刘海留白；灵动岛/高挖孔机型上返回键、删除键被压住。
- **根因订正（主审复核）**：page 级 `.topbar` 由**共享 `app.wxss page .topbar`** 统一定位（原 `padding: 88rpx 220rpx 16rpx 24rpx`），并非完全无留白——但固定 `88rpx`（≈45px）在灵动岛/华为高挖孔（状态栏 ~54–59px ≈ 110–118rpx）下**不够**，仍会贴顶。学生子代理只 grep 了页面 wxss、漏看共享 app.wxss，故原判“完全无 safe-area”偏重；实质 bug 成立（高挖孔机型留白不足），降为“留白量不足”。
- **修复**：`app.wxss` 顶栏顶距 `88rpx` → `max(88rpx, calc(env(safe-area-inset-top) + 24rpx))`，一处改全站所有 `.topbar` 页（含 detail / search）同时受益；`.hero > .back` 同步。`back-button-style.test.js` 同步更新断言。

---

## 二、风险（记录，本轮未改）

### 风险-1 · 跨设备同步把「连续打卡天数」凭空虚抬（streak 复活变种）
- **文件**：`miniprogram/utils/streak.js` `mergeFromCloud`（约 165-200）。
- **场景 E（node 实跑复现）**：本地连续 3（lastActiveDate=今天）+ 云端残留 cur=50（日期=10天前）→ merge 后 currentStreak 被 `Math.max` 抬成 50、longestStreak 也被永久污染。校正分支只看日期新旧、不校验 currentStreak 与 lastActiveDate 对应关系。
- **严重度**：需「云端 cur>本地 + 云端日期更旧 + 本地=今/昨」三条件叠加，单设备正常使用不触发；多设备/脏数据/历史迁移才中。仅虚荣展示、不计费、不越权。
- **其余场景已验证正确**：断签5天+云端旧高值→归0（校正挡住）；昨天设备A连续15今天设备B首同步→正常接力；改系统时间断签→归1。

### 风险-2 · 删题后弱网「幽灵题」
- **文件**：`detail.js remove()`（约 560-575）云端 delWrong 成功后**直接 navigateBack**，只有 catch 分支才更新本地 `wrongList`；正常删成功路径下本地 wrongList 仍残留该题。叠加 list-cache 全项目零失效 + `wrong.js` refresh 弱网 catch fallback 到 wrongList。
- **场景**：删题（云成功）→返回列表，弱网请求失败→读旧 wrongList→已删题“复活”显示；点进 detail 云端 get 失败→catch 又读 wrongList→幽灵题。
- **严重度**：弱网触发、数据不一致，刷新/联网即自愈，无资损。

### 风险-3 · addWrong 无幂等，弱网“已存误判失败再点”重复入库
- **文件**：`addWrong` 无 clientToken；前端 `preview.onPicked` 有 `_isSaving` 锁覆盖单次点击。
- **场景**：保存链路里已写库成功、但 routeAfterSave 前 JS 抛错/网络抖动走 catch，`_isSaving` 在 finally 释放→用户见“保存失败”→再点=重复入库。窄窗口、低频。

---

## 三、卫生

- **H1 · practiced 双口径**：底部「会了」(`_recordPractice`) 与自测「我会了」(`_selfEvalPractice`，有 `practiceSelfDone` 锁) 各自 +1；同一次自测自评只会调一次（锁保护，不重复落库）。但学生先点自测「我会了」再点底部「会了」会让一道题一次复习记 2 次——两个独立交互，口径偏松，非 bug。
- **H2 · mastery score/percent 双数值**：展示层冗余，无功能影响。

## 四、逐条正确性结论

1. 拍照入库：home 弱网首屏做得好（本地缓存秒反馈 + skeleton 骨架 + offline 横幅，不白屏）；preview `_isSaving` 锁覆盖整条保存链路防重复提交（仅“已存误判失败”窄窗口例外，风险-3）。
2. AI 讲解呈现：见多题修复（teacher R1 同源，本轮已修，单题不再假多题）。
3. 自测练习状态机：`practiceState/practiceQ/practiceSelfDone` + 锁正确，不卡 state、不重复落库。
4. streak：断签复活主路径已被校正挡住；唯“云端脏高值+本地今日”场景 E 虚抬（风险-1）。
5. 弱网/异形屏/空态：顶栏 safe-area 不足（必驳-1，已修）；其余空态/骨架/safe-area-bottom 齐全。
6. 删题清引用：delWrong 清 paper refs 正确；唯本地 wrongList 不清导致弱网幽灵题（风险-2）。

splitQuestions、delWrong 清引用、home 弱网骨架、自测状态机锁均清白。
