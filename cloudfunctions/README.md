# cloudfunctions/ · 函数索引

> 给 6 个月后的接手者：每个函数职责 + 入参 + 出参 + 调用者。
> 改函数请同步本文 + RELEASE_NOTES。

| 函数 | 触发 | 入参（关键） | 出参 | 关键校验 |
|---|---|---|---|---|
| `addWrong` | preview 入库 | `imageFileID, bookId, subject, grade, term, title, source, rect` | `{ok, id}` | F8: `fileID` 路径含 caller openid 或 `tmp/` |
| `aiAnalyzeWrong` | detail AI 按钮 | `fileID, hint` | `{ok, subject, answer, explain, steps, knowledge, title, plan, ocrText}` | subject 白名单 |
| `bookOps` | book 增删改 | `{op:'add'/'rename'/'del'/'list', id?, name?}` | `{ok, books?}` | own 校验 |
| `common` | 工具函数 | — | — | (不直接调用) |
| `composeAndSave` | compose 组卷 | `{name, wrongIds[], grade?, gradeBases?[]}` | `{ok, paperId}` | F13: 拒匿名 |
| `delWrong` | mywrong 删除 | `{ids[]}` | `{ok, deleted}` | own 校验 |
| `deleteAccount` | settings 注销 | `{confirm:true}` | `{ok}` | 清 wrongs/papers/books |
| `eraseHandwriting` | detail/preview 擦除 | `{fileID, wrongId?}` | `{ok, erasedFileID}` | E2: fileID 属当前用户 or 路径含 openid |
| `generatePaper` | preview/papers 导出 | `{paperId}` | `{ok, fileID, tempURL, count}` | F6+F7: 严格 `paper._openid===openid` + 清旧 exportFileID |
| `listMine` | 备用，mywrong 不走 | — | wrongs list | 仅返本人 |
| `markRead` | messages | `{id?, all?:bool}` | `{ok}` | own |
| `moveWrong` | mywrong 改本 | `{id, bookId}` | `{ok}` | own |
| ~~`ocrImage`~~ | **已移除** | — | — | 文字识别由 `aiAnalyzeWrong` 统一承担 |
| `quickstart` | onLaunch | — | `{openid, streak}` | — |
| `searchWrongs` | 搜索 | `{q}` | `{ok, list}` | own + 全文 |
| **`syncStreak`** | utils/streak.js 防抖 2s | `{patch:{currentStreak, longestStreak, lastActiveDate, totalPractice, badges[], subjects[]}}` | `{ok, streak}` | 服务端取大并集（数值单调增 + 数组并集 + 日期取较新） |
| `updateWrong` | detail 更新单条 | `{id, patch:{...}}` | `{ok}` | own + 字段白名单 ALLOWED |
| **`updateWrongMany`** | 批量更新备用 | `{ids[], patch:{...}}` | `{ok, updated}` | own (`_.in` 分批 100) |
| `vipOrder` | vip 页 / home VipCache / 微信发货推送 | `{op:'plans'/'create'/'confirm'/'status', planId?, orderId?, loginCode?}` 或推送事件 `xpay_goods_deliver_notify` | `{ok, plans?, payParams?, vip?, expireAt?, orderId?}` / `{ErrCode}` | 真支付：虚拟支付签名 + /xpay/query_order 查单验证后发权益；未配 XPAY_* 环境变量回落体验版 mock（ALLOW_MOCK_CONFIRM 闸门）；自增 expire；幂等防重复 confirm |
| **`migrateGrade`** | 一次性数据迁移 | `{op:'dry'/'run', collection?, limit?}` | `{ok, results[]}` | ADMIN_OPENIDS 白名单 |

## 字段约定

- `grade`：归档时归一化后的完整年级，例 `'七年级上'`；筛选时优先匹配
- `gradeBase`：年级 stem，例 `'七年级'`；用于 `OR` 兜底匹配
- `term`：`'上学期'/'下学期'/''`；仅展示用
- 三字段统一由 `miniprogram/utils/grade.js#normalizeGradeMeta(grade, term)` 生成；改一处即可

历史别名：`初一→七年级 / 初二→八年级 / 初三→九年级`（教育部口径）

## 部署

```bash
export CB_ENV_ID=cloud1-d1g5fya62f7319918
./scripts/redeploy-cloudfunctions.sh
```

新增函数请同步加进 `scripts/redeploy-cloudfunctions.sh` 的列表。
