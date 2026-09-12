# DeepSeek 答题链路部署说明

答题链路只调用 `deepseek-flash`。一次请求完成图片读题、解题和讲解，不调用 MiMo、OpenAI 或第二个求解模型。

## 云函数

只需重新上传并部署 `cloudfunctions/aiAnalyzeWrong`，选择"云端安装依赖"。

`aiAnalyzeWrong` 现有 DeepSeek 配置：

```env
CLOUDBASE_ENV=保持原值
DEEPSEEK_API_KEY=保持原值
DEEPSEEK_BASE_URL=保持原值
DEEPSEEK_MODEL=deepseek-flash
DEEPSEEK_PROVIDER=deepseek
AI_JOB_SIG_SECRET=可选，推荐独立随机串
```

`AI_JOB_SIG_SECRET` 是 ai_jobs 防篡改 HMAC 签名密钥，缺省时回退用 `DEEPSEEK_API_KEY`（历史口径）。
两者都缺时讲题在扣费前直接返回 `ai_sig_unconfigured`（fail-fast，不会出现「扣了费、题面永远校验失败」）。
**推荐独立配置随机串**：复用 API key 时，换 key 会让所有历史 job 签名失配。

`DEEPSEEK_MODEL` 必须**逐字等于** `deepseek-flash`：`cloudfunctions/aiAnalyzeWrong/index.js` 的
`REQUIRED_DEEPSEEK_MODEL` 常量与它做全等比较，不匹配时所有入口直接返回 `ai_model_mismatch`（含
`paperDiagnose` / `reviewPlan` / `practice` / `learningReport`）。换模型必须同时改常量与两个约定测试
（`tests/conventions/xiaomi-mimo-ai.test.js`、`tests/conventions/ai-sync-deadline.test.js`），否则 `npm test` 会红。

不要因为更换模型名而修改 `DEEPSEEK_BASE_URL`。

删除以下旧环境变量：

```text
XIAOMI_MIMO_*
OPENAI_*
```

旧云函数 `aiDeepSeekSolve` 已停用，不要部署；云端若仍存在可直接删除。

## 验证

清除微信开发者工具缓存并重新编译后，分别测试"错题详情 → AI 讲题"和"拍照解题"。`aiAnalyzeWrong` 日志应包含：

```text
[aiAnalyzeWrong] AI_CONFIG {"HAS_API_KEY":true,...,"MODEL":"deepseek-flash",...}
[ai-pipeline] vision solve start deepseek-v4-flash-vision-split-20260821.7 hardTimeout=40000ms
```

`AI_CONFIG` 那行在冷启动打印一次，先确认 `MODEL` 与 `has_env_DEEPSEEK_MODEL` 都为真值。

## 时限契约（改动前先读）

两段式同步调用各有独立预算，都刻意压在平台 **60s 客户端同步等待**硬上限之下
（`-504003 FUNCTIONS_TIME_LIMIT_EXCEEDED` 是按客户端等待算的，`config.json` 的 `timeout:180` 对它不生效）：

| 阶段 | 单次 HTTP 上限 | 整段收口上限 | 常量 |
|---|---|---|---|
| 读图 `visionExtract` | 40s | 50s | `AI_FETCH_TIMEOUT_MS` / `AI_SYNC_BUDGET_MS` |
| 解题 `solveExtracted` | 54s | 57s | `SOLVER_FETCH_TIMEOUT_MS` / `SOLVER_SYNC_BUDGET_MS` |

`tests/conventions/ai-sync-deadline.test.js` 会解析这些常量并守住上限，不要为了让模型多思考而放宽。

## 常见错误

| 错误 | 处理 |
|---|---|
| `ai_model_mismatch` | 环境变量 `DEEPSEEK_MODEL` 与 `REQUIRED_DEEPSEEK_MODEL` 不一致（冒号后带空格、大小写、尾部空格都会命中） |
| `401/403` | 检查 API Key 及模型权限 |
| `model not found` | 确认当前接口已开放 `deepseek-flash` |
| `ai_domain_blocked` | BASE_URL 只允许 DeepSeek 或腾讯 MaaS 的 HTTPS 域名 |
| `ai_timeout` | 读图阶段 40s / 解题阶段 54s 未返回；云函数会主动结束并**退回本次配额**，重试不额外扣费 |
| `ai_bad_response` | 模型未返回可解析的 JSON；查看云函数日志中的解析错误 |
| `ai_vision_unsupported` | 当前接口未开通该模型的图片理解；换模型时确认新模型支持多模态输入 |
| `content_blocked` | 模型输出或题图命中内容安全；`reason` 字段区分 `risky`（风险词）与 `sec_not_enabled`（平台未开通审核接口） |
