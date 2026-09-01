# Storage Keys 总账

> 4.3 文档化输出。每条说明 owner / 何时写 / 何时清 / 与云端的关系。
> 修改前请同步本表，避免散落 / 拼错（如历史上的 `__pending_reports` vs `__reports_pending`）。

## 内存命名约定

- 双下划线 `__` 前缀：内部缓存 / 队列，不归属用户数据
- 无前缀：用户态主数据
- 修改前请评估是否走 utils 内的封装入口（report-queue.js / image-cache.js / vip-cache.js / user-grade.js）

## 总表

| key | owner | 何时写 | 何时清 | 与云端关系 |
|---|---|---|---|---|
| `user` | app.js / vip-cache.js | 登录、VIP 状态变更 | 退出登录 | mirror（云端 users 集合，本地是镜像） |
| `current_grade` | utils/user-grade.js | onboarding 选择 / 设置页改年级 | 退出登录 | cache（云端 users.grade 同步） |
| `books` | pages/wrong / book / newbook | 错题本 CRUD 后兜底 | 退出登录 | cache（云端 books 集合权威） |
| `wrongList` | wrong / detail 页 | 拍摄/编辑后写入 | 退出登录 / 同步成功 | cache（云端 wrongs 集合权威） |
| `paperList` | paper / generatePaper | 生成试卷后落本地 | 退出登录 | cache（云端 papers 集合权威） |
| `messages` | message 页 | 收到通知 | 退出登录 | cache（云端 messages 集合权威） |
| `searchHistory` | search / wrong 页 | 用户搜索 | 用户主动清 | standalone（纯本地） |
| `privacyAgreed` | app.js / privacy-modal | 用户勾选同意隐私协议 | 永久（除非用户卸载） | standalone |
| `onboardingDone` | onboarding 页 | 完成引导 | 永久 | standalone |
| `homeHintDismissed` | home 页 | 用户关闭首页提示气泡 | 永久 | standalone |
| `__reports_pending` | utils/report-queue.js | report.js 提交失败时离线落盘 | 下次启动 flush 成功后清 | queue（离线 → 云端 reports 集合） |
| `__err_log` | utils/error.js | 前端 catch 到异常 | 设置页"清错误日志" / 上报成功后 | queue（→ 云端 err_logs） |
| `__perf` | utils/perf.js | 关键路径 P50/P95 打点 | 上报后 | queue（→ 云端 perf_logs） |
| `__vip_status_cache` | utils/vip-cache.js | getVipStatus 拉到后 | TTL 过期 / 退出登录 | cache（云端 users.vip 权威） |
| `__img_cache_v1` | utils/image-cache.js | 拍摄后图像 base64 落本地 | 容量超限 LRU / 退出登录 | cache（云端 cos fileID 权威） |
| `__review_plan_cache` | pages/method | 点「生成 AI 复习方案」成功后 | 退出登录（clearStorage）/ 重新生成覆盖 | cache（AI 文本结果，云端不存；年级变更不复用） |
| `__vip_pending_order` | packageMore/vip | 真支付拉起前持久化 orderId | confirm 成功 / 用户取消 / 24h TTL / 订单不可恢复 | 恢复记录（支付成功但 confirm 中断时 onShow 静默补到账；confirm 幂等） |
| `__kp_options` | pages/wrong | 打开知识点筛选弹层时拉到后 | TTL 过期（5min）/ 删题后清 / 退出登录 | cache（云端 wrongs.knowledgePoints 聚合，无独立集合） |

## 退出登录清空清单

参见 `pages/settings/settings.js#logout`。当前应清：
- `user`, `current_grade`, `books`, `wrongList`, `paperList`, `messages`
- 各 `__` 缓存：`__vip_status_cache`, `__img_cache_v1`, `__review_plan_cache`, `__kp_options`
- `__reports_pending` 谨慎处理（用户切号但未上报的反馈会丢，建议保留至下次成功上报）

## 新增 key 的规范

1. 在本表登记
2. 优先走 utils 封装入口（参考 report-queue.js 的 STORAGE_KEY/get/set/clear 模式）
3. 内部缓存用 `__` 前缀
4. 设置页的"清缓存"功能需评估是否清

## 历史坑

- v0.3 前 settings.js 写成 `__pending_reports`（拼错），导致退出登录提示 "0 条未发送反馈"，但实际有遗留。v0.4 (4.3) 已修。
