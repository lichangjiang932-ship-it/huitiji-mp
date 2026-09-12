# DEPLOY_CHECKLIST.md · 上线 / 灰度 checklist

> P3-5 文档。每次发布按这份单子过一遍。`[ ]` → `[x]` 表示已完成。

## 上线前（每次发布都要过）

### 1. 代码层

- [ ] `npm test` 全绿（含 integration-*）
- [ ] `bash scripts/smoke-cloud.sh` 全绿
- [ ] `git status` 干净（无未跟踪的 `_shared/`）
- [ ] `grep -rn "console\." miniprogram/` 仅在 `utils/log.js` 出现
- [ ] `wc -l miniprogram/pages/preview/preview.js` ≤ 500
- [ ] 新增云函数 → 在 `cloudfunctions/SCHEMA.md` 注册集合 / 字段 / ErrorCodes

### 2. 配置层

- [ ] `miniprogram/env.local.js` = prod（运行 `node scripts/set-env.js prod`）
- [ ] `cloudfunctions/aiAnalyzeWrong/config.json` 环境变量配置完整：
  - `DEEPSEEK_API_KEY`（或腾讯云 TokenHub 环境凭证）
  - `DEEPSEEK_BASE_URL` 在 whitelist
  - `DEEPSEEK_MODEL=deepseek-flash`
  - `DEEPSEEK_PROVIDER=deepseek`
- [ ] `aiAnalyzeWrong` 已删除 `XIAOMI_MIMO_*`、`OPENAI_*` 等旧答题模型环境变量
- [ ] 微信公众平台已开通 `security.imgSecCheck` + `security.msgSecCheck`，相关云函数 `config.json` 已随部署生效
- [ ] `AUTO_SHARE_QUESTION_BANK` 未设置（默认关闭）；如需启用，已先完成用户告知与合规复核
- [ ] `cloudfunctions/vipOrder/config.json`：mock 关闭 / 真支付证书已上传
- [ ] `miniprogram/utils/contact.js`：`ENTITY_NAME / CONTACT_EMAIL / ICP_NUMBER` 不再是占位
- [ ] `EFFECTIVE_DATE` 已更新

### 3. 数据库索引

- [ ] 已重新运行 `npm run init-db`，`ai_jobs` 及全局 `expiresAt`、`rate_limit.exp` 清理索引已创建
- [ ] ACL 已核对：`wrongs/books/papers/messages/reports` 为自定义安全规则「本人可读 / 全员禁写」（`{read: 'auth.openid == doc._openid', write: false}`，控制台「安全规则」页签）；`users`、配额、订单、限频、AI 任务等内部集合为 `ADMINONLY`。
  ⚠️ 顺序：**先部署含 op=updateSettings 的 generatePaper 与新版前端，再收紧 ACL**——否则未升级的旧版客户端（print 页直写 papers.settings）保存设置会 permission_denied（仅影响偏好持久化，不影响生成 PDF）
- [ ] `cleanupExpiredExports` 每日定时触发器已在控制台生效，并先以 `dryRun:true` 验证

- [ ] `wrongs` 上：`_openid`, `bookId`, `createdAt`
- [ ] `books` 上：`_openid`, `sort`
- [ ] `papers` 上：`_openid`, `createdAt`
- [ ] `vipOrders` 上：`_openid`, `status`
- [ ] `rate_limit / quota_xxx` 上：`_openid + key`

### 4. 云函数权限

- [ ] 每个云函数 `权限 → 角色`：仅 `wxContext.OPENID` 可调用
- [ ] `migrateGrade`：仅 `ADMIN_OPENIDS` 白名单
- [ ] `deleteAccount`：放开 callable 但内部立刻 deleting 闸门

## 微信审核相关

- [ ] 隐私协议（`pages/agreement`）主体已填 / 联系邮箱有效
- [ ] 「儿童模式」吉祥物已过滤敏感画风
- [ ] AI 输出标注「AI 生成，仅供参考」
- [ ] 隐私协议含未成年人监护人告知（零打扰：无 aiConsent 二次弹层，靠协议告知 + 监护人指导）
- [ ] FAQ 无错别字（`miniprogram/pages/faq/`）
- [ ] 类目：教育 → 学习辅助类备案

## 灰度策略

| 阶段 | 比例 | 观察 |
|---|---|---|
| trial | 内部 + 种子家长 ≈ 50 | reports 集合 / AI 配额命中率 |
| 5% | 灰度 5% | 崩溃率、AI 超时率、组卷成功率 |
| 25% | 半天观察 | quota_busy 频次、erase 回退率 |
| 100% | 全量 | / |

灰度回滚：微信开发者工具回退到上个版本号即可。云函数无版本概念 → **关键改动必须有 backward-compat 路径**（如 ErrorCodes 同时保留 msg）。

## 监控告警

- [ ] reports 集合 `ai_quota_failure` 周期 > 10 → 飞书告警
- [ ] error_log 任何 ERROR 级 → 飞书告警
- [ ] 微信支付回调失败 → 立刻告警
- [ ] AI BASE_URL 不在 whitelist（dead code 触发）→ 立刻告警

## 回滚预案

| 场景 | 处理 |
|---|---|
| AI 全挂 | 关闭 `aiAnalyzeWrong` 入口 feat-flag |
| 配额穿透 | 临时把 `quota-tier` 上限调 0，前端展示「维护中」|
| 微信内容安全风暴 | 云函数环境变量 `TEXT_SEC_ALLOW_NO_SDK=1` 临时放行（**仅部署期过渡，事后立即撤**）；风险词仍需人工后审 |
| 注销流程 bug | `account-guard` 的 `DELETING_TTL_MS`（30min）保底放行；需要更快时临时调小该常量并重新部署 deleteAccount 相关函数。**注意：不存在 `GUARD_BYPASS` 环境变量**（旧版文档误记，全仓 0 处读取） |

## 发布后 24h

- [ ] 看 reports / error_log 趋势
- [ ] 看 PDF 下载成功率
- [ ] 看 AI 平均时长 / 配额命中率
- [ ] 看新增 vipOrder confirm 成功率
