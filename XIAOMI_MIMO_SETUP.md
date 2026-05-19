# 小米 MiMo 错题识别与做题部署说明

本项目现在通过云函数 `aiAnalyzeWrong` 接入小米 MiMo，前端不保存任何模型 API Key。

## 1. 推荐模型

用于“识别错题图片 + 做题讲解”，推荐使用支持图片理解的多模态模型：

```text
mimo-v2.5
```

本项目按当前方案不走 OCR：只把错题图片直接传给小米 MiMo，由模型看图识题并做题。

## 2. 需要部署的云函数

必须重新部署：

```text
aiAnalyzeWrong
updateWrong
```

建议确认已部署：

```text
quickstart
addWrong
updateWrongMany
```

`ocrImage` 不参与 AI 讲题链路；本方案按你的要求不走 OCR。

## 3. aiAnalyzeWrong 环境变量

路径：

```text
微信开发者工具 → 云开发 → 云函数 → aiAnalyzeWrong → 配置 → 环境变量
```

推荐填写：

```env
XIAOMI_MIMO_API_KEY=你的小米MiMo API Key
XIAOMI_MIMO_BASE_URL=https://api.xiaomimimo.com/v1
XIAOMI_MIMO_MODEL=mimo-v2.5
AI_PROVIDER=xiaomi-mimo
```

也兼容旧变量名：

```env
OPENAI_API_KEY=你的小米MiMo API Key
OPENAI_BASE_URL=https://api.xiaomimimo.com/v1
OPENAI_MODEL=mimo-v2.5
```

优先级是：

```text
XIAOMI_MIMO_* > OPENAI_*
```

## 4. 代码现在做了什么

`aiAnalyzeWrong` 会：

1. 校验用户 openid。
2. 校验图片属于当前用户的错题。
3. 从云存储下载错题图片。
4. 转成 base64 data URL。
5. 调用小米 MiMo 的 OpenAI-compatible `/chat/completions`，直接传图片。
6. 同时发送两种鉴权头：

```text
Authorization: Bearer <key>
api-key: <key>
```

这样同时兼容标准 OpenAI 风格和小米 MiMo 常见 `api-key` 风格。

模型需要返回 JSON：

```json
{
  "title": "题目摘要",
  "subject": "学科",
  "knowledge": ["知识点"],
  "answer": "标准答案",
  "explain": "讲解",
  "steps": ["步骤1", "步骤2"],
  "plan": ["复习计划1", "练习计划2"]
}
```

前端详情页会展示：

```text
答案
思路
步骤
知识点
复习计划
```

并通过 `updateWrong` 写回数据库字段：

```text
aiAnswer
aiExplain
aiSteps
aiPlan
knowledge
aiHint
tags
```

## 5. 测试流程

部署后按这个流程测：

```text
拍照 → 框选/裁剪 → 保存错题 → 进入错题详情 → 点击 AI 讲题
```

成功时应该看到：

```text
答案 / 思路 / 步骤 / 知识点 / 复习计划
```

如果失败，看云函数日志：

```text
云开发 → 云函数 → aiAnalyzeWrong → 日志
```

常见错误：

| 错误 | 处理 |
|---|---|
| `AI 讲题未配置` | 环境变量没填或填错函数了 |
| `401/403` | API Key 错，或小米平台没开通模型权限 |
| `model not found` | `XIAOMI_MIMO_MODEL` 模型名不对，以小米控制台为准 |
| `无权限` | 当前图片不是当前用户保存的错题图片 |
| `JSON 解析失败` | 模型没有按 JSON 输出，可把日志 raw 发给我继续调 prompt |

## 6. 是否还需要腾讯 OCR？

不需要。

当前上线策略：

```text
只配小米 mimo-v2.5，直接看图做题；不启用 OCR 兜底。
```
