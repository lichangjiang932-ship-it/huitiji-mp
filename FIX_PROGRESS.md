# MULTILENS_REVIEW 修复进度

- A: generatePaper 测试失败根因是 pdfkit 未安装(npm install 修复),非 paper-styles 缺失。index.js 第7行 require 的是 pdfkit 不是 paper-styles。paper-styles.js 全仓无 require,系孤立死代码,按 P2-1 删除(未纳入 sync)。 — 待 commit
- A: paper-styles.js 删除 + npm install 修 pdfkit。commit 29b0275 — done
- B: deleteAccount collectFileIDs 补扫 books.coverImage,仅收 images/user/<openid>/ 私有段 cloud:// (避免误删共享预设封面)。二轮兜底因共用同函数自动覆盖。 — 待 commit
- C: 新增 _shared/image-peek.js(peek 文件头探宽高,从 aiAnalyzeWrong 抽出),eraseHandwriting 加巨图拒绝(>4000px 返 image_too_large)+ 每日配额 chargeDailyQuota(key=erase,默认30)。已 sync 21 份。 — 待 commit
- D: isAllowedBaseUrl 的 ALLOW_ANY_AI_DOMAIN 后门加 && NODE_ENV!=='production',生产误配也不放行任意域名。 — 待 commit
- E: erase.js apply() 用 err-msg.friendly() 按 code 分支:feature_disabled 才弹"功能开发中",其余(upload/download/quota/image_too_large/限频/网络)给可区分可重试提示。 — 待 commit
- F: 删除 updateWrong/updateWrongMany 的死函数 normalizeSubject + eslint-disable + 连带不再使用的 SUBJECTS 导入(subject 已走 moveWrong)。 — 待 commit
- G: markRead 写分支前补 assertNotDeleting,与全站写操作过注销闸门口径一致。 — 待 commit
- H: path-guard.js ALLOWED_PARENT_DIRS 去掉废弃 tmp 前缀(前端 uploadImage 仅写 wrong/avatar/erase/report,无 tmp/ 写入)。其余前缀保留(messages/exports 等不确定,按保守口径留)。已 sync 21 份。 — 待 commit
- F-followup: quota-vip-ai-privacy.test.js 原断言 updateWrong/updateWrongMany 必须含 normalizeSubject,与 P2-1 删除相矛盾,系陈旧测试。改为只校验 addWrong/aiAnalyzeWrong 含 subject 白名单,并新增断言 updateWrong/Many 的 ALLOWED 不含 subject。 — 待 commit
- 全部完成: npm test All 98 node-style test files passed (绿)。
- 配额大重构(P1-2 收敛 quota 到 _shared)按指示 deferred,本轮不做。
