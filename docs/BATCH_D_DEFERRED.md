# Batch D Deferred · _shared/ sync per-target 化

> 决定日期 2026-05-24 · review 后判断 ROI 不足以现在做

## 现状

`scripts/sync-common.sh` 全量同步：把 `common/lib/*.js` (10 文件) 复制到 15 个云函数的 `_shared/` 下 → 共 150 副本。`scripts/check-sync.sh` 校验 diff，`check-cf-deps.sh` 校验 require 完整。

某些文件实际使用率低：
- `quota-tier.js`：1/15 引用
- `constants.js`：4/15 引用

## 想做成的样子

每个云函数加 `.shared-deps` 声明依赖（如 `clamp\nowner\nquota`），sync 脚本读取按需复制。check 脚本同步识别 per-target 模式。

## 为什么推迟

- **真实收益小**：省 4-5 KB/函数，每包仍 <1.2 MB（远低于 50 MB 上限）。diff 噪音是 sync 脚本化的，不是手改痛苦
- **真实风险中**：改 sync + check 两个脚本 + 15 个 .shared-deps 配置，漂移没及时发现会导致线上 `cannot find module`
- **耗时长**：60-90 分钟，是 A+B+C 三批之和
- **更好时机**：跟 wx-server-sdk 2.x → 3.x 升级一起做。SDK 升级本身就要改 22 个云函数，那时一起重做 sync 链路 ROI 最大

## 真要做时的实施方案

1. 每个 `cloudfunctions/<fn>/` 加 `.shared-deps`（一行一个 shared 文件名，无扩展）
2. 改 `sync-common.sh`：从 TARGETS 改成扫描所有有 `.shared-deps` 的函数，按文件内容复制
3. 改 `check-sync.sh`：只检查 `.shared-deps` 列出的文件
4. 改 `check-cf-deps.sh`：增加"`.shared-deps` 完整性"校验——如果代码 `require('./_shared/x')` 但 `.shared-deps` 没声明，fail
5. 给 16 个云函数生成 `.shared-deps` 的脚本：`grep -oE "require.*'\./_shared/[^']+'" cloudfunctions/<fn>/*.js | sed -E 's|.*/_shared/||;s|\.\$||' | sort -u`
6. 部分回归：找 5 个核心云函数走完整 sync + 本地 npm test + smoke
7. 文档：DEPLOY_CHECKLIST + DEPS_UPGRADE 同步更新

## 触发条件

任一即重启本批：
- wx-server-sdk 升级到 3.x（必带，趁 22 函数大改一并清）
- 云函数包接近 50 MB 上限（短期不会）
- `_shared/` 文件数翻倍（>20 文件）让全量同步真的开始痛
