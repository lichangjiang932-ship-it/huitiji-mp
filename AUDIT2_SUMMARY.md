# huitiji-mp · 第二轮审查 · 综合报告（4-Lens 合并后）

> 基线：main HEAD = ff81087（67 项修复 + feat/home-ui-and-all-wrong 合入后）
> 输入：AUDIT2_LENS1 (11) + LENS2 (15) + LENS3 (12) + LENS4 (19) = 原始 57 条
> 去重合并后：**42 条**
> 严重度统一标尺：
> - **blocker** = 阻止上架 / 数据损坏 / 合规驳回 / 经济损失不可控
> - **high** = 严重影响安全 / 隐私 / 体验，但有 workaround
> - **medium** = 工程债 / 中等风险
> - **low** = 体感 / 文案 / 装饰

---

## 一、合并去重明细

### 同一根因合并的条目

| 合并后编号 | 来源 lens 条目 | 共同根因 |
|---|---|---|
| **M-VIP-COPY** | L1/U-N1, L1/U-N2, L1/U-N4, L4/N6, L4/N7 | 体验版改造后下游 vip-privilege / messages / hint 文案未同步 + 「布/小布」旧品牌残留 |
| **M-DELETING-LOCK** | L2/#1 | deleting 锁未覆盖 delWrong/moveWrong/bookOps/eraseHandwriting/vipOrder + 无 TTL → 僵尸账号 |
| **M-PAPERS-TOCTOU** | L2/#2, L2/#5 | composeAndSave 500 papers 上限 TOCTOU（先 count 后 add） |
| **M-FLAG-BACKEND** | L2/#3, L3/feature-flags hardcode, L3/scan&erase 绕过 flag | feature-flag 仅前端 hardcode，云函数无后端开关，且 scan.js/erase.js/deeplink 绕过 flag |
| **M-RATE-LIMIT** | L2/#4 (searchWrongs), L2/#11 (bookOps reorder), L2/#13 (generatePaper) | 限频实现散在内存 Map / users.lastXxxAt（doc 不存在直接跳过），无统一原子 rate_limit 文档 |
| **M-WRITE-CONTENT-SEC** | L2/#8 (updateWrongMany 内容污染), L4/N17 (零宽字符注入) | 用户主动写入路径（addWrong/updateWrong/updateWrongMany）的 title/ocrText/aiHint 完全没走 msgSecCheck + sanitize 不做 NFKC |
| **M-NUMERIC-BOUNDS** | L2/#12 (mastery Infinity), L2/#15 (lastPracticeAt inc 推到 5138 年) | 数值字段无 min/max 钳 + inc 无步长限 |
| **M-MOCK-VIP** | L2/#14, L4/N3 | vipOrder.confirm mock 无 env 守卫 + 即送 18 个月 VIP = 白送 200 次/天 AI 配额 |
| **M-AI-CONSENT** | L4/N2 | 儿童路径 aiConsent 仅写本地 storage，detail.js / 云函数完全不读 |
| **M-PDF-LEAK** | L4/N4 (水印形同虚设), L4/N5 (tempURL 公开转发即泄) | generatePaper 导出物双重隐私/版权漏洞 |
| **M-AGREEMENT** | L4/N1 (主体待补充+example 邮箱), L4/N8 (邮箱/微信号/主体三套不一致), L4/N9 (协议第三方算力声明范围 < 白名单), L4/N11 (协议生效日 + 老用户未重弹), L4/N18 (日志 PII 未声明), L1/U-N5 (协议页表格乱码) | 协议体系：主体/联系方式占位 + 第三方声明范围错位 + 渲染 + 老用户追溯 |
| **M-NEW-CLONE-DANGER** | L3/app.js 默认 prod envId, L3/set-env.js 无 status | 新人 clone 后默认连生产环境 + 无 rollback 工具 |
| **M-SHARED-DRIFT** | L3/sync-common.sh 无 hook 无 CI, L3/_shared diff 永远脏, L3/wx-server-sdk 版本无统一 lock | 13 份 _shared 副本同步机制缺工具守护 |
| **M-ERR-SCHEMA** | L3/err-msg.js ENUM_MAP, L3/log.js 半迁移 | 云函数 msg 半 enum 半中文 + log 工具 90% 没用 |
| **M-MARKREAD** | L4/N19 | markRead 可能无 owner 校验（待 verify） |

### 独立条目（未与其他合并）

- L1/U-N3 FAQ 错别字
- L1/U-N6 vip-privilege share 按钮误导
- L1/U-N7 灰态卡 + 弹窗双重提示
- L1/U-N8 shoot 跨页/整页首次引导缺
- L1/U-N9 docs tab 命名 + 全部/我的错题语义重复
- L1/U-N10 home 顶栏点击目标拥挤
- L1/U-N11 hint dismissed 本机持久 + 无重新打开入口
- L2/#6 AI 输出 msgSecCheck fail-closed → 配额白扣 + AI 链路 DoS
- L2/#7 searchWrongs ReDoS / 全表扫（kw.length<2 未拒）
- L2/#9 path-guard 文档不全（已修，仅文档风险）
- L2/#10 BASE_URL 白名单边界过紧（端口 + 裸根）
- L3/preview.js 1 字母 alias + 主体 683 行未拆
- L3/缺架构 / 数据流 / 部署 checklist 三张图
- L3/33 测试全 mock，无云端集成
- L4/N10 erase 页无"自测复习"disclaimer
- L4/N12 "Good good study" 中式英文
- L4/N13 settings ICP 缺备案号 + ©声称
- L4/N14 mascot 拟人化在儿童路径有合规风险
- L4/N15 home 书脊拟真设计可能被判仿冒出版物
- L4/N16 儿童路径 share-sheet 未过滤

---

## 二、统一编号与严重度（按主题分组）

### A. 合规与上架阻塞（blocker / high）

| # | 主题 | Lens | 严重度 | 位置 | 一句话修法 |
|---|------|------|--------|------|-----------|
| **A1** | 协议主体/邮箱/微信号三套不一致 + example 占位 + 老用户未重弹 + 日志 PII 未声明 + 协议页表格乱码 | L4/N1+N8+N11+N18, L1/U-N5 | **blocker** | `agreement.js:3-5,103-126`, `service-sheet/index.js:5`, `profile.wxml:77`, `agreement.wxml:8` | 抽 `utils/contact.js` 单源；主体邮箱必须填真；POLICY_VERSION 联动强制重弹；info 协议结构化 wx:for 渲染表格 |
| **A2** | vipOrder.confirm mock 仍白送 18 个月 VIP（= 200 次/天 AI 配额白嫖） | L4/N3, L2/#14 | **blocker** | `cloudfunctions/vipOrder/index.js:60-105`, `aiAnalyzeWrong/index.js:140-148` | confirm 默认 `ALLOW_MOCK_CONFIRM` 关；mock 来源的 vip 给中等 quota（50 次/天）；vip 入口生产移除 |
| **A3** | 体验版改造下游 vip-privilege/messages/hint 文案 + 「布/小布」品牌残留 | L1/U-N1+U-N2+U-N4, L4/N6+N7 | **blocker** | `vip-privilege.wxml:8-25` + `.js:7-19`, `messages.js:42-44`, `hint.js:8`, `profile.wxml:28,71` | grep 「布\|小布\|续费\|7 天试用\|专属客服\|1V1\|BUCHAO」一次清完；建立 `utils/brand.js` 单源 |
| **A4** | 儿童 aiConsent 仅写本地缓存，AI 调用完全不读 | L4/N2 | **blocker** | `privacy-modal/index.js:60-69` 写, `detail.js:134-156` 不读, `aiAnalyzeWrong/index.js:217-242` 不读 | detail.aiAnalyze 入口先读 aiConsent；持久化到 users 表；云函数二次校验；设置页加撤回开关 |
| **A5** | PDF 水印 div+rgba(0.05) DOM 可删 + tempURL 公开转发即泄 PII | L4/N4+N5 | **blocker** | `generatePaper/index.js:73-78,107-110,163-175` | 水印改服务端 PDF 库渲染（透明度 0.12-0.18）；导出走 viewer 鉴权层，不返公开 tempURL |
| **A6** | erase 页无"自测复习"disclaimer | L4/N10 | **high** | `erase.wxml` 全文 | 顶部固定 banner + 首次进入 modal 强制确认 |
| **A7** | settings ICP 缺备案号 + © 声称（主体未定） | L4/N13 | **high** | `settings.wxml:35` | 待备案后补 ICP 号；移除 longpress showPerf |
| **A8** | 儿童路径 mascot 拟人化 + share-sheet 未过滤 | L4/N14+N16 | **high** | `hint.js`, `messages.js`, `profile.js:16,106` | ageGroup='minor' 时隐藏 mascot push + 过滤 share/邀请项 |
| **A9** | home 书脊拟真设计可能被判仿冒教辅出版物 | L4/N15 | **high** | `home.wxml:62-70` | 去书脊元素，改纯卡片；book-en/book-motto 删 |

### B. 安全攻击面（blocker / high / medium）

| # | 主题 | Lens | 严重度 | 位置 | 一句话修法 |
|---|------|------|--------|------|-----------|
| **B1** | deleting 锁未覆盖 delWrong/moveWrong/bookOps/eraseHandwriting/vipOrder + 无 TTL → 僵尸账号 | L2/#1 | **blocker** | `_shared/account-guard.js` 缺；5 个云函数全没接 | 抽 `_shared/account-guard.js` 同步到所有写云函数；deleting TTL 10min；deleteAccount 完成后兜底再 collectFileIDs |
| **B2** | composeAndSave 500 papers 上限 TOCTOU（并发即破） | L2/#2+#5 | **blocker** | `composeAndSave/index.js:54-58` | 走原子 `papers_quota` 条件 update（`where({total:_.lt(500)}).update({total:_.inc(1)})`） |
| **B3** | feature-flag 仅前端 hardcode + scan/erase 绕过 + 云函数无后端 flag | L2/#3, L3/feature-flags, L3/scan&erase | **high** | `feature-flags.js`, `eraseHandwriting/index.js:11-19`, `scan.js:5-9`, `erase.js` | 云函数读 env / db config 兜底；feature flag 抽 `getFlag()`/`getFlags()` 函数（同步 + 内部缓存），scan/erase 入口实际接入 |
| **B4** | 限频实现散乱不原子（searchWrongs Map / bookOps reorder users.doc 不存在直接跳 / generatePaper 无限频） | L2/#4+#11+#13 | **high** | `searchWrongs:47-64`, `bookOps:155-167`, `generatePaper` 无 | 统一走独立 `rate_limit` 集合 doc（id 用 `<op>:<openid>:<bucket>`）+ 条件 update |
| **B5** | AI 输出 msgSecCheck fail-closed → 配额白扣 + AI 链路 DoS | L2/#6 | **high** | `aiAnalyzeWrong/index.js:245-260,380-424` | 配额改"成功才扣"或 secCheck SDK 异常时 rollback；SDK 异常 fail-open + error_log，仅 87014/risky 才拒 |
| **B6** | 用户主动写入路径 title/ocrText/aiHint 完全没走 msgSecCheck + sanitize 不做 NFKC/零宽字符 strip | L2/#8, L4/N17 | **high** | `updateWrong:11-15`, `updateWrongMany:11-15,30-35`, `addWrong`, `aiAnalyzeWrong:61-71` | 拼接走 msgSecCheck 违规拒写；sanitizeHint 加 NFKC + 零宽字符 strip |
| **B7** | searchWrongs ReDoS / 全表扫（kw.length<2 未拒） | L2/#7 | **high** | `searchWrongs/index.js:73-110` | kw.length<2 拒；大 ocrText 走云搜索 |
| **B8** | 数值字段无 min/max 钳（mastery=1e308, lastPracticeAt 推到 5138 年） | L2/#12+#15 | **medium** | `updateWrong/index.js:42-44,78-82` | mastery [0,100]，practiced [0,100000]，inc ±10/step；lastPracticeAt 钳 [0, now+1d] 且禁走 inc |
| **B9** | markRead 可能无 owner 校验 + 无限频 | L4/N19 | **medium** | `markRead/index.js` | where({_id, _openid}) + 1s 限频 |
| **B10** | BASE_URL 白名单边界过紧（端口 + 裸根） | L2/#10 | **medium** | `aiAnalyzeWrong/index.js:17-31` | 正则改 `/^https:\/\/([a-z0-9-]+\.)*xiaomi\.com(:\d+)?\//i` |
| **B11** | path-guard 文档不全（已修代码） | L2/#9 | **low** | `_shared/lib/path-guard.js` | 加单元测试覆盖边界 + README 注明 isOwnedPath vs isCanonicalPath 用途 |

### C. 工程债 / 接手者风险（medium / low）

| # | 主题 | Lens | 严重度 | 位置 | 一句话修法 |
|---|------|------|--------|------|-----------|
| **C1** | 新 clone 默认连生产 envId + set-env.js 无 status / staging 占位坏 | L3/major1+minor | **high** | `app.js:6-12`, `project.config.json:38`, `set-env.js:11-13` | `app.js` 无 env.local.js 时 throw；envId 默认空；set-env.js 加 status 子命令 + staging null |
| **C2** | 13 份 _shared 同步无 hook / 无 CI / 无 npm script / DEPLOY.md 不提 + diff 永远脏 + wx-server-sdk 版本无 lock | L3/major2+minor×3 | **high** | `scripts/sync-common.sh`, `package.json`, `.gitignore`, 21 `cloudfunctions/*/package.json` | `package.json` 加 `sync` / `check-sync` script；`check-sync` 接 `npm test`；DEPLOY.md 补段；`_shared/` 加 .gitignore（方案 A）；加 `check-cf-deps.sh` 守版本 |
| **C3** | 云函数返回 msg 半 enum 半中文，前端 err-msg.js 只覆盖 7 条 | L3/major3 | **medium** | `err-msg.js:5-13` vs 12+ 处中文 msg | 一律返回 `{ok:false, code, detail?}`；前端只看 code；`SCHEMA.md` 加 ErrorCodes 表 |
| **C4** | log.js 只迁了 2 个文件，16 处 console.* 残留，半迁移 | L3/major4 | **medium** | `utils/log.js`, ~29 page 文件 | 批量 sed 替换 console.* → Log.*；加 ESLint 禁新代码用 console；`_isRelease` 改函数内求值 |
| **C5** | preview.js 拆完 helpers 还剩 683 行，主体未拆 + 1 字母 alias C/G/H/GT/PR | L3/minor + L3/minor | **medium** | `preview.js:1-7` + 683 行 | 解构 require；继续抽 `helpers/flow.js` + `helpers/save-pipeline.js`；data 按域分组注释 |
| **C6** | 33 测试全 mock，零云端契约 | L3/minor | **medium** | `tests/quota-atomic.test.js`, `tests/path-guard.test.js` | 给 3-5 个核心云函数加 index.js + mock wx-server-sdk 集成测试；`scripts/smoke-cloud.sh` 上线前必跑 |
| **C7** | 缺 ARCHITECTURE.md / DATA_FLOW.md / DEPLOY_CHECKLIST.md | L3/minor | **medium** | `docs/` | 1 张架构 mermaid + 3 张数据流 + 30 行复选框部署清单 |

### D. 体验/文案（low）

| # | 主题 | Lens | 严重度 | 位置 | 一句话修法 |
|---|------|------|--------|------|-----------|
| **D1** | FAQ 错别字「敢请期待」+ 未上线功能文案多处口径不一致 | L1/U-N3 | **medium** | `faq.js:9` 等 | 改字；抽 `FEAT_SOON_TEXT` 常量；faq 第三条会员有效期同步改 |
| **D2** | vip-privilege share 按钮点击只 toast「右上角」，45 岁家长找不到 | L1/U-N6 | **low** | `vip-privilege.js:32`, `book.js:168` | 直接 wx.showShareMenu + 引导，或拿掉按钮 |
| **D3** | 灰态卡 + 弹窗双重提示，重复打扰 | L1/U-N7 | **low** | `home.wxml:9-13,34-38`, `home.js:233-238,240-245` | 灰态项改 toast 一次；或直接去掉占位 |
| **D4** | shoot 跨页/整页首次无引导 + 切模式丢图 | L1/U-N8 | **low** | `shoot.wxml:14-19`, `shoot.js:28-44` | onLoad 首次轻量引导；切模式弹三选「转为整页保留」 |
| **D5** | docs tab 命名「文档」+「全部/我的错题」语义重复 | L1/U-N9 | **low** | `docs.wxml:27,33-49`, `app.json:54-58` | tab text 改"错题"；section 改"我的学习材料"；二选一删一个 |
| **D6** | home 顶栏「扫码+消息+开通」点击目标拥挤 | L1/U-N10 | **low** | `home.wxml:8-23` | 去掉灰态扫码；vip-btn 高度 ≥80rpx |
| **D7** | hint dismissed 本机持久 + 无重新打开入口 | L1/U-N11 | **low** | `home.js:23,228-231` | 改写云端 user.profile；settings 加"功能介绍"入口 |
| **D8** | "Good good study" 中式英文 motto | L4/N12 | **low** | `home.wxml:67` | 改 "Practice makes perfect" 或中文「日积月累」 |

---

## 三、单列讨论：mockConfirm 经济模型（产品决策 vs 安全）

产品决策保留 mockConfirm 让所有用户白送 18 个月 VIP（体验版上架策略）。但 Lens 2/#14 指出：

- VIP flag 与 AI quota 强绑（VIP = 200 次/天 AI 调用）
- 攻击者一次白嫖 → 540 天 × 200 = **10.8 万次 AI 调用**（按云上 API 计费约 ¥3-10K/账号）
- 若有 N 个机器人账号 → 经济损失线性放大

**建议解耦**（不破坏产品决策）：
1. 保留 mockConfirm 写 `users.vip = true`（产品决策）
2. 但在 users 文档加 `vipSource: 'mock_trial' | 'paid'`
3. `aiAnalyzeWrong` 的 `chargeQuota` 分级：
   - `vipSource = 'paid'` → 200 次/天（未来真付费时启用）
   - `vipSource = 'mock_trial'` → 50 次/天（体验版上限，足够日常用，杜绝刷接口）
   - 普通用户 → 10 次/天
4. 同时给 generatePaper / composeAndSave 也加日上限（哪怕 VIP 也不能无限）

→ 这条已并入 **A2 + B2 + B4** 修复中。

---

## 四、Lens 4 合规 vs Lens 2 性能 冲突点

| 冲突 | Lens 4 要求 | Lens 2 要求 | 决策（合规 > 性能 > 工程债） |
|------|------------|------------|---------------------------|
| AI fail-closed | 必须有内容审核 | secCheck 异常时 fail-open 避免 DoS | **走 Lens 4**：内容审核保留 fail-closed；但区分"SDK 异常"和"内容违规"——SDK 异常允许通行 + 落 error_log（Lens 2 妥协），仅 87014/risky 真违规才拒（Lens 4 满足）。配额"成功才扣"防 DoS（双方共赢） |
| 协议第三方域名收紧 | 协议只声明 MiMo，云函数白名单应收紧 | 白名单太严运维换网关炸 | **走 Lens 4**：白名单收紧到 `mimo.xiaomi.com`，运维换网关时同步更新协议 + 白名单（强制流程） |

---

## 五、Quick-Win：本轮如果只能修 8 条最该修哪 8 条

按"修一处堵多处" + "blocker 优先" + "合规驳回风险最高" 排序：

1. **A2** vipOrder.confirm 加 `ALLOW_MOCK_CONFIRM` env 守卫 + vipSource 分级 → 同时关掉经济损失 + 解决 N3 blocker（≤ 30 行）
2. **A3** 一次性 grep 清「布/小布/续费/7天试用/专属客服/1V1/BUCHAO」+ 抽 brand.js 单源 → 解 5 条合并条目（U-N1+U-N2+U-N4+N6+N7）（≤ 100 行）
3. **A1** 抽 `utils/contact.js` 单源 + 主体邮箱占位改 TODO 阻断上架 + POLICY_VERSION 联动强制重弹 → 解 5 条协议合并条目（≤ 150 行）
4. **A4** detail.aiAnalyze 加 aiConsent 闸门 + 持久化到 users + 云函数二次校验 → 解儿童 blocker（≤ 80 行）
5. **B1** 抽 `_shared/account-guard.js` 同步到 5 个写云函数 + deleting TTL → 解僵尸账号 + 数据竞态（≤ 150 行）
6. **B2** composeAndSave papers 上限改原子条件 update → 解 TOCTOU（≤ 50 行）
7. **C1** `app.js` 无 env.local.js 时 throw + envId 默认空 → 防止新人写脏生产（≤ 30 行）
8. **C2** `package.json` 加 `sync` + `check-sync` script + `check-sync` 接 `npm test` → 守护 13 份 _shared 不漂移（≤ 50 行）

**Quick-Win 总改动 ≤ 640 行 / 8 个 commit / 预估 1.5 天**，完成后第二轮"67 项已修"才真的能拿出去对外说。

---

## 六、不要碰清单（前一轮修复成果）

修第二轮时，以下区域已 67 项修复 + 33 测试守护，**禁止改动逻辑**，仅可加 instrumentation：

- `cloudfunctions/aiAnalyzeWrong/index.js` 配额事务部分（lines 245-260 chargeQuota 原子部分）
- `cloudfunctions/common/lib/path-guard.js`（已修段匹配，仅可加文档/测试）
- `cloudfunctions/common/lib/grade.js` / `subject.js` / `term.js`（已稳定）
- `tests/quota-atomic.test.js` / `tests/path-guard.test.js` 33 个测试用例（仅可加，不可改）
- `miniprogram/utils/cloud.js`（已统一封装）
- 任何 67 项 AUDIT_SUMMARY 已标"已修"的文件，改动前先 diff 对照

**验证 grep**：

```bash
# 验证 sync 一致
bash scripts/sync-common.sh && git diff --quiet cloudfunctions/*/_shared/

# 验证 33 测试通过
npm test

# 验证无品牌残留
git grep -E "(小布|BUCHAO|^|[^汇])布([^局柜尔置满满置])"  # 应为 0

# 验证无 example 占位
git grep -E "huitiji\.example|待补充|待运营"  # 应为 0

# 验证 console 残留 ≤ 已知 ~16 处
git grep -E "console\.(log|warn|error)" miniprogram/ | wc -l

# 验证 deleting guard 覆盖
git grep -l "deleting" cloudfunctions/*/index.js  # 应包含 delWrong/moveWrong/bookOps/eraseHandwriting/vipOrder

# 验证 mockConfirm 守卫
grep "ALLOW_MOCK_CONFIRM" cloudfunctions/vipOrder/index.js  # 应有
```

---

**合并去重统计**：原始 57 条 → 去重后 42 条（A:9 + B:11 + C:7 + D:8，另加 mockConfirm 单列 + 冲突点 2 个已并入）。
