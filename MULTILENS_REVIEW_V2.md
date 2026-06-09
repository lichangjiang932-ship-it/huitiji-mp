# MULTI-LENS REVIEW · 5 视角多角度审查总报告

> 日期：2026-06-01
> 项目：汇题辑（huitiji-mp）· 微信小程序 · 错题收集 + AI 讲解 + 组卷导出
> 方法：5 个独立子代理并行深扫（攻击者 / 审核员 / 用户 / 接手者 / 性能）
> 基线：`main` HEAD = `f53972c`（v2.0.0-rc1 + 6 个 audit 批次合入后）
> 已对照：4 轮 100+ 项历史审计（AUDIT_LENS2 / AUDIT2 / AUDIT3 / AUDIT4 / 三视角 P0-A）已修项不再列

---

## 一、总览：5 视角问题分布

| 视角 | 总条 | P0 | P1 | P2 | P3 | 关键发现 |
|---|---|---|---|---|---|---|
| 🛡 攻击者 | 8 + 4附 | **1** | 1 | 3 | 3 | 1 个 P0：`vipOrder.confirm` 并发可叠加 vipExpireAt（mock 模式即可被刷） |
| ⚖ 审核员 | 22 | **7** | 6 | 5 | 4 | 7 个 P0：教培/校外辅导/私教学段关键词、个人主体 VIP 入口、诱导分享、第三方 AI 协议、注销 minor 锁 |
| 👤 用户 | 25 | **7** | 5 | 4 | 9 | 7 个 P0：AI 讲题 15s 无阶段提示、500 条全量无真分页、首页复习跳错题、注销卡 30s 不可取消、字体未配对用户文案不友好 |
| 🛠 接手者 | 25 | 4 | 8 | 7 | 6 | 4 个 P0：`error.js` 旧 friendly 与 `err-msg.js` 同名共存、report.js 不带 env/version、`pages/leaderboard/` 空目录、deleteAccount 硬编 10 集合 |
| ⚡ 性能 | 18 | **4** | 6 | 5 | 3 | 4 个 P0：主包 icons.wxss 35KB 全量 import、零分包、knowledge-data.js 9.7KB 常驻、cover-presets.js 5 个 cloud:// 长串、preview tMove 无节流 |

**总真问题：约 100 条，其中 P0 = 23 条，P1 = 26 条**。

---

## 二、必须立刻修的 P0（23 条按视角汇总）

### 🛡 攻击者（1 条 P0）

| # | 文件:行号 | 问题 | 攻击复现 | 修复 |
|---|---|---|---|---|
| A1 | `cloudfunctions/vipOrder/index.js:80-141` | confirm 未原子化，10 个并发 confirm 可让 vipExpireAt 无限叠加（mock 模式 1.5 年套餐叠 4 次 = 6 年） | 用户 create + 并发 4 个 confirm（rate-limit 1s/2，2 秒即可发 4 个） | `where({_id, status:'pending'}).update({status:'paid'})` 原子化占单，或 `db.runTransaction`（.hermes 计划 5-30 已规划未落） |

### ⚖ 审核员（7 条 P0）

| # | 区域 | 问题 | 触发的规则 |
|---|---|---|---|
| R1 | `wrong.js:82` 来源筛选、faq.js:8,43、tutorial.js、settings.js:181、grade-picker/index.js | "校外辅导" / "私教" / "中小学生" / "学段" 等教培关键词密集 | 微信《教育 > 中小学教育》需办学资质；双减 2021-07-24 |
| R2 | `vip.wxml:32-43` 微信/支付宝 pay-row；vip.js 立即开通；profile.wxml:59-65 VIP 卡；method.wxml:23-58 VIP 角标 | 个人主体出现任何支付/会员入口 | 微信《支付管理规范》个人主体不得有付费入口 |
| R3 | `detail.js:476` "这道题我家娃错了，求指点"；home.js:475 朋友圈"自动组卷打印"；papers.js:33 | 诱导分享关键词 | 微信《诱导分享行为规范》2.1 |
| R4 | `agreement.js:94, 145` "小米 MiMo（或兼容 OpenAI 协议的国内大模型服务）"；privacy-modal/index.wxml:44 | 第三方 AI 出域未列具体公司主体 | 《个保法》17/23/39；《儿童个保规定》7/8 |
| R5 | `method.js:195-204` VIP 拦截 modal 的"再看看" + "去开通" | 注销/撤回同意路径被引导回付费 | 《个保法》47：撤回同意应与作出同意同样便利 |
| R6 | `app.js:80-91` _initSession 用 quickstart 重建 users doc **未对墓碑做前端兜底** | 注销后重新登录绕过 minor 锁 | 《儿童个保规定》9/14 |
| R7 | `agreement.js` 全文 | "中小学生 / 学段" 协议法务证据与简介不一致 | 协议作为法务证据必须一致 |

### 👤 用户（7 条 P0）

| # | 区域 | 问题 | 修复 |
|---|---|---|---|
| U1 | `detail.wxml:120 + detail.js:242` | AI 讲题 15s 内无阶段提示，孩子/家长认为死机 | 3 阶段轮播（OCR 识别 / 思路生成 / 整理答案）+ 失败时"再试一次"按钮 |
| U2 | `wrong.js:127 + book.js:53 + analysis.js:110` | onShow 必拉 500~1000 条，无真分页（仅 getAll 25 次串行 round-trip） | `_count + skip/limit` 游标分页（每屏 30 条 + onReachBottom） |
| U3 | `home.js:436 + wrong.js:106` | "N 道错题待复习" 跳到列表不直接打开第一道逾期 | 加 `autoOpen=1`，跳 `detail?id=最早逾期` |
| U4 | `detail.js:224-348` aiAnalyze | 同一道题点 N 次扣 N 次配额 | 已解析过 → 静默显示缓存 + toast 提醒；真重解析按 0.5 配额 |
| U5 | `preview.js:onUnload` + `app.globalData.multiPagesTemp` | 跨页模式中途退出 5 张图全没 | onUnload 序列化 `rects/multiPages/...` 到 `wx.setStorage('__preview_draft')`；下次进页弹"上次未保存是否继续" |
| U6 | `print.js:201-208` font_missing | 文案「请联系开发者放置 NotoSansSC-Regular.ttf」对家长无意义 | 改"暂时无法生成可读 PDF，预计 X 天恢复；恢复前可保存错题原图" |
| U7 | `settings.js:62-79 + deleteAccount` | 注销 30-90s loading 期间 `mask:true` 用户无法取消；中途断网只看到"注销失败" | 拆 `deleteAccountStart/Finish`（≤9s）+ 中间 UI 报"X/Y 已删除" + 失败提示"账号正在注销，重新打开可继续" |

### 🛠 接手者（4 条 P0）

| # | 区域 | 问题 | 修复 |
|---|---|---|---|
| M1 | `utils/error.js:12-19` + `utils/err-msg.js:85-111` | 两个同名 `friendly` 共存，前者 substring 匹配版已被 ARCHITECTURE.md 明令废弃但还在场 | 从 `error.js` 删 `friendly/handle` 导出，只留 `reportLocal`；ESLint `no-restricted-imports` 禁旧解构 |
| M2 | `pages/report/report.js:35-40` | 上报 payload 无 `envType/version`，用户反馈"AI 失败"分不清 dev/staging/prod | 加 `clientEnv / clientVer`；`app.js` 把 `__wxConfig` 提到 globalData |
| M3 | `miniprogram/pages/leaderboard/` | 空目录没删，README/AGENTS/PROGRESS 还说"31 pages" | 删目录；统一 README "见 app.json.pages 实时数" |
| M4 | `cloudfunctions/deleteAccount/index.js:142-157` | 硬编 10 个 collection 名（加新集合时必忘改，敏感数据残留） | `const CASCADE_COLLECTIONS = [...]` 数组 + SCHEMA.md 标注为真源 + CI 守 |

### ⚡ 性能（4 条 P0）

| # | 区域 | 问题 | 实测 | 修复 |
|---|---|---|---|---|
| P1 | `app.wxss:1` `@import "assets/icons.wxss"` | 35KB 全量引入主包，含 22KB 重复 base64 | 35KB | 拆 `icons-ess.wxss` + `icons-extra.wxss` 按页引入 |
| P2 | `app.json:2-34` | 30 个 pages 全主包，零 subpackages | 距 2MB 限仅余 ~1.2MB | 拆 `analysis/print/erase/tutorial/faq/method/messages/scan/profile-edit/...` 13 个分包 |
| P3 | `utils/knowledge-data.js:9-187` | 9.7KB 大常量经 `detail.js:7-9` 进主链 | 9771 字节 | 拆 subpackages/method/data/，主包留兜底 |
| P4 | `pages/preview/preview.js:321-330` | 涂鸦 tMove 60Hz 无节流直接 setData（spread points 复制 500 帧 = 500 个新数组走 IPC） | 500 帧/连笔 | 涂鸦维护 `this._curStroke`，`touchend` 才 setData |

### 攻击者附件 3 个 P0（子代理顺手挖）

| # | 文件 | 问题 |
|---|---|---|
| A附-1 | `aiAnalyzeWrong/index.js:45-46` | `ALLOW_ANY_AI_DOMAIN=1` 后门无 `NODE_ENV!=='production'` 硬限制（运维误配即数据出境） |
| A附-2 | `deleteAccount/index.js` 漏清 `books.coverImage` | 自定义封面图（可能含孩子照片）永久留云存储 |
| A附-3 | `eraseHandwriting/index.js` | 必依赖 jimp 冷启动 8s+；`ERASE_ENABLED=1` 一开即 OOM/算力放大面 |

---

## 三、值得 P1 关注的（按 ROI 排序 top 10）

1. **R8 订阅消息**（home.js:445-466）— 14 岁以下未单独同意，订阅消息等同数据出域
2. **R10 report.js 反馈页**（report.js:35-54）— UGC 入口未走 secCheck
3. **U8 切年级数据"消失"**（home.js:139-209）— 全科本按年级过滤，孩子以为数据丢
4. **U11 PDF 缓存静默命中**（print.js:184 + generatePaper:404-410）— `r.cached` 后端返了前端不读
5. **M5 README/AGENTS/PROGRESS/package.json 四份数字打架** — 31/22 page、43/47/50/52/54 test、jest 是 devDep 但跑 node assert
6. **M9 QUESTION_TYPES 3 处硬编码 10/9 元素不一致** — 加新题型得改 ≥4 文件
7. **M10 quota-tier free 档 AI 20 vs 文档说 10** — 注释/REPAIR_PLAN_V2 错位
8. **M11 ai_quota docId 5 种拼法**（已确认不撞，但 quota.js 缺命名空间注释）
9. **P6 LIST_FIELDS**（wrong.js:16-37）— 500 条全字段走 IPC（4MB），其中 90% 被过滤掉
10. **P13 aiAnalyzeWrong 冷启动 5-8s** — node-fetch + jimp 同包；拆 jimp 到独立 `aiCropImage`

---

## 四、不动也行但记下来的 P2/P3（按出现频次）

- 文档/数字一致性：README、AGENTS、PROGRESS、RELEASE_NOTES_V2、package.json 4 套不一致数（M5）
- 命名分裂："AI 讲题/讲解/解析/复习方案" 4 词指代 2 功能（M18）
- 协议日期硬编码（agreement.wxml:9 vs contact.js EFFECTIVE_DATE 错位）
- 协议 mock_disabled 文案对用户可见（err-msg.js:43 → vip.js modal）
- 5 个封面写死 prod envId 路径（cover-presets.js:3-9）切到 staging/local 全白
- app.globalData.multiPagesTemp 隐式信道无 schema（M13）
- WECHAT_ID 'YUWYN_2573' 无占位校验（M21）
- dark mode 未适配；系统字号缩放未读 fontSizeSetting（U14, U15）
- 协议 5 份 hardcode 中文，无 i18n 框架（M16）

---

## 五、修复路线建议（按 ROI）

### 第 1 周：P0 必驳 + 并发安全
1. **R2 删 vip.wxml/profile.wxml/method.wxml/home.wxml 的 VIP/支付入口**（1 commit，对应 1 PR）
2. **R1 删教培关键词**（1 commit）
3. **R3 改诱导分享文案**（1 commit）
4. **R4 第三方 AI 协议列具体公司主体**（1 commit）
5. **A1 vipOrder.confirm 改 `where({status:'pending'}).update` 原子化**（1 commit，对应 .hermes P0-C 4 周未落地）
6. **U7 注销拆 Start/Finish + 取消按钮**（1 commit）
7. **M1 删 error.js.friendly + ESLint 守**（1 commit）
8. **M3 删 leaderboard 空目录**（1 commit）
9. **A附-1 ALLOW_ANY_AI_DOMAIN 加 NODE_ENV 守**（1 commit）
10. **A附-2 deleteAccount 补 coverImage 清云存储**（1 commit）

### 第 2 周：体验 + 性能 P0
11. **U1 AI 讲题 3 阶段 loading**（1 commit）
12. **U2 wrong/book/analysis 真分页**（2 commit）
13. **U5 preview onUnload draft 草稿**（1 commit）
14. **P2 app.json subpackages 拆 13 个**（1 commit）
15. **P4 preview 涂鸦 rAF + 16ms 节流**（1 commit）
16. **A附-3 eraseHandwriting 拆 jimp 或 warm-up**（1 commit）

### 第 3 周：P1 + 文档统一
17. R8 / R10 / R11 / R12 / R13（5 commit）
18. U8 / U9 / U10 / U11 / U12（5 commit）
19. M5 / M6 / M9 / M10 / M11（5 commit）
20. P6 / P7 / P8 / P10 / P11 / P12 / P13 / P14（8 commit）

### 第 4 周：P2 收口
21. 全部 P2（25+ 条）按子代理报告挨个排进 sprint

### 后续：发版
- 真实环境跑 `bash scripts/smoke-cloud.sh staging` + `docs/SMOKE_TEST.md` 15-20 分钟
- `npm test` 仍 54/54 ✓（前面 audit4 已加网兜）
- 上灰度 1-3 天看监控

---

## 六、4 轮历史审计未覆盖的盲区（本轮独有发现）

| 盲区类型 | 历史审计视角 | 本轮发现 |
|---|---|---|
| vipOrder.confirm 并发叠加 | 4 轮都只测单点，**未做并发审视** | A1 P0 |
| preview 涂鸦 60Hz 性能 | 4 轮关注 setData 数量未看 tMove 频度 | P4 P0 |
| 教培类目关键词 | 4 轮清"开发演示"/"小布"等品牌词，**未审教培定性** | R1-R7 7 条 P0 |
| cover-presets envId 写死 | 4 轮关注 cloudPath 长度，**未看切环境** | M24 P2 |
| app.globalData 隐式信道 | 4 轮关注 storage，**未看 globalData 字段** | M13 P2 |
| knowledge-data 主包常驻 | 4 轮关注 utils 大小，**未看实际打入主包** | P3 P0 |
| report.js 缺 envType | 4 轮关注错误日志落库，**未看报告入口** | M2 P0 |
| deleteAccount cascade 硬编 | 4 轮关注级联完整性，**未看新增集合时是否漏改** | M4 P0 |
| AI 配额 5 种 docId 命名 | 4 轮关注配额原子化，**未做命名空间审视** | M11 P1 |
| 注销/订阅消息/UGC 入口 secCheck | 4 轮关注写云函数，**未看反馈页** | R8/R10 P1 |

**结论**：前 4 轮审计**安全/工程债**覆盖度高，但**微信合规 / 真实用户体验 / 性能主包体积 / 接手一致性**4 个维度仍有显著盲区。本轮审计后 5 个维度进入稳态。

---

## 七、未做（明确排除）

- ESLint 装新依赖触发"先问"红线 → 不在 batch，单独排期
- `preview.js` behaviors 拆分 → deferred 到 v0.5
- `wx-server-sdk` 2.6→3.x 升级 → 独立分支 `chore/wx-server-sdk-3`
- 协议正式版/ICP 备案号/客服微信号验真 → 运营侧动作，不在本审计范围
- 真支付接入 → 需要企业主体，本审计范围外
- 海外版 i18n → 不在 roadmap
- dark mode → 增量功能，不阻塞发版

---

> **下一步**：挑 P0 top 10 排进 `PROGRESS.md` 进行中栏，每条 ≤ 200 行 commit；过完 `npm test` + smoke-cloud.sh staging → tag v2.1.0-rc1。
