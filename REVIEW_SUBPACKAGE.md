# 分包 / 构建正确性审查 — REVIEW_SUBPACKAGE.md

- 仓库: projects/huitiji-mp-audit  分支 review/remote-head  HEAD=5b9761b
- 小程序根: `miniprogram/`（app.json 在此，不在仓库根）
- 审查范围: 分包重构（packageHelp / packageTool / packageMore）、utils/routes.js 单一路由源、跨包引用、method 残留、sitemap、主包体积。

## 必驳条件（一行）
**本轮未发现任何必驳项。** app.json 32 个登记页三件套齐全、无孤儿、无重复；所有 navigateTo/redirectTo/switchTab 路径前缀正确且指向已声明页；无跨包非法引用（全部 sub→main 合法）；主包 ~1MB < 2MB；两个守卫测试（app-json-pages-exist / routes-single-source）均通过。

---

## ⚠️ 重要：任务前提与实际不符（澄清，非缺陷）
任务书称"删除了 method 页"。**实际 method 页未删除**：`packageTool/method/method.{js,json,wxml,wxss}` 全部存在，app.json L31 仍登记，routes.js L40 `method()` 仍导出，`pages/profile/profile.js:147` 仍在用（`R.method()`）。
→ method 页是**正常在用页面**，无残留断链问题。审查按"它存在且应存在"处理，结论：**未发现 method 残留断链**。

---

## 检查项逐条结论

### 1. app.json pages/subPackages ↔ 实际文件一一对应
**[卫生 · 通过]**
- 32 个登记页（11 主包 + packageHelp 5 + packageTool 10 + packageMore 6），脚本逐一核验 `.js/.json/.wxml` 三件套，**全部存在，0 MISSING**。
- 孤儿扫描（find 所有 .wxml ↔ 登记表）：**no orphans**，无"文件在但没声明"。
- 无重复登记。tabBar 3 页（home/docs/profile）均在主包 pages（未误入分包）。
- 历史 ENOENT 坑（4b68a75 主包漏删 search/papers/mywrong）：现 search/papers/mywrong 仅存在于 `packageTool/`，主包 pages **无残留指向旧路径的项**。已修复，无复发。
- 结论：**未发现声明/文件不一致**。

### 2. utils/routes.js 单一路由源 + 路径前缀正确性
**[卫生 · 风险（局部硬编码）]**
- routes.js 内 21 条路径字符串脚本核验：**全部解析到已声明页（0 BAD）**，分包页均带正确前缀（`/packageTool/...` `/packageMore/...` `/packageHelp/...`）。
- 全项目 grep navigateTo/redirectTo/switchTab/reLaunch 的 url：**所有路径前缀正确**，无指向不存在页、无缺前缀的分包跳转。
- **[风险]** routes.js 是"单一源"但并非"唯一来源"——大量调用点仍硬编码字符串而非走 `R.xxx()`，例如：
  - `packageTool/papers/papers.js:29` `'/packageTool/subject-list/subject-list?type=paper&subject='+name`（未走 `R.subjectList()`，且 `name` **未 encodeURIComponent** → 与 routes.js 注入防御不一致）
  - `packageTool/mywrong/mywrong.js:35` 同款（subject 未 encode）
  - `subject-list.js:70/72`、`search.js:53`、`home.js:279/311`、`book.js:127/202`、`docs.js:51-55`、`wrong.js:441`、`settings.js`、`success.js`、`vip-privilege.js:32`、`papers/mywrong goShoot` 等均硬编码。
  - `components/side-drawer/index.js:18-22` 用本地 `map` 硬编码 home/shoot/wrong。
  - 风险点：路径正确不阻断，但**未来再分包重构这些点不会被 routes.js 守到**（这正是 routes.js 想消灭的问题），且部分缺 encode（拼接含 `&`/`?` 的科目名会坏 URL）。
  - 建议：把含用户参数拼接的硬编码（papers/mywrong 的 subject、subject-list 的 print/detail id）优先迁到 `R.subjectList()/R.detail()/R.printPaper()`；side-drawer 改用 routes。非阻断，可后续批量。
- 文件: `miniprogram/utils/routes.js` + 上述调用点。

### 3. 跨包引用合法性（分包可引主包；主包不可引分包；分包间不可互引）
**[卫生 · 通过]**
- 脚本解析 pages/package*/components 全部相对 `require`：**全部 `sub→main`（合法）**，0 个 `main→sub`，0 个 `sub→othersub`。
- 分包页 usingComponents 均指向主包绝对路径组件（`/components/empty-state/index` 等，合法），无跨分包组件引用。
- wxml `<import>/<include src=>` 跨包：无。
- 结论：**未发现非法跨包引用**。
- 文件: 全 `packageHelp/* packageTool/* packageMore/*`。

### 4. method 删除后残留引用
**[卫生 · 不适用 / 通过]** — 见上"前提澄清"。method 页未删除、链路完整。grep `method` 命中均为：正常页面自身、routes 导出、profile 菜单项、注释/数据 id（knowledge-data、mastery 注释、tutorial 数据），**无断链残留**。结论：**未发现 method 断链残留**。

### 5. sitemap.json
**[卫生 · 通过]**
- 规则合理：`{allow *}` + 对隐私/付费/账号类页 disallow（vip / vip-privilege / profile-edit / settings / agreement / messages）。
- 所有 disallow 的 page 路径均对应**实际存在的已声明页**，无指向已删页的死规则。
- 结论：**未发现 sitemap 问题**。

### 6. 主包体积
**[卫生 · 通过]**
- 主包（miniprogram 排除三个分包目录）≈ **1008K（~1MB）< 2MB**，余量充足。
- 分包: packageHelp 136K / packageTool 248K / packageMore 144K（均 << 2MB 单包上限）。整包 1.5M。
- 注：du 含 .js 源码非压缩后体积，实际编译包更小，结论方向稳妥。

---

## 附加发现

### A. `packageTool/erase/erase` 是死页（已废弃但仍打包）
**[风险 · 卫生]**
- `utils/feature-flags.js`：`erase: false // 试卷擦除已废弃（保留常量以防其它代码引用报错）`。
- 全项目 grep：`erase` 页**无任何 inbound navigateTo/redirectTo**（仅页内自身引用）。即它是**声明完整、文件齐全、但用户永远到不了**的废弃页，白白占用 packageTool 分包体积（约几十 KB）。
- 不阻断（能编译、无 ENOENT、不在主包），但属重构遗留垃圾。
- 建议：确认无云端动态入口后，从 app.json subPackages 移除 `erase/erase` 并删目录；或若保留作灰度，加注释说明入口来源。
- 文件: `miniprogram/packageTool/erase/`、`miniprogram/app.json` L37、`utils/feature-flags.js`。

### B. `packageTool/scan/scan` 是"未上线"占位页（设计如此，非缺陷）
**[卫生 · 通过]**
- `scan.js` onLoad 即弹"功能开发中"并返回；`home.js:422` 用 `FLAGS.scanCorrect` 门控，flag=false 时不跳转。门控逻辑自洽。结论：合理，无需改。

### C. 守卫测试覆盖评估
**[卫生 · 通过 + 建议]**
- `app-json-pages-exist.test.js`：覆盖三件套存在性 + 重复登记 + tabBar 在主包。**已能守住 4b68a75 那类 ENOENT。** 运行通过（32 pages）。
- `routes-single-source.test.js`：覆盖 routes 出参快照 + encode + 4 个高频复用方实际 require + 热路径无硬编码。运行通过。
- **覆盖盲区（建议补，非阻断）**：
  1. 两测试均**不查孤儿页**（文件在但未声明）——本次靠人工脚本确认无孤儿，建议把孤儿扫描加进 pages-exist 测试。
  2. routes 测试只盯 3 个热路径硬编码，**不覆盖** papers/mywrong/subject-list 的 subject 拼接未 encode 问题（见第 2 项风险）。
  3. 无测试守"分包页路径必须带分包前缀"与"跨包 require 合法性"——可加一个静态扫描测试固化本次结论。

---

## 汇总
| 级别 | 数量 | 项 |
|---|---|---|
| 必驳 | 0 | — |
| 风险 | 2 | (2) 大量硬编码路径绕过 routes 且部分缺 encode；(A) erase 死页打包占体积 |
| 卫生/通过 | 其余 | pages 一致性✓ 孤儿✓ 跨包✓ method✓ sitemap✓ 主包<2MB✓ 测试通过✓ |

整体：**分包重构正确性良好，无阻断问题。** 历史 ENOENT 坑已修复且有守卫测试托底。两条风险均为后续优化项（路由收口 + 删废弃页），不影响本轮合入。
