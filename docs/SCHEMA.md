# 数据库 Schema · LIST_FIELDS 期望集合

> 生成于 audit4 P2-4 落地（2026-05-31）。本文件记录前端列表页对 `wrongs` 集合的字段投影期望，
> 给「未来若改 listMine 走云函数 + 投影白名单」的迭代提供唯一真源，避免悄悄少字段导致前端列表残缺。

## 当前数据流

- **客户端直查**：`miniprogram/pages/wrong/wrong.js` 用 `C.db().collection('wrongs').field(LIST_FIELDS).orderBy('createdAt','desc')` 走客户端 SDK，权限由 `database.json` collection 规则把守。
- **云函数 listMine**（`cloudfunctions/listMine/index.js`）：**只返回聚合 stats**（`wrong/paper/book/accuracy/practiced`），**不返回列表数据**。所以 LIST_FIELDS 的字段投影**不经过 listMine**。
- **未来如改走云函数列表 API**：必须在云函数侧的 `.field({ … })` 白名单同步包含下表全部字段，否则前端 `wrong.js` 渲染会缺字段。

## `wrongs` 列表页字段集合（LIST_FIELDS）

| 字段              | 用途                                            | 必需 |
|-------------------|-------------------------------------------------|------|
| `_id`             | 文档主键                                        | ✔    |
| `id`              | 老业务别名（兼容历史前端代码）                  | ✔    |
| `title`           | 错题标题                                        | ✔    |
| `subject`         | 学科                                            | ✔    |
| `grade`           | 年级                                            | ✔    |
| `gradeBase`       | 年级基线（跨学段切换用）                        | ✔    |
| `term`            | 学期                                            | ✔    |
| `source`          | 来源（拍照/录入/导入）                          | ✔    |
| `practiced`       | 是否练习过                                      | ✔    |
| `lastCorrect`     | 最后一次是否答对（列表小色块）                  | ✔    |
| `aiAnswer`        | AI 答案（列表预览第一行）                       | ✔    |
| `aiExplain`       | AI 讲解摘要（列表第二行）                       | ✔    |
| `createdAt`       | 排序键（默认 desc）                             | ✔    |
| `mastery`         | 掌握度圆点（智能教练）                          | ✔    |
| `knowledgePoints` | 知识点内联标签                                  | ✔    |
| `nextReviewAt`    | 逾期复习筛选 / 复习徽章                         | ✔    |
| `errorType`       | 智能组卷按错因加权（audit4 新增）               | ✔    |
| `difficulty`      | 智能组卷按难度加权（audit4 新增）               | ✔    |

> 修改前端 `LIST_FIELDS` 时**必须同步本表**，并视情况更新云函数白名单。

## 索引建议（同 `scripts/init-db.js`）

- `wrongs`: `_openid + createdAt`、`_openid + nextReviewAt`、`_openid + grade`
- `books`: `_openid + _id` 唯一
- `papers`: `_openid + createdAt`
- `rate_limit`: `key + windowStart` 唯一（限流原子化依赖）

## 相关文件

- 前端定义：`miniprogram/pages/wrong/wrong.js:16-37`
- 客户端 SDK 直查处：`miniprogram/pages/wrong/wrong.js:156`
- listMine 聚合（不投影）：`cloudfunctions/listMine/index.js`
- 审计来源：`.review/audit-report.md` P2-4
