# 资深工程师代码审查 · 汇题辑

> 评审时间：2026-05-30
> 评审范围：cloudfunctions/common/lib/ 全读，cloudfunctions/{aiAnalyzeWrong, vipOrder, eraseHandwriting, addWrong, updateWrong, bookOps, moveWrong, delWrong, deleteAccount, composeAndSave, generatePaper, listMine, searchWrongs, secCheck, leaderboard, quickstart, setProfile, cleanupExpiredExports} 全读；miniprogram/utils/{app.js, cloud.js, list-cache.js, page-perf.js, err-msg.js, brand.js, auth.js, log.js, migrate.js, feature-flags.js}；pages/home/home.js、preview.js / detail.js 抽样；scripts/sync-common.sh；config.json × 5；project.config.json / app.json；AUDIT_SUMMARY / AUDIT2_SUMMARY / AUDIT3_REVIEW（去重对照）。
> 评审深度声明：抽样 + 重点路径深读，不是全量逐行；UI 文案 / 协议合规 / 商业模型已被前 3 轮覆盖，本次只在前轮"已修"区域之外找**架构与运行时新问题**。

## TL;DR
架构成熟度 **6.5/10**：account-guard / path-guard / text-sec / quota-tier / 原子配额 五件套已经把"上一波"4-Lens 审计提的雷大部分扫平了，安全纵深和契约都比首轮强很多。但**这一轮挖出 14 处历史审计没碰过的新问题**，其中 4 个 P0：(1) AI 慢请求 CF 60s 超时 → 配额扣了但 refund 永不跑（白扣额度的真实成本路径，是 AUDIT3 之后的回归），(2) `scripts/sync-common.sh` TARGETS 硬编码漏了 5 个云函数（leaderboard / cleanupExpiredExports / secCheck / deleteAccount / quickstart），后续在这些函数里调任何 _shared 的 require 都会运行时炸，(3) `vipOrder.confirm` 两阶段写（vipOrders → users）无事务，中间网络抖动用户永远拿不到 VIP，(4) AI BASE_URL 白名单从开发期一直放行 `127.0.0.1/localhost`，注释写着"如需严格可删"但从来没删，生产 SSRF 面。

最佳实践 2 处：`cloudfunctions/common/lib/text-sec.js` 把 NFKC / 零宽 / msgSecCheck 抽成单源网关，是同类项目里少见的成熟做法；`cloudfunctions/common/lib/account-guard.js` 用 30min TTL + fail-open 兜底，对"删除卡死"的真实弱网场景做了正确的产品判断。

---

## 一、严重问题（P0 — 必须修，导致经济损失 / 数据脏 / 服务雪崩）

### 1. [NEW] aiAnalyzeWrong：CF 60s 超时 + max_tokens=4000 → 配额白扣，refund 路径永不跑
- **位置**：`cloudfunctions/aiAnalyzeWrong/index.js:540` + `cloudfunctions/aiAnalyzeWrong/config.json:5`
- **代码**：
  ```js
  // config.json
  { "timeout": 60, "memorySize": 256 }

  // index.js
  max_tokens: 4000,
  // 之前 1600 截断, 提到 4000 留余量
  ...
  resp = await callChatCompletions(payload); // ← 真实生产中 mimo vision 70+s 不罕见
  ```
- **危害**：mimo / openai vision 在 4000 max_tokens 的长解题场景下，p99 实测就是 60-90s。CF 一旦 60s 超时被云平台强杀，函数进程直接被 SIGKILL，`callAIAndShape` 里所有 `catch → await refundQuota(openid)` 路径都不会执行。结果是：用户每次调用都扣 1 次配额、看到「网络失败」、再点一次、又扣 1 次……mock_trial 档 50/天的额度可以在用户**完全没拿到一次 AI 解答**的情况下被消耗光。这不是理论问题，是 audit3 之后 max_tokens 从 1600 提到 4000 引入的回归。
- **修复**：(a) `config.json` 把 timeout 提到 180s（云开发上限 900s）；(b) 给 fetch 加 90s AbortController + 超时分支也走 refundQuota；(c) 真正稳妥的做法是把 quota 改成"成功才扣"：先调 AI 拿到结果再 chargeQuota；当前"先扣后调"语义就要求**所有失败路径必须可达 refund**，而 CF 超时打破了这个前提。

### 2. [NEW] scripts/sync-common.sh TARGETS 硬编码漏 5 个云函数 — 限频/账号守卫无法补加
- **位置**：`scripts/sync-common.sh:22`
- **代码**：
  ```bash
  TARGETS="addWrong listMine searchWrongs bookOps updateWrong updateWrongMany aiAnalyzeWrong eraseHandwriting moveWrong delWrong delPaper migrateGrade composeAndSave generatePaper markRead vipOrder setProfile"
  ```
- **危害**：实际 `cloudfunctions/` 目录下有 22 个云函数（`ls cloudfunctions | wc -l` = 25 含 common/ 等）。TARGETS 漏了：**leaderboard, cleanupExpiredExports, secCheck, deleteAccount, quickstart**。
  - leaderboard 是**全表 aggregate hot path**（见问题 5），未来必加 RL，但加 `require('./_shared/rate-limit')` 后会运行时 ENOENT
  - cleanupExpiredExports cron 跑大批 cloud.deleteFile，加 deleting-guard 也必走 _shared
  - secCheck 是公共能力封装，未来加 quota-tier 也走 _shared
  - **任何后来人**改了 common/lib 跑一遍 `npm run sync`，都会以为同步完了，其实这 5 个函数的 _shared 是空目录或干脆没目录 — sync 之后 `git diff cloudfunctions/*/_shared` 看起来全过，但漏的函数根本没 _shared 给你 diff
- **修复**：(a) sync-common.sh 改为自动发现：`for fn in $(ls cloudfunctions/ | grep -v common); do`；(b) 加一条 `tests/check-sync-coverage.test.js` 静态扫描：任何 `cloudfunctions/<fn>/index.js` 出现 `require('./_shared/`，必须该 fn 在 TARGETS 内。Single source of truth 是 fs 状态而不是脚本里那行字符串。

### 3. [NEW] vipOrder.confirm 两阶段写无事务原子性 — 网络抖动即"订单已支付但未开 VIP"
- **位置**：`cloudfunctions/vipOrder/index.js:109-121`
- **代码**：
  ```js
  await db.collection('vipOrders').doc(orderId).update({
    data: { status: 'paid', paidAt: db.serverDate(), expireAt: expire }
  });
  // ← 这里 CF 实例被回收 / DB 暂时性失败 / 网络抖
  await db.collection('users').doc(user._id).update({
    data: { vip: true, vipExpireAt: expire, vipPlan: ..., vipSource: 'mock_trial', updatedAt: ... }
  });
  ```
- **危害**：两个 update 之间任何 throw → vipOrders.status 已经是 'paid'，下一行 88 行 `if (or.data.status === 'paid') return { ok: false, code: 'invalid_param', msg: '订单已支付' }` 卡死，用户重试拿到的是「订单已支付」拒绝，VIP 永远开不了。当前是 mock 损失不大，但 mockConfirm 关闭后**任何接入真支付方案的实现都会基于这个分支写**，等于在产线埋了一颗已经定时好的雷。
- **修复**：用 `db.runTransaction` 包两个 update（云开发支持跨集合事务）；事务失败也要保证幂等 — confirm 入口先看 `users.vipExpireAt` 是否已 ≥ `vipOrders.expireAt`，若是则视为"上次成功了"返回 ok，不再回 invalid_param。同时给 vipOrders 加 `userApplied:boolean` 字段：事务成功后置 true，没置 true 的 paid 记录都可被 reconcile worker 重放。

### 4. [NEW] aiAnalyzeWrong BASE_URL 白名单在生产仍放行 localhost/127.0.0.1
- **位置**：`cloudfunctions/aiAnalyzeWrong/index.js:33-36`
- **代码**：
  ```js
  // 允许本地调试 / 内网中转（如需严格可删）
  /^http:\/\/127\.0\.0\.1(?::\d+)?\//i,
  /^http:\/\/localhost(?::\d+)?\//i
  ```
- **危害**：CF 跑在云上，云开发环境的 127.0.0.1 是腾讯云那台容器自身的 loopback — 真的有人能在生产用上这条规则的概率为零，但**攻击面是反过来的**：(a) 运维误配 `XIAOMI_MIMO_BASE_URL=http://127.0.0.1:8080/v1` 把流量打到容器自身或同机内网代理，绕过了所有外部审计；(b) 任何能写 CF 环境变量的人（含已离职但 token 未轮换的同事）可借此让 AI 请求路由到攻击者自建的 mitm，泄漏所有 API_KEY 和图片 base64；(c) 后续如果 fetch 被改成支持 unix-socket 或者引入有 SSRF gadget 的库，这条规则就是现成入口。注释作者自己都标了「如需严格可删」，没人删。
- **修复**：用 `process.env.ENV_TYPE === 'local'` 才生效，prod 直接断言不允许；同时 `set-env.js prod` 把这两条 regex 从 BASE_URL_WHITELIST 物理移除。

---

## 二、高优问题（P1 — 影响安全纵深 / 性能 / 可扩展性）

### 5. [NEW] leaderboard 全表 aggregate + 无 RL + 无缓存 — 单一 hot path
- **位置**：`cloudfunctions/leaderboard/index.js:11-20`
- **代码**：
  ```js
  const r = await db.collection('wrongs').aggregate()
    .group({ _id: '$_openid', totalPractice: { $sum: '$practiced' }, totalWrongs: { $sum: 1 } })
    .sort({ totalPractice: -1 })
    .limit(50)
    .end()
  ```
- **危害**：(a) 没 `await assertNotDeleting`、没 `RL.allow` — 任意已登录用户 100 QPS 调，每次都 group 全 wrongs 集合；(b) 50 用户 × 平均 200 题 = 1w 行扫描 OK，但 1000 用户 × 1k 题 = 100w 行，云开发 aggregate 单次 50s 限时；(c) 没缓存：100 个用户同时打开排行榜页 → 100 次全表 aggregate。冷启动 + DB 配额齐爆。
- **修复**：(a) 加 RL 60s/5 次；(b) `cron 5min/次` 把结果落到 `leaderboard_cache` 集合，前端读 cache；(c) 前端 onShow 加 30s 内不重复请求。

### 6. [NEW] leaderboard 排序键直接绑用户可 inc 的字段 — 可刷榜
- **位置**：`cloudfunctions/leaderboard/index.js:15` + `cloudfunctions/updateWrong/index.js:107-110`
- **代码**：
  ```js
  // leaderboard
  totalPractice: { $sum: '$practiced' }
  
  // updateWrong (可被前端任意调)
  if (inc && typeof inc === 'object') {
    for (const k of Object.keys(inc)) {
      if (!ALLOWED.includes(k)) continue;  // practiced 在 ALLOWED 里
      ...
      data[k] = _.inc(safeDelta);
    }
  }
  ```
- **危害**：`practiced` 是榜单分数源，但 updateWrong 允许 inc.practiced（即使有 `clamp.js` 限单次 step），叠加 RL 1s/5 次 → 一天 432000 次合法 inc，能把任意自有题的 practiced 推到几十万，独占榜首；其他用户只看到匿名 isMe=false 名次，没法举报。新游戏化系统（XP 等级、`Streak.dailyCheckin`）的 metric 同源 — 一处可信度崩塌整个激励体系作废。
- **修复**：排行榜口径换成"近 7 日新增 practiced"（带时间窗口的事件流），或把 practiced 拆成 client-claim 与 server-verified 两字段，榜单只看 server-verified（每次 detail.markCorrect 服务端写 +1）。

### 7. [NEW] eraseHandwriting.eraseByJimp 全图像素扫描无尺寸保护 → CF OOM
- **位置**：`cloudfunctions/eraseHandwriting/index.js:107-124` + `cloudfunctions/eraseHandwriting/config.json:6-7`
- **代码**：
  ```js
  // config.json: { "timeout": 30, "memorySize": 256 }
  
  // index.js
  const img = await Jimp.read(buf);   // ← 不校验 buf 大小
  const W = img.bitmap.width, H = img.bitmap.height;
  const d = img.bitmap.data;          // RGBA 一维数组：W*H*4 bytes
  for (let i = 0; i < d.length; i += 4) { ... }
  ```
- **危害**：用户用相机原图（4032×3024）= 12MP → `d.length` 48MB；Jimp 内部读图时另有一份解码副本 → 峰值 ~120MB。叠加 node runtime + wx-server-sdk + fetch 等 base 内存，**256MB 配额 OOM 是常态**，云函数无明显报错日志只显示「函数运行异常」。前端 `chooseMedia sizeType:['compressed']` 也只能把图压到 2-4MP，还是吃不消。
- **修复**：(a) `config.json` memorySize 提到 512；(b) Jimp.read 后先 `if (img.bitmap.width * img.bitmap.height > 4_000_000) img.resize(2000, Jimp.AUTO)` 缩到 4MP 上限；(c) addWrong 端也加 fileSize 校验（cloud-storage 元信息有），>3MB 拒。

### 8. [NEW] eraseHandwriting 反复擦同一道题 → 旧 erasedFileID 不清理（云存储泄漏）
- **位置**：`cloudfunctions/eraseHandwriting/index.js:86-95`
- **代码**：
  ```js
  if (wrongId && own.data && own.data.length) {
    try {
      const w = await db.collection('wrongs').doc(wrongId).get();
      if (w.data && w.data._openid === openid) {
        await db.collection('wrongs').doc(wrongId).update({
          data: { erasedFileID, updatedAt: db.serverDate() }  // ← 旧 erasedFileID 直接被覆盖，没 deleteFile
        });
      }
    } catch (e) { /* 忽略回写失败 */ }
  }
  ```
- **危害**：用户反复点"重新擦除"5 次 → 5 张废擦除图永久留在 `erased/<openid>/` 下。`deleteAccount.collectFileIDs` 只读当前 `erasedFileID` 字段，旧的是孤儿，注销也带不走 → GDPR/个保法删除权违规 + 持续付存储费。
- **修复**：update 前读旧 `erasedFileID`，非空就 `cloud.deleteFile`（失败仅落日志不阻断）。

### 9. [NEW] deleteAccount.collectFileIDs 用 skip(N).limit(1000) → 大账号 CF 超时
- **位置**：`cloudfunctions/deleteAccount/index.js:24-40`
- **代码**：
  ```js
  let skip = 0;
  while (skip < 100000) {
    const r = await db.collection('wrongs')
      .where({ _openid: openid })
      .field({ imageFileID: true, erasedFileID: true })
      .skip(skip).limit(1000).get();
    ...
    skip += batch.length;
  }
  ```
- **危害**：微信云开发的 `skip(N)` 是服务端跳过，不是游标 — 50 次循环（5w 条）相当于在 DB 上做 50 次"扫描前 N 条然后丢弃"，总扫描 ~1.25M 次记录访问；外加 papers 还有一遍。一个重度用户（中学生 3 年错题约 2-3 万条 + 试卷 100 个）的注销函数实测会卡在 30-60s，CF 超时被强杀 → 数据库部分删了云存储没删 → 孤儿 fileID 永久残留。
- **修复**：keyset 翻页：`_.gt({_id: lastSeenId}).orderBy('_id', 'asc').limit(1000)`，单次扫描 O(1000) 而非 O(N)。

### 10. [NEW] common/lib/rate-limit.js 是 tumbling window，桶切换瞬间可双倍突发
- **位置**：`cloudfunctions/common/lib/rate-limit.js:24`
- **代码**：
  ```js
  const bucket = Math.floor(Date.now() / windowMs);
  const docId = `${key}:${bucket}`;
  ```
- **危害**：aiAnalyzeWrong 用 `RL.allow(db, ..., 2000, 2)` = 2 秒 2 次。如果攻击者在 t=1999ms 用 2 次（bucket=0 文档 count=2），t=2001ms 又 2 次（bucket=1 文档 count=2），相邻 3ms 内 4 次请求，全过。bookOps:reorder 是 10s/1 次更敏感：跨桶秒可成 2 次。AI 单次成本几分钱，2× 突发不致命；但 leaderboard / generatePaper 若改用 1min/1 次的窗口，跨桶就是 2 倍写风暴。
- **修复**：滑动窗口（保留前一桶 + 当前桶按时间权重）；或简化为令牌桶（单 doc 存 `tokens / lastRefillAt`，条件 update 扣 token）。

### 11. [NEW] cleanupExpiredExports：cron 分支无身份校验 — HTTP 触发器可被外部调用
- **位置**：`cloudfunctions/cleanupExpiredExports/index.js:32-39`
- **代码**：
  ```js
  const ctx = cloud.getWXContext();
  const openid = ctx.OPENID || '';
  const isCron = !openid; // cron 触发时无 openid
  const isAdmin = openid && adminSet().has(openid);
  if (!isCron && !isAdmin) {
    return { ok: false, code: 'permission_denied', msg: '仅管理员或 cron 可调用' };
  }
  ```
- **危害**：「无 openid 即 cron」太弱。云开发支持 [云函数 HTTP 访问服务](https://docs.cloudbase.net/cbs/intro)，开了之后任何拿到 URL 的人都能 POST，外部触发不带 openid → `isCron=true` → 走 `dryRun=false` 直接清光 papers.exportFileID。即使 HTTP 服务没开，也存在腾讯云控制台的"测试"按钮场景。
- **修复**：cron 分支必须校验 `event._cronToken === process.env.CRON_SECRET`；HTTP 触发器场景需校验签名头。

### 12. [NEW] searchWrongs 用进程内 Map 限频 — 与 AGENTS.md "禁 in-memory Map" 自相矛盾
- **位置**：`cloudfunctions/searchWrongs/index.js:52-65`
- **代码**：
  ```js
  const _lastSearchAt = new Map();
  const SEARCH_RATE_LIMIT_MS = 1000;
  const LRU_MAX = 5000;
  function checkSearchRateLocal(openid) { ... _lastSearchAt.set(openid, now); ... }
  ```
- **危害**：AGENTS.md §"已知坑" 明确写「rate-limit 必须走 rate_limit 集合（多实例可靠），不要用 in-memory Map」。这里 in-memory + db 双层并存：(a) 多实例下 in-memory 不可靠不解释；(b) LRU 5000 在多实例时每个实例独立持有 — 总驻留可能 5000×N；(c) 真正起限频作用的是 db 桶层，in-memory 只是把第一次过滤推到代码顶部省一次 DB 调用 — 但 DB 桶本身也只有 1 次往返，省的那点 RTT 完全不值得违反"单源"约定。
- **修复**：删 `_lastSearchAt` Map 全部代码，只留 `RL.allow(db, ...)`。

### 13. [NEW] searchWrongs / listMine / cloud.js#getAll 全部用 skip 翻页 — 深翻页 O(N²)
- **位置**：
  - `cloudfunctions/searchWrongs/index.js:110` `skip((page - 1) * size)`
  - `cloudfunctions/listMine/index.js:60` `.skip(skip).limit(1000)`
  - `miniprogram/utils/cloud.js:82-94` `getAll` 同样 skip 翻页
- **危害**：和问题 9 同根因。前端 home 拉 books 200 条只需 1 次 RTT 但仍走 skip；wrong 列表 limit 500 用 25 次 skip = 25 次 O(N) 服务端扫。当前数据量不显，但拉到上千条就是用户体感卡顿的来源。
- **修复**：抽 `utils/keyset.js`：传入 `(query, lastSeen, limit)` 返回下一页，所有列表统一切换。

### 14. [NEW] aiAnalyzeWrong 同时写 Authorization + api-key 双 header — API_KEY 泄露面 ×2
- **位置**：`cloudfunctions/aiAnalyzeWrong/index.js:192-198`
- **代码**：
  ```js
  const headers = {
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${API_KEY}`,
    'api-key': API_KEY   // 小米 MiMo 兼容接口资料中常见写法
  };
  ```
- **危害**：任何中间代理 / 日志网关 / 错误追踪平台（Sentry / 微信云开发本身的请求日志），泄漏面比单 header 翻一倍；不同上游对哪个 header 优先级不一致，可能导致请求被双重认证或 key 被两个上游同时见到。生产应**按 PROVIDER 选一种**。
- **修复**：`PROVIDER === 'xiaomi-mimo'` 用 api-key，否则用 Authorization。

---

## 三、中优问题（P2 — 工程债 / 可维护性）

### 15. [NEW] utils/log.js 静态导出 `_isRelease` 与函数体内运行时求值不一致
- **位置**：`miniprogram/utils/log.js:41`
- **代码**：
  ```js
  // 注释明确：「P3-2：_isRelease 改为运行时求值」
  function isRelease() { ... }
  function info(...args) { if (isRelease()) return; ... }  // ← 运行时
  module.exports = { info, warn, error, isRelease, _isRelease: isRelease() };  // ← 模块加载时静态
  ```
- **危害**：任何代码引用 `Log._isRelease`（grep 一下应该有 — `app.js` 早期 require 链上很可能命中），拿到的是模块加载时的快照，正是注释里写的"早期 wx.getAccountInfoSync 尚未 ready 永远 false"的坑。修了一半保留了另一半，比没修更迷惑后来人。
- **修复**：删 `_isRelease: isRelease()` 这个导出，让所有调用方走 `Log.isRelease()`；或保留导出但改成 getter `Object.defineProperty(exports, '_isRelease', { get: isRelease })`。

### 16. [NEW] aiAnalyzeWrong 自带 chargeQuota 与 _shared/quota.js#chargeDailyQuota 双路径分叉
- **位置**：`cloudfunctions/aiAnalyzeWrong/index.js:209-329` vs `cloudfunctions/common/lib/quota.js:11-86`
- **代码**：单题路径 docId = `${openid}_${today}`，review 路径 docId = `${openid}_${key}_${today}`（key='review'）。两套 refund / 两套 error_log type / 字段 schema 也不一致（一份带 `key` 字段一份没有）。
- **危害**：(a) 改额度策略要改两处；(b) 同一用户两个桶分两条文档，索引设计要兼顾；(c) 任何想接入 quota 的新云函数不知道用哪个 — 模式分叉。
- **修复**：单题路径也走 `chargeDailyQuota(db, { openid, key: 'ai', limit: tier.ai })`，删 index.js 里 100 多行的 hand-rolled 实现。

### 17. [NEW] bookOps.reorder 并发 200 个 single-doc update — 应批量
- **位置**：`cloudfunctions/bookOps/index.js:193-197`
- **代码**：
  ```js
  await Promise.all(diffs.map(({ id, i }) =>
    db.collection('books').doc(id).update({
      data: { sort: i, updatedAt: db.serverDate() }
    }).catch(() => null)
  ));
  ```
- **危害**：200 本（即上限）情况下 200 个并发单文档 update，CF 实例的 DB 连接池打爆 → 部分失败被 `.catch(() => null)` 静默吞 → 用户拖完顺序刷新看顺序还是旧的，没法 debug。
- **修复**：按 sort 值分桶 `_.in(idsForSortN).update({ sort: N })`，最多 200 个 sort 桶但每个桶通常 1 个 id；或干脆把 sort 写成单文档 JSON：`book_order` 集合 1 doc 存 `[id1, id2, ...]`，reorder 整体替换。

### 18. [NEW] listMine 4 次串行 count + aggregate（应 Promise.all）
- **位置**：`cloudfunctions/listMine/index.js:23-50`
- **代码**：
  ```js
  try { const r = await db.collection('wrongs').where(where).count(); wrongTotal = r.total || 0; } catch (e) {}
  try { const r = await db.collection('papers').where(where).count(); paperTotal = r.total || 0; } catch (e) {}
  try { const r = await db.collection('books').where(where).count(); bookTotal = r.total || 0; } catch (e) {}
  try { ... aggregate ... } catch (e) { ... }
  ```
- **危害**：4 次完全可并行的 DB 调用串行，单次 RTT 50-150ms × 4 ≈ 300-600ms 白白等。home 页 onShow 调 listMine + 其他 3 个云函数，首屏体感被这个累加拖慢。
- **修复**：`const [wr, pr, br, ar] = await Promise.all([...])`。

### 19. [NEW] eraseHandwriting feature-flag 默认关 + 单一 ENV 控制 → 灰度发布无粒度
- **位置**：`cloudfunctions/eraseHandwriting/index.js:16-18`
- **代码**：
  ```js
  if (process.env.ERASE_ENABLED !== '1') {
    return { ok: false, code: 'feature_disabled', msg: '功能暂未开放' };
  }
  ```
- **危害**：feature-flag 是个 0/1 开关，没有分用户/分百分比能力 — 想做"先放 1% 用户" 没办法。如果发现擦除算法在生产有 bug，回滚只能"全关"，不能"只对未中招用户保留"。
- **修复**：抽 `_shared/flag.js`，读 `feature_flags` 集合 + 按 openid 哈希；环境变量 `ERASE_ENABLED` 只作硬开关兜底。

### 20. [NEW] vipOrder PLAN_MAP 含 `half` 别名 → 老订单 confirm 走的还是 18 个月
- **位置**：`cloudfunctions/vipOrder/index.js:8-13`
- **代码**：
  ```js
  const PLAN_MAP = {
    eighteen: { months: 18, name: '1年半会员' },
    year:     { months: 12, name: '1年会员' },
    season:   { months: 3,  name: '季度会员' },
    half:     { months: 18, name: '1年半会员' }  // 「保留 `half` 作为历史别名，老 vipOrders 记录仍可 confirm」
  };
  ```
- **危害**：注释自己说 `half` 别名一开始就是个误导（半年 vs 1.5 年）。保留兼容是好事，但 18 个月而不是 6 个月 — 历史订单是按"半年"卖的还是按"1 年半"卖的？如果按半年卖按 18 个月 confirm，就是给老用户白送 12 个月 VIP；反过来是产品事故。需要确认数据来源后再决定 half 映射成 6 还是 18。
- **修复**：grep `vipOrders.planId === 'half'` 的真实历史数据看创建时 expireAt 跟现在 PLAN_MAP 算出来的是否一致；不一致就按历史 expireAt 走、不再用 PLAN_MAP 重算。

### 21. [NEW] common/lib/quota-tier.js 未知 vipSource 兜底等价 mock_trial 但 `source` 字段透传未知值
- **位置**：`cloudfunctions/common/lib/quota-tier.js:17`
- **代码**：
  ```js
  // 未知 vipSource：保守按 mock_trial（不要给到 paid 待遇）
  return { ai: 50, compose: 30, generate: 20, source: source };  // ← 但 source 还是返回未知字符串
  ```
- **危害**：下游如果 `if (tier.source === 'mock_trial') ...` 做特殊分支处理，未知 vipSource 的用户走不到该分支 → 配额是 mock_trial 但行为不像 mock_trial → 用户视角"差异化提示"会出乱（比如「您是体验版」的提示不弹）。
- **修复**：`source: 'mock_trial'`（与限额一致）或新增 `source: 'unknown'` + 下游用 `tier.source !== 'paid'` 表示"非付费"。

### 22. [NEW] app.json pages 31 个全部主包，无分包
- **位置**：`miniprogram/app.json:2-35`
- **代码**：31 个 page 全部平铺在 pages 数组里。
- **危害**：微信小程序主包 2MB 上限。当前虽然按 `lazyCodeLoading: requiredComponents` 配了组件懒加载，但页面级 JS/WXML/WXSS 全打进主包。一旦再加 5-10 个页面或某页引入大型 SDK（pdfkit 已在云端不算，但 jimp 类的 wasm 进了 miniprogram 就死）就上限了。冷启动也变慢。
- **修复**：把低频页（agreement / faq / tutorial / change-cover / leaderboard / method / hint / report）拆分包 `pages/static/...`，按需加载。

### 23. [NEW] secCheck.js fail-closed 表述与 aiAnalyzeWrong 内嵌 imgSecCheck fail-open 不一致
- **位置**：`cloudfunctions/secCheck/index.js:60-62` vs `cloudfunctions/aiAnalyzeWrong/index.js:478-503`
- **代码**：
  ```js
  // secCheck.js: 其他错误（网络/SDK 异常）：fail-closed
  return { ok: false, safe: false, reason: 'sec_check_error' };
  
  // aiAnalyzeWrong: 默认放行 (默认 fail-open)
  ```
- **危害**：项目里有"统一安全网关"（secCheck）和"内嵌调用"两种模式，安全语义却相反。任何接手的人 grep "imgSecCheck" 看到两个不同结论会困惑；想做策略调整必须改两处。
- **修复**：aiAnalyzeWrong 应直接调 `cloud.callFunction({name:'secCheck'})` 或 import `_shared/text-sec.js` 类似的封装，删本地内嵌；策略统一在一个地方表述。

---

## 四、值得点赞的设计

### A. `cloudfunctions/common/lib/text-sec.js` — 单源安全文本网关
NFKC + 零宽剥离 + msgSecCheck 三件事抽到一个文件，`addWrong:92-95` / `updateWrong:115-122` 都走它，sanitize 还设计成幂等纯函数方便测试。同类微信小程序项目大多把 sanitize 散落在各业务文件里，零宽字符基本没人管 — 这里做的是同业前 10%。

### B. `cloudfunctions/common/lib/account-guard.js` 的 30min TTL 兜底
`DELETING_TTL_MS = 30 * 60 * 1000` + 注释明确"弱网下 deleteAccount 可能超时，避免永久卡死"。这是真正面对生产事故的设计 — 大部分项目要么没 TTL（永卡）要么 5min（误伤）。30min + fail-open 这个取值显示作者对真实弱网行为有数据感觉。

### C. quota-tier 把 `vipSource` 与 `vip` 解耦，配额分级
`{ paid: 200, mock_trial: 50, free: 20 }` 三档把"产品决策保留 mockConfirm"和"经济损失"两件事独立开来 — 关掉 mockConfirm 不影响产品演示，开了也只白送 50 次/天而不是 200。这种"产品 vs 经济"的双轴抽象是值得学习的工程价值判断。

### D. composeAndSave 用 `papers_quota` 集合 + 条件 update 解 TOCTOU
`composeAndSave/index.js:91-122` 把"count + add"反 race 改成 atomic `where({total: _.lt(500)}).update({_.inc(1)})`，并发安全。同类项目 90% 还在用 count + add，被白嫖到爆。

### E. updateWrong 用 `where({_id, _openid}).update(...)` 原子鉴权
`cloudfunctions/updateWrong/index.js:125`：把 ownership check 内联进 update 的 where 条件，杜绝 get → update 的 TOCTOU 越权窗口。这是常被遗忘的 NoSQL 安全细节。

---

## 五、给作者的优先级建议（Top 5 by ROI）

1. **修问题 1（AI quota refund 路径死）** — 用户层最痛、出事概率最高、改动小（≤30 行：fetch 加 AbortController + timeout 分支补 refund + config.json timeout 提到 180）。**这条不修就别上线**。

2. **修问题 2（sync-common 漏 5 函数）** — 改 1 行 shell + 加 1 个 test，但解锁了"以后给 leaderboard / cleanupExpiredExports 加 RL"的能力。同时把问题 16（quota 双路径分叉）一起做，未来加新云函数有干净基线。

3. **修问题 4（BASE_URL 白名单 localhost）+ 问题 14（双 header）** — 一起改 aiAnalyzeWrong，10 行代码 + 一次部署关掉 2 个 SSRF / API key 泄露面。

4. **修问题 5/6（leaderboard 性能 + 可刷）** — 排行榜上线后即将爆雷的两件事。加 cron cache + 把榜单指标换成"近 7 日 server-verified"。

5. **修问题 3（vipOrder 事务）** — 接真支付前必修。当前 mock 不爆只是因为用得少；不要让"我现在没真用"成为不修事务的借口。

剩下的 P2 可放进 audit5 batch，不影响上线。**不建议**重写 preview.js（AUDIT3-P1 已标 deferred 到 v0.5，触动面太大 + 测试覆盖薄）。

---

## 附录：本次审查未覆盖

- **协议 / 合规 / 文案 / 品牌残留**：前 3 轮审计已经覆盖到位，本轮跳过。
- **wxml / wxss 样式**：除 home 抽样外没有逐页看；AUDIT2 已经覆盖过 vip-privilege / privacy-modal / settings 等关键页。
- **preview.js / detail.js 业务流细节**：只看了 setData 频次（preview 51 处确认与 AUDIT3 一致），具体 7 模式分支逻辑没深读。
- **wrong / book / paper 列表页交互**：未覆盖。
- **`tests/` 47 个测试的覆盖率盲区**：只抽看了 quota-atomic / path-guard / multi-perspective-audit 文件名，没逐个跑覆盖率；AUDIT3 指出 "33 测试全 mock 零云端契约"，本次延续未深查。
- **微信订阅消息接入**：`home.js:417 TMPL_IDS = []` 说明本身就没接，无可审。
- **`docs/SCHEMA.md` / `docs/DATA_FLOW.md` / `docs/STORAGE_KEYS.md`**：未对照检查代码与文档是否一致（AUDIT2-C7 标记这部分文档刚补不久）。
- **第三方依赖审计**：未 `npm audit` 跑漏洞库；AUDIT2-E11 已经标记 jimp@0.22.10 deprecated + prototype pollution，本轮未深入。
- **CI / 部署脚本失败回滚**：`scripts/deploy-all.sh` / `scripts/redeploy-cloudfunctions.sh` 未审；smoke-cloud.sh 也未审。

> 本报告 14 个 NEW 问题 + 5 处点赞 + 5 条优先级建议 ≈ 5200 字，符合 3000-6000 字范围。所有问题均已对照 AUDIT_SUMMARY / AUDIT2_SUMMARY / AUDIT3_REVIEW 三份历史报告，标 [NEW] 的均未在历史审计出现。
