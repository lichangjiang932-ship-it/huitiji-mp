# FIX_REVIEW — fix/multilens-review (9 commits vs main)

必驳条件 / 可合并接受条件: 必驳 = 任一修复改错/改漏导致原问题未解或引入新漏洞、_shared 21 份不一致、新 require 路径报错、测试或 check-sync 失败。接受 = 9 项修复各自真解原问题、check-sync 一致、98 测试全绿、path-guard 收窄无现网前缀回归、image-peek 抽取逐字一致且 edge case 安全。

验证基线: `npm run check-sync` -> 21 份一致; `npm test` -> All 98 node-style test files passed。

## 必驳 (阻断)

无。

## 风险 (合并前知悉，非阻断)

R1. eraseHandwriting 配额扣减后失败不回退 — index.js:71 `chargeDailyQuota` 成功扣额度后，后续 `eraseByJimp/Baidu/OpenAI` 抛错(:82-84)、`outBuf` 空(:85)、上传失败(:93) 都直接 return，不退额度。即解码/外部 API 失败仍消耗用户当日 30 次中的一次。对比 aiAnalyzeWrong 的 chargeOrFail 在 ai_timeout 等路径有退额逻辑（CODE_MAP.ai_timeout 文案明示"已退回今天的额度"）。erase 无对应退额。影响有限（默认 30/天，且 provider 默认 jimp 本地不易失败），但与 AI 桶语义不一致。属设计取舍，注释也明说"正常解码这条路径每次都计数"，可接受但应知悉。

R2. image-peek peek 失败放行依赖下游兜底 — eraseHandwriting:64 `peekImageDimensions` 返回 null（损坏头/未知格式/buf<24字节）即放行进入全图解码。守门只挡"能解析出尺寸且超 4000"的图；一个声明小尺寸头但实际巨大的构造文件，或 peek 不识别的格式，仍会进 jimp 全图解码。这是注释明示的设计（"peek 不出尺寸的放行交给后续解码"），jimp 自身对损坏图会抛错走 :82 catch，不会 OOM 静默。可接受。

R3. erase.js 下载失败文案 `friendly(e) || '下载失败'` — erase.js:159 `wx.downloadFile` 的 catch，e 是 wx 框架错误对象，friendly(e) 命中 RULES 正则或兜底 internal('出了点小问题')，永远真值，`|| '下载失败'` 实际不可达（friendly 对任何非空输入都返回 CODE_MAP 文案）。死分支，无害但冗余。

## 卫生 (清理项，非阻断)

H1. paper-styles.js 删除正确 — 全仓 0 引用(grep 确认)，未纳入 sync TARGETS；generatePaper 走 pdfkit(package.json 已有 pdfkit ^0.18.0 / 子包 ^0.15.0)。lockfile version 1.0.0->2.0.0 与 package.json 2.0.0 对齐。无残留。

H2. normalizeSubject 删除正确 — updateWrong/updateWrongMany 的 `ALLOWED` 数组均不含 subject（grep const ALLOWED 确认），subject 归属类字段走 moveWrong，故 normalizeSubject 是死函数；连带删除 `SUBJECTS` 导入正确。测试断言已同步：原断言要求这两个函数含 normalizeSubject，新断言改为校验 ALLOWED 不含 subject(tests/quota-vip-ai-privacy.test.js:25-32)，逻辑自洽且通过。

H3. inline peek 与 _shared/image-peek 逐字一致 — aiAnalyzeWrong/index.js:558-606 内联 peek 与 _shared/image-peek.js:15-61 函数体逐字相同，仅注释不同；阈值 MAX_DECODE_PIXEL 两处均 4000。抽取无逻辑漂移。建议（非阻断）后续让 aiAnalyzeWrong 也 require 共享版去掉内联副本，但本次未做不影响正确性。

## 逐项正确性结论

A generatePaper: 正确。见 H1。
B deleteAccount coverImage: 正确。collectFileIDs 新增段(:56-73)只收 `cloud://` 且含 `/images/user/<openid>/` 的私有自传封面。预设封面是 `cloud://.../images/<name>.png`（cover-presets.js IMG_COVERS，路径无 `/user/<openid>/`段）被排除，不会误删共享预设；色值/本地预设非 cloud:// 亦排除。前缀拼接 `/images/user/` 的前导 `/` 与 `cloud://<env>` 后的 `/` 对齐，匹配成立。不漏不误删。
C eraseHandwriting 巨图+配额: 正确。顺序 feature-flag -> 鉴权 -> 注销闸门 -> rate-limit -> 归属 -> 下载 -> peek 巨图守门(:63) -> 配额(:71) -> 解码。守门在配额前，下载失败/巨图拒绝不白扣额度（见注释，符合 R1 之外的正向语义）。key='erase' 与 AI 桶 docId 隔离正确。阈值 4000 与 aiAnalyze 对齐。
D aiAnalyzeWrong 后门守卫: 正确。:46 `ALLOW_ANY_AI_DOMAIN==='1' && NODE_ENV!=='production'`，与同文件 :483 `_verifyConsent` 的 NODE_ENV 守卫同款。生产即便误配也只走 BASE_URL_WHITELIST。逻辑正确，防数据出境。
E erase.js code 分支文案: 正确。feature_disabled 才弹"功能开发中"模态，其余 code 走 friendly() toast；err-msg.js CODE_MAP 覆盖 image_too_large/quota_exhausted/quota_busy/rate_limited/upload_failed/download_failed 等 erase 可能返回的全部 code。无吞错。
F updateWrong normalizeSubject: 正确。见 H2。
G markRead assertNotDeleting: 正确。:13-15 注销闸门置于鉴权后、rate-limit 前，catch 取 e.code(account-guard 抛 already_deleting)。与全站写操作口径一致。fail-open 设计(account-guard DB 异常按未注销)符合既有约定。
H path-guard 去 tmp: 正确。前端全部 uploadImage 前缀为 wrong/avatar/report/erase + cover 走 images/user(grep 确认)，无任何 `tmp/` 云存储写入路径；isOwnedPathStrict 仅被 eraseHandwriting 对 erase 临时图调用，'tmp' 从无现网命中。删除无回归。'report'/'reports' 仍在白名单，report.js 上传不受影响。
I 测试断言更新: 正确。见 H2，98 测试全绿。

## 结论

CAN_MERGE

R1（配额失败不退）与 R2（peek 放行）是已在注释中声明的设计取舍，非缺陷；R3/H3 为可选清理。无阻断项。
