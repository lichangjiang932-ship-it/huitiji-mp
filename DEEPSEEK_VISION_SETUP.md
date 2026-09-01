# DeepSeek 多模态答题部署说明

答题链路只调用 `deepseek-v4-flash-vision-exp`。一次请求完成图片读题、解题和讲解，不调用 MiMo、OpenAI 或第二个求解模型。

## 云函数

只需重新上传并部署 `cloudfunctions/aiAnalyzeWrong`，选择“云端安装依赖”。

`aiAnalyzeWrong` 现有 DeepSeek 配置保持不变：

```env
CLOUDBASE_ENV=保持原值
DEEPSEEK_API_KEY=保持原值
DEEPSEEK_BASE_URL=保持原值
DEEPSEEK_MODEL=deepseek-v4-flash-vision-exp
DEEPSEEK_PROVIDER=deepseek
```

本次不迁移接口地址；不要因为更换模型名而修改 `DEEPSEEK_BASE_URL`。

删除以下旧环境变量：

```text
XIAOMI_MIMO_*
OPENAI_*
```

旧云函数 `aiDeepSeekSolve` 已停用，不要部署；云端若仍存在可直接删除。

## 验证

清除微信开发者工具缓存并重新编译后，分别测试“错题详情 → AI 讲题”和“拍照解题”。`aiAnalyzeWrong` 日志应包含：

```text
deepseek-v4-flash-vision-only-20260821.1
deepseek-v4-flash-vision-exp
hardTimeout=47000ms
```

常见错误：

| 错误 | 处理 |
|---|---|
| `401/403` | 检查 API Key 及模型权限 |
| `model not found` | 确认当前接口已开放 `deepseek-v4-flash-vision-exp` |
| `ai_domain_blocked` | BASE_URL 只允许 DeepSeek 或腾讯 MaaS 的 HTTPS 域名 |
| `ai_timeout` | 上游 47 秒未返回；云函数会主动结束并退回本次配额 |
| `ai_bad_response` | 模型未返回完整 JSON；查看云函数日志中的解析错误 |
