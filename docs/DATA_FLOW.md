# DATA_FLOW.md · 关键业务数据流

> P3-5 文档。覆盖最高频的 4 条用户路径：拍 / 存 / 讲 / 练。

## 1. 拍：相机 → 框选 → 保存

```mermaid
sequenceDiagram
  autonumber
  participant U as 用户
  participant Shoot as pages/shoot
  participant Preview as pages/preview
  participant CF as cloudfunctions
  participant Storage as 云存储
  participant DB as 云数据库

  U->>Shoot: 选「拍错题」
  Shoot->>U: 唤起相机 / 相册
  U->>Shoot: 拍照（多张可选）
  Shoot->>Preview: navigateTo + 传图路径
  Preview->>U: 微信原生 editImage（裁剪/旋转）
  U->>Preview: 框选错题区 + 输入标签
  U->>Preview: 点「下一步」选科目年级
  Preview->>Storage: uploadFile(wrong/<openid>/<ts>.jpg)
  Storage-->>Preview: fileID
  loop 每个 rect
    Preview->>CF: addWrong({bookId, subject, grade, imageFileID, rect, title})
    CF->>CF: account-guard / path-guard / secCheck(标题)
    CF->>DB: insert wrongs
    DB-->>CF: _id
    CF-->>Preview: {ok, id}
  end
  alt bookId 为空
    Preview->>CF: bookOps({op:'add'}) → 拿 bookId
    Preview->>CF: moveWrong({ids, targetBookId})
  end
  Preview->>CF: bookOps({op:'syncCount', id})
  Preview->>U: redirectTo book 详情
```

**关键不变量**：
- 上传前 fileID 不存在 → 上传必早于 addWrong（addWrong 校验 fileID 归属）
- bookId 为空时 ensure-book 失败不阻断保存（已保存的 wrongs 不丢）
- 多页：图片并行上传，addWrong 串行（保住顺序）

## 2. 讲：detail → AI 解题

```mermaid
sequenceDiagram
  autonumber
  participant U as 用户
  participant Detail as pages/detail
  participant Cloud as utils/cloud
  participant AI as aiAnalyzeWrong
  participant Sec as secCheck
  participant LLM as MiMo / OpenAI

  U->>Detail: 点开错题
  alt 缓存命中（DB 已有 AI 解析）
    Detail-->>U: 直接渲染
  else 需要现调 AI
    U->>Detail: 点「AI 讲一遍」
    Detail->>Cloud: callFunction(aiAnalyzeWrong, {fileID, hint})
    Cloud->>AI: main(event)
    AI->>AI: account-guard / path-guard / quota-tier
    alt <14 岁
      AI->>AI: 校验 aiConsent 已勾选
      Note over AI: 否则 code:ai_consent_required
    end
    AI->>AI: chargeQuota（runTransaction，超卖防护）
    AI->>Sec: secCheck（图片）
    Sec-->>AI: ok / 阻断
    AI->>LLM: POST /v1/chat/completions (vision)
    LLM-->>AI: JSON {title, answer, steps...}
    AI->>Sec: secCheck（AI 输出文本）
    AI->>DB: 写回 wrongs.ai
    AI-->>Detail: {ok, ai:{...}}
    Detail-->>U: 渲染答案/步骤/巩固题
  end
```

**关键不变量**：
- 配额扣减原子（事务），失败 → `code:quota_busy`，写 `error_log` + `reports`
- secCheck 失败默认 fail-closed（`code:content_blocked`）
- AI 输出经二次 secCheck（防 LLM 越界）
- 网络/JSON 失败时退还配额：`refundQuota`

## 3. 练：组卷 → PDF

```mermaid
sequenceDiagram
  autonumber
  participant U as 用户
  participant Home as pages/home
  participant CS as composeAndSave
  participant GP as generatePaper
  participant DB as 云数据库

  U->>Home: 勾选 N 道错题 → 「生成卷子」
  Home->>CS: main({wrongIds, settings, title})
  CS->>CS: account-guard + 每日 quota（papers_quota 原子 inc）
  CS->>DB: 校验 wrongs._openid === openid
  CS->>DB: insert papers
  DB-->>CS: paperId
  CS-->>Home: {ok, paperId}
  Home->>GP: main({paperId})
  GP->>DB: 读 paper + wrongs[] + images
  GP->>GP: 拼 PDF（水印「专属定制 / 仅供学习」+ ICP/主体）
  GP-->>Home: PDF fileID
  Home->>U: 下载 / 分享
```

## 4. 注销：deleteAccount

```mermaid
sequenceDiagram
  participant U as 用户
  participant S as pages/settings
  participant DA as deleteAccount
  participant DB as 云数据库
  participant Storage as 云存储

  U->>S: 「注销账号」+ 双重确认
  S->>DA: main({})
  DA->>DB: users.update({deletingAt: now})
  Note over DA: 立即闸门：之后所有写云函数 assertNotDeleting → already_deleting
  DA->>DB: 异步：删 wrongs / books / papers / orders
  DA->>Storage: 异步：删 fileIDs
  DA-->>U: 「正在注销，30 天后彻底删除」
```

## 通用数据约束

| 数据 | 归属字段 | 校验位置 |
|---|---|---|
| wrongs._openid | openid | 每个 mutation 云函数入口 |
| books._openid | openid | bookOps / moveWrong |
| papers._openid | openid | composeAndSave / generatePaper |
| orders._openid | openid | vipOrder.confirm |
| 云存储 fileID 路径 | wrong/<openid>/ etc | `_shared/path-guard.isOwnedPath` |
