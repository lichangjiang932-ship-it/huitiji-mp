# 云函数公共模块

本目录存放各云函数共享的工具代码。

## 重要约束

**微信云开发不支持跨云函数 require**（每个云函数是独立部署单元，部署时只打包自己目录下的文件）。所以这里的"共享"不是 runtime 共享，而是**源码共享 + 部署前复制**：

```
cloudfunctions/common/lib/   ← 单一来源
        ↓ scripts/sync-common.sh
cloudfunctions/<fn>/_shared/  ← 部署时打包
```

## 使用方式

1. 改 `common/lib/xxx.js`
2. 跑 `bash scripts/sync-common.sh`（把 `common/lib/*.js` 复制到所有云函数的 `_shared/`）
3. 云函数代码用相对路径 require：
   ```js
   const { normalizeGrade, normalizeGradeMeta } = require('./_shared/grade');
   const { isOwnedPath } = require('./_shared/path-guard');
   ```
4. 提交 / 部署

## 当前模块

| 文件 | 内容 |
|---|---|
| `grade.js` | normalizeGrade / GRADE_ALIAS / NO_TERM_GRADES / gradeStem / termFromGrade / normalizeGradeMeta |
| `constants.js` | SUBJECTS / GRADES / TERMS |
| `path-guard.js` | isOwnedPath / isCanonicalPath（fileID 归属严格校验） |
| `owner.js` | getOwnedDoc / assertOwner（doc ownership 通用封装） |
| `quota.js` | chargeDailyQuota（每日额度原子化扣减） |

## 历史背景

阶段 4 前每个云函数内嵌一份 `normalizeGrade`，几次迭代后出现版本漂移：
- `addWrong` / `bookOps` 有 `NO_TERM_GRADES` 判断（大学/考研无学期）
- `listMine` / `searchWrongs` / `migrateGrade` 没有

下沉到 `common/lib/grade.js` 统一以保证检索与写入的归一化口径一致。

> 历史的 `common/index.js`（旧 npm-file 引用方案）已废弃，仅保留以兼容旧 require 链；新代码一律走 `_shared/`。
