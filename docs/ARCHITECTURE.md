# ARCHITECTURE.md · 汇题集（huitiji-mp）系统架构

> P3-5 文档。本文用 mermaid 描述模块拓扑、依赖方向、关键边界。

## 高层视图

```mermaid
graph TB
  subgraph WX["微信小程序前端 miniprogram/"]
    Pages["pages/<br/>home, preview, detail, vip..."]
    Comps["components/<br/>subject-picker, label-dock..."]
    Utils["utils/<br/>cloud, auth, log, err-msg, grade-state"]
    Pages --> Comps
    Pages --> Utils
    Comps --> Utils
  end

  subgraph CF["云函数 cloudfunctions/"]
    direction LR
    AddW["addWrong"]
    AI["aiAnalyzeWrong<br/>(vision + JSON)"]
    Book["bookOps<br/>(CRUD/排序/计数)"]
    Compose["composeAndSave<br/>(组卷)"]
    Erase["eraseHandwriting"]
    Gen["generatePaper<br/>(PDF)"]
    Search["searchWrongs"]
    Update["updateWrong/Many"]
    Move["moveWrong"]
    Del["delWrong"]
    Vip["vipOrder"]
    Sec["secCheck<br/>(微信内容安全)"]
    Mark["markRead"]
    Mig["migrateGrade"]
    DelAcct["deleteAccount"]
    Profile["setProfile"]
    Quick["quickstart<br/>(env probe)"]
    List["listMine"]
  end

  subgraph Shared["共享代码 cloudfunctions/{,common,*}/_shared/"]
    Guard["account-guard<br/>path-guard<br/>quota-tier"]
    Sec2["text-sec<br/>base-url-whitelist<br/>rate-limit<br/>clamp"]
  end

  subgraph Result["统一返回契约"]
    R["{ok, code, detail}<br/>code 表见 SCHEMA.md"]
  end

  WX -- "wx.cloud.callFunction" --> CF
  CF --> Shared
  CF --> R

  subgraph External["外部依赖"]
    DB[("云数据库<br/>books / wrongs / users<br/>papers / orders / reports")]
    Storage[("云存储<br/>wrong/* erase/* paper/*")]
    LLM["DeepSeek Vision API<br/>deepseek-v4-flash-vision-exp"]
    WxSec["微信内容安全"]
    Pay["微信支付（mock → 真）"]
  end

  CF --> DB
  CF --> Storage
  AI --> LLM
  Sec --> WxSec
  Vip --> Pay
```

## 模块边界

### 前端 miniprogram/

| 模块 | 职责 | 不该做 |
|---|---|---|
| `pages/` | UI + 业务流编排 | 直连 db / 调外网（必须走 cloud functions）|
| `components/` | 纯 UI 组件 | 调云函数（数据由父页注入）|
| `utils/cloud.js` | 唯一 wx.cloud 封装 | 业务条件分支 |
| `utils/auth.js` | 登录态、guest 兜底 | 越权读 db |
| `utils/log.js` | 统一日志（release 自动静默） | 业务逻辑 |
| `utils/err-msg.js` | code → 友好文案 | 回吐 raw detail |
| `utils/grade-state.js` | 全局年级 picker state | 持久化决策 |

### 云函数 cloudfunctions/

- **每个函数一个目录**，独立 `package.json + index.js`
- **共享代码**：以 `_shared/` 软链/复制（见 `scripts/sync-common.sh`）
  - `account-guard`：deleting 闸门
  - `path-guard`：fileID 所属校验
  - `quota-tier`：VIP/免费配额
  - `text-sec / rate-limit / clamp`：通用 middleware
- **返回契约**：`{ok, code, detail?}`，禁止业务逻辑只看 `msg`（见 SCHEMA.md ErrorCodes）

### 关键设计约束

| 约束 | 来源 / 文件 |
|---|---|
| 所有 fileID 必须 `isOwnedPath` 校验 | `_shared/path-guard.js` |
| AI 域名必须在 whitelist | `_shared/base-url-whitelist.js` |
| 配额扣减必须走 `runTransaction` | `aiAnalyzeWrong/index.js → chargeQuota` |
| 写操作必须经 `assertNotDeleting` | `_shared/account-guard.js` |
| 内容安全 fail-closed | `aiAnalyzeWrong` 接收 secCheck 失败必拒 |
| 功能需会员 / 3 天试用 | `_shared/vip-gate.js → vip_required`（缺档建档后判定） |
| 未成年人零打扰 | `verifyConsent` 恒放行；无 AI 授权闸门，靠协议告知 + 监护人指导 |

## 部署拓扑

```
本地开发 (env.local.js → local)
    │
    ├─ scripts/set-env.js prod   → miniprogram/env.local.js = prod cfg
    ├─ scripts/sync-common.sh    → 把 common/lib 复制到每个云函数 _shared/
    └─ scripts/smoke-cloud.sh    → 部署前烟雾测
        │
        ▼
微信开发者工具：上传云函数 + 上传小程序
    │
    ├─ 体验版 trial → 灰度
    └─ 正式 release → 全量
```

## 相关文档

- `cloudfunctions/SCHEMA.md` — 数据库 / ErrorCodes
- `docs/DATA_FLOW.md` — 拍-存-讲-练 数据流
- `docs/DEPLOY_CHECKLIST.md` — 上线 checklist
- `docs/STORAGE_KEYS.md` — 本地 storage key 清单
