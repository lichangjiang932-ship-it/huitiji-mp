# Lens 2 · 攻击者视角（第二轮加固后审查）

审查范围：67 项加固之后的 HEAD = `ff81087`。重点是**验证加固有没有真正堵死攻击面**，以及**加固本身引入的新攻击面**。

每条至少含 payload / 调用序列 + 文件行号 + 是否绕过本轮加固结论。

---

## [critical] 1. deleting 锁形同虚设：delWrong / moveWrong / bookOps / eraseHandwriting / vipOrder 都没接 deleting 检查

- 攻击场景：受害者在客户端点了「注销」，`deleteAccount` 拿到 `deleting=true` 锁后开始一轮极慢的级联删除（M5 注释里说"删数据库前必须先拿"云存储 fileID，几千条 wrongs 时会跑几十秒到几分钟）。在这个窗口里，攻击者（或受害者反悔自己点的卡死按钮）只要不停发 `delWrong`/`moveWrong`/`bookOps op:del`/`eraseHandwriting`，**全部可写**，因为这些函数源头都没拒 `deleting` 用户：
  ```js
  // payload 序列
  wx.cloud.callFunction({ name: 'deleteAccount' });            // 开锁，开始删
  // 同时（另一会话/另一台手机）
  wx.cloud.callFunction({ name: 'delWrong', data: { ids: [...] } });   // 仍能删
  wx.cloud.callFunction({ name: 'bookOps', data: { op: 'add', name: 'x' } }); // 仍能写
  wx.cloud.callFunction({ name: 'eraseHandwriting', data: { fileID } });     // 仍能擦
  ```
- 影响：
  1. **数据竞态**：deleteAccount 已 `collectFileIDs` 抓到一份 fileIDs 快照，之后用户新加的 wrongs / 新生成的 erased 图都**不会被清理**，造成云存储残留（合规违约）。
  2. **吊死锁**：deleting 锁置 true 后无 TTL（`deletingAt` 只是字段，没人读它），用户中途网络掉、客户端 kill，账号永久卡在 deleting 状态，再点注销返回 `already_deleting`，再发起任何写都被 addWrong/updateWrong/composeAndSave/updateWrongMany 拒（这几个有 deleting 检查），账号**变成只读僵尸**，没有解锁路径。
- 位置：
  - `cloudfunctions/deleteAccount/index.js:60-80`（加锁）
  - `cloudfunctions/delWrong/index.js:13-66`（无 deleting 检查）
  - `cloudfunctions/moveWrong/index.js:21-80`（无 deleting 检查）
  - `cloudfunctions/bookOps/index.js:23-200`（无 deleting 检查）
  - `cloudfunctions/eraseHandwriting/index.js:15-90`（无 deleting 检查）
- 是否绕过本轮加固：**是**。M5 注释说"删数据库前必须先拿 [fileID]"+"幂等锁"，但加固只覆盖了写入路径里的一半云函数，删除/移动/书操作/擦除全开。
- 缓解：
  1. 把 `deleting` 检查抽到 `_shared/account-guard.js`，同步到所有写云函数（含 delWrong/moveWrong/bookOps/eraseHandwriting/vipOrder.confirm）。
  2. 给 `deleting` 加 TTL（如 `deletingAt < now-10min` 视为锁过期可重试）+ 在 deleteAccount 末尾真正 remove user doc 后才解锁。
  3. deleteAccount 完成主链路后再做一次 `collectFileIDs`，把窗口期新增文件兜底清掉。

---

## [critical] 2. composeAndSave 500 上限可绕：用户级 papers 上限 + 当日 50 次同时绕

- 攻击场景：
  ```js
  // step 1：把 papers 拉到 499
  // step 2：发起两个并发请求（同 openid 不同实例）
  Promise.all([
    wx.cloud.callFunction({ name: 'composeAndSave', data: { wrongIds: [...] } }),
    wx.cloud.callFunction({ name: 'composeAndSave', data: { wrongIds: [...] } }),
    wx.cloud.callFunction({ name: 'composeAndSave', data: { wrongIds: [...] } }),
  ]);
  ```
- 影响：H1 加固里 papers 上限是先 `count()` 再 `add()`，**TOCTOU**：
  - `cloudfunctions/composeAndSave/index.js:55-58`
    ```js
    const papersCount = await db.collection('papers').where({ _openid: openid }).count();
    if ((papersCount.total || 0) >= 500) { return { ok: false, msg: 'papers_over_limit' }; }
    ```
  - 三个并发请求都拿到 count=499，全部通过检查，最终落库 502 条。"50 次/天"那段反而是真原子（用了 `where({ count: _.lt(50) }).update`），但它**只能挡频次，挡不住 papers 总量**。
- 位置：`cloudfunctions/composeAndSave/index.js:54-58`
- 是否绕过本轮加固：**是**。H1 papers ≤ 500 直接被 TOCTOU 绕。
- 缓解：把 papers 总量也走 `ai_quota`/单独的 `papers_quota` 文档做条件 update（`where({ total: _.lt(500) }).update({ data: { total: _.inc(1) } })`），或加 try/catch 在 add 后立刻 count，超额则 remove 自己（最终一致）。

---

## [critical] 3. eraseHandwriting 没有 feature-flag 后端开关，前端 flag 形同虚设

- 攻击场景：`miniprogram/utils/feature-flags.js` 把 `erase: false` 当成"未上线"，home.wxml 用 `flags.erase` 控制 UI 灰态。但攻击者只要：
  ```js
  wx.cloud.callFunction({ name: 'eraseHandwriting', data: { fileID: '<自己一张图>' } });
  ```
  云函数完全不知道这个功能"未上线"，会真跑（默认 jimp，或者运维已配置的 baidu/openai），白嫖三方接口费用。
- 影响：
  1. 灰度状态下被薅羊毛（baidu/openai 都按调用计费）。
  2. 若上线流程是"先点 cloud 部署 + 配 KEY、再切 flag.erase=true"，KEY 配置完那一刻就已被外部调用，无法做"先小流量灰度"。
- 位置：
  - `miniprogram/utils/feature-flags.js:5`
  - `cloudfunctions/eraseHandwriting/index.js:11-19`
- 是否绕过本轮加固：**是**。feature-flags 加固是前端 only。
- 缓解：云函数读 `process.env.ERASE_ENABLED` 或 db.collection('config').doc('global') 做后端兜底；feature flag 改成下发 + 前后端双校验。

---

## [high] 4. searchWrongs 内存 LRU 限频在 SCF 多实例下完全失效，等同没限

- 攻击场景：
  ```js
  // 攻击者快速并发 100 次（每次新建 promise）
  for (let i = 0; i < 100; i++) wx.cloud.callFunction({ name: 'searchWrongs', data: { q: 'a' } });
  ```
- 影响：H2 加固靠 `_lastSearchAt = new Map()`，但腾讯云开发 SCF 是**多实例并行扩缩容**——QPS 上去之后会拉新容器实例，每个新实例的 `_lastSearchAt` 都是空的；并发 100 个请求往往会落到 3-10 个实例，**等效限频 = 单实例 1s/次 × 实例数 = 多实例 N/s**。冷启动后 Map 也是空的，每次冷启第一发都不挡。同样 `LRU_MAX=5000`：5000 个不同 openid 后开始驱逐最早的，被驱逐者立刻可以再发——攻击者通过 mock openid 池（如果能拿到多个 openid）可以彻底绕过。
- 位置：`cloudfunctions/searchWrongs/index.js:47-64`
- 是否绕过本轮加固：**是**。H2 限频实际只在单实例热启动下生效，DoS 成本极低。
- 缓解：用 `ai_quota` 同款条件 update（`search:${openid}:${minuteBucket}` 文档 + `count: _.lt(60)`），落 DB 才能跨实例共享。

---

## [high] 5. composeAndSave 「先删后增」绕 papers 上限

- 攻击场景：
  ```js
  // 用户 papers 已经 500（上限）
  await wx.cloud.callFunction({ name: 'delPaper'/'清理一些 papers' }); // 删 50 个 → 450
  // 然后正常 compose
  await wx.cloud.callFunction({ name: 'composeAndSave', data: {...} });  // 通过 count=450
  // 但每天还能再做 49 次 compose，每次产生 1 个 paper，最终能在一天内冲到 499+50 = 549？
  ```
  实际：500 是硬上限，先删 60 → 现在 440，再 compose 60 次 → 500。但**多个用户都能这么做**且没限制总租户级别 papers，而且重新检查 `count()` 仍然是 TOCTOU（同 issue #2）。更细的攻击：
  ```js
  // 不需要先删，直接利用 #2 那个 TOCTOU
  await Promise.all(Array(20).fill(0).map(() => wx.cloud.callFunction({ name: 'composeAndSave', ... })));
  // count() 全部读到当前值 N，全部通过，最终落 N+20
  ```
- 影响：所谓"papers ≤ 500"实际上限是 `500 + 并发度`。
- 位置：`cloudfunctions/composeAndSave/index.js:54-58`
- 是否绕过本轮加固：**是**（与 #2 同一根因，单独列因为攻击成本更低，不需要先攒 499）。
- 缓解：见 #2。

---

## [high] 6. AI 输出 msgSecCheck fail-closed 导致合法用户被 DoS

- 攻击场景：微信开放平台的 `security.msgSecCheck` 偶发故障是常态，且企业接入需要单独勾选权限。aiAnalyzeWrong 加固后逻辑：
  ```js
  if (cloud.openapi && ... msgSecCheck === 'function') {
    await msgSecCheck(...);
  } else {
    return { ok: false, msg: 'content_blocked', reason: 'sec_not_enabled' };
  }
  // catch:
  if (其他错误) return { ok: false, msg: 'content_blocked', reason: 'sec_check_error' };
  ```
  攻击者只要让微信 secCheck 服务波动（实际不需要攻击，平台自己经常 500/超时），或者用一个**没在公众平台开通安全审核能力的小程序帐号部署**，**所有 AI 讲题请求全军覆没**——已经扣过配额（chargeQuota 在 secCheck 之前）。
- 影响：
  1. **配额白扣**：chargeQuota 已经 `_.inc(1)` 了，secCheck 失败返回 false 时配额没回滚，用户一次失败就少一次额度。
  2. **整条 AI 链路被锁**：开发/灰度环境（没开通 secCheck）所有用户的 AI 都无法用。
  3. VIP 用户 200 次额度，连续 200 次 secCheck 失败 → 该用户今日 AI 永久挂掉，前端展示"今日额度已用完"，**真实是 secCheck 挂掉**。
- 位置：`cloudfunctions/aiAnalyzeWrong/index.js:380-424` + 配额扣减 `:245-260` 在 secCheck 前。
- 是否绕过本轮加固：**不算绕，但 fail-closed 本身造成 DoS 风险**——加固方向反了。AI 输出 secCheck 是后置过滤，应该 fail-open（落 error_log + 仍返结果），而不是 fail-closed。imgSecCheck 同理。
- 缓解：
  1. 配额改为「成功才扣」：在 aiAnalyzeWrong 末尾 chargeQuota，secCheck 失败前 release。或者 secCheck/sdk 异常时 rollback `_.inc(-1)`。
  2. AI 输出 secCheck SDK 异常（不是 87014/risky）走 fail-open + error_log，让运维感知；只对**确认违规**(87014)拒绝。

---

## [high] 7. searchWrongs 砸字段后仍可用 RegExp DoS（ReDoS / 大表全扫）

- 攻击场景：
  ```js
  wx.cloud.callFunction({ name: 'searchWrongs', data: { q: 'a' } });
  // q='a' → 全表正则匹配 ocrText/title/aiHint
  // 如果用户错题表 5000 条，每条 ocrText 平均 3KB，全部要扫
  ```
  虽然 `escapeReg(s)` 拦了正则元字符注入（不能造 catastrophic backtracking 的 `(a+)+$`），但 `q=a` 这种单字符配合大数据集会让 DB 引擎做全表线性扫描；按 SCF 5s 超时算，攻击者每 1s 发一次（绕过 #4 的伪限频）足以让数据库忙到雪崩。
- 影响：DoS 自己 + 邻租户（云开发是共享 region 池）。
- 位置：`cloudfunctions/searchWrongs/index.js:73-110`
- 是否绕过本轮加固：**部分**。H2 限频形同虚设（#4），keyword 最小长度没限。
- 缓解：`kw.length < 2` 拒；引入 token 化（中文 unicode 范围长度 ≥ 2）；超大 ocrText 走 search service（云搜索）而不是 RegExp。

---

## [medium] 8. updateWrongMany ALLOWED 删了归属字段，但 `aiHint` / `knowledge` 仍可被用来污染搜索

- 攻击场景：
  ```js
  // 攻击者已知受害者一批 wrong._id（同租户、横向获取困难，但同一账号多端登录场景下可拿到）
  wx.cloud.callFunction({ name: 'updateWrongMany', data: {
    ids: [...500 ids],
    patch: {
      aiHint: '<违法关键词>',   // 用于搜索污染、做钓鱼搜索结果
      ocrText: '<钓鱼内容>',
    }
  }});
  ```
  - C2 加固删了 `bookId/subject/grade/term`，归属类是堵住了。
  - 但 `aiHint`/`ocrText`/`knowledge` 都被允许批量写入 12000/200 字符。攻击者**对自己账号下的 500 条**一次性写入违规内容，再触发 searchWrongs 就能让 highlight 输出大量违规 snippet，且 secCheck 不会过滤（addWrong/updateWrong/updateWrongMany 都没接 msgSecCheck 写入路径）。
- 影响：内容审核盲区。aiAnalyzeWrong 的输入有 sanitizeHint，输出有 msgSecCheck，但**用户直接写入的文本字段（updateWrong/updateWrongMany/addWrong title）完全没安全检查**。
- 位置：`cloudfunctions/updateWrongMany/index.js:11-15, 30-35` / `cloudfunctions/updateWrong/index.js:11-15`
- 是否绕过本轮加固：**新攻击面**。secCheck 只覆盖 AI 路径，用户主动写入路径裸奔。
- 缓解：updateWrong/updateWrongMany/addWrong 把 `title/aiHint/ocrText/answer` 拼接走 msgSecCheck，违规拒写。

---

## [medium] 9. path-guard 段匹配仍可被 openid 子串完全相等的别 openid 绕（理论性，但要确认）

- 攻击场景：
  ```js
  // 假设受害者 openid = 'oABCDEF'
  // 攻击者 openid = 'oABC'（理论上微信 openid 是固定 28 字符 base64，长度不会变，但跨小程序 unionid 不同）
  // 攻击者上传一张图到 wrongs/oABC/foo.jpg
  // 当前 isOwnedPath 用 === 严格段匹配，攻击者本人调 addWrong 是允许的（自己 openid 是 oABC，pass）
  // 但攻击者构造 fileID = cloud://e/wrongs/oABCDEF/受害者图.jpg
  // 调 aiAnalyzeWrong → isOwnedPath(fileID, 'oABC') → split → ['wrongs','oABCDEF','受害者图.jpg'] → 没一段 === 'oABC' → 拒。✓
  ```
  段匹配确实修了原 includes 漏洞。**但**：
  ```js
  // 真实越权依赖 aiAnalyzeWrong 还有一层 wrongs.where({_openid, imageFileID}).get()，
  // 这层 _openid 是 wx-server-sdk 注入的（getWXContext()），不可伪造。✓
  // 所以单层段匹配 + 上层 wrong 表查询 + isOwnedPath 共同生效，越权 read 被堵死。
  ```
  **真问题**：path-guard 对 `openid` 形参信任，没做 trim/类型校验。
  ```js
  // 若调用方上层传 openid = '' 或 openid = '/'（理论不会发生，但如果 _shared 被新云函数复用）
  isOwnedPath('cloud://e/users//x.jpg', '') → return false（短路了，安全）
  isOwnedPath('cloud://e/users//x.jpg', '/') → 切分后某段 === '/' ? 不会，'/' 被作为分隔符
  ```
  实际短路 `if (!openid)` 保住了空串。但**大小写**：
  ```js
  // openid 全小写，攻击者把 fileID 路径段写成 OABCDEF（大写）→ === 比较失败，拒。✓
  ```
  这条**没绕**。但要警告：未来若有人加 `isCanonicalPath` 走 `users/<openid>/`，旧文件路径 `wrongs/<openid>/` 在 isCanonicalPath 下会被拒，而 isOwnedPath 通过——**两个函数会出现分歧**，调用方必须明确选哪个，文档未说清。
- 位置：`cloudfunctions/common/lib/path-guard.js:11-22, 24-30`
- 是否绕过本轮加固：**否**（已修），但**文档不全 + 未来扩展风险**。
- 缓解：path-guard 加单元测试覆盖空串、纯分隔符、大小写、中文 openid（不会发生但防御性）；统一 README 注明 isOwnedPath 是宽松兼容、isCanonicalPath 是严格新建专用。

---

## [medium] 10. BASE_URL 白名单正则可绕：`xiaomi.com.evil.com` / 端口

- 攻击场景：
  ```js
  // 运维误配 XIAOMI_MIMO_BASE_URL = 'https://api.xiaomi.com.evil.com/v1'
  // 正则: /^https:\/\/[a-z0-9-]+\.xiaomi\.com(?:\/|$)/i
  // 测试：'https://api.xiaomi.com.evil.com/v1/' → 匹配 [a-z0-9-]+\.xiaomi\.com 段为 'api.xiaomi'？
  // 实际：[a-z0-9-]+ 贪婪匹配 'api'，然后要求 '.xiaomi.com' 后跟 '/' 或 $。
  // 'api.xiaomi.com.evil.com/v1/' 中 .xiaomi.com 后面是 '.'，不是 / 或 $，所以**不匹配**。✓
  ```
  好，主域名后缀有锚定。但：
  ```js
  // 'https://evil.com/api.xiaomi.com/v1/' → ^https:\/\/[a-z0-9-]+ 匹配 'evil'，
  // 接着要求 '.xiaomi.com' → 'evil.com/...' 不以 .xiaomi.com 开头，不匹配。✓
  ```
  也没绕。**但**：
  ```js
  // 'https://x.xiaomi.com:8080/v1' → 正则匹配 [a-z0-9-]+.xiaomi.com (无端口段)
  // 后面要求 (?:\/|$)，':' 不是 / 也不是 $，所以**不匹配**——端口被意外拒掉。
  ```
  端口路径被误拒，运维如果走 SLB 转发到非 443 端口（小米 MiMo 内网中转常见）会因白名单白拒。再看：
  ```js
  // 'https://xiaomi.com/v1'（裸根域名，没子域）
  // 正则 [a-z0-9-]+\.xiaomi\.com 要求至少一段子域。裸根**被拒**。
  // 若小米 MiMo 后续把入口域改成 xiaomi.com，会全部失败。
  ```
- 影响：白名单太严，未来切换网关时一改 ENV 就线上炸；攻击面没绕，但运维风险高。
- 位置：`cloudfunctions/aiAnalyzeWrong/index.js:17-31`
- 是否绕过本轮加固：**否**，但白名单边界过紧 → 运维事故概率高。
- 缓解：正则改为 `/^https:\/\/([a-z0-9-]+\.)*xiaomi\.com(:\d+)?\//i` 显式允许端口和裸根；同时同步发布脚本检查 BASE_URL。

---

## [medium] 11. bookOps reorder 10s 限频用 `users.lastReorderAt`，但 users doc 不存在时**完全不限**

- 攻击场景：
  ```js
  // 新用户（没建过 users doc，直接调）
  for (let i = 0; i < 1000; i++) {
    wx.cloud.callFunction({ name: 'bookOps', data: { op: 'reorder', order: [...] } });
  }
  // 限频代码：try { const userQ = await db.users.where({_openid}).get(); const userDoc = userQ.data[0];
  //           if (userDoc && userDoc.lastReorderAt && now - last < 10000) return rate-limited;
  //           if (userDoc) update lastReorderAt; }
  //           catch(_) { /* users doc 不存在不阻断 */ }
  ```
  `userDoc` 是 undefined 时**直接跳过**所有限频逻辑，"users 文档不存在不阻断"。**没有 doc 的新用户可以无限刷 reorder**，每发一次产生 N 个 books.doc().update() 写。本子上限 200 → 一次 reorder 最多 200 写 × 1000 次/秒 = 20w writes/s，足以打挂集合。
- 影响：DoS 自己 + 数据库账单炸。
- 位置：`cloudfunctions/bookOps/index.js:155-167`
- 是否绕过本轮加固：**是**。C3 限频对新用户失效。
- 缓解：users doc 不存在时 ensureUser（add），或者把限频移到独立 `rate_limit` 集合 doc（id 用 `reorder:${openid}`），不依赖 users 文档存在。

---

## [medium] 12. updateWrongMany 没有 deleting 检查 + 没有 inc/数值字段验证（破坏 mastery 统计）

- 攻击场景：
  ```js
  // C2 删了 mastery 字段，但 updateWrong 仍允许 mastery 写入（ALLOWED 含 'practiced','mastery','lastCorrect','lastPracticeAt'）
  // updateWrong 处的 cleanField 用 Number(v)||0，但接受 NaN/-Infinity/2^53：
  wx.cloud.callFunction({ name: 'updateWrong', data: {
    id: '<自己一条>',
    patch: { mastery: 1e308, practiced: -1e308 },
    inc: { practiced: Number.MAX_SAFE_INTEGER }
  }});
  // → mastery 落库 1e308，listMine 算正确率 / aggregate 时分母分子全爆掉
  ```
- 影响：自家统计算炸，aggregate group sum 出 Infinity；前端展示崩溃。无横向影响但单租户体验毁掉。同时 `updateWrong` 也没 deleting check（实际是有的，line 49-53），但 `delWrong` 没有（同 issue #1）。
- 位置：`cloudfunctions/updateWrong/index.js:42-44`（`Number(v) || 0` 不防 Infinity / NaN）
- 是否绕过本轮加固：**新攻击面**。数值字段范围校验在 67 项加固中遗漏。
- 缓解：mastery 0-100 钳；practiced 0-100000 钳；inc 限 ±10 单步。

---

## [medium] 13. generatePaper tempURL 600s 看似缩窗口，但 paper.exportFileID 永久驻留 + 没限频

- 攻击场景：
  ```js
  // 攻击者持续刷 generatePaper（同 paperId）
  for (let i = 0; i < 1000; i++) wx.cloud.callFunction({ name: 'generatePaper', data: { paperId } });
  ```
  每次都重新 renderHTML + uploadFile，旧的 exportFileID `cloud.deleteFile` 是 async + catch 忽略错误。云存储无限增长 + 每次 100KB+ HTML 文件，1000 次 = 100MB / 用户 / 一分钟。无任何限频。
- 影响：云存储费用炸；上一次的 deleteFile 失败时积累孤儿文件。
- 位置：`cloudfunctions/generatePaper/index.js:148-156`
- 是否绕过本轮加固：**新加固没堵这块**（H1 只缩了 tempURL TTL，没限频次/没清旧文件错误兜底）。
- 缓解：用 `ai_quota` 同款模式给 generatePaper 加 `generate:${openid}:${day}` 限 50 次/天；deleteFile 失败要落 error_log。

---

## [medium] 14. mockConfirm 标记前端可见，但 confirm 路径本身仍允许任意 paid

- 攻击场景：
  ```js
  // vipOrder.confirm 是 mock，会真把 users.vip=true 写入。
  // mockConfirm: true 只在返回里，attacker 不在乎前端展示，他要的是 db 里 vip=true 持久化生效：
  wx.cloud.callFunction({ name: 'vipOrder', data: { op: 'create', planId: 'half' } });
  // → 返回 orderId
  wx.cloud.callFunction({ name: 'vipOrder', data: { op: 'confirm', orderId } });
  // → users.vip = true, vipExpireAt = +18 months
  // → 之后所有 chargeQuota 把他当 VIP（200 次/天 AI 调用）
  ```
  product 决策说"上架时此 confirm 路径会一直白送 VIP（体验版）"——但 chargeQuota 已经把 VIP 当成 200 次/天的高额 quota。攻击者一次白嫖 = 真金白银 AI 费用 × 200 × 540 天（half plan）= **十万次 AI 调用免费**。
- 影响：经济损失。即便注释说是"产品决策"，但加固没区分**白送 VIP**与**白送 AI 调用配额**。VIP flag 应该和 AI quota 解耦。
- 位置：`cloudfunctions/vipOrder/index.js:62-101`、`cloudfunctions/aiAnalyzeWrong/index.js:140-148`
- 是否绕过本轮加固：**新攻击面**（mockConfirm 加固只动了字段标记，没动经济模型）。
- 缓解：体验期内 VIP 限 7/30 天 trial；chargeQuota 对 `vipPlan == ''` 或来自 mock 的 vip 给中等额度（如 50 次/天）。

---

## [medium] 15. addWrong / updateWrong 接受 mastery/practiced inc 但 inc 字段未走 ALLOWED 二次过滤

- 攻击场景：检查 updateWrong:78-82：
  ```js
  if (inc && typeof inc === 'object') {
    for (const k of Object.keys(inc)) {
      if (ALLOWED.includes(k)) data[k] = _.inc(Number(inc[k]) || 0);
    }
  }
  ```
  inc 走了 ALLOWED 过滤 ✓。但 ALLOWED 含 'lastPracticeAt'，攻击者：
  ```js
  wx.cloud.callFunction({ name: 'updateWrong', data: {
    id: '<自己一条>',
    inc: { lastPracticeAt: 9999999999999 }  // 推到 5138 年
  }});
  // → 之后 listMine aggregate match { lastPracticeAt: _.exists(true) } 仍然 hit
  // → 复习计划/记忆曲线全乱
  ```
- 影响：单租户体验毁。
- 位置：`cloudfunctions/updateWrong/index.js:78-82`
- 是否绕过本轮加固：**新攻击面**。
- 缓解：lastPracticeAt 不走 inc，只走 patch 且钳到 [0, Date.now()+86400000]。

---

## 汇总

- critical: 3（deleting 锁漏洞、papers TOCTOU、erase 前端 flag 形同虚设）
- high: 4（searchWrongs 多实例限频失效、compose 上限 TOCTOU 复述、AI fail-closed DoS、ReDoS/全扫）
- medium: 8（updateWrongMany 内容污染、path-guard 文档缺失、BASE_URL 端口、bookOps 新用户限频失效、数值字段无边界、generatePaper 限频缺、mockConfirm 经济模型、inc 字段未限）

**总共 15 条新发现 / 加固绕过**。

最优先必修（本轮加固说修但实际没修干净）：#1（deleting 跨函数）、#2/#5（papers TOCTOU）、#3（erase 后端 flag）、#4（searchWrongs 限频）、#11（bookOps reorder 新用户）。
