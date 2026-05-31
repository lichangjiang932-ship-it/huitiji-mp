# 上线前代码审查报告

**审查范围**：`6f89603..aa0ebbe`（5 commits, 38 files, +1331/-155）
**审查日期**：2026-05-31
**审查人**：claude-opus-4-7（headless 审查）

## 结论速览

- **P0（必修，会炸生产）**：1 个
- **P1（强烈建议，影响体验/可维护性）**：5 个
- **P2（可延后，技术债 / 风格）**：6 个
- **测试结论**：`npm test` 83 文件全绿（约 2s），`scripts/check-sync.sh` 通过；信心度高（共享模块一致、限流走 `rate_limit` 集合、`no-console` 守门未爆）。
- **上线建议**：**GO（带保留）** — P0 是已暴露 1.5 月的旧路径，本批没引入但也没顺手修；其余 P1 多为离线/边界，可在 hotfix 处理。

---

## P0 问题

### P0-1 wrong.js onPsConfirm catch 仍把"假 paperId"塞进 print 页 → 同症白屏只是换通道
- **文件**：`miniprogram/pages/wrong/wrong.js:519-537`
- **现象**：本次只把 `r.ok===false / 缺 paperId` 的失败路径补上了 toast+return，但 `C.call('composeAndSave', …)` **抛异常**（网络断、SDK 抛错、callFunction 4xx）走 catch 时，仍执行：
  ```js
  } catch (err) {
    const list = wx.getStorageSync('paperList') || [];
    paperId = 'p' + Date.now();         // 本地伪 paperId
    list.unshift({ _id: paperId, wrongIds: ids, count: ids.length, settings, createdAt: ... });
    wx.setStorageSync('paperList', list);
  }
  wx.navigateTo({ url: '/pages/print/print?...&paperId=' + paperId });
  ```
  print.js (`print.js:42`) 先 `papers.doc(paperId).get()` 找不到，再退回 `paperList.find(...)` 能找到本地壳。但当用户点"导出 PDF" → `print.js:174` 调 `C.call('generatePaper', { paperId })`，云端找不到 `p173…` 这条 → 失败，整张卷无法生成。这就是本次 commit message 自己点名要修的"白屏/无法导出"另一半。
- **风险**：网络瞬断/账号注销/服务降级时，用户看到组卷"成功"进了 print 页，但导出永远失败；与本次修复目标相悖。线上观测会看到 `generatePaper not_found` 错误激增。
- **修复**：catch 直接走和 happy-path 失败相同的兜底（toast + 关 sheet + return），不再生伪 paperId；或者把伪 paperId 走纯本地草稿模式（print.js 检测 `p` 前缀就用本地数据生成 PDF），不要混跨云端。最小 diff：
  ```js
  } catch (err) {
    wx.hideLoading();
    wx.showToast({ title: friendly(err), icon: 'none' });
    this.setData({ psVisible: false });
    return;
  }
  ```

---

## P1 问题

### P1-1 settings.exportWrongs 把 2000 道全文本扔进剪贴板 — Android/IO 长度截断
- **文件**：`miniprogram/pages/settings/settings.js:129-156`
- **现象**：
  ```js
  wrongs = await C.getAll(C.db().collection('wrongs').orderBy('createdAt','desc'), 2000);
  // …
  wx.setClipboardData({ data: ExportWrongs.buildText(wrongs), … });
  ```
  `buildText` 每题 ≈ 150~250 字符，2000 题落到剪贴板 = 300~500KB 单字符串。微信小程序 `setClipboardData` 在多数 Android ROM 会被剪贴板服务静默截断（部分国产 OS 上限 64KB / 256KB），用户复制后粘贴到备忘录只剩前 N 道。文案"已复制 2000 道"会撒谎。
- **风险**：用户拿"备份"恢复时少题，仍然丢数据；与该按钮"防丢双保险"的承诺直接抵触。
- **修复**：
  1. `buildText(wrongs.slice(0, 500))`，超出时 toast 告知"为避免剪贴板截断，仅复制最近 500 道，请用云端账号同步保留完整数据"；或
  2. 改用 `wx.downloadFile` 落临时文件 + `wx.openDocument` 让用户保存，绕开剪贴板。

### P1-2 智能组卷会静默丢弃用户已有的勾选
- **文件**：`miniprogram/pages/wrong/wrong.js:460-485`
- **现象**：`smartCompose()` 仅在 `wx:else`（非 selectMode）时显示按钮 ✓，但用户从其他入口（compose=1 URL 参数 / 详情页返回）进入时可能已经处于 selectMode；脚本不检查 `this.data.selectMode`，直接：
  ```js
  const selected = {};
  picks.forEach(x => { selected[x._id || x.id] = true; });
  this.setData({ selectMode: true, selected, selectedCount: picks.length }, ...)
  ```
  覆盖既有 `selected`。如果将来 UI 调整把按钮露出在选择态下，会清掉用户已勾的题。即便当前 UI 没暴露，写法本身埋雷。
- **风险**：未来回归；用户感知"选了一半被吞"。
- **修复**：进入分支前判断 `if (this.data.selectMode && this.data.selectedCount) { wx.showModal({ title:'已有勾选', content:'智能组卷会清空当前选择，继续？', … }) }`。

### P1-3 delWrong 对每条 wrongId 串行扫 papers — 批量删 100 题最坏 100 次 RPC
- **文件**：`cloudfunctions/delWrong/index.js:62-69`
- **现象**：
  ```js
  for (const id of ownedIds) {
    await db.collection('papers')
      .where({ _openid: openid, wrongIds: id })
      .update({ data: { wrongIds: _.pull(id), count: _.inc(-1), staleVersion: true, … } });
  }
  ```
  N 条 wrongId → N 次 papers.where().update()。云开发免费版云函数 3s 默认超时，删 50~100 道（一个错题本一次清空）很容易跨秒级，主链路成功但清理未跑完即超时返回，剩余悬空引用仍在。
- **风险**：和本批要修的"避免静默少题"目标部分回潮 — 大本子删空后用户残留 paper 仍引用部分已删 id。
- **修复**：把循环并发起来（`Promise.all` 配合 50 并发 chunk），或 papers.where({_openid, wrongIds: _.in(ownedIds)}).update({wrongIds: _.pullAll(ownedIds), staleVersion: true})——一次写完；count 用 `_.inc(-overlap_count)` 需要先 group by paper，可在 fallback 时再扫。

### P1-4 books.update 在 addWrong / delWrong 中均未带 _openid 守门
- **文件**：`cloudfunctions/addWrong/index.js:124-128`、`cloudfunctions/delWrong/index.js:73-82`
- **现象**：
  ```js
  // addWrong
  await db.collection('books').doc(realBookId).update({ data: { count: _.inc(1) } });
  // delWrong
  await db.collection('books').doc(bookId).where({ count: _.gte(n) }).update(...)
  ```
  `realBookId` / `bookId` 在 addWrong 路径有显式 `b.data._openid !== openid` 校验，安全；但 delWrong 的 `bookId` 来自 owned wrong 的 `bookId` 字段——历史脏数据（migrate 期/旧 bug）若某 wrong 的 bookId 指向他人的 book，攻击者能借删自己的题让别人的 book.count 漂移。
- **风险**：仅理论越权（依赖历史脏数据），但写库时多花一行 `.where({_openid: openid, ...})` 几乎零成本，应做防御纵深。
- **修复**：两处 update 都加 `_openid`：
  ```js
  await db.collection('books').where({ _id: bookId, _openid: openid, count: _.gte(n) })
    .update({ data: { count: _.inc(-n) } });
  ```

### P1-5 image-cache.js TTL 注释撒谎 — 实际不清磁盘文件
- **文件**：`miniprogram/utils/image-cache.js:6-9, 60-65`
- **现象**：
  ```js
  // 缓存有效期：超过 7 天未再次访问的本地图视为过期，命中也重新下载，
  // 避免长期使用后 USER_DATA_PATH 里堆积失效临时文件（配合 LRU 200 双重约束）。
  ...
  if (Date.now() - (hit.at || 0) > CACHE_TTL_MS) {
    delete cache[idOrUrl]; touchCache(cache);  // 只删内存 mapping
  }
  ```
  实际只 `delete cache[idOrUrl]`，磁盘上 `r.tempFilePath` 文件没有 `wx.getFileSystemManager().unlink`。且 `wx.downloadFile` 返回的 tempFilePath 本身就在 wx 临时区，重启会被 wx 自己清，所谓"7 天 TTL 避免堆积"的设计前提就不成立。
- **风险**：误导后人；如果未来真有"图片重命名了 URL 没变"的失效场景，缓存把过期 path 留在 storage 里直到 LRU 触发——首次过期触发的"重新下载"是有效的，但读老 path 给 image 渲染时会 404。命中检测靠 storage 不会因磁盘 unlink 而失效，目前不致命。
- **修复**：要么把注释改成实情（"清掉无效 mapping，让下次走重新下载"），要么真把 `wx.getFileSystemManager().unlink({ filePath: hit.path })` 做掉，二选一不要骑墙。

---

## P2 问题

### P2-1 aiAnalyzeWrong 把私有函数挂上 exports._verifyConsent
- **文件**：`cloudfunctions/aiAnalyzeWrong/index.js:460-461`
- **现象**：`// 仅供测试：不影响云函数运行时。\nexports._verifyConsent = verifyConsent;` 把内部 helper 暴露到 cloud function 入参之外。微信 `wx.cloud.callFunction({ name: 'aiAnalyzeWrong', data: {} })` 仍只走 `exports.main`，确实"不影响运行时"——但任何对该云函数 `require` 的人（同包内或未来抽象 lib）就能拿到。
- **风险**：测试钩子泄露；下次有人误以为这是公共 API 在生产路径里调用，会绕过 `chargeOrFail` 等链路。
- **修复**：测试改成 `process.env.NODE_ENV==='test' && (exports._verifyConsent = verifyConsent)`，或者把 verifyConsent 抽到 `_shared/consent-guard.js` 独立测；最干净是去掉 exports，测试用 `rewire` 或 `proxyquire`。

### P2-2 unlock toast 在 recordSubject 5 学科达成时只触发一次但伴随 vibrateShort + duration 2200ms toast — 多徽章并发会叠加
- **文件**：`miniprogram/utils/streak.js:55-65`
- **现象**：录题/答题/组卷链路里如果同一批操作同时触发 master / composer / allRounder 三个徽章（一题练满 5 次同时跨过组卷阈值的边缘场景），会连续 3 次 `wx.showToast`，后者会覆盖前者，用户只看到最后一个。`wx.vibrateShort` 同样叠加。
- **风险**：体验小瑕疵；不阻塞功能。
- **修复**：unlock 收集到队列，下一轮 UI tick 合并展示"解锁 N 个成就"。

### P2-3 home.js retrySync 直接 this.onShow() — 无防抖、无失败状态恢复
- **文件**：`miniprogram/pages/home/home.js:96-100`
- **现象**：
  ```js
  retrySync() {
    wx.showToast({ title: '正在重新同步', icon: 'loading', duration: 800 });
    this.onShow();
  },
  ```
  连点按钮 → 并发 N 次 onShow，每次都拉 listMine + 复习统计 + 订阅查询。失败时 toast 早消失，offline 横幅会闪烁（先消失再回来）。
- **风险**：弱网下连点放大请求；UX 抖动。
- **修复**：加 `if (this._syncing) return; this._syncing = true; try{await onShow()}finally{ this._syncing=false }`。

### P2-4 wrong.js LIST_FIELDS 加了 errorType/difficulty 但 listMine 云函数白名单是否同步未验证
- **文件**：`miniprogram/pages/wrong/wrong.js:33-35`
- **现象**：前端 `LIST_FIELDS.errorType = true` / `difficulty = true`，但服务端 `listMine` 若有字段白名单/投影规则需要同步。当前看似没影响（直接 `.field(LIST_FIELDS).get()` 在端上做），但若未来加 listMine 走云函数走投影，这两字段会被剥。
- **风险**：未来回归；当前应正常工作。
- **修复**：检查并文档化 listMine 的字段投影范围；或在 `docs/SCHEMA.md` 列入 LIST_FIELDS 期望集合。

### P2-5 README 称"31 页 + 8 组件 + 20 云函数"，实际云函数 22 个
- **文件**：`README.md:77`
- **现象**：本次顺手把 32→31 改对了，但 "20 云函数" 在 `ls cloudfunctions/` 数为 22 个目录（21 个云函数 + common），加上脚本 sync TARGETS 列了 21 个：`addWrong listMine searchWrongs bookOps updateWrong updateWrongMany aiAnalyzeWrong eraseHandwriting moveWrong delWrong delPaper migrateGrade composeAndSave generatePaper markRead vipOrder setProfile cleanupExpiredExports deleteAccount quickstart secCheck`。
- **风险**：文档失真，新开发者按 20 个去对。
- **修复**：把 "20 云函数" 改成 "21 云函数"，并和 AGENTS.md 的 "22 个云函数" 对齐（AGENTS.md 把 common 也算了一份）。

### P2-6 detail.js errorNameOf 复用了 export-wrongs.js 的同义函数 — 同样的 id→中文表两处定义
- **文件**：`miniprogram/pages/detail/detail.js:18-22`、`miniprogram/utils/export-wrongs.js:9-14`
- **现象**：两处都按 `ERROR_TYPES.find(t => t.id === v).name` 做映射。下次错因表加项要改两处。
- **风险**：未来漂移；不致命。
- **修复**：抽到 `miniprogram/utils/knowledge-data.js` 一并暴露：`module.exports = { ERROR_TYPES, errorNameOf }`。

---

## 与 AGENTS.md 铁律的偏离

| 铁律 | 状态 | 备注 |
|---|---|---|
| `cloudfunctions/<fn>/_shared/` 禁手改 | **OK** | `bash scripts/check-sync.sh` 通过；composeAndSave/_shared/text-sec.js 与 common/lib 一致 |
| 新云函数进 sync TARGETS | **OK** | 本批未新增云函数；TARGETS 含 21 个，composeAndSave/addWrong/delWrong/aiAnalyzeWrong 都在 |
| 服务端 `throw { code, msg }` 契约 | **OK** | 新加路径如 `compose-title-seccheck` 走 `return { ok:false, code:'content_blocked', msg }`，前端 onPsConfirm 走 `friendly(r.code)` |
| 新 code 进 `utils/err-msg.js` | **OK** | `content_blocked`/`ai_consent_required` 早已在 CODE_MAP |
| 新增 `console.*` | **OK** | 前端 diff 内无新 console；cloudfunctions 内 console.warn 为 pre-existing，未被 `no-console` 守门（仅扫 miniprogram） |
| 限流走 `rate_limit` 集合 | **OK** | addWrong/composeAndSave 都用 `RL.allow(db, key, …)`；delWrong 用 `bookRemovedCount = new Map()` 仅为函数局部累计，非限流 |
| AI 输出过 secCheck + minor/aiConsent 双闸门 | **OK** | aiAnalyzeWrong.verifyConsent 改 `aiConsent !== true` fail-closed；composeAndSave title 走 `TS.check` 在扣额前；前端 settings.aiConsent 默认 false |
| PDF 默认 fileID 鉴权下载 | 未触动 | 本批未动 generatePaper / print 下载链路 |
| home/shoot safe-area | 未触动 | wxss 只动了 .offline-banner / .level-card 删除，未碰 safe-area |
| CSS animation `wx.nextTick` | N/A | 本批无动画切换 |

---

## 测试覆盖盲区

新增 7 个测试覆盖了正向路径，以下分支无覆盖（建议补）：

1. **delWrong 大批量删除（ownedIds.length > 50）**：现有测试只删 1~2 题，串行循环退化的 P1-3 性能问题不会暴露。补 50 题批量 + papers 引用 30 张 paper 的场景。
2. **composeAndSave title sanitize 处理边界**：`TS.sanitize` 对 NFKC + 零宽剥离后的 title 是否仍触发 secCheck，没断言。能伪造"看起来正常但 NFKC 后变敏感词"的输入。
3. **wrong.js onPsConfirm catch 路径**：本批改的是 happy-fail 路径，catch（throw error）走假 paperId 仍未覆盖，恰好对应 P0-1。
4. **exportWrongs 大数据量**：`buildText(Array(2000).fill({...}))` 实际长度断言，验证 P1-1。
5. **books.count 跨用户写入防御**：测一个 owned wrong 的 bookId 故意指向他人 book 时，update 应 0 affected。
6. **image-cache TTL 命中 + miss**：现有测试只断言常量存在和判断表达式存在，**没有真实触发过 expire 删除路径并验证再次 localOf 会重新下载**。
7. **首页 offline 横幅状态机**：retrySync 在并发点击下 setData 的次序未测；离线→在线切换 banner 隐藏未做 UI 集成测。
8. **streak.recordSubject 5 学科解锁**：现有 streak 测试仅覆盖单次 unlock，未模拟 5 学科累计后 allRounder 触发。

---

## 上线 checklist 建议

- [ ] **P0-1 必修**：wrong.js onPsConfirm 的 catch 兜底改成 toast+return，不要再造伪 paperId
- [ ] P1-1：exportWrongs 加 500 道封顶或转 wx.saveFile 通道
- [ ] P1-2：smartCompose 在 selectMode 已有选择时弹确认
- [ ] P1-3：delWrong 把 papers 清理改并发 chunk 或一次 in() update
- [ ] P1-4：books.update 加 `_openid` where 守门（addWrong + delWrong 两处）
- [ ] P1-5：image-cache 注释与实现二选一对齐
- [ ] P2-1：把 `_verifyConsent` 包到 NODE_ENV 守门
- [ ] P2-5：README 云函数数从 20 改 21（与 sync TARGETS 一致）
- [ ] 部署前：`npm test`（已通过）+ `bash scripts/check-sync.sh`（已通过）+ `bash scripts/smoke-cloud.sh staging`（未跑，本审计未触发）
- [ ] 真机回归：组卷 → 智能组卷 → 智能选 20 题→ 离线/弱网点"导出 PDF" 复现 P0-1
- [ ] 真机回归：profile → 我的成就 → 浮层滑动 + 关闭 + 重开
- [ ] 真机回归：未成年人账号（ageGroup=minor, aiConsent 未填）调 aiAnalyzeWrong，确认返回 `ai_consent_required` 而非放行
