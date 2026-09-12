# ARCHITECTURE.md · 错题匠（huitiji-mp）系统架构

> 本文 2026-09 重写：旧版引用了一批**不存在**的路径（`_shared/base-url-whitelist.js`、
> `label-dock` 组件、`orders` 集合、`database.json`、`utils/user-grade.js`），会误导新人。
> 数字口径以 `scripts/db-schema.js` / `scripts/cf-files.js` / `miniprogram/app.json` 为准。

## 高层视图

```mermaid
graph TB
  subgraph WX["微信小程序前端 miniprogram/（主包 13 页 + 3 分包 22 页 + 9 组件）"]
    Pages["pages/<br/>splash, onboarding, home, wrong, search-solve,<br/>search-camera, docs, profile, shoot, book,<br/>preview, detail, settings(跳板)"]
    SubPages["packageTool（11 页）<br/>packageMore（7 页）<br/>packageHelp（5 页）"]
    Comps["components/<br/>subject-picker, skeleton, empty-state, grade-picker,<br/>paper-settings, privacy-modal, service-sheet,<br/>share-sheet, side-drawer"]
    Utils["utils/<br/>cloud, auth, log, err-msg, grade-state,<br/>image-cache, list-cache, ai-solve, routes, brand"]
    Pages --> Comps
    SubPages --> Comps
    Pages --> Utils
    SubPages --> Utils
    Comps --> Utils
  end

  subgraph CF["云函数 cloudfunctions/（25 个，aiDeepSeekSolve 已停用不部署）"]
    direction LR
    AddW["addWrong / updateWrong / updateWrongMany<br/>delWrong / moveWrong"]
    AI["aiAnalyzeWrong（两段式）<br/>visionExtract → solveExtracted<br/>+ reviewPlan / practice / learningReport / paperDiagnose"]
    Book["bookOps（CRUD / 排序 / 计数）"]
    Compose["composeAndSave（组卷）→ generatePaper（PDF）"]
    Erase["eraseHandwriting / quarkRecognize"]
    Search["searchWrongs / listMine / questionBank"]
    Vip["vipOrder（虚拟支付 + 套餐 + 试卷分析次数）"]
    Sec["secCheck（微信内容安全）"]
    Misc["quickstart / setProfile / markRead / submitReport<br/>syncStreak / migrateGrade / deleteAccount<br/>cleanupExpiredExports"]
  end

  subgraph Shared["共享代码 cloudfunctions/common/lib/ → 各函数 _shared/（按需同步：只复制每个函数真正 require 的模块，含传递闭包）"]
    Guard["account-guard · path-guard · owner · vip-gate<br/>ensure-user · quota · quota-tier · quota-refund"]
    Sec2["text-sec · rate-limit · clamp · cost-guard<br/>image-mime · image-peek · error-log · log"]
    AiLib["ai-job-signature · ai-solver-request<br/>question-bank · question-split · book-count<br/>day-key · grade · constants"]
  end

  subgraph Result["统一返回契约"]
    R["{ ok, code, msg?, detail? }<br/>code 表见 cloudfunctions/SCHEMA.md"]
  end

  subgraph External["外部依赖"]
    DB[("云数据库（16 集合，ACL 分级）")]
    Storage[("云存储 wrong/ · answer/ · erase/ · exports/ · images/")]
    LLM["DeepSeek API<br/>deepseek-flash"]
    WxSec["微信内容安全 msgSecCheck / imgSecCheck"]
    XPay["微信虚拟支付（未配 XPAY_* 时回落体验版）"]
  end

  WX -- "wx.cloud.callFunction / db（本人数据直读）" --> CF
  WX -- "本人数据直读（14 个页面）" --> DB
  CF --> Shared
  CF --> R
  CF --> DB
  CF --> Storage
  AI --> LLM
  Sec --> WxSec
  Vip --> XPay
```

## 模块边界

### 前端 `miniprogram/`

| 模块 | 职责 | 不该做 |
|---|---|---|
| `pages/` `package*/` | UI + 业务流编排 | 调外网（必须走云函数 / 云 DB） |
| `components/` | 纯 UI 组件 | 调云函数（数据由父页注入） |
| `utils/cloud.js` | 唯一 `wx.cloud` 封装（`call` / **`callOk`** / `db` / `uploadImage` / `getAll`） | 业务条件分支 |
| `utils/auth.js` `utils/access.js` | 登录态、权限请求、VIP 闸门（UX 层） | 越权读 DB（云端才是硬闸） |
| `utils/log.js` `utils/error.js` `utils/err-msg.js` | 统一日志 / 本地错误留痕 / code→文案 | 业务逻辑 |
| `utils/grade-state.js` | 全局年级 picker state 单源 | 持久化决策 |
| `utils/image-cache.js` `list-cache.js` `stat-cache.js` `paper-cache.js` `vip-cache.js` | 各类本地缓存（key 总账见 `docs/STORAGE_KEYS.md`） | 跨账号复用（退出登录须清） |

### 云函数 `cloudfunctions/`

- **每个函数一个目录**，独立 `package.json` + `index.js` + `config.json`（`timeout` / `permissions`）
- **共享代码**：`scripts/sync-common.js` 把 `common/lib/*.js` 复制到各函数 `_shared/`
  （微信云函数不能跨目录 require）。`scripts/cf-files.js` 自动发现目标，
  **新增云函数无需改脚本**；`_shared/` 禁手改，CI `check-sync` 逐字节比对
- **返回契约**：`{ ok, code, msg?, detail? }`；`code` 是前端唯一信任的字段，`detail` 仅日志用

### 关键设计约束

| 约束 | 来源 / 文件 |
|---|---|
| 所有 fileID 必须过 `isOwnedPathStrict`（路径段精确 + 父目录白名单） | `common/lib/path-guard.js` |
| AI 域名必须在白名单（内联常量，**不在** `_shared/`） | `aiAnalyzeWrong/index.js` 的 `BASE_URL_WHITELIST` |
| 配额扣减走 `runTransaction`，退款按 `refund:<refundKey>` 幂等 | `common/lib/quota.js` / `quota-refund.js` |
| 写操作必须经 `assertNotDeleting`（注销中防写污染） | `common/lib/account-guard.js` |
| 内容安全 **fail-closed**（未开通审核接口即拒，不放未审文本落库） | `common/lib/text-sec.js` |
| 送审文本**不得预截断**（模块内部按 2500 字符分块） | `text-sec.js` 顶部契约 |
| 全功能 VIP / 3 天试用；复习已有错题豁免门禁 | `common/lib/vip-gate.js` 的 `REVIEW_ONLY_FIELDS` |
| 未成年人零打扰 | `verifyConsent` 恒放行；无 AI 授权闸门，靠协议告知 + 监护人指导 |
| AI 模型名硬校验为 `deepseek-flash` | `aiAnalyzeWrong/index.js` 的 `REQUIRED_DEEPSEEK_MODEL` |
| 两段式同步调用预算压在平台 60s 硬上限之下（50s / 57s） | 见 `DEEPSEEK_VISION_SETUP.md` 时限契约表 |

## 部署拓扑

```
本地开发（env.local.js → local）
    │
    ├─ node scripts/set-env.js prod   → 生成 miniprogram/env.local.js
    ├─ npm run sync                   → common/lib 复制到各云函数 _shared/
    ├─ npm test                       → check-sync + check-cf-deps + lint + 约定检查 + 126 个 node 测试
    └─ npm run init-db                → 建 16 集合 + 33 索引 + 分级 ACL
        │
        ▼
微信开发者工具：上传云函数（npm run deploy）+ 上传小程序
    │
    ├─ 体验版 trial → 灰度（见 docs/DEPLOY_CHECKLIST.md）
    └─ 正式 release → 全量
```

## 相关文档

- `cloudfunctions/SCHEMA.md` — 集合 / 索引 / ACL / 环境变量 / ErrorCodes（**权威**）
- `docs/DATA_FLOW.md` — 拍 → 存 → 讲 → 练 四条主链路
- `docs/DEPLOY_CHECKLIST.md` — 上线 / 灰度 checklist
- `docs/STORAGE_KEYS.md` — 本地 storage key 总账
- `docs/QUALITY_BACKLOG.md` — 质量审查 backlog（含实测数字）
- `DEEPSEEK_VISION_SETUP.md` — AI 链路环境变量与时限契约
- `DEPLOY.md` — 首次部署完整步骤
