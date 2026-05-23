# 汇题辑 云开发集合手册

> 首次部署时必须在云开发控制台 → 数据库 → 添加集合，按下表逐项建好。
> 老用户首次访问时若集合不存在，部分功能（VIP / AI 配额）会提示失败。错题保存必须写入云端，不再落本地假数据。

## 必建集合（首次部署一次性）

| 集合 | 用途 | 必备索引 | 谁会写入 |
|---|---|---|---|
| `wrongs` | 错题主表 | `_openid + grade`, `_openid + bookId`, `_openid + subject` | addWrong / updateWrong / delWrong |
| `books` | 错题本 | `_openid + grade`, `_openid + name` | bookOps |
| `users` | 用户档案 + VIP 状态 + region | `_openid` | quickstart / vipOrder / profile-edit |
| `papers` | 组卷快照 | `_openid + grade + createdAt desc` | composeAndSave / generatePaper |
| `messages` | 消息中心 | `_openid + read + createdAt desc` | markRead / 前端 |
| `reports` | 用户举报 / Bug 反馈 | `_openid` | reportLocal flush |
| `ai_quota` | AI 讲题每日配额（I3 新增） | `_openid + date` 或 `_id = openid_YYYY-MM-DD` | aiAnalyzeWrong |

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
cloud://createindex?env=cloud1-7g56gaj702c99bfd&collection=wrongs&from=console&s=%5B%7B%22field%22%3A%22bookId%22%2C%22type%22%3A1%7D%2C%7B%22field%22%3A%22grade%22%2C%22type%22%3A1%7D%2C%7B%22field%22%3A%22gradeBase%22%2C%22type%22%3A1%7D%2C%7B%22field%22%3A%22_openid%22%2C%22type%22%3A1%7D%2C%7B%22field%22%3A%22createdAt%22%2C%22type%22%3A-1%7D%5D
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
cloud://createindex?env=cloud1-7g56gaj702c99bfd&collection=messages&from=console&s=%5B%7B%22field%22%3A%22_openid%22%2C%22type%22%3A1%7D%2C%7B%22field%22%3A%22createdAt%22%2C%22type%22%3A-1%7D%5D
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
```

## 权限规则建议

| 集合 | 读 | 写 |
|---|---|---|
| `wrongs` / `books` / `papers` / `users` / `reports` | 仅创建者可读 | 仅创建者可写 |
| `ai_quota` | 仅创建者可读 | **仅云函数可写**（前端禁写，防绕过配额） |

## 必开微信能力

- `cloud.openapi.security.msgSecCheck` 文本内容安全
- `cloud.openapi.security.imgSecCheck` 图片内容安全

未开通时 `secCheck` / `aiAnalyzeWrong` 会 fail-open（放行+warn log），开发可用，**上架前必须开**。

## 必配云函数环境变量

| 函数 | 变量 | 必填 |
|---|---|---|
| `aiAnalyzeWrong` | `XIAOMI_MIMO_API_KEY` (或 `OPENAI_API_KEY`) | 否；不填则 AI 讲题不可用，主流程可用 |
| `aiAnalyzeWrong` | `XIAOMI_MIMO_BASE_URL` (或 `OPENAI_BASE_URL`) | 否（小米默认） |
| `aiAnalyzeWrong` | `XIAOMI_MIMO_MODEL` | 否 |
| `migrateGrade` | `ADMIN_OPENIDS` (逗号分隔) | 是（不填则任何人不能跑） |
| `eraseHandwriting` | `ERASE_PROVIDER=baidu` + `BAIDU_*` | 否；不填默认走 jimp 基础擦除 |

## 部署顺序（新环境）

1. 控制台建上述 **7 个集合**（含 `ai_quota`），按权限规则配置
   - ⚠️ `ai_quota` 集合**必须提前建好**，否则首次 AI 讲题会因事务在空集合写入失败而返回"服务繁忙"
   - 代码已有降级兜底（set 自动建集合），但显式建更安全，避免权限问题
2. 控制台 → 开发管理 → 接口设置 → 上架前开 imgSecCheck / msgSecCheck
3. 如需 AI，给 `aiAnalyzeWrong` 填小米 MiMo 环境变量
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

### `vipOrders`
| 字段 | 类型 | 含义 | 写入者 |
|---|---|---|---|
| `planId` / `planName` | string | 套餐 | vipOrder.create |
| `status` | enum | `pending`/`paid`/`cancelled`（30min 超时自动 cancel） | vipOrder |
| `paidAt` / `cancelledAt` / `expireAt` | date | 状态时间戳 | vipOrder |

### `ai_quota`
| 字段 | 类型 | 含义 | 写入者 |
|---|---|---|---|
| `_id` | `${openid}_${YYYY-MM-DD}` | 每日唯一 key | aiAnalyzeWrong |
| `count` | number | 当日已用，**原子 inc**（P5） | aiAnalyzeWrong |
| `date` | string | 'YYYY-MM-DD' | aiAnalyzeWrong |

### `reports`
| 字段 | 类型 | 含义 | 写入者 |
|---|---|---|---|
| `kind` | string | `'ai_quota_failure'` / `'user_report'` / ... | aiAnalyzeWrong / 任何 catch | 
| `msg` / `fn` | string | 出错文本与函数名 | 同上 |
| `createdAt` | date | serverDate | — |

## 注销时数据清理范围（P11/P12）

`deleteAccount` 清理：
- `wrongs.imageFileID` + `wrongs.erasedFileID` → cloud.deleteFile
- `papers.exportFileID` → cloud.deleteFile
- `wrongs` / `books` / `papers` / `users` / `messages` / `vipOrders` 集合 doc → remove

**注意**：`wrongs.ocrText` 是字段不是文件，随集合 doc 一并 remove；但**云开发可能存在自动备份**，备份保留期需在控制台关闭或确认 30 天内过期。

## 上架前必改事项

| 模块 | 事项 |
|---|---|
| `vipOrder` | 当前是 mock 支付体验链路；接入真微信支付后，`confirm` 必须只信微信支付回调 |
| `aiAnalyzeWrong` | 配置 `XIAOMI_MIMO_API_KEY / XIAOMI_MIMO_BASE_URL / XIAOMI_MIMO_MODEL=mimo-v2.5` |
| OCR | 由 `aiAnalyzeWrong` 统一承担文字识别，不再独立部署 `ocrImage` |
