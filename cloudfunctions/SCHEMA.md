# 错题匠 云开发集合手册

> 首次部署时必须在云开发控制台 → 数据库 → 添加集合，按下表逐项建好。
> 老用户首次访问时若集合不存在，部分功能（VIP / AI 配额）会提示失败。错题保存必须写入云端，不再落本地假数据。

## 集合清单（共 16 个 · 单一真源 `scripts/db-schema.js`）

> 不要再手抄维护这份表：`node scripts/check-indexes.js` 会直接从 `db-schema.js` 生成核对清单。
> 手工路线建表时以本表为准（或直接跑 `npm run init-db`）。

| 集合 | 用途 | ACL | 主要写入者 |
|---|---|---|---|
| `wrongs` | 错题主表 | 本人只读规则 | addWrong / updateWrong / delWrong |
| `books` | 错题本 | 本人只读规则 | bookOps |
| `papers` | 组卷快照 | 本人只读规则 | composeAndSave / generatePaper（打印设置走 op=updateSettings） |
| `messages` | 消息中心 | 本人只读规则 | markRead |
| `reports` | 用户反馈 / 举报 | 本人只读规则 | submitReport |
| `users` | 用户档案 + VIP 状态 + 试用截止 | ADMINONLY | ensureUser / vipOrder / setProfile |
| `ai_quota` | AI 每日配额桶（讲题 `ai` / 组卷 / 复习 `review` / 练习 `practice` / 全局 `cost`） | ADMINONLY | chargeDailyQuota |
| `ai_jobs` | 两段式题面任务（`vision_running` / `vision_ready` / `solving` / `completed` / `failed`） | ADMINONLY | aiAnalyzeWrong / cleanupExpiredExports |
| `quota_refunds` | 退款幂等占位 `_id=refund:<refundKey>`，带 `exp` 供清理 | ADMINONLY | quota-refund |
| `rate_limit` | 多实例可靠限频桶 `_id=<key>:<subBucket>` | ADMINONLY | rate-limit |
| `papers_quota` | 单用户组卷总量（上限 500） | ADMINONLY | composeAndSave |
| `vipOrders` | VIP / 单次试卷分析订单 | ADMINONLY | vipOrder |
| `question_bank` | 共享题库（只存文本，不存图） | ADMINONLY | question-bank（默认关闭，见 `AUTO_SHARE_QUESTION_BANK`） |
| `paperAnalyses` | 单次试卷分析报告留档 | ADMINONLY | paper-analysis |
| `consent_tombstones` | 注销墓碑：保留一次性试用截止时间，防注销重建刷新试用 | ADMINONLY | deleteAccount |
| `error_log` | 结构化错误日志（带 `exp`，默认 30 天） | ADMINONLY | error-log |

> **audit4-E**：`wrongs` 单用户总量上限 `MAX_WRONGS_PER_USER = 10000`（在 `cloudfunctions/common/lib/constants.js` 中定义）。`addWrong` 写入前 `count()` 检查，超限返 `wrongs_over_limit`。调整限额只需改常量 + `npm run sync`。

## 必建索引（**不要手建**，以 `db-schema.js` 为准）

`scripts/db-schema.js` 的 `INDEXES` 是唯一真源，共 **33 条**（其中 5 条 UNIQUE）；`npm run init-db` 会幂等创建，
`node scripts/check-indexes.js` 会打印人工核对清单。**历史上这份手抄清单与真源漂移过多次，已删除。**

5 条 UNIQUE 索引：`users._openid`、`ai_quota(_openid,date)`、`papers_quota._openid`、
`consent_tombstones._openid`、`question_bank.hash`。库里已有重复文档时建这些索引会失败——
先按 `init-db.js` 顶部说明去重（保留 `createdAt` 最新的一条）再跑。

关键几条（仅供理解用途，不用于手工建表）：

| 集合 | 索引 | 用途 |
|---|---|---|
| `wrongs` | `_openid + gradeBase + createdAt desc` | 年级筛选（`grade-state.whereClause` 的 OR 分支） |
| `wrongs` | `_id + _openid` | 按 id + owner 校验归属 |
| `wrongs` | `_openid + createdAt desc` | `searchWrongs` 游标分页 / `listMine` 计数兜底 |
| `papers` | `_id + _openid` | 组卷归属校验 |
| `users` | `_openid`（**UNIQUE**） | 一人一档；重复 doc 会让索引创建失败，见 `init-db.js` 顶部说明 |
| `ai_quota` | `_openid + date`（**UNIQUE**） | 每桶每日一条；各桶按 `${key}_${today}` 错开命名空间 |
| `question_bank` | `hash`（**UNIQUE**） | 题库去重兜底 |
| `papers_quota` / `consent_tombstones` | `_openid`（**UNIQUE**） | 一人一条 |
| `rate_limit` / `quota_refunds` / `error_log` | `exp` / `at` | 定期回收 |

## 权限规则（ACL）

| 集合 | ACL | 说明 |
|---|---|---|
| `wrongs` / `books` / `papers` / `messages` / `reports` | **本人可读 / 全员禁写**（自定义安全规则 `{read: 'auth.openid == doc._openid', write: false}`） | 小程序端仍有本人数据直读（14 个页面用 `C.db()`），但写路径必须全部走云函数闸门（审核/限额/path-guard）。原 `PRIVATE` 预设的「创建者可写」可被改造客户端绕过审核直灌脏数据，2026-09 起停用 |
| 其余 11 个集合 | **仅管理员/云函数** | 含 VIP、配额、订单、限频、题面任务、退款占位、题库 |

`users` 绝不能开放客户端写入；前端资料读写统一经 `setProfile` 白名单，避免篡改 VIP、试用与注销状态。
`init-db.js` 的 `COLLECTION_ACL` 默认值是 `ADMINONLY`——新增集合忘记归类时**默认收紧**，不会误开。
（用户数据集合走 `COLLECTION_SAFE_RULES` 下发，经 `flexdb.ModifySafeRule`；脚本失败时会打印规则 JSON，可到控制台「安全规则」页签手动粘贴。）

## 必开微信能力

- `cloud.openapi.security.msgSecCheck` 文本内容安全
- `cloud.openapi.security.imgSecCheck` 图片内容安全

**未开通时是 fail-CLOSED**：`_shared/text-sec.js` 返回 `content_blocked`（`reason: 'sec_not_enabled'`），
写库与 AI 讲题一律被拒——宁可拒绝，也不放未审文本落库或未审图片进模型。
开发期确需临时放行只能设 `TEXT_SEC_ALLOW_NO_SDK=1`（**上架前必须删除**，该变量是过渡开关而非长期配置）。
风险词放行后门 `TEXT_SEC_ALLOW_RISKY=1` 仅当 `NODE_ENV` 明确为 `development`/`test` 时生效，线上恒失效。

## 必配云函数环境变量

| 函数 | 变量 | 必填 |
|---|---|---|
| `aiAnalyzeWrong` | `CLOUDBASE_ENV / DEEPSEEK_API_KEY / DEEPSEEK_BASE_URL / DEEPSEEK_MODEL / DEEPSEEK_PROVIDER` | `DEEPSEEK_MODEL` 必须**逐字等于** `deepseek-flash`（与 `REQUIRED_DEEPSEEK_MODEL` 全等比较），否则所有 AI 入口直接返 `ai_model_mismatch`。两段式时限契约见 `DEEPSEEK_VISION_SETUP.md` |
| `eraseHandwriting` | **`ERASE_ENABLED=1`** | **是（总开关）**。不为 `1` 时该函数第一件事就返回 `feature_disabled`——只配 `ERASE_PROVIDER` / `BAIDU_*` 而不设它，擦除**必然失败** |
| `eraseHandwriting` | `ERASE_PROVIDER` + 对应 key：`quark`→`QUARK_API_KEY_ID/QUARK_API_KEY`、`baidu`→`BAIDU_API_KEY/SECRET_KEY`、`openai`→`OPENAI_API_KEY` | 否；不填默认 `jimp` 纯算法去红蓝墨水（零成本）。`ERASE_DAILY_LIMIT` 默认 30 |
| `migrateGrade` | `ADMIN_OPENIDS` (逗号分隔) | 是（不填则任何人不能跑） |
| `vipOrder` | `XPAY_OFFER_ID / XPAY_APPKEY / WX_APPSECRET / XPAY_PRICE_MONTH / XPAY_PRICE_SEASON / XPAY_PRICE_YEAR`（+ `XPAY_ENV=1` 沙箱） | 否；配齐后自动启用 `wx.requestVirtualPayment` 真支付，否则 vip 页保持体验版 |
| `cleanupExpiredExports` | `ADMIN_OPENIDS` | 手动调用需；Cron 触发不带 openid 走 system 路径 |
| 安全边界开关（**默认都不设**） | `VIP_GATE_DISABLED` / `ALLOW_ANY_AI_DOMAIN` / `TEXT_SEC_ALLOW_RISKY` / `TEXT_SEC_ALLOW_NO_SDK` / `AI_GLOBAL_DAILY_CAP` | 前四个都能削弱闸门；`ALLOW_ANY_AI_DOMAIN` 在生产（`isProductionRuntime`）恒失效 |

## 部署顺序（新环境）

1. 运行 `node scripts/init-db.js` 建 `scripts/db-schema.js` 中全部集合（含 `ai_quota`、`ai_jobs`）及索引
   - ⚠️ `ai_quota` 集合**必须提前建好**，否则首次 AI 讲题会因事务在空集合写入失败而返回"服务繁忙"
   - 代码已有降级兜底（set 自动建集合），但显式建更安全，避免权限问题
2. 控制台 → 开发管理 → 接口设置 → 上架前开 imgSecCheck / msgSecCheck
3. 如需 AI 讲题，按部署文档给 `aiAnalyzeWrong` 配置五项 DeepSeek/云环境变量；模型名会被服务端严格校验
4. `./scripts/redeploy-cloudfunctions.sh` 推所有函数
5. 控制台建索引（见上方「必建索引」章节的快速创建链接）
6. 控制台调一次 `migrateGrade { op: "dry" }` 验证白名单

## 字段速查（P9 补充）

### `wrongs`
| 字段 | 类型 | 含义 | 写入者 |
|---|---|---|---|
| `_openid` | string | 自动 | wx 平台 |
| `imageFileID` | string | 原图 fileID（路径含 openid） | addWrong |
| `erasedFileID` | string | eraseHandwriting 产物 | eraseHandwriting |
| `ocrText` | string | AI 大模型从图片中识别出的原始文字，用于后续搜索 | aiAnalyzeWrong |
| `subject` / `grade` / `gradeBase` / `term` | string | normalizeGradeMeta 归一 | addWrong / updateWrong |
| `bookId` | string | 所属错题本 | addWrong / preview.next |
| `title` / `source` / `answer` / `knowledge` / `steps` / `explain` / `plan` | mixed | AI/手工编辑 | updateWrong / aiAnalyzeWrong |
| `questionType` | string | 题型：单选/多选/判断/填空/计算/应用/解答/阅读/作文/其他，供 generatePaper 按题型分大题 | aiAnalyzeWrong / updateWrong |
| `lastCorrect` | number | mastery 计算用 | updateWrong |
| `createdAt` | date | serverDate | addWrong |

### `books`
| 字段 | 类型 | 含义 | 写入者 |
|---|---|---|---|
| `name` / `cover` | string | 显示 | bookOps |
| `subject` / `subjects[]` / `grade` / `gradeBase` / `term` | string/string[] | 筛选 key | bookOps（reused 时合并 subjects） |
| `count` | number | 错题数；syncCount 重算 | bookOps |
| `sort` | number | 列表排序 | bookOps |
| `updatedAt` | date | serverDate | bookOps |

### `papers`
| 字段 | 类型 | 含义 | 写入者 |
|---|---|---|---|
| `title` / `wrongIds[]` / `count` | mixed | 组卷快照 | composeAndSave |
| `subject` / `subjects[]` | string | 单一/混合学科 | composeAndSave |
| `settings` | object | cols/size/withAnswer/copies | composeAndSave；**前端 `print.persistSettings` 直写**（ACL 允许创建者写） |
| `exportFileID` | string | generatePaper 上传的 **PDF**，注销时清云存储 | generatePaper |
| `exportAt` | date | 最近导出 | generatePaper |

### `users`
| 字段 | 类型 | 含义 | 写入者 |
|---|---|---|---|
| `vip` / `vipExpireAt` / `vipPlan` | bool/date/string | 会员状态（终态） | vipOrder.confirm |
| `region` | string | 用户区域 | quickstart / profile-edit |
| `createdAt` / `updatedAt` | date | — | quickstart / vipOrder |
| `streak` | object | 连续打卡 + 成就持久化（换设备恢复用，注销时随 users doc 一并删） | syncStreak |

> `users.streak` 子对象结构：`{ currentStreak, longestStreak, lastActiveDate('YYYY-MM-DD'), totalPractice, badges: string[], subjects: string[] }`。`syncStreak` 服务端做「取大并集」：数值字段单调增长、`badges`/`subjects` 与现有云端值取并集、`lastActiveDate` 取较新——防本地脏数据回退或并发覆盖。前端 `utils/streak.js#mergeFromCloud` 在 `app.onLaunch` 拉到 `quickstart.streak` 后做同样的大并集合并到本地。

### `vipOrders`
| 字段 | 类型 | 含义 | 写入者 |
|---|---|---|---|
| `planId` / `planName` | string | 套餐 | vipOrder.create |
| `status` | enum | `pending`/`paid`/`cancelled`（30min 超时自动 cancel） | vipOrder |
| `paidAt` / `cancelledAt` / `expireAt` | date | 状态时间戳 | vipOrder |

### `ai_quota`
| 字段 | 类型 | 含义 | 写入者 |
|---|---|---|---|
| `_id` | `${openid}_${date}`（讲题）/ `${openid}_review_${date}`（复习方案 op=reviewPlan） | 每日唯一 key，按用途分独立桶 | aiAnalyzeWrong |
| `count` | number | 当日已用，**原子 inc**（P5） | aiAnalyzeWrong |
| `date` | string | 'YYYY-MM-DD' | aiAnalyzeWrong |

### `ai_jobs`

> **当前两段式链路的核心集合**（不是历史遗留）：`op:'visionExtract'` 扣费后立刻建 `vision_running` 占位 job，
> 读图成功转 `vision_ready`，`op:'solveExtracted'` 抢占为 `solving` 后转 `completed`。
> 超时/硬杀/过期的 job 由 `cleanupExpiredExports` 按 `refundKey` 幂等退款。

| 字段 | 类型 | 含义 | 写入者 |
|---|---|---|---|
| `status` | enum | `vision_running` / `vision_ready` / `review_ready` / `solving` / `completed` / `failed` | aiAnalyzeWrong |
| `quotaState` | enum | `charged` / `consumed` / `refunded` | aiAnalyzeWrong / quota-refund |
| `refundKey` | string | 退款幂等键（`sync-<ts>-<rand>`），与 `quota_refunds._id` 同源 | aiAnalyzeWrong |
| `quotaDate` | string | 扣费当天（北京时间），退款据此算配额桶，防跨日退错桶 | aiAnalyzeWrong |
| `signature` | string | `ai-job-signature` 签名，防客户端篡改 job 复用题面 | aiAnalyzeWrong |
| `vision` | object | 结构化题面（按 utf8 字节预算截断后落库） | aiAnalyzeWrong |
| `wrongId` / `userGrade` / `hasReference` | mixed | 回写目标与答案比对上下文 | aiAnalyzeWrong |
| `expiresAt` | date | 30 分钟过期；过期后消费返 `ai_job_expired` | aiAnalyzeWrong / cleanupExpiredExports |

### `reports`
| 字段 | 类型 | 含义 | 写入者 |
|---|---|---|---|
| `kind` | string | `'ai_quota_failure'` / `'user_report'` / ... | aiAnalyzeWrong / 任何 catch | 
| `msg` / `fn` | string | 出错文本与函数名 | 同上 |
| `createdAt` | date | serverDate | — |

### `consent_tombstones`
| 字段 | 类型 | 含义 | 写入者 |
|---|---|---|---|
| `_openid` | string | 注销用户身份键（UNIQUE 索引），幂等覆盖 | deleteAccount |
| `ageGroup` | string | 注销时锁定的组别（当前仅 `'minor'` 落墓碑） | deleteAccount |
| `deletedAt` | date | serverDate，最近一次注销时间 | deleteAccount |

> `ageGroup` / `aiConsent` 是历史兼容字段，不控制 AI 权限。墓碑用于恢复一次性试用截止时间，避免注销重建刷新试用；合规依赖隐私协议告知与监护人指导。

## 注销时数据清理范围（P11/P12）

`deleteAccount` 清理：
- `wrongs.imageFileID` + `wrongs.erasedFileID` → cloud.deleteFile
- `papers.exportFileID` → cloud.deleteFile
- `wrongs` / `books` / `papers` / `users` / `messages` / `vipOrders` 集合 doc → remove
- **P0-A 补**：`ai_quota` / `ai_jobs` / `papers_quota` / `rate_limit` / `error_log` / `reports` 也按 `_openid` 清空，避免配额/临时题面/限频与隐私残留。任一表不存在/为空都不阻断注销主链（单独 try）。
- **不清** `consent_tombstones`：它用于保留一次性试用截止时间，注销时会幂等更新。

**注意**：`wrongs.ocrText` 是字段不是文件，随集合 doc 一并 remove；但**云开发可能存在自动备份**，备份保留期需在控制台关闭或确认 30 天内过期。

## 上架前必改事项

| 模块 | 事项 |
|---|---|
| `vipOrder` | 真支付（`wx.requestVirtualPayment`）已接入：`confirm` 走 `xpay.js` 查单+签名校验，只信微信侧订单状态。未配 `XPAY_*` 时自动回落体验版（mock），且 mock 分支另有 `ALLOW_MOCK_CONFIRM=1` 闸门——**该闸门是产品决策，生产保持不设** |
| `aiAnalyzeWrong` | 保留 Key/URL，配置 `DEEPSEEK_MODEL=deepseek-flash`、`DEEPSEEK_PROVIDER=deepseek` |
| OCR | 由 `aiAnalyzeWrong` 统一承担文字识别，不再独立部署 `ocrImage` |
| `miniprogram/utils/contact.js` | `ICP` 仍为空串，备案通过后回填（留空时 settings 自动隐藏该行） |

## ErrorCodes（云函数统一返回契约）

自 P3-1 起，所有云函数失败返回采用 **code-only 契约**：

```js
{ ok: false, code: 'xxx', detail: '中文调试信息' }
```

- `code`：machine-readable enum，前端唯一信任的字段（用于 i18n / 上报 / 重试决策）
- `detail`：仅日志/开发用，**前端不应展示**，未来可能下线
- `msg`：legacy 兼容字段，新代码不要依赖
- 业务可选额外字段：`reason / retryAfter / pending / configured` 等

前端用 `miniprogram/utils/err-msg.js → friendly(err)` 将 code 翻译成家长友好文案。

### 完整 code 表

| code | 含义 | 典型来源 |
|---|---|---|
| **鉴权 / 权限** |  |  |
| `unauthenticated` | 未登录 | 全部云函数入口 |
| `guest_blocked` | 访客身份被禁 | aiAnalyzeWrong / vipOrder |
| `openid_required` | 云登录未完成 | 前端 base 检查 |
| `already_deleting` | 账号注销流程中 | addWrong / aiAnalyzeWrong / deleteAccount |
| `permission_denied` | 不是管理员 / 跨用户访问 | migrateGrade / 所有 _openid 校验 |
| `path_not_owned` | fileID 不属于当前 openid | addWrong / aiAnalyzeWrong / eraseHandwriting |
| **配额 / 限流** |  |  |
| `quota_exhausted` | 今日额度用完 | aiAnalyzeWrong / composeAndSave |
| `quota_busy` | 配额事务并发冲突 | common/lib/quota (chargeDailyQuota) |
| `rate_limited` | rate-limit middleware 拒绝 | bookOps.reorder 等 |
| `papers_over_limit` | 组卷/本子数量已达上限 | composeAndSave / bookOps.create |
| `wrongs_over_limit` | 错题总数已达上限（10000） | addWrong |
| **内容安全** |  |  |
| `content_blocked` | 文本/图片/AI 输出涉敏 | secCheck / aiAnalyzeWrong |
| `image_risky` | 图片安全检测命中 | aiAnalyzeWrong |
| `keyword_too_short` | 搜索关键词过短 | searchWrongs |
| **业务校验** |  |  |
| `feature_disabled` | 功能未开放 | feat-flag |
| `mock_disabled` | 演示模式已关闭 | vipOrder |
| `no_valid_field` | 没有可更新字段 | updateWrong |
| `invalid_plan` | 订单 planId 不在 PLAN_MAP 中（脏单） | vipOrder (grantVipForOrder) |
| `delete_incomplete` | 注销未跑完（批量删除被截断或中途失败），可重试续跑 | deleteAccount |
| `ai_consent_required` | 历史兼容码（当前零打扰策略不触发） | legacy client |
| **输入校验** |  |  |
| `missing_param` | 必填参数缺失 | 所有入口 |
| `invalid_param` | 参数不合法 / 状态非法 | vipOrder（订单已支付/超时）/ 未知 op |
| `not_found` | 记录不存在 | updateWrong / composeAndSave / vipOrder |
| `book_not_found` | 错题本不存在 | addWrong / bookOps / moveWrong |
| `book_deleting` / `book_delete_failed` | 错题本正在删除 / 删除收尾失败 | bookOps / addWrong / moveWrong |
| `book_cleanup_failed` / `book_cleanup_incomplete` | 删除前错题归档失败 / 尚未完成 | bookOps.del |
| `partial_data` / `db_unavailable` | 统计部分不可用 / 数据库查询失败 | listMine / questionBank |
| `cleanup_partial` | 定时清理部分失败，可重试 | cleanupExpiredExports |
| **外部依赖** |  |  |
| `ai_not_configured` | API_KEY 未配 | aiAnalyzeWrong |
| `vision_not_configured` | DeepSeek Vision 配置缺失（历史接口兼容码） | aiAnalyzeWrong |
| `solver_not_configured` | 历史双阶段接口兼容码（当前入口不触发） | legacy client |
| `ai_domain_blocked` | base-url 不在白名单 | aiAnalyzeWrong |
| `ai_timeout` | AI 服务超时 | (来自 wx errMsg 推断) |
| `ai_network` | AI 网络失败 | aiAnalyzeWrong / eraseHandwriting |
| `ai_bad_response` | AI 返回 JSON 解析失败 / 空响应 | aiAnalyzeWrong |
| `ai_no_answer` | 解题成功但四级兜底后仍拿不到任何答案 → 按失败处理并退款（绝不交付"成功但没答案"） | aiAnalyzeWrong |
| `ai_vision_unsupported` | 当前接口或账号未开通图片理解模型 | aiAnalyzeWrong |
| `ai_output_truncated` | 模型输出被截断，无法形成可信完整答案 | aiAnalyzeWrong |
| `ai_pipeline_upgraded` | 旧二阶段请求已停用，客户端应重新发起一次式视觉解题 | legacy client |
| `ai_job_*` / `ai_worker_*` | 历史双阶段接口兼容码（当前入口不触发） | legacy client |
| `image_too_large` | -501007 文件过大 | wx 上传 |
| `image_format` | 不支持的图片格式 | wx 上传 |
| `upload_failed` | 上传失败 | eraseHandwriting |
| `download_failed` | 图片下载失败 | aiAnalyzeWrong / eraseHandwriting |
| `delete_file_failed` | 云存储文件删除失败 | delWrong / cleanupExpiredExports |
| `pdf_render_failed` | PDF 渲染失败 | generatePaper |
| `font_missing` | 字体文件缺失，无法渲染 PDF | generatePaper |
| **兜底** |  |  |
| `internal` | 未分类内部错误 | catch-all |
| `unknown` | 没有 code 的旧返回 | fallback |

### 新增 code 流程

1. 在 `cloudfunctions/common/result.js` 用 `fail(code, detail)` 创建返回（可选）
2. 在本表追加一行
3. 在 `miniprogram/utils/err-msg.js → CODE_MAP` 追加中文文案
