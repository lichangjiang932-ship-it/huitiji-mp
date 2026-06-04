# FIX_REPORT — 审计 10 项修复（2026-06-04）

基于用户产品决策修复，决策优先级高于审计原文建议：
1. AI 模型由运营方云函数环境变量统一配置，用户从不接触（现状，未动）
2. 用户用 AI 零打扰：成年进入即可用，无开关无弹窗选择
3. 删全部未成年交互，仅在隐私协议正文留一行合规文案，零点击增量
4. 访客模式本期不做（后续全功能收费），清理与行为不符的承诺文案

## 逐条对照

| # | 审计问题 | 修复 | 涉及文件 |
|---|---|---|---|
| 1 | 隐私同意不是真闸门 | app.js globalData.privacyAgreed + _readPrivacyAgreed；未同意前不跑 _initSession/首页云拉取，同意后才加载 | app.js, home.js |
| 2 | 注销残留云存储 | 根因查清：头像本已上云但 fileID 只落本地缓存、未进 users 集合 → deleteAccount 查不到。修：资料迁云 + deleteAccount 补收 users.avatar + reports.images fileID（仅删 /<openid>/ 私有段） | setProfile, deleteAccount, profile-edit.js |
| 3 | AI 授权重开假成功 | 删 settings toggleAiConsent 开关本身（假成功根除）+ setProfile 删 consent_locked 闸门 | settings.js/wxml, setProfile |
| 4 | 登录/访客非真边界 | 访客模式本期搁置（后续收费逐步加）；清理 FAQ/tutorial「访客不上传」失效承诺文案 | faq.js, tutorial.js |
| 5 | 离线缓存不一致 | 统一缓存 key 为 wrongList；云端成功路径持续回写（原只失败时读、成功不写，缓存永远旧） | home.js, wrong.js |
| 6 | 多页拍摄无草稿恢复 | multiPagesDraft 持久化到 storage；preview 可从草稿恢复 + 校验文件是否仍存在，失效提示重拍；完成/放弃才清 | shoot.js, preview.js |
| 7 | 本地开发污染云环境 | 复查确认：已有 P0-7 env.local.js 缺失兜底 local，未污染生产。无需改动 | app.js（复查） |
| 8 | 隐私文案矛盾 | privacy-modal 删「不向第三方共享」，改如实披露错题发送至第三方 AI；运营主体占位按用户决定不乱填 | privacy-modal index.wxml/js |
| 9 | 消息中心分类/清空不全 | tab 真过滤列表（按分类字段 filter）；清空全部 → 云端 mark-all-read（原只清本地，重进又现） | messages.js/wxml |
| 10 | 资料/年级不跨设备同步 | studentGrade/avatar/nickname 等真写入 users 云集合 + _mergeCloudProfile 换设备拉回 + G.setGrade 同步年级；FAQ 文案如实改「已支持跨设备同步」 | setProfile, profile-edit.js, app.js, faq.js |

## 未成年保护折中（用户拍板）
- 删：年龄三屏选择、监护人勾选、AI 授权开关、服务端 minor 二次闸门
- 留：隐私协议正文一行「未满14岁请在监护人陪同下使用」（纯文案，零点击增量）
- 理由：教育类目无任何未成年保护机制易被审核打回，一行文案保底合规

## 路径校验修正（实测发现）
原 spec 假设 avatar/report 文件在 images/user/<openid>/，实际 utils/cloud.js 写的是
avatar/<openid>/ 和 report/<openid>/（只有书本封面用 images/user/）。改为按 /<openid>/
目录段校验，对三者都正确，且因 openid 全局唯一仍不会误删共享预设。

## 验证
- npm test：107 个 node-style 测试文件全过（check-sync + check-cf-deps + lint 0 error + node tests）
- 新增/更新测试：verify-consent-fail-closed、practice-question、deleteaccount-minor-tombstone、multi-perspective-audit、review-plan-page
- git diff --check：无空白错误
- 24 文件改动，+315 / -277

## 提交分组（未 push，待人工 review）
- 23cdd68 feat(consent): AI零打扰改造 — 删未成年/AI授权交互（#3 #8部分）
- 0119b8a fix(privacy): 隐私同意作为真闸门 + 资料跨设备同步（#1 #10）
- 2ea280e fix(data): 资料迁云 + 注销清净云存储残留（#2 #10）
- cc81483 fix(ux): 离线缓存对齐 + 多页草稿恢复 + 消息中心 + 文案对齐（#5 #6 #9 #4）

## 提审前仍需运营方处理（非代码）
- utils/contact.js 运营主体占位值 → 提审时微信硬性要求填真实主体（本期按用户决定未填）
- setProfile 白名单新增字段后，users 集合需确保有对应字段写入权限（云端配置侧）
