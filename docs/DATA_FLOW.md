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
  participant DeepSeek as deepseek-v4-flash-vision-exp
  participant DB as wrongs

  U->>Detail: 点开错题
  alt 缓存命中（DB 已有 AI 解析）
    Detail-->>U: 直接渲染
  else 需要现调 AI
    U->>Detail: 点「AI 讲一遍」
    Detail->>Cloud: callFunction(aiAnalyzeWrong, {fileID})
    Cloud->>AI: main(event)
    AI->>AI: vip-gate（会员/3天试用）/ account-guard / path-guard / quota-tier
    Note over AI: 零打扰：verifyConsent 恒放行，无 <14 岁 aiConsent 闸门（2026-06-04 决策）
    AI->>AI: chargeQuota（runTransaction，超卖防护）
    AI->>Sec: secCheck（图片）
    Sec-->>AI: ok / 阻断
    AI->>DeepSeek: 题图 + OCR 辅助文本 + 年级（硬截止约 47 秒）
    DeepSeek-->>AI: 题面识别 + 答案 + 完整步骤 + 复习计划
    AI->>Sec: secCheck（模型输出）
    AI->>DB: 写回 wrongs.ai
    AI-->>Detail: {ok, model, answer, explain, steps, plan}
    Detail-->>U: 渲染答案/步骤/巩固题
  end
```

**关键不变量**：
- 配额扣减原子（事务），失败 → `code:quota_busy`，写 `error_log` + `reports`
- secCheck 失败默认 fail-closed（`code:content_blocked`）
- AI 输出经二次 secCheck（防 LLM 越界）
- 网络/JSON/模型超时会退回本次讲题配额
- 从 `DEEPSEEK_MODEL` 读取并强制校验为 `deepseek-v4-flash-vision-exp`，不读取 MiMo/OpenAI 配置
- 一次云函数调用完成读图与解题，不创建 AI 中间任务、不二次复核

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
  DA->>DB: users.update({deleting:true, deletingAt:now})
  Note over DA: 立即闸门：之后所有写云函数 assertNotDeleting → already_deleting
  DA->>DB: 收集 wrongs / papers / paperAnalyses / reports 的本人 fileIDs
  DA->>Storage: 同步分批删除本人文件
  alt 云文件删除失败
    DA->>DB: 释放 deleting 锁并保留数据库引用
    DA-->>U: 注销失败，请重试
  else 文件全部删除
    DA->>DB: 同步删除业务数据、配额、日志与 users，再做第二轮迟到写清理
    DA-->>U: 注销成功
  end
```

## 通用数据约束

| 数据 | 归属字段 | 校验位置 |
|---|---|---|
| wrongs._openid | openid | 每个 mutation 云函数入口 |
| books._openid | openid | bookOps / moveWrong |
| papers._openid | openid | composeAndSave / generatePaper |
| orders._openid | openid | vipOrder.confirm |
| 云存储 fileID 路径 | wrong/<openid>/ etc | `_shared/path-guard.isOwnedPath` |
