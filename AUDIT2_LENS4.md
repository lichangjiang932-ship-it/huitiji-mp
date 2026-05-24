# huitiji-mp · 第二轮审查 · Lens 4（审核 / 监管 / 舆情）

> 范围：67 项修复合入后的 HEAD = ff81087
> 视角：微信小程序审核员 / 教育主管 / 舆情吃瓜群众 / 调查记者 / 客服一线
> 原则：仅新增问题，不重复 AUDIT_SUMMARY.md 已收录条目

## Lens 4 · 审核/监管/舆情（第二轮）

### [blocker] N1 · 协议运营主体是字面占位「待补充」，邮箱顶级域是 example
- 谁会发现：微信审核员、用户在「我的-设置-隐私政策」点开第一屏底部尾注
- 触发场景：审核员翻 5 个协议页（隐私/用户/儿童/收集/共享），第一眼就看尾注主体与联系方式
- 位置：`miniprogram/pages/agreement/agreement.js:3-5`
  ```
  const ENTITY_NAME = '汇题辑运营方（待运营主体补充）';
  const CONTACT_EMAIL = 'service@huitiji.example';
  const EFFECTIVE_DATE = '2026-05-23';
  ```
  以及所有协议尾注 FOOTER_LINES 都把这两个字面值打到正文里
- 后果：B3 旧问题表面"删了开发演示尾注"，实质替换成另一种自暴信号——`.example` 是 IANA 保留顶级域，**任何邮件都发不出去**；"待运营主体补充" 七个字本身就是"主体未确定"的证据。审核员判定隐私合规未达标，**比 B3 原句还容易驳回**
- 建议：在上架前必须填入：(a) 实际备案的运营公司全名（含统一社会信用代码）；(b) 真实可投递邮箱（建议 service@<已 ICP 备案的域名>）；(c) 若主体仍未定，整个 vip / agreement 入口下线，仅保留拍照入库本地功能

### [blocker] N2 · 儿童路径 aiConsent 只写本地缓存，AI 调用路径完全不读
- 谁会发现：儿童个保规定执法检查 / 家长向 12315 投诉 / 调查记者复现
- 触发场景：监护人选「未满 14 周岁」→ 勾监护人 + **不勾** 第三方 AI 同意 → 点开任意错题 → 点「AI 讲题」→ 仍然成功调用 → 错题图被发到第三方算力
- 位置：
  - 写入：`miniprogram/components/privacy-modal/index.js:60-69` 把 `aiConsent` 写到 `wx.getStorageSync('privacyAgreed').aiConsent`
  - 全仓 grep `aiConsent`：除了 privacy-modal 组件**没有任何其他文件读它**
  - 实际调用：`miniprogram/pages/detail/detail.js:134-156 aiAnalyze()` 直接 `C.call('aiAnalyzeWrong', ...)`，无 aiConsent 闸门
  - 云端：`cloudfunctions/aiAnalyzeWrong/index.js:217-242` 入参也不带 aiConsent / 不读 users 表的同意位
- 后果：与儿童协议第四条「经监护人单独勾选同意后，才会调用第三方」**直接矛盾、构成不实声明**；只要一个家长截图复现，就够发"小程序声称儿童保护实际形同虚设"的报道。儿童个保规定第八条罚款 + 下架基本同时
- 建议：(a) detail.js aiAnalyze 入口先读 `wx.getStorageSync('privacyAgreed').aiConsent`，未勾则弹「需在监护人确认中开启 AI 授权」并阻断；(b) 同步把 aiConsent 持久化到 users 表，aiAnalyzeWrong 云函数二次校验，前端不可绕；(c) 设置页加「第三方 AI 授权」开关 + 撤回链路（协议第五条承诺过"随时撤回"，目前无 UI）

### [blocker] N3 · vipOrder.confirm 仍无 mock 开关，confirm 即送 18 个月 VIP
- 谁会发现：审核员、撸羊毛者
- 触发场景：审核员注册账号 → 进 vip 页 → 点「立即开通（体验版）」→ confirm 路径白送 VIP；不需要任何资质
- 位置：`cloudfunctions/vipOrder/index.js:60-105` confirm 分支无 `ALLOW_MOCK_CONFIRM` env 守卫，注释明确写"上架时此 confirm 路径会一直白送 VIP"
- 后果：B7 旧问题**未真正修复**——只在 UI 删了价格、改了文案，**底层 mock 通道完全开放**。审核员根本不看 UI 文案，他看实际行为：免费送 18 月 VIP = 个人主体提供付费会员服务 = 仍然判定违规支付/虚假宣传。AUDIT_SUMMARY.md 把 B7 列必修，第二轮代码注释承认"未修"
- 建议：(a) `if (process.env.ALLOW_MOCK_CONFIRM !== '1') return { ok:false, msg:'mock_disabled' }` 默认关；(b) 整个 vip / vipOrder / vip-privilege 三个页面在生产配置下从 app.json 移除，避免被任何路径触达；(c) 否则等于审计文档说"已修"实际未修，欺骗审计

### [blocker] N4 · PDF 水印是 div + rgba 0.05，浏览器另存即可一键删除
- 谁会发现：教辅出版社版权维权（题目库扫描盗版）、试卷题源方
- 触发场景：用户对老师批改原卷点「试卷擦除」→ 入库 → 进组卷 → 导出 PDF → 在浏览器 print 前 F12 删 `.wm-watermark` div → 拿到无水印盗版扫描件
- 位置：`cloudfunctions/generatePaper/index.js:73-78,107-110`
  ```
  .wm-watermark { ... color: rgba(0,0,0,0.05); ... transform: rotate(-30deg); }
  <div class="wm-watermark">汇题辑 · 复习用 · 非原卷</div>
  ```
  `@page { @bottom-center { ... } }` 是 paged-media CSS，**Chrome 浏览器默认 print 引擎不支持**，实际打印纸上看不到这段 footer
- 后果：(a) 透明度 0.05 = 视觉上几乎全透明，不构成"水印"法律意义；(b) DOM 节点可被检查器删；(c) `@page` footer 在主流 print 引擎不渲染。等于"对外宣称带水印的复习卷"但实际是干净 PDF，**反而比不带水印更糟**——以后被维权方告"你打着水印的旗号让用户洗稿盗版"
- 建议：(a) 水印改成服务端把图层渲到每张试题图上（canvas 合成或后端 PDF 库 puppeteer + 真 PDF 水印插件），不能用前端 DOM；(b) 透明度提升到 0.12-0.18；(c) 整页非空白区域均覆盖；(d) 文末 `.wm-foot` 改用 `position: fixed; bottom: 0` + 加 `!important`，并放进每个 `<div class="qs">` 单页页脚

### [blocker] N5 · 生成 PDF 的 tempURL 是公开 https，转发即外人可读
- 谁会发现：家长把试卷链接发到家长群 → 群里其他家长（含别校老师）点开 → 错题里含本校老师批改字迹 / 学生姓名 / 校方水印 → 泄露 PII
- 触发场景：composeAndSave → generatePaper 返回 tempURL (600s 内有效) → 用户 wx.shareAppMessage 或长按复制扔群里 → 任何拿到链接的人无需登录即可读取
- 位置：`cloudfunctions/generatePaper/index.js:163-175` `cloud.getTempFileURL(...maxAge: 600)`，整段 HTML 含错题图（imageUrl 是另一组 tempURL），HTML 本身无 viewer 鉴权
- 后果：(a) 错题图常含老师手写批语「这道题讲过 3 遍了！」「写字像狗爬」—— 老师隐私 + 学生侮辱；(b) 含学校水印 / 校徽 / 班级；(c) 协议没声明"导出链接为公开链接、转发后任何人可读"，构成默示隐瞒。被截图发微博 = 教师投诉 + 学生家长投诉双杀
- 建议：(a) PDF 导出改成走云函数 + open-data 鉴权，不返回公开 tempURL；(b) 或在 HTML 上加 viewer 鉴权层 + 必须微信内打开；(c) 至少在导出前的「打印须知」弹窗写明"链接公开 10 分钟，请勿外传"+ 协议第三条加一条"用户主动导出后转发，由用户自负责任"

### [blocker] N6 · vip-privilege 与 messages 默认文案与"体验版无需付费"自相矛盾
- 谁会发现：审核员对照 vip.wxml 看其他页面，第二个截图就抓到
- 触发场景：confirm 成功后 wx.redirectTo `/pages/vip-privilege/vip-privilege` 落地页：
  - 「续费会员 ›」按钮（`vip-privilege.wxml:11`）
  - 「专属客服 问题 1V1 解答」「AI 小布 答疑助手优先响应」（`vip-privilege.js:13-17`）
  默认消息 `messages.js:43` 「试用期开启 您的 7 天会员试用已开通，珍惜每一次组卷机会」
- 位置：见上
- 后果：审核员核对会发现：vip.wxml 说"体验版 · 无需付费"，落地页却写"续费"+"7 天试用"——构成**两套话术不一致**，可能被判定"商家欺诈：实质付费功能伪装成体验版"，比单一虚假宣传更严重。"AI 小布"还是旧 BUCHAO 品牌残留（C4 同源），表明清理不彻底
- 建议：(a) vip-privilege「续费」按钮在体验版灰显或改"了解后续付费计划"；(b) 「专属客服」「1V1 解答」删（无资质履行）；(c) "AI 小布"全仓替换；(d) messages.defaultMessages 删 m2「试用期/会员/珍惜」，改成"欢迎使用错题整理工具"

### [major] N7 · profile / home 头像 fallback 仍是「布」，旧 BUCHAO 品牌残留
- 谁会发现：用户未授权头像 → 看到一个"布"字 → 微信内搜「汇题辑」 → 怀疑下错应用 / 山寨
- 触发场景：profile.wxml:28、71 两处 `<text>布</text>` fallback；vip-privilege「AI 小布」；messages「小布提醒」
- 位置：
  - `miniprogram/pages/profile/profile.wxml:28,71`
  - `miniprogram/pages/vip-privilege/vip-privilege.js:15`
  - `miniprogram/pages/messages/messages.js:44`
  - `miniprogram/pages/hint/hint.js:8`
- 后果：C4（splash BUCHAO）只是冰山一角，"布" / "小布" 系列旧品牌至少 4 处遗留。审计宣称"品牌清理完成"是不准确的，**审核员只要点一下未登录态就能看到「布」**
- 建议：全仓 `grep -rn "布\b\|小布\|BUCHAO"` 一次清完；头像 fallback 改用「会」或抽象 SVG icon

### [major] N8 · service-sheet 与协议邮箱不一致 + 客服微信号写死 huitiji-service 未注册
- 谁会发现：用户照协议邮箱 `service@huitiji.example` 发件失败 → 回来点客服微信号 `huitiji-service` → 搜索无此微信号 → 投诉无门
- 触发场景：协议里写了 service@huitiji.example，profile→联系我们 弹的是 wechatId="huitiji-service"，两套联系方式**互不引用、且都无效**
- 位置：
  - `miniprogram/pages/agreement/agreement.js:4` CONTACT_EMAIL
  - `miniprogram/components/service-sheet/index.js:5` wechatId default
  - `miniprogram/pages/profile/profile.wxml:77` 直接传 `huitiji-service`
- 后果：M1 修复版只写了邮箱，没补微信号 / 没补主体 / 没补电话；客服微信号是默认占位值，从未注册过。出事时家长打电话/搜微信都找不到，审核员只要试一下 contact 路径就知道
- 建议：(a) 用 `open-type="contact"` 微信原生客服为主入口（已做），但必须在小程序后台真正绑定客服人员；(b) 备用微信号删掉，或换成已注册的真实运营号；(c) 邮箱、微信号、运营主体、备案号四件套**集中放一个 contact.js 常量文件**，agreement.js 和 service-sheet 都引用，杜绝二份不一致

### [major] N9 · 协议第三方算力声明限定小米 MiMo，云函数实际允许 3 类域名
- 谁会发现：审计员对照协议 vs 代码；竞品举报「实际接的不是声称的厂商」
- 触发场景：协议 third 第三条**只声明**「小米 MiMo（或兼容 OpenAI 协议的国内大模型服务）」，aiAnalyzeWrong 白名单允许 `xiaomi.com / xiaomimimo.com / mi.com` + localhost
- 位置：`cloudfunctions/aiAnalyzeWrong/index.js:18-25` 白名单 + `miniprogram/pages/agreement/agreement.js:103-126` third 协议
- 后果：(a) 协议没写"具体服务商可能调整，以页内说明为准"，运维若改 BASE_URL 到 mi.com 子域（如 ai.mi.com 不属 MiMo 而属其他业务线）就**默契违约**；(b) 协议没披露的是「与小米生态绑定」整体出境路径，监管或会按"未充分告知数据接收方"判
- 建议：(a) 协议加「具体服务商以最新版本协议公告为准，重大变更将在小程序内公告 7 日」；(b) 白名单进一步收紧只到 `mimo.xiaomi.com` 单域名 + 文档化；(c) 若真用 mi.com 跨业务，需在协议补充实际公司全名（小米通讯技术有限公司 / 北京小米信息技术有限公司，二者数据合规协议是不同的）

### [major] N10 · erase 页面无任何「自测复习」用途提示，文案只在 vip.wxml 出现
- 谁会发现：用户实际打开擦除页 → 没看到"仅供自测复习"提示 → 直接擦掉老师批改原卷重交；老师投诉时平台拿不出"曾经提示用户"的证据
- 触发场景：用户从首页「试卷擦除」直接进 erase 页（不经过 vip 页），整个流程只有 topbar「试卷擦除」+ 按钮「开始擦除」，**无一处合规提示**
- 位置：`miniprogram/pages/erase/erase.wxml` 全文无 disclaimer
- 后果：审计宣称"erase 文案改为擦除手写笔迹生成空白卷，仅供自测复习"，实际**只在 vip.wxml 写了**——而 vip.wxml 用户可能一次都不会打开。法律意义上的"履行告知义务"按"用户真实可见路径"判定，平台败诉风险高
- 建议：erase.wxml 顶部加固定 banner：「本功能擦除手写笔迹用于自测复习。请勿擦除老师批改原卷后重交，由此产生的后果由用户自行承担。」+ 首次进入加一次性 modal 强制确认

### [major] N11 · 协议生效日期 2026-05-23 是修改日，未区分老用户追溯
- 谁会发现：先于 2026-05-23 注册的用户（mock 数据 / 内测用户）；隐私合规专项审查
- 触发场景：用户 A 在 2026-05-20 用旧协议（含"开发演示版本"尾注、无小米 MiMo 第三方声明）授权 → 5-23 协议改版加了第三方 AI 共享条款 → A 的历史拍摄数据按新协议被发往 MiMo
- 位置：`agreement.js:5` EFFECTIVE_DATE = '2026-05-23'，全仓无任何"协议版本变更通知"或重新弹授权逻辑（privacy-modal POLICY_VERSION=2 只是组件常量，与协议版本不联动）
- 后果：(a) 历史用户没机会重新看到「同意送第三方 AI」第三项 checkbox，但 AI 仍可被调；(b) 协议未声明"协议变更后旧用户视为同意"或"必须重新弹出"，按个保法默认是后者；(c) 监管查时拿不出"老用户重新同意记录"
- 建议：(a) 协议加版本号字段 + 历史版本归档页；(b) privacy-modal 检测到 POLICY_VERSION > 用户已存版本时**强制重弹**；(c) EFFECTIVE_DATE 改成主体实际备案完成的日期，并在协议页加"版本变更日志"链接

### [minor] N12 · home 首页装饰文字 "Good good study"，老外可截图嘲讽 + 中式英文易出舆情
- 谁会发现：科技自媒体、英语老师群体、海外用户
- 触发场景：home 错题本封面 motto 「Good good study」（中式英文「好好学习」直译），与 brand-name「汇题辑」紧邻
- 位置：`miniprogram/pages/home/home.wxml:67`
- 后果：低概率，但一旦被截图发英语学习类自媒体，会被骂"教错题居然中式英文 motto"——双减背景下学习类小程序对英文准确性敏感；舆情成本远高于改字成本
- 建议：改成 "Practice makes perfect" 或纯中文「日积月累」

### [minor] N13 · settings 页 ICP 行写"© 2026 汇题辑"，缺备案号且声称版权
- 谁会发现：备案核查、知识产权审查
- 触发场景：settings 页底「© 2026 汇题辑 · 仅供错题整理与复习辅助使用」（无 ICP 备案号 / 无主体）
- 位置：`miniprogram/pages/settings/settings.wxml:35`
- 后果：(a) © 声称版权但运营主体未定（见 N1），构成"署名不真实"；(b) 教育类应小程序无 ICP 备案就上架几乎所有省份都驳；(c) settings 行还在 longpress showPerf（M2 未修）
- 建议：(a) 待主体备案后补 ICP 号；(b) longpress showPerf 下架前移除（M2）

### [minor] N14 · home / hint 页 mascot icon 仍叫 "mascot"，与儿童路径合规要求冲突
- 谁会发现：儿童 SDK 合规专项 / 应用商店分级
- 触发场景：mascot（吉祥物）在儿童心理是"朋友"意象，配「小布提醒」「该复习了！」会被认为"通过拟人化诱导未成年人持续使用"，触双减"防沉迷设计审查"
- 位置：`miniprogram/pages/hint/hint.js:8`、`vip-privilege.js:15`、`messages.js:44` 互动 tab
- 后果：双减后教育类小程序对"游戏化/拟人化诱导"高度敏感。"该复习了！你已经 3 天没有练习了～" 是典型"用情感施压未成年人"
- 建议：(a) 儿童路径（ageGroup='minor'）下隐藏 mascot 类 push；(b) 文案改成中性的「您有 N 道错题待复习」；(c) 改"小布"为通用「系统提醒」

### [minor] N15 · 错题本封面"模拟纸质书"+ book-en「汇题辑」+ book-motto，可能被判仿冒出版物
- 谁会发现：教辅出版商版权扫描（盗版书排查）；类目「教育」审查员
- 触发场景：home 页错题本卡片是 1:1 仿真书脊设计（book-cover/book-line/book-en/book-motto），让人误以为是已出版的教辅
- 位置：`miniprogram/pages/home/home.wxml:62-70` + 对应 wxss
- 后果：教辅出版商可能投诉"未经授权使用教辅书脊外观";审核员看到会问"你们出版过纸质版吗"
- 建议：UI 去除书脊拟真元素，改成纯卡片设计；book-en / book-motto 删除

### [minor] N16 · profile 分享功能 share-sheet 在儿童路径仍可见
- 谁会发现：未成年人保护专项
- 触发场景：勾选「未满 14 周岁」用户也能从 profile → 「分享汇题辑给朋友」走 share-sheet；分享是"传播诱导"
- 位置：`miniprogram/pages/profile/profile.js:16,106` share menu 项无年龄过滤
- 后果：双减「不得设置诱导分享传播」红线；儿童邀请朋友功能直接踩雷
- 建议：profile.js onLoad 读 `privacyAgreed.ageGroup`，minor 时 menu 过滤 share + 任何邀请/榜单类项

### [minor] N17 · cleanString max=12000 + sanitizeHint 仅 200 字，AI 输出文本可被注入超长 Unicode 攻击模型
- 谁会发现：安全研究者、prompt injection PoC
- 触发场景：用户在题目里写超长零宽字符（\u200b 等）扔进 hint → sanitizeHint 不过滤 Unicode 控制符 → 200 字截断后仍可包含恶意指令
- 位置：`cloudfunctions/aiAnalyzeWrong/index.js:61-71` sanitizeHint
- 后果：M7 修复版仍未做 NFKC normalize + 零宽字符 strip。生产环境若被发现 AI 能被诱导讲解超纲/暴力内容，舆情大
- 建议：sanitizeHint 加 `s.normalize('NFKC').replace(/[\u200b-\u200f\u2060-\u206f\ufeff]/g, '')`

### [minor] N18 · 协议 third 第二条声明腾讯云存储「用户上传的错题图片」，未提及 cloudfunctions 日志含 PII
- 谁会发现：腾讯云数据合规审计
- 触发场景：错题里含学生姓名/学校 → 走 aiAnalyzeWrong 全部记 error_log → 长期保留在 cloudfunctions 集合中；协议未声明日志收集范围
- 位置：`aiAnalyzeWrong/index.js:204-209` error_log；agreement.js third 第二条只提 storage 不提 logs
- 后果：腾讯云审计或个保审查时拿不到"日志数据流向声明"
- 建议：协议 third 第二条补充"系统运行日志（含必要时的 openid / 调用入参摘要，最长保留 90 天）"

### [minor] N19 · markRead 接 messages 表无写权限校验，可被刷读他人消息
- 谁会发现：安全研究者
- 触发场景：M3 提及 markRead 无限频，但更深一层是 markRead 入参 id 是否校验 _openid（未读源码确认）
- 位置：`cloudfunctions/markRead/index.js`（已知 M3 列出无限频）
- 后果：若无 owner 校验，可遍历 message id 给别人标已读，干扰他人消息状态。低烈度但写权限旁路
- 建议：markRead 必须 where({ _id, _openid }) 后 update；加用户级 1s 限频

---

## 汇总：blocker 6 / major 5 / minor 8 = 共 19 项新问题

**核心结论**：第二轮 67 项修复**形式合规，实质未达标**——
1. **B3 协议尾注换汤不换药**（N1：example 邮箱 + 待补充主体 = 比原句更明显的占位）
2. **B7 mock confirm 完全未修**（N3：注释承认仍白送 VIP）
3. **B5 AI 输出 secCheck 已做，但儿童 aiConsent 同意闸门未连通**（N2）
4. **PDF 水印宣称做了实际等于没做**（N4：DOM div 可删 + 透明度形同虚设）
5. **品牌清理喊口号**（N7：「布/小布」遗留 4 处）
6. **导出 PDF 公开 tempURL 是隐私大坑**（N5：未声明的转发即外泄）

上述 6 个 blocker 若不修，第二轮"修了 67 项"的成绩单仍**过不了审核**，反而因 N1/N3/N4 留下了"声称已修实际未修"的审计回旋镖。

建议在公告"67 项修复完成"前先解决 N1-N6。
