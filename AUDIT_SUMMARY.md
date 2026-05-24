# huitiji-mp · 4-Lens 全视角审查报告

> 日期：2026-05-23
> 项目：lichangjiang932-ship-it/huitiji-mp（汇题辑微信小程序）
> 方法：perspective-taking 四视角并行（用户 / 攻击者 / 接手者 / 审核员）
> 原始报告：AUDIT_LENS2.md + 三份 inline 报告（lens1/3/4）

合计找到 67 条新问题（4 critical + 5 blocker + 6 high + 4 major + 5 P0 + 10 P1 + 14 P2 + 余下 minor）。
所有问题均未在 RELEASE_NOTES.md 出现，即历次 Batch I/J/K/L 没扫到的盲区。

---

## 一、上架前必修（BLOCKER · 不修就驳回 / 不修就出事）

### B1 · VIP mock 支付构成虚假宣传（来自 Lens 4 + Lens 2 双确认）
- `pages/vip/vip.wxml:18-24,58,63` 显示真价 ¥138/168/58、原价对比、"限时优惠 立减 ¥60"、"立即购买"
- `vipOrder/index.js:72-105` confirm 路径无任何支付校验，前端调一下就 paid=true expireAt=+18 月
- 审核员一定会点"立即购买"——直接给 VIP 不扣款，判**虚假宣传 + 个人主体做支付 + 价格欺诈**三连
- 修复：三选一——(A) 接 wx.requestPayment（要企业资质）；(B) 隐藏所有价格 + 改"敬请期待"；(C) 整个 vip 入口下线

### B2 · 教育类目无资质，类目说明文字直接暴露"开发演示"
- `settings.wxml:35` 明文写"本作品为开发演示版 · 上架前需填入真实主体资质"
- `project.config.json` description="布抄 1:1 UI 复刻 B 档" 仿制项目说明
- 修复：类目降到「工具 > 效率」或「教育 > 教育工具」；删所有"辅导/提分/老师讲解"措辞

### B3 · 5 个协议页全部带「开发演示版本」尾注
- `agreement.js:29,57,84,101,124` privacy/terms/child/info/third 五处尾注
- 审核员看到"开发演示版本"立刻判定主体未确定 → 驳回隐私合规
- 修复：删全部尾注 + 写真实主体 + 联系邮箱 + 生效日期

### B4 · 儿童隐私政策入口跳错页（data-t="children" vs 注册键 "child"）
- `components/privacy-modal/index.wxml:35` 传 `children`，`agreement.js` 字典只注册 `child` → 回退到普通隐私政策
- 监护人点"儿童隐私政策"实际看到的不是儿童版本，**违反《儿童个保规定》第八条**
- 修复：键名统一 `child`，加 e2e 覆盖未满 14 岁路径

### B5 · AI 文本输出未走 msgSecCheck（fail-open）
- `aiAnalyzeWrong/index.js:219-238` 只对**输入图**调 imgSecCheck，AI 返回的 title/answer/explain/steps/plan/ocrText 整段没过 msgSecCheck
- `secCheck/index.js:19-22` + `aiAnalyzeWrong:237` 能力未开通时 `safe:true`（fail-open）
- 一旦 OCR 出敏感词原文直出给小学生 → 截图爆负面舆情；审核员开测试帐号能复现
- 修复：(a) AI 返回 JSON 拼成字符串送 msgSecCheck v2，命中丢弃整条；(b) 能力未开通改 fail-closed

### B6 · addWrong 的 fileID 鉴权用 `includes(openid)` 子串匹配 + tmp/ 通配
- `cloudfunctions/addWrong/index.js:86` `ownsPath = filePath.includes(openid) || /^tmp\//.test(filePath)`
- 攻击者传任意 `tmp/...` 路径或路径里含自己 openid 的他人文件，可越权读取/挪用他人 tmp 图
- 配合 aiAnalyzeWrong → 让 AI 帮你 OCR 受害者的图
- 修复：path 段精确匹配（split('/') 后某一段严格等于 openid）+ 取消 tmp/ 通配 + 强制 `users/{openid}/wrongs/` 前缀

### B7 · vipOrder.confirm 无 mock 开关 = 全员白嫖 VIP
- `vipOrder/index.js:72-105` confirm 无真实支付凭证校验
- 上线后任何登录用户 create + confirm 立刻拿 18 个月 VIP
- 修复：默认 `ALLOW_MOCK_CONFIRM != '1'` 关闭，confirm 改为只接微信支付回调云函数触发

---

## 二、严重（CRITICAL / P0 · 必修不影响上架但出事就麻烦）

### C1 · aiAnalyzeWrong fallback quota 非原子，并发可超刷甚至打负数
- `aiAnalyzeWrong/index.js:104-149` 事务失败降级到 inc + get + rollback，rollback 失败被静默 catch 吞
- 并发 50 个 callFunction → count 可冲到 limit+N 永久卡死或被打成负数（当日无限免费 AI）
- 修复：事务失败 fail-fast 不降级 + rollback 失败必须落日志 + 用条件 update（where count<limit + $inc）

### C2 · updateWrong/updateWrongMany 允许跨字段越权（bookId/subject/grade）
- `updateWrong/index.js:23` ALLOWED 含 `bookId`、`subject`、`grade`，无与 book 的一致性校验
- addWrong 有"book 为准"强对齐，update 路径完全没有 → 攻击者把自己 wrong.subject 改成"物理"再 moveWrong，污染统计
- updateWrongMany 一次 500 条放大攻击面
- 修复：改 bookId 时校验目标 book._openid；改 subject/grade 时校验与 bookId 所属 book 一致，或禁止改这俩（强制走 moveWrong）

### C3 · bookOps reorder 无限流 + 重复 id 不去重 → 写风暴
- `bookOps/index.js:155-173` `Promise.all(order.map(update))` 200 个并发，order 内重 id 不 dedupe
- 单次调用消耗 200 次 DB 写，1000 连发 = 20w 次 → 吃光免费额度
- 修复：`order = [...new Set(order)]`；reorder 用户级 10s 限频

### C4 · 启动页残留 "BUCHAO · v0.3" 旧品牌（来自 Lens 1）
- `pages/splash/splash.wxml:7` `<view class="brand-foot">BUCHAO · v0.3</view>`
- 用户第一眼看到 "BUCHAO" 跟微信里搜的「汇题辑」对不上，怀疑下错或山寨
- 修复：删该行或改成"汇题辑"

### C5 · "剩 1 次体验" 是写死在 WXML 里的假徽章
- `pages/preview/preview.wxml:96` `<view class="trial-badge">剩1次体验</view>` 硬编码
- 第一次拍完就告诉用户"剩 1 次"，VIP 用户也看得到，识破后信任直接崩
- 修复：要么真接 quota 按用户实际剩余次数渲染，要么删

### C6 · 拍照 → 预览 1.5 秒空白窗口
- `shoot.js:62` navigateTo 后 preview onLoad 无 loading 占位，等 `<image bindload>` 才知道宽高
- 手机一般 / 图大时 1-3 秒纯白屏 → 打破"3 秒入库"承诺第一步
- 修复：preview onLoad `wx.showLoading`，或 `wx:if="{{imgW}}"` 显示骨架

### C7 · eraseHandwriting 路径白名单仍是子串匹配
- `eraseHandwriting/index.js:30-34` `fid.includes('/tmp/'+openid+'/')`
- 配合 B6（addWrong 越权绑定）→ 跨用户对他人原图执行擦除并下载结果
- 修复：path 解析后段精确匹配 + 校验绑定 wrong.imageFileID 路径段含调用者 openid

---

## 三、高危（HIGH / MAJOR · 不堵但风险大）

### H1 · composeAndSave / generatePaper 无总量限制
- 单用户可造 10w 个 paper + 上传 10w 个 HTML 到云存储
- generatePaper 出的 tempURL 是公开 https，可当**免费 CDN 托管违规内容**（即使无 XSS 也算合规黑点）
- 修复：papers 集合每用户硬上限（500）+ composeAndSave 每日 50 次限频 + generatePaper 内容预审 msgSecCheck

### H2 · searchWrongs 慢查询/可被刷
- `searchWrongs/index.js:75-93` 5 字段 `_.or` + db.RegExp，全表扫，count + get 双倍
- 10qps 关键词搜索 + 5k 自有 wrongs → 耗光集合查询配额
- 修复：搜索限频；ocrText 建索引；去掉 count 用 hasMore 推断

### H3 · secCheck 异常一律放行（fail-open）
- `secCheck/index.js:41-47` 只对 87014 当违规，其他错误（接口未开通/超大文件/频率限制）全部 `safe:true`
- 攻击者用 7MB 图（imgSecCheck 上限 1MB）→ 报错放行 → 违规图入库
- 修复：未知错误 fail-closed；接口未开通时返回 `safe:null` 走人工 review

### H4 · 营销文案踩教培红线 + 价格欺诈
- `vip.wxml:9,71`"辅导孩子学习神器/帮助孩子提高学习成绩"——《广告法》二十四条禁止教育效果保证性承诺，"双减"严控
- `vip.js plans` 显示"原价 ¥288"无 7 日内成交基线 → 标准虚构原价 +「限时」无截止时间 → 持续价格欺诈
- `home.js:225` 分享语"比错题本省一半时间"——量化对比无依据
- 修复：删所有效果承诺；原价改"参考价"或删；限时必须真倒计时；分享语去量化

### H5 · 隐私政策声明字段与实际收集不一致 + 漏报小米 MiMo
- info 协议未声明：(a) 微信昵称/头像（profile-edit）；(b) 年级（user-grade.js）；(c) AI 上传给小米 MiMo 的图片 base64
- third 协议只写微信和腾讯云，**漏写小米 MiMo**——硬伤
- 修复：补全字段清单 + third 协议加"小米 MiMo / OpenAI 兼容大模型，共享：错题图 + 用户提示"

### H6 · 未成年人数据送第三方算力风险（《个保法》三十一条）
- 儿童分支也直接调 aiAnalyzeWrong → 把孩子手写题图发到 XIAOMI_MIMO_BASE_URL（可能被配成境外端点）
- 监护人确认弹窗 checkbox 只勾"上传云端"，没勾"送第三方 AI"
- 修复：监护人弹窗加第三项 checkbox；BASE_URL 加白名单校验禁止配 openai.com 等境外端点

### H7 · AI 答案无 disclaimer + 错题本"AI 教错"舆情风险
- LLM 在数学应用题、文言文释义常出错，UI 把 AI 答案当真答案，无"仅供参考"提示
- "汇题辑教孩子学错"截图传播是小红书/抖音典型爆款负面素材
- 修复：preview 页 AI 解答区顶部固定"AI 内容仅供参考，可能有误，请以老师为准"

### H8 · 试卷擦除"帮抄作业"舆情归因
- 主打文案"试卷擦除重练"可被解读为"擦掉老师批改后重新做" / "AI 帮抄作业新工具"
- "双减"工作组优先打击点
- 修复：文案改"擦除手写笔迹生成可重练空白卷，仅供自测复习"；导出 PDF 加水印"汇题辑·复习用·非原卷"

### H9 · 教辅原题/考卷扫描版权风险
- terms 协议三写"用户上传内容著作权归用户本人"——错误，用户没出版社授权
- 人教社/北师大近年批量起诉过这类工具
- 修复：terms 改"用户应确保上传不侵权 + 合理使用范围"；report 加"版权投诉"项；建 takedown SOP

### H10 · "不同意 → 退出小程序"违反隐私指引
- `privacy-modal/index.js:18-29` 不同意直接 `wx.exitMiniProgram`
- 微信 2022 隐私保护指引：不得以不同意非必要为由拒绝基础功能
- 修复：不同意改"仅浏览模式"或软退出"我再看看"

### H11 · eraseHandwriting 失败用 toast 提示"功能开发中"（preview vs erase 两处不一致）
- `preview.js:159-175` 用 toast；`erase.js:99-119` 同款用 modal
- 用户反复点 → 反复上传 + 调云函数浪费配额
- 修复：统一为 modal + pending 禁用按钮

### H12 · 保存错题失败 modal 直接拼 err.message 给家长
- `preview.js:709-714` 把 `FunctionError: Code: -501001` 这种乱码丢给家长
- 修复：用项目已有的 `friendly(err)` 包一层

---

## 四、工程债（Lens 3 · 现在还小再加 2 个 feature 就崩）

### E1 · `cloudfunctions/common/` 是死代码 + 21 个云函数全部独立 init
- `grep -rn "require.*common" cloudfunctions` 0 命中，common/README 说能 require 是**谎话**（微信云开发不支持跨函数 require）
- 加一个全局日志/限流需改 21 个文件
- 修复：要么用 `file:../common` npm 软链 + deploy 脚本，要么删除整个 common 目录改 README

### E2 · normalizeGrade/GRADE_ALIAS 在 6 个云函数里复制粘贴
- searchWrongs:46-57 / addWrong:17-41 / listMine:7-18 / bookOps:12-31 / updateWrong:28 / updateWrongMany:24
- RELEASE_NOTES 修过的 grade 口径一致性 bug 根因没动，下次必复发
- 修复：抽 common/grade.js + 全部云函数 import

### E3 · 11 处科目数组硬编码 `['语文','数学',...]`
- 7 处前端 + 4 处云函数，每处重写整个数组
- "加科学科目"必改 11 处，漏 1 处就出"加进去但筛不出来"
- 修复：utils/constants.js + cloudfunctions/common/constants.js 单源

### E4 · `preview.js` 794 行单文件承担 7 种模式（crop/editor/select/annotate/print/multi/export）
- data 33 字段，方法 30 个，是 wrong.js (375 行) 的两倍
- 历次 14 个 Lens 2 bug 多数集中在 preview.js，因为它就是屎山入口
- 修复：拆 behaviors/crop-behavior.js / annotate-behavior.js / export-behavior.js

### E5 · 性能计划 5 个任务只完成 2 个（Task 1+2 done, 3+4+5 未做）
- `docs/superpowers/plans/2026-05-23-miniprogram-performance.md` 顶部"REQUIRED SUB-SKILL"语气强势但实际半途
- page-perf.js 只服务 wrong.js 一页，home/detail/analysis 仍每次 onShow 全量拉
- 修复：plan 顶部加 STATUS 表标注 Task 3-5 deferred，或完成

### E6 · `__pending_reports` vs `__reports_pending` 同义双 key（typo）
- app.js:83/102 + report.js:57/59 用 `__reports_pending`
- settings.js:79 用 `__pending_reports`（颠倒）
- settings 页"待上报数量"永远显示 0
- 修复：抽 utils/report-queue.js 常量，删一个

### E7 · storage 与云数据库的 source-of-truth 断层
- wrongList / messages / books / paperList 本地都有，云端也有；migrate.js 还在清旧 wrongList
- 新功能"已读未读"该写哪？没人知道
- 修复：加 docs/STORAGE_KEYS.md 列每个 key 的 owner

### E8 · 双 grade util 文件职责模糊（grade.js + user-grade.js）
- user-grade.js 反过来 require grade.js；命名暗示用户实体但实际是"当前选中年级 + 显示工具"
- 修复：user-grade.js → grade-state.js

### E9 · 云开发环境 ID 在前端硬编码（cloud1-7g56gaj702c99bfd）
- `app.js:6` 写死，但 `:36` 还残留 `__ENV_ID__` 占位符判定
- staging 测试容易误推到正式
- 修复：scripts/set-env.js + git-ignored env.local.js

### E10 · README/RELEASE_NOTES 与代码事实不符
- README:11 "33 页 + 6 组件"，实际 31 页 + 8 组件
- 3 份部署文档并存（CLOUD_BACKEND_DEPLOY_CURRENT.md + CLOUD_SETUP.md + DEPLOY.md），谁是 source 没说
- 修复：README 计数自动化；3 份部署合一，其他归 docs/archive/

### E11 · wx-server-sdk 21 处写死 ~2.6.3（最新 3.x）+ jimp@0.22.10 已 deprecated
- jimp 老版本有 prototype pollution advisory
- 修复：scripts/bump-cloud-deps.js 批量升级 + jimp 单独 plan 验证图像算法

---

## 五、用户体验（Lens 1 · P1/P2）

### U1 · 跨页拍摄至少 2 张限制不显眼 + 切模式静默清空
- shoot.js:25-27 切模式直接清 multiPages；wxml 顶部没"为什么需要 2 张/已拍几张"

### U2 · AI 讲题失败用 `friendly(msg)` 但收到的是字符串 enum，弹出英文 "rate_limited" / "quota_exhausted"
- detail.js:163-169

### U3 · detail 页"云端暂存失败，已存本地" toast 误导用户切换设备就丢
- detail.js:212-217

### U4 · home 列表骨架屏闪回 → 用户以为数据被清
- home.wxml:33 wx:if 没"已经加载过"guard

### U5 · preview 无"重拍"按钮，要 back() 重走相机授权
- preview 编辑工具条整段没该入口

### U6 · preview 保存中按 back，loading 不自动关，错题"凭空消失/多出"
- preview.js:619-718 onUnload 没 hideLoading

### U7 · success 页术语混乱（"试卷" vs "错题本"）
- success.wxml:18-26

### U8 · onboarding 3 页都是字体图标，没真实截图说服力
- onboarding.js:5-23

### U9 · privacy-modal 弹一次就不再弹，"未成年人/成年"勾错后无入口改
- home.js:25-26

### U10 · vip 页文案空泛"无限次 AI 讲题"等额度未说明
- vip.wxml:9-14

### U11 · home 把"试卷擦除"卡片跟"错题收集"并列大卡，进去才知功能未上线
- home.wxml:24-27 + erase.js:99-119

### U12 · scan 入口承诺"扫码批改"，实际只是 wx.scanCode 弹 modal 显示原文
- home.wxml:8-11 + scan.js:8-21

### U13 · preview 旋转一次清掉所有 rects/annotations/crop 无警告
- preview.js:181-201

### U14 · book 页学科 tab 切到空学科时 goShoot 把题塞到错本错科
- book.js goShoot()

---

## 六、合规细节（Lens 4 · Minor）

### M1 · 投诉举报路径无真实主体联系方式
- service-sheet 只有"微信号 huitiji-service"，无邮箱、电话、主体
- 修复：补 service@<主体域名>

### M2 · 设置页"汇题辑版本"长按出性能页（隐藏功能上架后留着不合规）
- settings.wxml:30 bindlongpress="showPerf"

### M3 · markRead {all:true} / quickstart 等无限频，可作为压测
- markRead/index.js:11-15；quickstart 1000 并发可造 users 重复文档（无唯一索引）

### M4 · bookOps add reuse 时 subjects 数组合并无总长上限
- bookOps/index.js:79-90 → 1.5MB 单文档可能撞 16MB 上限

### M5 · deleteAccount 无幂等 / 无锁 / 无冷却 + 与并发写竞态
- 10 个 deleteAccount 并发 + 中途 addWrong = 注销不彻底（孤儿 wrongs/books）

### M6 · eraseHandwriting 上传路径不含 openid（`erased/{ts}_{rand}.jpg`）
- 注销时 wrongs.erasedFileID 没关联的孤儿擦除图永久残留 → GDPR 合规

### M7 · aiAnalyzeWrong system prompt 注入边界 case（Unicode 零宽 + slice 截断）
- 低概率改 AI 输出风格
- 修复：NFKC normalize + 去零宽字符

---

## 最优先 7 条修复路线图

按"修一处堵多处" + "上架阻塞优先" 排序：

1. **B1（VIP mock）** + **B7（vipOrder.confirm 加开关）** —— 上架前必做，绑定一起改
2. **B3（5 协议页演示尾注）** + **H5（声明字段不一致）** + **H6（儿童送第三方算力）** —— 一次过协议大改
3. **B6（addWrong fileID 鉴权）** —— 修一处堵 C7 跨用户擦除 + C2 部分越权 + 越权 OCR
4. **B4（儿童协议跳错页）** —— 1 行修复，blocker
5. **B5（AI 文本输出过 msgSecCheck）+ H3（secCheck fail-open 改 fail-closed）** —— 一起改合规闭环
6. **C1（aiAnalyzeWrong quota 原子）** + **C2（updateWrong 字段越权）** + **C3（bookOps reorder 限流）** —— 三个云函数加固
7. **C4（splash BUCHAO）** + **C5（剩 1 次假徽章）** + **C6（拍照空白窗口）** —— 用户体验三连，2 小时改完

之后再批量推 E1-E11 工程债。
