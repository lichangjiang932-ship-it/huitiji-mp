# 第三方模型给出的 67 项审查报告

## 总览
- High: 16
- Medium: 33
- Low: 18

## High（16 项）

### 实际 Bug
1. **image-cache.js 空指针崩溃** — `miniprogram/utils/image-cache.js:78` — `r.fileList[0].tempFileURL` 当 getTempFileURL 返回空 fileList 时崩溃。修复：`url = (r.fileList && r.fileList[0] && r.fileList[0].tempFileURL) || idOrUrl`
2. **knowledge-picker 快速添加绕过 5 个上限** — `miniprogram/components/knowledge-picker/index.js:77-83` — onQuickAdd 没检查 selected 是否已达 5 个上限

### 安全漏洞（竞态 + 权限）
3. **composeAndSave papers 配额 TOCTOU 竞态** — `cloudfunctions/composeAndSave/index.js:103-142` — probe-then-update 非原子，并发可绕过 500 上限
4. **aiAnalyzeWrong 非事务配额竞态** — `cloudfunctions/aiAnalyzeWrong/index.js:317-365` — 事务失败降级路径的 probe-then-update 有竞态窗口
5. **secCheck 图片类型硬编码** — `cloudfunctions/secCheck/index.js:53-55` — contentType 硬编码 image/jpeg，非 JPEG 可能逃检
6. **setProfile ageGroup 可被客户端翻转** — `cloudfunctions/setProfile/index.js:45-50` — 年龄组字段客户端可自由提交
7. **searchWrongs 内存限频可被撑爆** — `cloudfunctions/searchWrongs/index.js:52-65` — 进程级 Map 限频 5000 条冷启重置

### 业务逻辑 Bug（并发问题）
8. **moveWrong book count 非原子更新** — `cloudfunctions/moveWrong/index.js:82-89` — 先读后写非原子，并发移动计数腐烂
9. **bookOps del/rename 先读后写非原子** — del 和 rename 先 get 校验归属再写入，无锁
10. **bookOps rename TOCTOU** — `cloudfunctions/bookOps/index.js:128-157` — 两步校验之间归属可被篡改

### 未完成的功能
11. **mini 页面（AI 对话）完全缺失** — README 记录了"汇题辑小布 AI 对话"功能，但代码无任何实现
12. **扫码批改页面是空壳** — `miniprogram/packageTool/scan/scan.js`（仅 20 行）onLoad 立即弹"功能开发中"返回

### 测试覆盖
13. **多个关键页面/组件无测试** — 消息中心、闪屏页、引导页、新建错题本、设置页、搜索页等 14 个

### 性能
14. **home.js onShow 多次 setData** — `miniprogram/pages/home/home.js` — onShow 6 次独立 setData
15. **cloud.js 分页导致 50 次网络往返** — pageSize=20，1000 条需 50 次顺序请求
16. **NO_TERM_GRADES 三处重复定义** — `miniprogram/utils/constants.js`、`grade.js`、`grade-state.js`

## Medium（33 项，精选 20 重点）

| # | 类别 | 文件 | 问题 |
|---|---|---|---|
| 1 | 异步竞态 | detail.js | 快速切换上下题导致 item 和 curIdx 不匹配 |
| 2 | 异步竞态 | wrong.js | 切换科目时并发请求导致数据闪烁 |
| 3 | 异步竞态 | home.js | onShow 并发执行导致数据覆盖 |
| 4 | setData | shoot.js / erase.js | camera context 挂在 this.data 导致不必要的序列化 |
| 5 | setData | preview.js:365 | tMove 每帧 setData 导致性能问题 |
| 6 | 错误处理 | report.js:46 | 图片全部上传失败时用户不知情 |
| 7 | 实际 bug | newbook.js:117 | 本地降级创建的 book ID 与 wrongs 不匹配 |
| 8 | UI 缺陷 | success.js:28 | 跳转打印无 paperId 导致空白页 |
| 9 | 安全 | syncStreak | 接受客户端 streak 数据但不校验一致性 |
| 10 | 安全 | quickstart | 注销中可重建 users doc |
| 11 | 安全 | eraseHandwriting | 百度 API 凭据通过 URL 参数传递 |
| 12 | 数据库 | searchWrongs | 正则搜索无复合索引，大数据量下性能退化 |
| 13 | 数据库 | bookOps syncCount | 大用户 books 多时可能超时 |
| 14 | 数据库 | generatePaper | 缺少 paperId 类型校验和 wrongIds 数量上限 |
| 15 | 功能退化 | eraseHandwriting | 试卷擦除实际为简单像素替换，非 OpenCV inpaint |
| 16 | 架构 | packageTool | 子包过大（1463 行 JS，占主包 60%） |
| 17 | 架构 | utils/ | 30 个工具模块全在主包，部分仅被分包使用 |
| 18 | 代码质量 | detail.js | 三处重复的本地存储降级逻辑（40+ 行） |
| 19 | 代码质量 | 多处 | 魔法数字散布（50*1024、[1,3,7,15,30] 重复定义等） |
| 20 | 内存 | image-cache.js | 过期缓存文件从未从磁盘回收 |

## Low（18 项，精选 6 重点）

| # | 文件 | 问题 |
|---|---|---|
| 1 | cloud.js | ready()/readyOpenid() 轮询无取消机制，轻微内存泄漏 |
| 2 | splash.js | 1.5s 延迟期间无交互保护 |
| 3 | detail.js:286 | AI 解析云写失败时 UI 不更新（用户看不到结果） |
| 4 | settings.js:31 | 100 行 if-else 链应重构为 dispatch map |
| 5 | setProfile | 返回完整 patch 对象可能泄露内部字段名 |
| 6 | delWrong | 批量删除的 catch 块均为空，删除失败无补偿 |

## 第三方给的建议优先级
- **第一批**（紧急，安全 + 数据一致性）：#9 bookOps 非原子 / #8 moveWrong / #3 composeAndSave / #5 secCheck / #1 image-cache 空指针
- **第二批**（重要，bug + 功能）：M7 newbook 本地降级 ID / M8 success 跳转 paperId / #2 knowledge-picker 上限 / #14 home.js 多次 setData
- **第三批**（改善）：#15 cloud.js 分页 / detail.js 重复代码提取 / packageTool 拆分 / 补关键页面测试
