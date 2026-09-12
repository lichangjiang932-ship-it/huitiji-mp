# Storage Keys 总账

> 每条说明 owner / 何时写 / 何时清 / 与云端的关系。
> **改本表前先跑一遍 `grep -rn "StorageSync(" miniprogram/` 对账**——历史上本表因手抄漂移，
> 漏登记过 6 个仍在用的 key（2026-09 已补齐，见文末「本次补齐」）。

## 命名约定

- 双下划线 `__` 前缀：内部缓存 / 队列 / 支付暂存，不归属用户数据
- 无前缀：用户态主数据
- `__lc:` 前缀 + `:` 分隔：`utils/list-cache.js` 的列表缓存命名空间（`__lc:<scope>:<keyHash>`）
- 优先走 utils 内封装入口（`report-queue.js` / `image-cache.js` / `vip-cache.js` /
  `list-cache.js` / `profile-sync.js` / `stat-cache.js` / `grade-state.js`），不要裸调 `wx.setStorageSync`

## 总表

| key | owner | 何时写 | 何时清 | 与云端关系 |
|---|---|---|---|---|
| `user` | app.js / vip-cache.js | 登录、VIP 状态变更、`_mergeCloudProfile` 回灌 | 退出登录 | mirror（云端 `users` 集合，本地是投影） |
| `current_grade` | utils/grade-state.js | onboarding 选择 / 设置页改年级 / `_mergeCloudProfile` 同步 | 退出登录 | cache（云端 `users.studentGrade`） |
| `docs_grade` | utils/grade-state.js | 同上（兼容旧 docs 页 key，`setGrade` 双写） | 退出登录 | 同上，读时 `current_grade` 优先 |
| `books` | pages/wrong / book / newbook | 错题本 CRUD 后兜底 | 退出登录 | cache（云端 `books` 权威） |
| `wrongList` | pages/wrong / detail | 列表拉取后写镜像 / AI 云写失败补本地 | 退出登录 | cache（云端 `wrongs` 权威） |
| `paperList` | packageTool/papers | 组卷列表拉取后落本地 | 退出登录 | cache（云端 `papers` 权威） |
| `messages` | packageMore/messages | 收到通知 | 退出登录 | cache（云端 `messages` 权威） |
| `searchHistory` | packageTool/search | 用户搜索 | 用户主动清 | standalone（纯本地） |
| `privacyAgreed` | app.js / privacy-modal | 用户勾选同意隐私协议（带 `policyVersion`） | 协议版本升级后失效（`_readPrivacyAgreed` 比对） | standalone（唯一云能力闸门） |
| `onboardingDone` | pages/onboarding | 完成引导 | 永久 | standalone |
| `homeHintDismissed` | pages/home | 用户关闭首页提示气泡（走 `setProfile` 同步意图） | 永久 | 半 standalone（`setProfile hintDismissed` 持久化到 `users`） |
| `streak` | utils/streak.js | 打卡 / 练习 / 录入等事件触发 | 退出登录 | merge（`syncStreak` 服务端取大并集） |
| `subscribeAsked` | utils/feature-flags 调用方 | 已问过订阅消息授权 | 永久 | standalone |
| `reviewBannerDismissDate` | pages/home | 用户当天关闭复习提醒条 | 次日（按日期字符串比对） | standalone |
| `multiPagesDraft` | pages/preview/helpers/draft.js | 多页拍摄/切页时持久化整批页 | 保存成功且全部页入库 / 用户放弃 | draft（进程被回收后唯一恢复源） |
| `wrong` | pages/preview | 单页草稿 | 保存成功 | draft |
| `__reports_pending` | utils/report-queue.js | 反馈提交失败时离线落盘 | 下次启动 flush 成功后清 | queue（→ `submitReport` → `reports`） |
| `__err_log` | utils/error.js | 前端 catch 到异常（最多 50 条） | 设置页「清错误日志」 | queue（纯本地，未上云） |
| `__perf` | utils/perf.js | 关键路径 P50/P95 打点 | 上报后 | queue（纯本地） |
| `__vip_status_cache` | utils/vip-cache.js | `vipOrder.status` / `quickstart.access` 返回后 | TTL 5min / 退出登录 / `clearVipCache` | cache（云端 `users.vip` 权威） |
| `__img_cache_v1` | utils/image-cache.js | 题图下载后落本地文件 + 该 key 存映射 | LRU 200 项 / 启动 `sweep()` / `onMemoryWarning` | cache（云端 fileID 权威） |
| `__review_plan_cache` | packageTool/review-plan | 「生成 AI 复习方案」成功后 | 退出登录 / 重新生成覆盖 / 年级变更不复用 | cache（AI 文本，云端不存） |
| `__vip_pending_order` | packageMore/vip | 真支付 `success` 回调里落 `{orderId, at}`（取消/未付不落） | confirm 成功 / 24h TTL / 订单不可恢复 | 恢复记录（支付成功但 confirm 中断时 onShow 静默补到账，confirm 幂等） |
| `__pa_pending_order` | packageTool/paper-analysis | 单次试卷分析支付 `success` 回调里落 | confirm 成功 / 24h TTL | 同上（试卷分析按次付费的补到账） |
| `__profile_pending` | utils/profile-sync.js | 资料编辑云写失败时排队 | `flushPendingPatch` 成功后清 | queue（→ `setProfile`） |
| `__kp_options` | pages/wrong | 知识点筛选弹层拉到后 | TTL / 删题后清 / 退出登录 | cache（`wrongs.knowledgePoints` 聚合，无独立集合） |
| `__annotate_usage` | pages/preview 标注 | 用过标注功能后计数 | 退出登录 | standalone |
| `__lc:<scope>:<hash>` | utils/list-cache.js | 列表页拉取成功后（最多 8 个 key/scope） | TTL 过期 / 退出登录 | cache（云端列表权威） |

## 退出登录清空清单

参见 `packageMore/settings/settings.js` 的注销/退出分支。当前应清：
- 用户态：`user`, `current_grade`, `docs_grade`, `books`, `wrongList`, `paperList`, `messages`, `streak`
- `__` 缓存：`__vip_status_cache`, `__img_cache_v1`, `__review_plan_cache`, `__kp_options`,
  `__annotate_usage`, `__lc:*`（list-cache 全部 scope）
- **谨慎处理**：`__reports_pending` / `__profile_pending`（用户切号但未上报的内容会丢，建议保留到下次成功上报）
- `__vip_pending_order` / `__pa_pending_order`：切号必须清（否则会把上一账号的订单恢复给新账号）

## 新增 key 的规范

1. 在本表登记（含 owner / 写入时机 / 清理时机 / 与云端关系四列）
2. 优先走 utils 封装入口（参考 `report-queue.js` 的 `STORAGE_KEY` / get / set / clear 模式）
3. 内部缓存用 `__` 前缀；多 key 命名空间用 `:` 分隔
4. 设置页的「清缓存」功能需评估是否该清
5. **按 openid 隔离**：跨账号会看到彼此数据的 key（如 `wrongList` / `__kp_options` / `__lc:*`）
   必须在退出登录与切换账号时清空

## 历史坑

- v0.3 前 settings.js 写成 `__pending_reports`（拼错），导致退出登录提示「0 条未发送反馈」，
  但实际有遗留。v0.4 (4.3) 已修。
- 本篇曾把 `utils/grade-state.js` 写成 `utils/user-grade.js`（该文件不存在），并漏登记
  `streak` / `multiPagesDraft` / `wrong` / `__pa_pending_order` / `__profile_pending` /
  `__annotate_usage` / `docs_grade` 七个在用 key——2026-09 审计发现后补齐。
- `__img_cache_v1` 的**磁盘文件**（`USER_DATA_PATH` 下的 `thumb-*` / `multi-draft-*`）目前没有
  独立回收路径，只随 LRU 与启动 `sweep()` 淘汰；`wx.clearStorageSync` 不会删文件，
  且内存映射 `_mem` 不会随之重置（下次 flush 会把已清 key 写回）。
