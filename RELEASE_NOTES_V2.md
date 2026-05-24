# RELEASE NOTES · v2.0.0-rc1

> 第二轮审计收口（42 项）+ 第一轮 67 项总成果合并。
> 范围：commits ba1eef1..HEAD（60 commits 从第一轮基线起，30 commits 从 ff81087 起属于本轮）。
> 测试：43/43 node-style suites + 4 integration（aiAnalyzeWrong / bookOps / composeAndSave / preview-picker）。
> 发版前必看：`docs/SMOKE_TEST.md` 手工链路清单 + `docs/DEPLOY_CHECKLIST.md`。

---

## 一、合规 / 内容安全（A 组）

| 项 | 影响 | commit |
|----|------|--------|
| A2 vipOrder.confirm 默认拒 mock，需 `ALLOW_MOCK_CONFIRM=1` 显式打开 | 防生产被 mock 路径绕付费 | 354e570 |
| A3 全站品牌/文案清扫（小布/BUCHAO/续费/7天试用/专属客服/1V1 全 0 命中） | 防审核驳回 | 6435678 + a72bb64（侧栏 iconText 漏网） |
| A4 minor + aiConsent 前后端双层闸门（detail.js + aiAnalyzeWrong + setProfile） | 儿童 AI 合规 | da11307 |
| A5 PDF 水印 wm-cell 平铺 + tempURL 默认空，走 fileID 鉴权下载 | 防外链泄题/泄个人信息 | 83c65f4 + d48cf03（一轮 600s 兜底）|
| A6 协议联系方式单一来源 contact.js + 主体阻断 + POLICY 重弹 | 协议合规 | d74d8ff |
| A7 erase 首次强制免责 modal + 顶部常驻 banner + ERASE_ENABLED 服务端兜底 | 笔迹擦除合规 | d96bc12 + 3e0eca6 |
| A8 儿童路径 mascot/share 过滤 + 书脉去拟真 | 防过度拟人化诱导 | eec527b |
| A9 AI 输出 secCheck 区分异常类型 + 配额回滚 | 文本审核 fail-closed | 9a4b1f0 |

## 二、安全 / 攻击面（B 组）

| 项 | 影响 | commit |
|----|------|--------|
| B1 account-guard 抽 _shared + 10 个写云函数（addWrong/delWrong/moveWrong/bookOps/composeAndSave/eraseHandwriting/updateWrong/updateWrongMany/vipOrder/deleteAccount）统一接入 + TTL 兜底 | 注销过程中防写污染 | 3dca33c |
| B2 path-guard 严格段匹配（fileID 鉴权重做） | 堵 C7/H1 越权下载 | 31cfeb2 |
| B3 限频统一走 rate_limit 集合（多实例可靠，不再 in-memory） | DoS 防护 | 2e237b0 |
| B4 markRead 限频 + BASE_URL 白名单收紧 + path-guard 边界测试 | API 攻击面 | a6723f8 |
| B5 数值字段边界钳（mastery / practiced / lastPracticeAt） | 类型注入 | 6e4ec4d |
| B6 searchWrongs kw.length<2 拒（防全表正则扫描 DoS） | 防 ReDoS-like | 16167ef |
| B7 用户写入路径 msgSecCheck + NFKC sanitize 统一网关 | 内容安全统一入口 | 59f9f41 |
| B8 settings ICP 读 contact.js + 移除 longpress showPerf | 信息泄露 | f6b097f |
| B9 composeAndSave papers 上限改原子（解 TOCTOU） | 配额绕过 | 4a645d3 |
| B10 缺 env.local.js 启动阻断 + set-env status 子命令 | 防新人误写脏生产 | 1cee858 |
| B11 updateWrong 字段越权封堵（删 bookId/subject/grade） | 越权 | 783702a |

## 三、工程债 / 重构（C 组）

| 项 | 影响 | commit |
|----|------|--------|
| C1 sync 守卫接入 npm test（check-sync） | 防 13 份 _shared 漂移 | 48c9bf8 |
| C2 err-msg code-only 契约 + 云函数 code 注入 + SCHEMA ErrorCodes 表 | 前后端错误码统一 | e9e4d4a |
| C3 console.* → utils/log.js + lazy isRelease + no-console enforcement（剩 5 处全在 log.js） | 生产 log 干净 | 9bdc92f |
| C4 preview.js 683 → 499 行（拆 4 helpers，业务不变） | 可维护性 | 2234fb6 |
| C5 ARCHITECTURE / DATA_FLOW / DEPLOY_CHECKLIST 三文档 | 新人上手 | febc39b |
| C6 core cloud function integration tests + smoke-cloud.sh | 部署前可验 | 68308c1 |
| C7 _shared/ git untrack + .gitignore + check-cf-deps + sync 修复 vipOrder | 同步源唯一 | b049138 |

## 四、体验 / 文案（D 组）

| 项 | 影响 | commit |
|----|------|--------|
| D1 FAQ 错别字修正 + FEAT_SOON 文案抽 brand 常量 | 文案统一 | e494d63 |
| D3/D4/D6 home / shoot UI 微调 | 信息密度 / 触达 | 48b9158 |
| D7 hint dismissed 云端化 + settings 重新打开入口 | 多端一致 | 2fb27bb |
| 侧栏 iconText 品牌残留 '布' → '汇' | 视觉一致性 | a72bb64 |

---

## 五、Deferred / 已知待跟进（不进 v2.0.0-rc1）

> 这些项审计提到但本轮主动 defer，理由记录在 AUDIT2_SUMMARY.md。

- **P1 markRead 5/s/openid 限频细化** — 当前走通用 rate_limit 集合，已足够，专项限频留 v2.1。
- **PDF tempURL 前端切换** — 后端已默认不返 tempURL，但部分老前端仍兼容字段；前端切 downloadFile 留 v2.1。
- **D2 share 按钮重设计** — 文案 + 落点调整非阻塞，留 v2.1。
- **D5 docs 命名规范化** — `DEPS_UPGRADE.md` / `STORAGE_KEYS.md` 命名风格不一，留文档周。
- **D8 'Good good study' 等 hardcoded copy** — 已经全部走 brand.js，剩极少调试桩，留下一轮 cleanup。
- **wx-server-sdk 升级** — 大版本变更，需独立 PR + smoke，见 7298567 docs。

---

## 六、Verification（grep / test 真实输出）

跑于 release 前最后一次（commit `a72bb64`）：

```
sync drift                : PASS (0)
品牌残留(BUCHAO|小布|huitiji.example|待补充|待运营) : 0
续费/7天试用/专属客服/1V1 用户文案 : 0
ALLOW_MOCK_CONFIRM guard  : 2 处（守卫 + 注释）
aiConsent gates           : detail.js + aiAnalyzeWrong + setProfile 全有
account-guard 覆盖写云函数 : 10 / 期望 ≥ 8
PDF wm-cell 平铺          : 2 处（生成 + 内嵌一层）
tempURL 默认不返          : ALLOW_TEMP_URL gate 2 处
_shared git tracking      : 0
console residue           : 5 (全在 utils/log.js)
ErrorCodes 表             : 存在 (cloudfunctions/SCHEMA.md)
docs 三件套               : ARCHITECTURE / DATA_FLOW / DEPLOY_CHECKLIST 全在
tests                     : All 43 node-style test files passed
integration tests         : aiAnalyzeWrong / bookOps / composeAndSave / preview 4/4 passed
```

---

## 七、上架前 Checklist（务必）

1. `bash scripts/sync-common.sh` 干净，commit 已落
2. `npm test` 全绿
3. `docs/SMOKE_TEST.md` 8 链路 staging 跑通（人工 walkthrough）
4. 生产 envId `cloudfunctions/vipOrder` **未设** ALLOW_MOCK_CONFIRM
5. 生产 envId `cloudfunctions/generatePaper` **未设** ALLOW_TEMP_URL
6. 生产 envId `cloudfunctions/eraseHandwriting` 按需设 ERASE_ENABLED
7. 云存储规则：papers / images 仅 owner 可读
8. 协议 / contact 显示真实信息，无占位

---

## 八、本轮收口结论

- **可上架候选**：v2.0.0-rc1
- 第一轮 67 项 + 第二轮 42 项 = 109 项审计全部修复或主动 defer
- 第三轮抽查 5 个 blocker（A2/A3/A4/A5/B1）全部真修
- 遗留：6 条 deferred（见五），均非阻塞，下个迭代消化
- 建议先在 staging 跑完 SMOKE_TEST 8 链路 → 通过后上灰度 1 ~ 3 天 → 全量
