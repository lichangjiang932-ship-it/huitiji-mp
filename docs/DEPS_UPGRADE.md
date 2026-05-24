# 依赖升级备忘

> 4.6 deferred 说明。本轮不强升，避免破坏性变更。

## wx-server-sdk

- 当前：`^2.6.x`（各云函数 package.json）
- 最新：`3.x`
- **deferred 原因**：3.x 改了 `cloud.callContainer`、`cloud.openapi` 部分 API；调用方式变化覆盖面广（20 个云函数 + 共享 helper）。本轮 audit-67 已经动了较多面，再叠加 SDK 大版本升级会让回归风险叠加。
- **风险点（升级前必看）**：
  1. `cloud.database()` 的 `.count()` 返回结构在 3.x 有微调
  2. `cloud.uploadFile` / `cloud.downloadFile` 错误码命名变更
  3. `cloud.openapi.security.msgSecCheck` 在 3.x 走 v2 接口，参数不同（已在 secCheck 云函数中使用）
  4. node runtime 要求从 12 → 16+（部分函数需要在控制台改 runtime）
- **升级路径**：
  1. 单独开 branch `chore/wx-server-sdk-3`
  2. 一次只升 1 个云函数（建议从 `quickstart` 这种最简单的开始）
  3. 联调一遍后再批量
  4. secCheck 单独验证 msgSecCheck 行为
- **触发条件**：等到 2.x 出现安全公告 / 不兼容线上接口时再升

## 其他依赖

各云函数除 `wx-server-sdk` 外基本没有第三方依赖，无需关注。

## 前端

无 npm 依赖，纯小程序原生 + 工具函数。
