# bucao 云开发集合手册

> 首次部署时必须在云开发控制台 → 数据库 → 添加集合，按下表逐项建好。
> 老用户首次访问时若集合不存在，函数走 `catch(() => null)` 降级，不会崩，但部分功能（VIP / 配额）失效。

## 必建集合（首次部署一次性）

| 集合 | 用途 | 必备索引 | 谁会写入 |
|---|---|---|---|
| `wrongs` | 错题主表 | `_openid + grade`, `_openid + bookId` | addWrong / updateWrong / delWrong |
| `books` | 错题本 | `_openid + subject` | bookOps |
| `users` | 用户档案 + VIP 状态 + region | `_openid` | quickstart / vipOrder / profile-edit |
| `papers` | 组卷快照 | `_openid + createdAt desc` | composeAndSave / generatePaper |
| `reports` | 用户举报 / Bug 反馈 | `_openid` | reportLocal flush |
| `ai_quota` | AI 讲题每日配额（I3 新增） | `_openid + date` 或 `_id = openid_YYYY-MM-DD` | aiAnalyzeWrong |

## 推荐索引（性能 G batch）

```
db.collection('wrongs').createIndex({ _openid: 1, grade: 1 });
db.collection('wrongs').createIndex({ _openid: 1, bookId: 1 });
db.collection('wrongs').createIndex({ _openid: 1, createdAt: -1 });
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
| `aiAnalyzeWrong` | `XIAOMI_MIMO_API_KEY` (或 `OPENAI_API_KEY`) | 是 |
| `aiAnalyzeWrong` | `XIAOMI_MIMO_BASE_URL` (或 `OPENAI_BASE_URL`) | 否（小米默认） |
| `aiAnalyzeWrong` | `XIAOMI_MIMO_MODEL` | 否 |
| `migrateGrade` | `ADMIN_OPENIDS` (逗号分隔) | 是（不填则任何人不能跑） |
| `eraseHandwriting` | `JIMP_PROVIDER` / `BAIDU_*` / `OPENAI_API_KEY` | 至少一档 |

## 部署顺序（新环境）

1. 控制台建上述 6 个集合，按权限规则配置
2. 控制台 → 开发管理 → 接口设置 → 开 imgSecCheck / msgSecCheck
3. 云函数填环境变量
4. `./scripts/redeploy-cloudfunctions.sh` 推所有函数
5. 控制台建索引（脚本里手敲）
6. 控制台调一次 `migrateGrade { op: "dry" }` 验证白名单
