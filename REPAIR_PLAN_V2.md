# huitiji-mp · 第二轮修复计划（REPAIR_PLAN_V2）

> 输入：AUDIT2_SUMMARY.md（42 条 / 9 blocker + 12 high + 14 medium + 7 low）
> 基线：main HEAD = ff81087
> 总阶段数：**6 阶段** / 预估 **6.5 工程日**（单人；并行可压到 4 日）
> 排序原则：合规 blocker → 安全 blocker → 工具链兜底（防回归）→ high → medium → low

---

## 阶段总览

| 阶段 | 名称 | 目标 | 任务数 | 预估 | 可并行 |
|------|------|------|--------|------|--------|
| **P0** | Quick-Win 8 条 | 解 6 个 blocker + 工具链兜底 | 8 | 1.5 日 | 否（串行收口） |
| **P1** | 安全攻击面收口 | 解 B 系列剩余 high/medium | 7 | 1.5 日 | 内部可拆 3 子分支 |
| **P2** | 合规体系收口 | 解 A 系列剩余 high | 4 | 1 日 | 与 P1 可并行 |
| **P3** | 工程债清扫 | 解 C 系列 | 6 | 1.5 日 | 与 P4 可并行 |
| **P4** | 文案/体验收口 | 解 D 系列 + 剩余 low | 7 | 0.5 日 | 与 P3 可并行 |
| **P5** | 验证 / 文档 / 部署 | 第三轮 4-lens + 烟雾测试 + 发布 | 5 | 0.5 日 | 否（必最后） |

---

## P0 · Quick-Win（1.5 日 · 串行）

**目标**：1.5 日内把"对外能说话"的最小可发布集合修完，覆盖 6 个 blocker 中影响最大的 4 个 + 2 个安全 blocker + 2 个工具链兜底。

**前置不要碰清单**：见 SUMMARY §六。

### Task P0-1：vipOrder.confirm 加 mock 守卫 + vipSource 分级

- 改动文件：
  - `cloudfunctions/vipOrder/index.js`（+30 行）
  - `cloudfunctions/aiAnalyzeWrong/index.js`（chargeQuota 分级 +20 行）
  - `cloudfunctions/common/lib/quota-tier.js`（新增 ~30 行）
  - `scripts/sync-common.sh` 后跑一次
- 改法：
  ```js
  // vipOrder.js
  if (op === 'confirm') {
    if (process.env.ALLOW_MOCK_CONFIRM !== '1') {
      return { ok:false, code:'mock_disabled', detail:'生产环境已关闭体验版自动开通' };
    }
    // ... 原逻辑 ...
    await db.users.doc(uid).update({ data: { vip:true, vipSource:'mock_trial', vipExpireAt:... }});
  }
  ```
  ```js
  // quota-tier.js
  module.exports.tierFor = (user) => {
    if (user.vipSource === 'paid') return { ai:200, compose:50, generate:50 };
    if (user.vipSource === 'mock_trial') return { ai:50, compose:30, generate:20 };
    return { ai:10, compose:10, generate:10 };
  };
  ```
- 验证：
  ```bash
  # 默认 env 下 confirm 必拒
  grep "ALLOW_MOCK_CONFIRM" cloudfunctions/vipOrder/index.js
  grep "vipSource" cloudfunctions/aiAnalyzeWrong/index.js cloudfunctions/vipOrder/index.js
  npm test   # 33 测试不能挂
  ```
- 完成定义：默认部署后 confirm 返 `mock_disabled`；mock_trial 用户调 AI 50 次后被拒。

### Task P0-2：品牌/文案一次性清扫（覆盖 5 条合并）

- 改动文件：
  - `miniprogram/utils/brand.js`（新增 ~20 行常量）
  - `miniprogram/pages/vip-privilege/vip-privilege.{js,wxml}`
  - `miniprogram/pages/messages/messages.js:42-44`
  - `miniprogram/pages/hint/hint.js:8`
  - `miniprogram/pages/profile/profile.wxml:28,71`
- 改法：
  - 抽 `brand.js`：`BRAND_NAME='汇题辑'`, `AVATAR_FALLBACK='会'`（不要"布"）, `ASSISTANT_NAME=''`（aiChat 上线前空）
  - grep 替换：「布」「小布」「BUCHAO」「续费」「7 天试用」「专属客服」「1V1」「答疑助手优先响应」
  - vip-privilege「续费」按钮：体验版灰显改文字"了解后续付费计划"
  - messages.defaultMessages 删 m2「试用期/会员/珍惜」
- 验证：
  ```bash
  git grep -nE "小布|BUCHAO" miniprogram/        # 应 0
  git grep -nE "续费|7 ?天试用|专属客服|1V1" miniprogram/  # 应 0
  git grep -n ">布<" miniprogram/                # 应 0（>布< 是 wxml fallback 字面）
  ```
- 完成定义：5 处入口截图无旧品牌/承诺型文案。

### Task P0-3：协议 contact 单源 + 主体阻断 + POLICY 重弹（合并 5 条）

- 改动文件：
  - `miniprogram/utils/contact.js`（新增 ~30 行）
  - `miniprogram/pages/agreement/agreement.js:3-5`（改读 contact.js + EFFECTIVE_DATE 联动）
  - `miniprogram/pages/agreement/agreement.wxml:8`（info 协议表格 wx:for 渲染）
  - `miniprogram/components/service-sheet/index.js:5`
  - `miniprogram/pages/profile/profile.wxml:77`
  - `miniprogram/components/privacy-modal/index.js`（POLICY_VERSION 改读 contact.js + 检测旧版本强制重弹）
- 改法：
  ```js
  // utils/contact.js
  module.exports = {
    ENTITY_NAME: process.env.ENTITY_NAME || 'TODO_FILL_BEFORE_RELEASE',
    CONTACT_EMAIL: process.env.CONTACT_EMAIL || '',
    WECHAT_ID: '',                              // 微信号必须真注册
    ICP: '',                                    // 备案号
    POLICY_VERSION: 3,
    EFFECTIVE_DATE: '2026-05-24',
  };
  // 在 agreement.js onLoad 校验 ENTITY_NAME === 'TODO_...' 时 console.error + wx.showModal 拦截
  ```
  ```js
  // privacy-modal/index.js
  const stored = wx.getStorageSync('privacyAgreed') || {};
  if (!stored.policyVersion || stored.policyVersion < CONTACT.POLICY_VERSION) {
    // 强制重弹
  }
  ```
- 验证：
  ```bash
  git grep -n "huitiji.example\|待运营主体补充\|待补充" miniprogram/  # 应 0
  grep "POLICY_VERSION" miniprogram/components/privacy-modal/index.js  # 应读 contact.js
  ```
- 完成定义：未填主体时启动小程序弹窗阻断；老用户首次进入弹新协议。

### Task P0-4：儿童 aiConsent 闸门连通

- 改动文件：
  - `miniprogram/pages/detail/detail.js:134-156`（aiAnalyze 加闸门）
  - `cloudfunctions/aiAnalyzeWrong/index.js:217-242`（云端二次校验）
  - `miniprogram/pages/settings/settings.{js,wxml}`（撤回开关）
  - `cloudfunctions/setProfile/index.js`（如有，否则新增字段写入路径，约 +20 行）
- 改法：
  ```js
  // detail.js aiAnalyze 前
  const stored = wx.getStorageSync('privacyAgreed') || {};
  if (stored.ageGroup === 'minor' && !stored.aiConsent) {
    wx.showModal({ title:'需要监护人授权', content:'请在监护人确认中开启"第三方 AI 授权"后再使用 AI 讲题' });
    return;
  }
  ```
  ```js
  // aiAnalyzeWrong/index.js 入口
  const u = await db.users.where({_openid}).get();
  if (u.data[0]?.ageGroup === 'minor' && !u.data[0]?.aiConsent) {
    return { ok:false, code:'ai_consent_required' };
  }
  ```
- 验证：
  ```bash
  grep -A3 "aiAnalyze" miniprogram/pages/detail/detail.js | grep aiConsent
  grep "ai_consent_required" cloudfunctions/aiAnalyzeWrong/index.js
  ```
- 完成定义：minor + 未勾 aiConsent 时，前端 + 云函数双层拒。

### Task P0-5：deleting 锁抽 _shared + 同步覆盖 5 函数

- 改动文件：
  - `cloudfunctions/common/lib/account-guard.js`（新增 ~40 行）
  - `cloudfunctions/{delWrong,moveWrong,bookOps,eraseHandwriting,vipOrder}/index.js`（每处 +5 行接 guard）
  - `cloudfunctions/deleteAccount/index.js`（TTL 10min + 末尾兜底 collectFileIDs 第二次）
  - 跑 `bash scripts/sync-common.sh`
- 改法：
  ```js
  // common/lib/account-guard.js
  exports.assertNotDeleting = async (db, openid) => {
    const u = await db.collection('users').where({_openid:openid}).field({deleting:true, deletingAt:true}).get();
    const d = u.data[0];
    if (!d) return;
    if (d.deleting && Date.now() - (d.deletingAt||0) < 600000) {
      const err = new Error('account_deleting'); err.code='account_deleting'; throw err;
    }
  };
  ```
  每个写云函数入口：`try { await assertNotDeleting(db, openid); } catch(e) { return { ok:false, code:e.code }; }`
- 验证：
  ```bash
  git grep -l "assertNotDeleting\|account-guard" cloudfunctions/*/index.js | wc -l   # 应 ≥ 8（含已有的 addWrong/updateWrong/...）
  bash scripts/sync-common.sh && git diff --quiet cloudfunctions/*/_shared/
  npm test
  ```
- 完成定义：所有写云函数被 deleting 守卫覆盖；TTL 10min 后可重试。

### Task P0-6：composeAndSave papers 上限改原子（解 TOCTOU）

- 改动文件：
  - `cloudfunctions/composeAndSave/index.js:54-58`
  - `cloudfunctions/common/lib/quota.js`（如已有 aiQuota 模式，复用；否则新增 ~30 行）
- 改法：
  ```js
  // 改为：先尝试条件 inc，失败再回退
  const r = await db.collection('papers_quota').where({_openid:openid, total:_.lt(500)})
                     .update({data:{ total:_.inc(1), updatedAt:Date.now() }});
  if (r.stats.updated === 0) {
    // ensureDoc + 重试一次；仍失败则返 papers_over_limit
  }
  // add paper 失败时 rollback: _.inc(-1)
  ```
- 验证：
  ```bash
  # 并发 10 个 composeAndSave 模拟
  node tests/papers-toctou.test.js   # 新增（属 P0 内）
  ```
- 完成定义：新增 toctou 测试通过；上限永不超过 500。

### Task P0-7：新人 clone 默认连生产防护

- 改动文件：
  - `miniprogram/app.js:6-12`
  - `project.config.json:38`（保留 appid 但加 README 警告，不动 appid 避免破坏部署流）
  - `scripts/set-env.js`（加 status 子命令 + staging null）
  - `README.md`（首段加 "首次运行必跑 set-env"）
- 改法：
  ```js
  // app.js
  let env;
  try { env = require('./env.local.js'); }
  catch(e) {
    wx.showModal({ title:'未配置环境', content:'请先运行 node scripts/set-env.js local', showCancel:false });
    throw new Error('env.local.js missing');
  }
  if (!env.envId) throw new Error('envId empty - run set-env.js');
  wx.cloud.init({ env: env.envId });
  ```
- 验证：
  ```bash
  rm miniprogram/env.local.js && node -e "require('./miniprogram/app.js')" 2>&1 | grep -i missing
  node scripts/set-env.js   # 应显示当前状态
  ```
- 完成定义：缺 env.local.js 时启动阻断；set-env.js 无参显示状态。

### Task P0-8：sync-common 守卫接入 npm test

- 改动文件：
  - `package.json`（加 `sync` / `check-sync` scripts）
  - `scripts/check-sync.sh`（新增 ~20 行）
  - `tests/run-node-tests.js`（首步先跑 check-sync）
  - `DEPLOY.md`（第 5 节补"修共享模块必跑 npm run sync"）
- 改法：
  ```json
  // package.json
  "scripts": {
    "sync": "bash scripts/sync-common.sh",
    "check-sync": "bash scripts/check-sync.sh",
    "test": "npm run check-sync && node tests/run-node-tests.js"
  }
  ```
  ```bash
  # check-sync.sh: 跑 sync 到 tmp，diff 与实际 _shared，若不一致 exit 1
  ```
- 验证：
  ```bash
  # 故意改 common/lib/grade.js 不 sync
  echo "// dirty" >> cloudfunctions/common/lib/grade.js
  npm test   # 应失败
  git checkout cloudfunctions/common/lib/grade.js
  ```
- 完成定义：未 sync 时 npm test 拒；DEPLOY.md 更新。

**P0 完成 checklist**：
- [ ] 8 个 commit，每个 ≤ 200 行
- [ ] `npm test` 全绿（含新增 toctou 测试 + check-sync 守卫）
- [ ] grep 验证清单全 0：`小布|BUCHAO|huitiji.example|待补充|续费|7 天试用`
- [ ] mockConfirm 默认拒
- [ ] minor + 未授权 aiConsent 时 AI 双拒
- [ ] deleting 锁覆盖所有写云函数（≥ 8 处接 guard）

---

## P1 · 安全攻击面收口（1.5 日 · 内部可拆 3 子分支）

**目标**：把 B 系列剩余 high/medium 修完，断绝薅羊毛和 DoS 攻击面。

**可并行**：B3 + B4 / B5 + B6 / B7-B11 三组互不依赖，可三 worktree 并行。

### Task P1-1：feature-flag 后端兜底 + scan/erase 接入 flag（B3）

- 文件：`cloudfunctions/eraseHandwriting/index.js:11-19`, `cloudfunctions/scanCorrect/index.js`（如有）, `miniprogram/utils/feature-flags.js`, `miniprogram/pages/scan/scan.js:5-9`, `miniprogram/pages/erase/erase.js`
- 改法：
  - 云函数读 `process.env.ERASE_ENABLED === '1'` 兜底，未开启返 `{ok:false, code:'feature_disabled'}`
  - `feature-flags.js` 改 `getFlag(name)` 同步 + 内部缓存
  - scan.js / erase.js 入口先 `getFlag('erase')`，false 时直接 toast + 返回
- 验证：`grep "ERASE_ENABLED" cloudfunctions/eraseHandwriting/index.js`
- 估时：3h

### Task P1-2：限频统一走 rate_limit 集合（B4 三合一）

- 文件：`cloudfunctions/common/lib/rate-limit.js`（新增 ~50 行）+ `searchWrongs/index.js:47-64` + `bookOps/index.js:155-167` + `generatePaper/index.js`
- 改法：
  ```js
  // rate-limit.js
  exports.allow = async (db, key, windowMs, limit) => {
    const bucket = Math.floor(Date.now()/windowMs);
    const r = await db.collection('rate_limit').where({_id:`${key}:${bucket}`, count:_.lt(limit)})
                       .update({data:{count:_.inc(1), exp:Date.now()+windowMs*2}});
    if (r.stats.updated > 0) return true;
    // ensureDoc 路径
    try { await db.collection('rate_limit').add({data:{_id:`${key}:${bucket}`, count:1, exp:Date.now()+windowMs*2}}); return true; }
    catch { return false; }
  };
  ```
- 替换三处旧实现；generatePaper 加 50 次/天
- 验证：并发 100 次 searchWrongs 应只过 60（1 分钟桶）
- 估时：4h

### Task P1-3：AI 输出 secCheck 配额回滚 + 区分异常类型（B5）

- 文件：`cloudfunctions/aiAnalyzeWrong/index.js:245-260,380-424`
- 改法：
  - chargeQuota 改为函数末成功路径才调；失败路径直接 return
  - secCheck SDK 异常（非 87014）走 fail-open + error_log；仅 87014/risky/labels 命中才拒
- 验证：`npm test`（加 mock secCheck 异常 case）
- 估时：3h

### Task P1-4：用户写入路径 msgSecCheck + NFKC sanitize（B6）

- 文件：`addWrong/index.js`, `updateWrong/index.js:11-15`, `updateWrongMany/index.js:11-15,30-35`, `cloudfunctions/common/lib/text-sec.js`（新增）, `aiAnalyzeWrong/index.js:61-71`
- 改法：
  - 抽 `text-sec.js` 统一 sanitize + msgSecCheck 包装
  - 写云函数对 title/aiHint/ocrText/answer 拼接后过 secCheck
  - sanitizeHint 加 `s.normalize('NFKC').replace(/[\u200b-\u200f\u2060-\u206f\ufeff]/g,'')`
- 验证：`grep "msgSecCheck\|normalize.NFKC" cloudfunctions/common/lib/text-sec.js`
- 估时：4h

### Task P1-5：searchWrongs kw.length<2 拒（B7）

- 文件：`cloudfunctions/searchWrongs/index.js:73-110`
- 改法：入口 `if (kw.length < 2) return { ok:false, code:'keyword_too_short' };`
- 估时：30min

### Task P1-6：数值字段边界钳（B8）

- 文件：`cloudfunctions/updateWrong/index.js:42-44,78-82`
- 改法：抽 `_shared/lib/clamp.js`；mastery [0,100]; practiced [0,100000]; lastPracticeAt 钳 [0, now+86400000] 且禁走 inc
- 估时：1h

### Task P1-7：BASE_URL 白名单 + markRead owner + path-guard 测试（B9+B10+B11）

- 文件：`aiAnalyzeWrong/index.js:17-31`, `markRead/index.js`, `tests/path-guard.test.js`（追加用例）
- 改法：
  - BASE_URL 正则改 `/^https:\/\/([a-z0-9-]+\.)*xiaomi\.com(:\d+)?\//i`
  - markRead 加 `where({_id, _openid}).update()` + rate-limit allow('markRead:'+openid, 1000, 5)
  - path-guard 测试加边界（空串/纯分隔符/大小写/中文）
- 估时：1.5h

**P1 完成 checklist**：
- [ ] 7 commit
- [ ] `npm test` 全绿（含新增 rate-limit/text-sec/clamp 测试）
- [ ] 并发 100 次 searchWrongs 真被限到 60
- [ ] grep `rate-limit\|account-guard\|text-sec\|clamp` 在 _shared 副本中存在

---

## P2 · 合规体系收口（1 日 · 与 P1 可并行）

### Task P2-1：PDF 水印 + 鉴权改造（A5）

- 文件：`cloudfunctions/generatePaper/index.js:73-78,107-110,163-175`
- 改法：
  - 水印改为每个 `<div class="qs">` 内置 `position:absolute; opacity:0.15` 多点平铺 + `pointer-events:none; user-select:none`
  - tempURL 改为只在云函数返调用者；前端用 `wx.downloadFile + cloud.getFileDownloadInfo` 走鉴权下载（不暴露公开 URL）
  - 若必须 tempURL，HTML viewer 加 sessionToken（仅当前 openid 可读）
- 估时：4h
- 验证：F12 删水印 div 后剩余水印仍可见；非 owner 访问 URL 应 403

### Task P2-2：erase 页 disclaimer（A6）

- 文件：`miniprogram/pages/erase/erase.{wxml,js}`
- 改法：顶部固定 banner +首次进入 modal 强制确认 + localStorage 记一次
- 估时：1h

### Task P2-3：settings ICP + 移除 longpress showPerf（A7）

- 文件：`miniprogram/pages/settings/settings.{wxml,js}`
- 改法：读 `contact.js` ICP；移除 longpress 绑定
- 估时：30min

### Task P2-4：儿童路径 mascot/share 过滤 + 书脊去拟真（A8+A9）

- 文件：`hint.js`, `messages.js`, `profile.js:16,106`, `home.wxml:62-70`, `home.wxss`
- 改法：
  - `getApp().globalData.ageGroup === 'minor'` 时隐藏 mascot/push 文案 + share menu 过滤
  - home 错题本去 book-cover/book-line/book-en/book-motto，改纯卡片
- 估时：2.5h

**P2 完成 checklist**：
- [ ] PDF F12 删水印仍剩水印 ≥ 5 个点
- [ ] 非 owner 拿 URL 应 403
- [ ] erase 首次进入有 modal
- [ ] minor 用户看不到 mascot push / share

---

## P3 · 工程债清扫（1.5 日 · 与 P4 可并行）

### Task P3-1：err-msg.js 改 code-only 契约（C3）

- 文件：`cloudfunctions/*/index.js`（12 处中文 msg）→ 改 `{ok:false, code:'xxx', detail:'中文'}`；`utils/err-msg.js` 改读 code；`cloudfunctions/SCHEMA.md` 加 ErrorCodes 表
- 估时：3h

### Task P3-2：log.js 批量迁移 + ESLint 禁 console（C4）

- 文件：~29 page 文件
- 改法：脚本批量替换 + import 注入；`.eslintrc` 加 `no-console: warn`；`log.js` 的 `_isRelease` 改函数内求值
- 估时：2h

### Task P3-3：preview.js 拆 helpers 主体（C5）

- 文件：`preview.js:1-7,683 行`
- 改法：解构 require + 抽 `helpers/flow.js` + `helpers/save-pipeline.js`；按域分组 data 注释
- 估时：3h

### Task P3-4：核心云函数集成测试（C6）

- 文件：`tests/integration/{aiAnalyzeWrong,bookOps,composeAndSave}.test.js`（新增 3 个）+ `scripts/smoke-cloud.sh`
- 估时：3h

### Task P3-5：架构 + 数据流 + 部署 checklist 三文档（C7）

- 文件：`docs/{ARCHITECTURE.md, DATA_FLOW.md, DEPLOY_CHECKLIST.md}`（新增 3 个 mermaid + 30 行 checklist）
- 估时：2h

### Task P3-6：_shared 加 .gitignore + check-cf-deps（C2 补完）

- 文件：`.gitignore`（追加 `cloudfunctions/*/_shared/`）+ `scripts/check-cf-deps.sh`（新增）+ `package.json` 接 test
- 估时：1h
- **注意**：执行前先 `git rm --cached cloudfunctions/*/_shared/`

**P3 完成 checklist**：
- [ ] 云函数 ErrorCodes 表存在；前端只看 code
- [ ] `git grep "console\." miniprogram/` ≤ 0 或仅在 ignored 文件
- [ ] preview.js ≤ 500 行
- [ ] 3 个 docs/ 文件存在
- [ ] `cloudfunctions/*/_shared/` 不再被 git tracking
- [ ] wx-server-sdk 版本统一

---

## P4 · 文案/体验收口（0.5 日 · 与 P3 可并行）

### Task P4-1：FAQ 错别字 + FEAT_SOON_TEXT 抽常量（D1）

- 估时：30min

### Task P4-2：share 按钮 + 灰态卡 + shoot 引导 + docs 命名 + 顶栏布局（D2+D3+D4+D5+D6）

- 估时：2h（合并一个 commit 偏 UI 微调）

### Task P4-3：hint dismissed 改云端 + settings 入口 + Good good study 改字（D7+D8）

- 文件：`home.js:23,228-231` + `settings.{wxml,js}` + `home.wxml:67`
- 估时：1h

**P4 完成 checklist**：
- [ ] FAQ 无错别字
- [ ] hint 入口在 settings 可访问
- [ ] motto 已改

---

## P5 · 验证 / 文档 / 部署（0.5 日 · 必最后）

### Task P5-1：第三轮 4-lens 快速 sanity check

- 重跑 SUMMARY §六 全部 grep 验证
- spot-check 5 个上次 blocker 是否真修
- 估时：1h

### Task P5-2：smoke-cloud.sh 真部署到 staging 跑一遍

- 估时：1h（需 staging envId 真填）

### Task P5-3：DEPLOY.md / RELEASE_NOTES_V2.md 更新

- 把 42 条修复成果对应到代码 commit
- 估时：1h

### Task P5-4：第二轮 67 项 + 第二轮 42 项 整体回归

- `npm test` + 集成测试 + 手工 walkthrough（拍照→保存→AI→组卷→PDF→注销）
- 估时：1h

### Task P5-5：tag v2.0.0-rc1 + 推送

- 估时：30min

---

## 全局完成定义（Done = ?）

- [ ] AUDIT2_SUMMARY.md 42 条全部对应 commit 或主动 deferred（标 reason）
- [ ] `npm test` 含 100+ 测试用例全绿（原 33 + 新增）
- [ ] grep 验证清单全 0（见 SUMMARY §六）
- [ ] staging 烟雾测试通过：拍照 → AI → 组卷 → PDF → 注销 全链路无 5xx
- [ ] mockConfirm 默认拒；minor + 未授权 aiConsent 双层拒；deleting 锁覆盖所有写云函数
- [ ] _shared 不再 git tracking；sync-common 接 CI；ErrorCodes 表存在
- [ ] 3 个 docs/ 文件存在；DEPLOY_CHECKLIST 可被新人复制粘贴跑通
- [ ] 第三轮 4-lens 抽查 5 条 blocker 均不复现
- [ ] tag `v2.0.0-rc1` 已推

---

## 时间线（单人）

| 工作日 | 内容 |
|--------|------|
| Day 1 | P0-1 ~ P0-4（4 条 blocker） |
| Day 2 上午 | P0-5 ~ P0-8（安全+工具链） |
| Day 2 下午 | P1-1 ~ P1-3 |
| Day 3 | P1-4 ~ P1-7 + P2 全部 |
| Day 4 | P3-1 ~ P3-4 |
| Day 5 上午 | P3-5 ~ P3-6 + P4 |
| Day 5 下午 | P5 全部 + tag |

**双人并行可压到 4 日**（P3+P4 并行 / P1+P2 并行）。

---

## 与第一轮的衔接

- 第一轮 67 项已修 + REPAIR_PLAN.md 已完成。本轮基线 = 67 修复后的 HEAD ff81087。
- 本轮 42 条均为第一轮之后**新引入 / 修复后暴露** 或 **第一轮形式修了但实质未修**（如 B7=N3 mockConfirm）。
- 本轮 quick-win 8 条专攻"声称已修实际未修"的 4 条（A2/A3/A4/A5）+ 2 个真 blocker（B1/B2）+ 2 个工具链兜底（C1/C2），防止第三轮再吃同样回旋镖。
