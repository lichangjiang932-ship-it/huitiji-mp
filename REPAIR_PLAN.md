# huitiji-mp 修复计划 · 2026-05-23

> 基于 AUDIT_SUMMARY.md 67 条问题制定。
> **用户决策**：VIP 保留"点击即成为 VIP"的 mock 模式，但 UI 必须改成不像真支付（避免虚假宣传 + 价格欺诈定性）。其他全部按实际修复。
> 执行方式：5 个阶段，每阶段独立 commit + 跑测试。建议用 worktree 分支 `fix/audit-67`。

---

## 阶段 0 · 准备（10 分钟）

- [ ] `cd projects/huitiji-mp-audit && git checkout -b fix/audit-67`
- [ ] 跑一次基线：`node -e "const fs=require('fs');fs.readdirSync('tests').forEach(t=>{if(t.endsWith('.test.js'))try{require('./tests/'+t);console.log('OK',t)}catch(e){console.log('FAIL',t,e.message)}})"` 确保 32 个测试当前全过
- [ ] 把 AUDIT_SUMMARY.md 复制进项目（已在审查目录，正式仓库需手动 cp）

---

## 阶段 1 · 上架阻塞清零（半天 · 优先级最高）

**目标**：跑完这一阶段，任何审核员/监管视角的 blocker 都清掉。允许 VIP mock 继续存在，但表现成"体验版"。

### 1.1 VIP "体验模式"重做（B1 + H4 + B7 一起改）

> 用户决策：**保留 mock confirm**，但 UI 不能让审核员误判为真支付。

- [ ] `pages/vip/vip.wxml`：
  - 删除所有真实价格数字（¥138 / 168 / 58 / 288 / 258 / 98）
  - 删除 `:23` "原价 ¥xxx" 划线对比
  - 删除 `:58` "限时优惠 · 新人首单立减 ¥60"
  - 按钮文案 "立即购买" → "立即开通（体验版）"
  - 顶部加显眼 banner：「当前为体验版，无需付费即可解锁全部功能。正式付费功能上线时另行通知」
  - 删除微信/支付宝二选一的支付方式 UI（保留也行，但要灰掉 + 标"暂未开放"）
- [ ] `pages/vip/vip.js`：
  - plans 字段保留套餐时长（年/半年/月）但去掉 price/originalPrice 字段
  - "开通"按钮文案统一"开通体验版"
- [ ] `pages/profile/profile.wxml:62`："成为会员，获取复习辅导好帮手" → "解锁体验版功能"
- [ ] `pages/home/home.js:225` 分享 title："我在用汇题辑整理错题，比错题本省一半时间" → "我在用汇题辑整理错题"
- [ ] `cloudfunctions/vipOrder/index.js`：confirm 路径保留 mock（用户决策），但在 return 里加一个标记字段 `mockConfirm: true` 方便后续审计
- [ ] grep 检查：`grep -rn "立即购买\|原价\|限时\|立减\|提分\|学习神器\|提高.*成绩\|省一半" miniprogram/`，必须 0 命中

### 1.2 协议大改（B3 + H5 + H6 一起过）

- [ ] `pages/agreement/agreement.js`：删 5 处 `本文为开发演示版本，正式发布前将由运营方提交微信公众平台审核` 尾注，替换为：
  - 主体名称（用户填）
  - 联系邮箱（用户填，临时可用 `service@huitiji.example`）
  - 生效日期：2026-05-23
- [ ] `info` 协议字段清单**补**：
  - 微信昵称
  - 头像
  - 年级 / 学段
  - 错题图片（用于 AI 识别讲解）
  - AI 提示文本
- [ ] `third` 协议**补**第三方：
  - 小米 MiMo / OpenAI 兼容大模型服务（共享：错题图片 base64 + 提示文本；用途：题目识别与讲解；境内节点）
- [ ] `child` 协议补：未成年人数据出境/送第三方算力的专项说明 + 监护人撤回路径
- [ ] **儿童协议跳错页修复**（B4，1 行）：`components/privacy-modal/index.wxml:35` `data-t="children"` → `data-t="child"`
- [ ] 监护人弹窗 `privacy-modal/index.wxml:38` 加第三项 checkbox：「同意将错题图片发送至第三方 AI 服务（境内）进行题目识别」（未勾选时禁用 AI 功能）
- [ ] `cloudfunctions/aiAnalyzeWrong/index.js` 开头加 BASE_URL 白名单：必须以 `https://` 开头且域名匹配 `*.xiaomi.com` 或显式国内白名单，否则 fail-fast（防被运维误配 openai.com）

### 1.3 安全闭环：SecCheck fail-closed + AI 输出审核（B5 + H3）

- [ ] `cloudfunctions/secCheck/index.js`：
  - 未知错误改为 `{ok:false, safe:false, reason:'sec_check_error'}`（fail-closed）
  - 接口未开通（87014 / 604100）：返回 `{ok:false, safe:null, reason:'sec_not_enabled'}`，前端拒绝继续
- [ ] `cloudfunctions/aiAnalyzeWrong/index.js`：AI 返回 JSON 后：
  - 拼接 `title + answer + explain + steps + plan + ocrText` 成一段
  - 调 `cloud.openapi.security.msgSecCheck({ openid, scene:1, version:2, content })`
  - 命中违规丢弃整条结果，写日志 + 返回 `{ok:false, msg:'content_blocked'}`
  - SDK 异常或 `safe:null` 时：**儿童帐号默认拒绝**，成年帐号降级到只返回 ocrText（且 ocrText 单独再 secCheck 一遍）
- [ ] 移除 `aiAnalyzeWrong:237` "能力未开通 → safe:true" 的静默放行

### 1.4 类目与项目说明（B2）

- [ ] `project.config.json` description："布抄 1:1 UI 复刻 B 档" → "汇题辑 - 错题整理工具"
- [ ] `pages/settings/settings.wxml:35` 删除 "本作品为开发演示版 · 上架前需填入真实主体资质与微信公众平台备案号"，改成正式版权脚注
- [ ] 在 README 上架 Checklist 部分注明：**类目选「工具 > 效率」或「教育 > 教育工具」**，不要选「教育 > 中小学教育」（无办学/出版资质）

### 1.5 文案踩雷批量删（H4 收尾）

```bash
# 必须 0 命中：
grep -rn "保证\|100%\|最好\|第一\|治愈\|辅导\|神器\|提分\|省一半\|立减\|原价" miniprogram/
```

- [ ] vip / hint / faq / profile / share 文案中所有效果承诺词逐处替换为中性描述
- [ ] erase / vip 主打文案的"试卷擦除重练" → "擦除手写笔迹生成空白卷，仅供自测复习"（H8 一起做）
- [ ] erase 导出 PDF 加水印 "汇题辑·复习用·非原卷"（H8）

### 阶段 1 验证

- [ ] 跑全部测试 `find tests -name '*.test.js' -exec node {} \;`，绿
- [ ] 真机预览，走完：splash → onboarding → vip 体验开通 → 拍照入库 → AI 讲题 → 注销
- [ ] commit `fix(audit-stage1): 上架阻塞清零 - VIP 体验化 + 协议合规 + secCheck闭环`

---

## 阶段 2 · 数据安全加固（半天）

**目标**：堵 4 个 critical + 4 个 high 的攻击面。

### 2.1 fileID 鉴权重做（B6 → 一改堵 C7 + H1 + 越权 OCR）

- [ ] 新建 `cloudfunctions/common/path-guard.js`（先放本地一份，**所有需要的云函数复制**这个文件，因为不支持跨函数 require）：
  ```js
  // 严格 path 段精确匹配
  function isOwnedPath(filePath, openid) {
    if (!filePath || !openid) return false;
    const parts = filePath.split('/');
    return parts.some(p => p === openid);
  }
  // 强制前缀（推荐新文件用）
  function isCanonicalPath(filePath, openid) {
    return /^cloud:\/\/[^/]+\/users\/[^/]+\//.test(filePath) &&
           filePath.split('/').includes(openid);
  }
  ```
- [ ] `addWrong/index.js:86`：删除 `|| /^tmp\//.test(filePath)` 通配；改 `isOwnedPath`
- [ ] `eraseHandwriting/index.js:30-34`：`fid.includes('/tmp/${openid}/')` → `isOwnedPath(fid, openid)` 严格段匹配
- [ ] `aiAnalyzeWrong` 下载图前**二次校验** path：即使在 wrongs 表里命中也要 `isOwnedPath(fileID, openid)` 再校验一次（防 N3 跨字段污染）
- [ ] 写测试 `tests/path-guard.test.js`：
  - `cloud://e/wrongs/oVICTIM/foo_oABC_x.jpg` + openid=oABC → **拒绝**（曾经被 includes 放行）
  - `cloud://e/tmp/anything.jpg` + openid=oABC → 拒绝
  - `cloud://e/users/oABC/wrongs/x.jpg` + openid=oABC → 通过

### 2.2 updateWrong 字段越权（C2）

- [ ] `updateWrong/index.js:23` ALLOWED 列表：
  - 删除 `bookId` / `subject` / `grade` / `gradeBase`
  - 这些字段改走 `moveWrong`（已有该云函数）
  - 如果产品上确实需要在 detail 页改 subject，moveWrong 加 patch 参数并强制校验目标 book.subject 一致
- [ ] `updateWrongMany` 同步处理
- [ ] 写测试 `tests/update-wrong-allow.test.js`：传 `bookId` / `subject` 必须被 strip

### 2.3 aiAnalyzeWrong quota 原子化（C1）

- [ ] `aiAnalyzeWrong/index.js:104-149` chargeQuota fallback 重写：
  - 事务失败**不再降级**，直接 `return overLimit()` 或返回 `{ok:false, msg:'quota_busy'}`
  - rollback 失败的 catch 必须 `await db.collection('error_log').add(...)` 落日志，禁止静默吞
  - 如要保留 fallback，用条件 update：`db.collection('ai_quota').where({_id, count:_.lt(limit)}).update({data:{count:_.inc(1)}})` → `r.stats.updated===0` 即超额
- [ ] 写测试 `tests/quota-atomic.test.js`：mock 并发 50 调用，最终 count <= limit

### 2.4 bookOps reorder 限流 + dedupe（C3）

- [ ] `bookOps/index.js:155-173`：
  - 入口 `order = [...new Set(order)]`
  - 用聚合写法：把 order 数组转成 map，只 update 真正位置变化的 book
  - 加用户级 10s 限频（用 users 文档 `lastReorderAt` 字段判断）

### 2.5 composeAndSave / generatePaper 总量限制（H1）

- [ ] `composeAndSave/index.js` 入口：
  - 校验当前用户 papers 总数 ≤ 500，超则拒绝
  - 当日 composeAndSave 调用次数 ≤ 50（复用 ai_quota 的 quotaKey 思路）
- [ ] `generatePaper/index.js`：
  - 上传 HTML 前对 paper.title + wrongs[*].answer + ocrText 拼成长字符串送 msgSecCheck，命中拒绝
  - tempURL 有效期由 7200 改 600（10 分钟），减少作为 CDN 滥用窗口

### 2.6 searchWrongs 限频（H2）

- [ ] 在 `searchWrongs/index.js` 入口加用户级限频：1s 内同 openid 调用 ≤ 1 次（用内存 LRU 或 users.lastSearchAt 字段）
- [ ] 砍掉 5 字段 or 中的 `subject`（搜索意义不大）和 `tags`（先返回简化版），优先级 ocrText > title > aiHint
- [ ] count 改成 hasMore 推断（取 limit+1 条，多出来就是 hasMore）

### 2.7 deleteAccount 幂等 + 锁（M5）

- [ ] `deleteAccount/index.js` 开头：
  - users 文档 `update({deleting:true, deletingAt:now}, where:{_openid, deleting:_.neq(true)})`
  - r.stats.updated===0 直接返回 "already_deleting"
  - 完成后清 deleting 标记
- [ ] 其它写云函数（addWrong / updateWrong / composeAndSave）开头检查 user.deleting，若 true 直接拒绝

### 阶段 2 验证

- [ ] 跑 path-guard / update-wrong-allow / quota-atomic 三个新测试 + 32 个旧测试，全绿
- [ ] commit `fix(audit-stage2): 数据安全加固 - 路径鉴权重做 + 字段越权封堵 + 配额原子化`

---

## 阶段 3 · 用户体验关键修复（半天）

**目标**：清掉 P0/P1 体验问题，让"3 秒拍完入库"承诺成立。

### 3.1 品牌残留 + 假徽章（C4 + C5）

- [ ] `pages/splash/splash.wxml:7` 删除 `<view class="brand-foot">BUCHAO · v0.3</view>` 整行
- [ ] `pages/preview/preview.wxml:96` 删除硬编码 `<view class="trial-badge">剩1次体验</view>`；如要保留，改成读 `ai_quota` 真实剩余次数
- [ ] grep 兜底：`grep -rn "BUCHAO\|布抄" miniprogram/ cloudfunctions/` 必须 0 命中

### 3.2 拍照流程顺畅化（C6 + U13）

- [ ] `pages/preview/preview.js` onLoad 开头 `wx.showLoading({title:'正在打开...', mask:true})`，`<image bindload>` 触发后 hideLoading
- [ ] preview 旋转方法（preview.js:181-201）：若已有 rects/annotations，弹 `wx.showModal` 确认；确认后清空 + 旋转，取消则不动
- [ ] preview onUnload：`wx.hideLoading()` 确保不残留转圈

### 3.3 友好错误兜底（H12 + U2 + U3）

- [ ] `utils/err-msg.js`（已有）扩充：建 enum 映射表
  - `quota_exhausted` → "今日 AI 配额已用完，明天再来"
  - `rate_limited` → "请求太快了，歇一会再试"
  - `content_blocked` → "图片或题面包含敏感内容，无法处理"
  - `unauthenticated` → "请先登录"
  - 兜底："AI 暂时罢工了，稍后再试"
- [ ] `pages/preview/preview.js:709-714` 保存失败 modal：内容只显示 `friendly(err)`，不拼原始 errMsg
- [ ] `pages/detail/detail.js:163-169`：把 backend 返回的 msg enum 走 `friendly()` 翻译
- [ ] `pages/detail/detail.js:212-217` toast 文案 "云端暂存失败，已存本地" → "网络异常，AI 答案暂存在本机，建议联网后重新解析"

### 3.4 功能未上线统一表达（U11 + U12 + H11）

- [ ] 新建 `utils/feature-flags.js`：
  ```js
  module.exports = {
    erase: false,        // 试卷擦除暂未上线
    scanCorrect: false,  // 扫码批改暂未上线
    aiChat: false,       // AI 对话暂未上线
  };
  ```
- [ ] `pages/home/home.wxml:24-27`：试卷擦除卡片绑定 `class="card{{flags.erase?'':' card-disabled'}}"`，右上角加"开发中"角标
- [ ] `pages/home/home.wxml:8-11` 扫码入口同上灰态
- [ ] `pages/erase/erase.js:99-119` + `pages/preview/preview.js:159-175` + `pages/scan/scan.js`：统一用 `wx.showModal({title:'功能开发中', content:'试卷擦除/扫码批改正在测试，预计下个版本上线', showCancel:false})`
- [ ] 删除 preview.js 的两处 toast（159-175 区域）

### 3.5 跨页拍摄 UX（U1）

- [ ] `pages/shoot/shoot.wxml`：跨页模式下顶部固定显示"已拍 X 页 · 至少需要 2 页"
- [ ] `pages/shoot/shoot.js:25-27` 切模式时若 `multiPages.length > 0`，弹 modal "未提交的页将被清空，确定切换？"

### 3.6 home 列表骨架不闪回（U4）

- [ ] `pages/home/home.js`：加 `data.booksLoaded`，首次拉完 true，setData 时只在 `!booksLoaded && books.length===0` 时显示骨架
- [ ] `home.wxml:33` `wx:if="{{!books.length}}"` → `wx:if="{{!booksLoaded && !books.length}}"`

### 阶段 3 验证

- [ ] 真机走全流程：拍照 → 预览 → 标注 → 保存 → 详情 → AI 讲题；旋转有警告；空白窗口消失
- [ ] commit `fix(audit-stage3): UX 关键问题 - 品牌残留/拍照流程/友好错误/feature flags`

---

## 阶段 4 · 工程债批量清（半天 ~ 1 天，可分批 commit）

**目标**：让 3 个月后接手者看得懂；为下一轮迭代铺路。

### 4.1 共享代码下沉（E1 + E2 + E3）

- [ ] 决策：**保留 `cloudfunctions/common/` 目录**，但改用部署脚本 `scripts/sync-common.sh`：
  ```bash
  # 每次部署前把 common/*.js 复制到所有需要的云函数下
  for fn in addWrong listMine searchWrongs bookOps updateWrong updateWrongMany aiAnalyzeWrong; do
    cp -r cloudfunctions/common/lib cloudfunctions/$fn/_shared
  done
  ```
- [ ] 抽离到 `cloudfunctions/common/lib/`：
  - `grade.js`：normalizeGrade / GRADE_ALIAS / gradeStem / normalizeGradeMeta
  - `constants.js`：SUBJECTS / GRADES / TERMS
  - `path-guard.js`（阶段 2 已建）
  - `quota.js`：原子配额工具
  - `owner.js`：ownership check 统一封装
- [ ] 改 6 个云函数 require `./_shared/grade.js` 等
- [ ] 前端 `miniprogram/utils/constants.js` 单源 SUBJECTS / GRADES，替换 7 处硬编码
- [ ] common/README.md 改写说明"不支持跨云函数 require，使用 sync-common.sh 拷贝"
- [ ] 更新 RELEASE_NOTES 提醒部署流程

### 4.2 preview.js 拆分（E4，最大工程）

> 单独 PR 做，因为 794 行触动面大。

- [ ] 建 `pages/preview/behaviors/`：
  - `crop-behavior.js`：裁剪 / 旋转 / 仿射变换
  - `annotate-behavior.js`：rects / 画笔标注
  - `export-behavior.js`：保存 / 打印 / 导出云函数调用
  - `multipage-behavior.js`：跨页拍摄状态机
- [ ] preview.js 改 Page 用 `behaviors: [...]` 引入
- [ ] 单独跑回归测试

### 4.3 储存口径文档化（E7 + E6）

- [ ] 新建 `docs/STORAGE_KEYS.md` 列每个 key：owner / 何时清 / 与云端关系（cache / mirror / standalone）
- [ ] 修 typo：`__pending_reports` vs `__reports_pending` 统一 `__reports_pending`
  - `pages/settings/settings.js:79` 改 key
  - 抽 `utils/report-queue.js` 常量 + 工具方法

### 4.4 环境配置脚本化（E9）

- [ ] 建 `scripts/set-env.js`：`node scripts/set-env.js prod|staging|local`
- [ ] `miniprogram/app.js:6` 改读 `__ENV_ID__` 占位符，由脚本写入
- [ ] 删除 `app.js:36` 的 `__ENV_ID__` 残留校验（改为脚本时机校验）
- [ ] git-ignore `miniprogram/env.local.js`

### 4.5 命名 / 文档同步（E8 + E10）

- [ ] `utils/user-grade.js` → `utils/grade-state.js`，更新 6 处 require
- [ ] README 写实际数字（31 页 + 8 组件 + 21 云函数）；考虑加 `scripts/gen-stats.js` 自动化
- [ ] 三份部署文档合并：保留 `DEPLOY.md` 单文件，`CLOUD_BACKEND_DEPLOY_CURRENT.md` + `CLOUD_SETUP.md` 移到 `docs/archive/`
- [ ] README Changelog 加 v0.4 条目

### 4.6 依赖升级（E11）

- [ ] `scripts/bump-cloud-deps.js`：批量 `wx-server-sdk ~2.6.3 → ~3.0` 改 package.json
- [ ] jimp 单独 PR：建本地 fixture 测试图，对比 jimp 0.22 vs 1.x 擦除算法输出一致性

### 4.7 console / debug 残留清理（E12）

- [ ] grep `console.log` 在生产代码（非云函数）的 12 处：
  - 留下 console.error / console.warn 但走 `utils/log.js` 统一封装
  - debug log 删
- [ ] `settings.wxml:30` bindlongpress="showPerf" 隐藏入口：用 env 标志位控制，生产关闭

### 阶段 4 验证

- [ ] 跑全部 32 + 新增 5 测试，全绿
- [ ] 真机回归核心流程
- [ ] 多次 commit：`refactor(common)` / `refactor(preview-behaviors)` / `docs(storage-keys)` / `chore(env-script)` / `chore(deps)`

---

## 阶段 5 · 性能与扫尾（2 小时）

**目标**：把 2026-05-23 性能计划的 Task 3-5 跑完，sweep Lens 1 P2 + Lens 4 minor。

### 5.1 完成性能计划 Task 3-5

- [ ] `docs/superpowers/plans/2026-05-23-miniprogram-performance.md` 顶部加 STATUS 表
- [ ] Task 3 detail 首屏：先 setData 文本字段，图片缓存路径异步解析
- [ ] Task 4 home/analysis：local user data 先渲染，cloud books/papers/unread 并行 Promise.all
- [ ] Task 5 跑 page-perf.test + grade.test + cloud-getall.test

### 5.2 其他 P2 / minor

- [ ] `pages/success/success.wxml` 术语统一："试卷已收录" → "已收入错题本"
- [ ] `pages/onboarding/onboarding.js`：3 屏插画改用产品真实截图（先用占位 picsum.photos/seed/...，后续设计补图）
- [ ] `pages/profile/profile` 或 `settings` 加"修改年龄分组"入口（U9）
- [ ] vip 页加额度说明（U10）
- [ ] preview 编辑工具条加"重拍"按钮（U5）
- [ ] preview onUnload `wx.hideLoading()`（U6，阶段 3 已做的话跳过）
- [ ] book 页 goShoot 时若 activeSub != book.subject，弹 confirm（U14）
- [ ] service-sheet 加真实邮箱（M1）
- [ ] settings 长按 perf 入口生产关闭（M2）
- [ ] markRead {all:true} 加 5s 限频（M3）
- [ ] bookOps add reuse 合并 subjects 加 `.slice(0,20)`（M4）
- [ ] eraseHandwriting 上传 cloudPath 改 `users/{openid}/erased/...`（M6）

### 5.3 最终验证

- [ ] 全部 32 + 新增测试全绿
- [ ] 真机基础库 2.13.0+ 通过
- [ ] 体验版二维码内部测试一轮
- [ ] commit `chore(audit-stage5): 性能计划收尾 + P2/minor 清扫`

---

## 完成定义（Done When）

- [ ] AUDIT_SUMMARY.md 的 67 条问题全部有对应 commit 或显式 deferred 说明
- [ ] grep 0 命中：BUCHAO / 布抄 / 立即购买 / 原价 / 限时立减 / 提分 / 学习神器 / 省一半 / 开发演示版本
- [ ] 跑全部测试绿
- [ ] 真机回归通过
- [ ] RELEASE_NOTES 新增 v0.4 条目，列改动摘要
- [ ] PR 打上 `audit-67` 标签，自我 perspective-taking 4-lens 再扫一遍 → 写 PR 描述

---

## 时间预估

| 阶段 | 内容 | 预估 |
|---|---|---|
| 1 | 上架阻塞清零 | 半天 |
| 2 | 数据安全加固 | 半天 |
| 3 | UX 关键修复 | 半天 |
| 4 | 工程债批量清 | 1 天 |
| 5 | 性能 + 扫尾 | 2 小时 |
| **合计** | | **3 天** |

可以并行：阶段 1 和 2 之间无依赖（阶段 1 = 文案/配置，阶段 2 = 云函数逻辑），开两个 subagent 可压缩到 1 天。阶段 4.2（preview.js 拆分）建议单独人/单独 PR 做，触动面太大不要和其他改动混。

---

## 修复时的纪律（防止又踩坑）

1. **每个云函数改完跑一次 Lens 2 自查**：我是攻击者，怎么绕过这次修复？
2. **每改一个文案，grep 一次旧词**，防一处漏改
3. **每 commit < 200 行**，方便 review 和回滚
4. **不动测试逻辑**，新增测试可以，删测试必须在 commit message 解释
5. **VIP 体验化是产品决策**，code 不要再"修复"成真支付——加注释说明"intentional mock"
