# 错题匠 云开发集合手册

> 首次部署时必须在云开发控制台 → 数据库 → 添加集合，按下表逐项建好。
> 老用户首次访问时若集合不存在，部分功能（VIP / AI 配额）会提示失败。错题保存必须写入云端，不再落本地假数据。

## 必建集合（首次部署一次性）

| 集合 | 用途 | 必备索引 | 谁会写入 |
|---|---|---|---|
| `wrongs` | 错题主表 | `_openid + grade`, `_openid + bookId`, `_openid + subject` | addWrong / updateWrong / delWrong |

> **audit4-E**：`wrongs` 单用户总量上限 `MAX_WRONGS_PER_USER = 10000`（在 `cloudfunctions/common/lib/constants.js` 中定义）。`addWrong` 写入前 `count()` 检查，超限返 `wrongs_over_limit`。调整限额只需改常量 + `npm run sync`。
| `books` | 错题本 | `_openid + grade`, `_openid + name` | bookOps |
| `users` | 用户档案 + VIP 状态 + region | `_openid` | quickstart / vipOrder / setProfile（仅云函数） |
| `papers` | 组卷快照 | `_openid + grade + createdAt desc` | composeAndSave / generatePaper |
| `messages` | 消息中心 | `_openid + read + createdAt desc` | markRead / 前端 |
| `reports` | 用户举报 / Bug 反馈 | `_openid` | reportLocal flush |
| `ai_quota` | AI 每日配额：讲题 `openid_YYYY-MM-DD` + 复习方案 `openid_review_YYYY-MM-DD` 两个独立桶 | `_openid + date` | aiAnalyzeWrong |
| `ai_jobs` | 历史双阶段 AI 任务兼容集合；新单模型链路不再写入，旧数据 30 分钟过期 | `_openid + status + createdAt`, `_openid + expiresAt` | cleanupExpiredExports（仅云函数） |
| `consent_tombstones` | 注销墓碑：保留一次性试用截止时间与历史 `ageGroup` 字段，防注销重建刷新试用；不控制 AI 权限 | `_openid`（UNIQUE） | deleteAccount（写）/ quickstart · setProfile（读） |

## 必建索引（运行时控制台已给出警告，**必须**在云控制台手动创建）

> 在微信开发者工具控制台点击下方 `cloud://createindex?...` 链接可一键创建。

### ① `wrongs` — book.js 按 bookId+年级查询

**索引字段**（组合，顺序不可变）：

| 字段 | 方向 |
|------|------|
| bookId | 升序 |
| grade | 升序 |
| gradeBase | 升序 |
| _openid | 升序 |
| createdAt | **降序** |

快速创建链接（复制粘贴到开发者工具控制台回车）：
```
cloud://createindex?env=cloud1-d1g5fya62f7319918&collection=wrongs&from=console&s=%5B%7B%22field%22%3A%22bookId%22%2C%22type%22%3A1%7D%2C%7B%22field%22%3A%22grade%22%2C%22type%22%3A1%7D%2C%7B%22field%22%3A%22gradeBase%22%2C%22type%22%3A1%7D%2C%7B%22field%22%3A%22_openid%22%2C%22type%22%3A1%7D%2C%7B%22field%22%3A%22createdAt%22%2C%22type%22%3A-1%7D%5D
```

### ② `messages` — 消息中心按用户+时间查询

**索引字段**：

| 字段 | 方向 |
|------|------|
| _openid | 升序 |
| createdAt | **降序** |

> 建完后可删除旧的单字段索引 `_openid_1`（它已被新组合索引覆盖）。

快速创建链接：
```
cloud://createindex?env=cloud1-d1g5fya62f7319918&collection=messages&from=console&s=%5B%7B%22field%22%3A%22_openid%22%2C%22type%22%3A1%7D%2C%7B%22field%22%3A%22createdAt%22%2C%22type%22%3A-1%7D%5D
```

## 推荐索引（性能补充）

```
db.collection('wrongs').createIndex({ _openid: 1, grade: 1 });
db.collection('wrongs').createIndex({ _openid: 1, bookId: 1 });
db.collection('wrongs').createIndex({ _openid: 1, createdAt: -1 });
db.collection('books').createIndex({ _openid: 1, grade: 1, sort: 1, createdAt: -1 });
db.collection('papers').createIndex({ _openid: 1, grade: 1, createdAt: -1 });
db.collection('messages').createIndex({ _openid: 1, read: 1, createdAt: -1 });
db.collection('ai_quota').createIndex({ _openid: 1, date: 1 });
db.collection('ai_jobs').createIndex({ _openid: 1, status: 1, createdAt: -1 });
```

## 权限规则建议

| 集合 | 读 | 写 |
|---|---|---|
| `wrongs` / `books` / `papers` / `messages` / `reports` | 仅创建者可读 | 仅创建者可写（兼容现有客户端本人数据直读） |
| `users` / `ai_quota` / `papers_quota` / `vipOrders` / `rate_limit` / `consent_tombstones` / `ai_jobs` / `question_bank` / `paperAnalyses` / `error_log` | 仅管理员/云函数 | 仅管理员/云函数 |

`users` 绝不能开放客户端写入；前端资料读写统一经 `setProfile` 白名单，避免篡改 VIP、试用与注销状态。

## 必开微信能力

- `cloud.openapi.security.msgSecCheck` 文本内容安全
- `cloud.openapi.security.imgSecCheck` 图片内容安全

未开通时 `secCheck` / `aiAnalyzeWrong` 会 fail-open（放行+warn log），开发可用，**上架前必须开**。

## 必配云函数环境变量

| 函数 | 变量 | 必填 |
|---|---|---|
| `aiAnalyzeWrong` | `CLOUDBASE_ENV / DEEPSEEK_API_KEY / DEEPSEEK_BASE_URL / DEEPSEEK_MODEL / DEEPSEEK_PROVIDER` | `DEEPSEEK_MODEL` 必须为 `deepseek-v4-flash-vision-exp`，直接读图并解题 |
| `migrateGrade` | `ADMIN_OPENIDS` (逗号分隔) | 是（不填则任何人不能跑） |
| `eraseHandwriting` | `ERASE_PROVIDER=baidu` + `BAIDU_*` | 否；不填默认走 jimp 基础擦除 |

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
| `settings` | object | cols/size/withAnswer/copies | composeAndSave |
| `exportFileID` | string | generatePaper 上传的 HTML，注销时清云存储 | generatePaper |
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

> 历史双阶段答题任务集合。当前 `deepseek-v4-flash-vision-exp` 单模型链路不再读写；仅为旧数据过期清理和注销清理暂时保留。

| 字段 | 类型 | 含义 | 写入者 |
|---|---|---|---|
| `status` | enum | 旧任务状态，仅用于识别和清理历史记录 | 历史版本 |
| `quotaState` | enum | 旧任务的 `charged / consumed / refunded` 状态 | 历史版本 |
| `expiresAt` | date | 旧任务过期时间 | 历史版本 / cleanupExpiredExports |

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
| `vipOrder` | 当前是 mock 支付体验链路；接入真微信支付后，`confirm` 必须只信微信支付回调 |
| `aiAnalyzeWrong` | 保留 Key/URL，配置 `DEEPSEEK_MODEL=deepseek-v4-flash-vision-exp`、`DEEPSEEK_PROVIDER=deepseek` |
| OCR | 由 `aiAnalyzeWrong` 统一承担文字识别，不再独立部署 `ocrImage` |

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
