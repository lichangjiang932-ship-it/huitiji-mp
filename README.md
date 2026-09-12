# 错题匠 · 微信小程序

> 一个错题收集与复习辅助工具。让孩子告别重复抄写，把时间花在思考上。

**仓库**：https://github.com/lichangjiang932-ship-it/huitiji-mp
**版本**：v2.0.0（发版说明见根目录 `RELEASE_NOTES.md`）

---

## 快速开始

### 首次运行
```bash
# 1. 安装依赖
npm install

# 2. 配置环境（三选一）
node scripts/set-env.js local   # 本地开发不连云
node scripts/set-env.js staging # 预发环境
node scripts/set-env.js prod    # 生产环境（谨慎）

# 3. 同步共享代码（重要！）
npm run sync

# 4. 打开微信开发者工具，导入本项目
```

### 项目结构
```
huitiji-mp/
├── miniprogram/          # 小程序前端代码
│   ├── pages/           # 页面文件
│   ├── components/      # 组件
│   └── utils/           # 工具函数
├── cloudfunctions/       # 云函数
│   ├── common/lib/      # 共享代码（需同步到各云函数 _shared/）
│   └── [function-name]/ # 各业务云函数
├── tests/               # 测试文件
├── scripts/             # 构建脚本
└── docs/                # 文档
```

### 核心功能
- **错题管理**：拍照 → 框选 → 分类 → 入库
- **错题本**：按科目/年级/来源组织
- **组卷打印**：勾选错题生成试卷（`composeAndSave` → `generatePaper` 出 PDF）
- **AI讲题**：`aiAnalyzeWrong` 两段式（读图 → 解题），模型 `deepseek-flash`，需配 `DEEPSEEK_*` 环境变量
- **试卷擦除**：去手写（`eraseHandwriting`，需 `ERASE_ENABLED=1` 才开启）
- **单次试卷分析**：整份试卷批量批改（按次付费，`vipOrder` 购买次数）
- **复习分析**：学习数据可视化

### 测试方法
- **全量**：`npm test` —— check-sync → check-cf-deps → eslint → 约定检查（`tests/conventions/`）→ 125 个 node 测试
- **只跑单元测试**：`node tests/run-node-tests.js`（**仅顶层 `tests/`，不递归**，会跳过 `tests/conventions/` 下的约定检查）
- **E2E**：参考 `tests/E2E_CHECKLIST.md`（人工清单，无自动化）
- **安全**：路径归属、内容安全 fail-closed、配额原子性、注销幂等均有专项测试

### 部署指南
详细部署步骤请参考 `DEPLOY.md`，包含：
1. 云开发环境配置
2. 数据库集合创建与索引建立
3. 云函数部署清单
4. 上线前功能验证清单
5. 常见故障排查

---

## 环境说明

```bash
node scripts/set-env.js local   # 本地开发不连云
node scripts/set-env.js prod    # 连生产环境（谨慎）
node scripts/set-env.js status  # 查看当前环境
```

> 未生成 `miniprogram/env.local.js` 时小程序会自动兜底为 local 环境，避免新人误连生产账号污染数据。运行 `set-env.js` 可切换到正式环境。


## 功能架构（主包 13 页 + 分包 22 页 + 9 组件 + 25 云函数）

### 一级 Tab（4 个）
- **错题本** `home` — 三色功能卡 / 错题本横滚 / 组卷记录 / 扫码批改 FAB
- **拍照解题** `search-solve` — 拍照 → AI 解题（`search-camera` 全屏拍摄/框选）
- **文档** `docs` — 我的错题 / 我的试卷 / 复习分析
- **我的** `profile` — 头像 ID / VIP 卡 / 7 项功能菜单

### 拍照主流程
`shoot`（高清/普通/演示 + 整页/跨页）→ `preview`（框选/裁剪/旋转/标注）→ 标签 → 科目年级 → `success` → 错题本

### 错题管理
- `wrong` — 4 popover 真过滤（年级 / 来源 / 时间窗 / 练习次数）；`?compose=1` 进入勾选组卷模式 → `print` 打印预览
- `book` — 封皮 hero + 学科 tabs + **管理态**（多选 / 批量删除 / 移动到其他本）
- `detail` — 答案区折叠 / 练习计数 / 图片本地缓存
- `subject-list` — 按学科 + 年级筛错题/试卷

### 工具
- `erase` 试卷擦除（智能 + 手动笔触）
- `mini` 错题匠小布 AI 对话
- `scan` 扫码批改（wx.scanCode）
- `analysis` 复习分析（canvas 手绘 3 张柱状图，从 wrongs 集合真聚合）

### 我的
- `vip` 3 套餐 + 微信/支付宝 + 协议复选 + 离开确认 → `vip-privilege` 会员特权
- `profile-edit` 头像传云存储 + ID 绑真 openid
- `settings` 通知/隐私/权限/协议/注销/退出
- `method` 专属复习方法（按学科分布 / 掌握度 / 遗忘曲线规则生成个性化建议，闭环跳错题列表 / 组卷）
- `agreement` 5 种协议（privacy/terms/child/info/third）
- `faq` / `tutorial` / `report`

### 全局
- `splash` 1.5s 闪屏 → `onboarding` 3 屏引导 → `home`
- `messages` 消息中心（系统/互动 + 红点 + 全部已读）
- `search` 搜索（历史 + 热门 + 云 RegExp）
- `newbook` 新建错题本（学段 + 学科 + 封面）

### 组件
- `side-drawer` 侧抽屉（4 子应用入口）
- `share-sheet` 分享底栏
- `service-sheet` 客服弹窗（微信号 + 电话）
- `subject-picker` 三列底部弹窗（科目 + 年级 + 学期）
- `privacy-modal` 首启隐私同意
- `skeleton` 骨架屏（4 type + shimmer 动画）

---

## 工程

| 模块 | 文件 |
|---|---|
| 云开发封装 | `utils/cloud.js` (ready/db/call/uploadImage) |
| 全局错误兜底 | `utils/error.js` (友好文案 + 错误日志 50 条) |
| 权限统一封装 | `utils/auth.js` (auto-redirect openSetting) |
| 图片本地缓存 | `utils/image-cache.js` (LRU 200 项) |

### 云端 (B 档)
- **集合**：16 个，完整清单以 `scripts/db-schema.js` 为准
- **云函数**：25 个（`aiDeepSeekSolve` 已停用勿部署），完整清单以 `scripts/deploy-all.sh` 为准（依赖 `wx-server-sdk ~2.6.3`）
- **降级策略**：所有云调用 try/catch → 回退 `wx.setStorageSync`

---

## 上线 Checklist

### 微信公众平台
- [ ] 注册小程序账号，拿到 AppID
- [ ] 在 `project.config.json` 填 AppID
- [ ] 类目：**「工具 > 效率」 或 「教育 > 教育工具」**（切勿选 「教育 > 中小学教育」，需办学 / 出版资质）
- [ ] 设置 → 服务器域名（云开发免配）
- [ ] 隐私协议在小程序后台填一份（同 `pages/agreement/agreement.js` 内容）

### 云开发
- [ ] 开发者工具 → 云开发 → 开通环境（基础版 ¥19/月起）
- [ ] 拿到 envId，运行 `node scripts/set-env.js prod` 生成本地环境配置
- [ ] 部署 `cloudfunctions/` 下除 `common` 外的 25 个函数（`npm run deploy` 会校验清单一致性）
- [ ] 运行 `npm run init-db` 创建 16 个集合、33 条索引和分级 ACL
- [ ] `wrongs/books/papers/messages/reports` 为「仅创建者可读写」；其余集合为「仅管理员/云函数」
- [ ] 云存储权限按 `DEPLOY.md` 核对（预设封面需所有用户可读）

### 代码自检
- [x] tabBar 配置完整（4 tab + icon）
- [x] sitemap.json 排除会员、资料、设置、消息等不应被索引的页面
- [x] 首启隐私弹窗 + `requirePrivacyAuthorize`
- [x] 全局 onError / onUnhandledRejection
- [x] 权限请求拒绝后引导 openSetting
- [x] 所有 toast 入口都接到真页面
- [x] navigationStyle: custom（避免双层导航）
- [ ] 真机调试通过基础库 2.13.0+
- [ ] 体验版二维码内部测试

### 审核必驳点（务必检查）
- [ ] 教育类必须实名认证
- [ ] 「我的」必须有 退出/注销 入口 ✓
- [ ] 用户数据收集前必须用户同意 ✓
- [ ] 协议中必须列明：收集哪些 / 谁能看 / 怎么删 ✓
- [ ] 不能诱导分享（无强制转发即可）✓
- [ ] 个人号不能接微信支付（已 mock，待企业号资质）

---

## 还没做的 (待后续)

### C 档（真后端）
- 题干检索增强（当前不走 OCR，优先利用 AI 讲题结果补标题/知识点）
- 试卷擦除真实算法（OpenCV inpaint）
- 组卷 PDF 渲染（puppeteer 云函数）
- AI 小布对话（多轮对话，DeepSeek 文本模型；当前 AI 讲题/搜题链路已全量走 DeepSeek Vision，见 `DEEPSEEK_VISION_SETUP.md`）
- 微信支付（要企业号资质）
- 扫码批改后端

### UI 增项
- 拍照预览页：标注颜色/笔触粗细切换、橡皮擦
- 错题导出图片
- 数据导入导出
- 多账号切换

---

## 开发命令

```bash
# 本地启动
微信开发者工具 → 导入项目 → 选 huitiji-mp 目录

# 环境切换（首次 clone 后必跑）
node scripts/set-env.js prod      # 生产
node scripts/set-env.js staging   # 预发
node scripts/set-env.js local     # 本地不连云
# 生成 miniprogram/env.local.js（已 git-ignored）

# 推 GitHub (需要先 source 环境变量)
source ../.secrets/github.env
git push "https://${GITHUB_USER}:${GITHUB_TOKEN}@github.com/lichangjiang932-ship-it/huitiji-mp.git" main
```

## 环境配置

- 环境 ID 集中在 `scripts/set-env.js` 的 `ENVS` 表里，新增环境改这一个文件。
- `miniprogram/env.local.js` 是生成产物，**不要 commit**。
- `app.js` 优先读 `env.local.js`；缺失时退回默认 prod（并 console.warn 提醒）。
- 依赖升级考黎见 `docs/DEPS_UPGRADE.md`。
- Storage key 总账见 `docs/STORAGE_KEYS.md`。

---

## Changelog

- **v0.4 (audit-67)** 多视角审计修复。分阶段提交：
  - 阶段 1 信息架构 ×4：preview 假徽章、erase/scan/preview 灯态、bookOps reorder 限流
  - 阶段 2 防彼竹 ×7：bookOps dedupe/diff/limit、composeAndSave 总量、generatePaper tempURL、searchWrongs 限频 + 砍字段、deleteAccount 幂等锁
  - 阶段 3 体验隐死角 ×6：preview 标注 loading、err-msg enum、home 骨架、跨页拍摄进度、切模式确认
  - 阶段 4 重构 ×7：云函数 common/lib 下沉、前端 SUBJECTS/GRADES 走 constants.js、report-queue 单一入口、环境脚本化 set-env.js、grade-state 重命名、STORAGE_KEYS 文档化、部署文档三合一
- **v0.3** UI 全壳 + 云开发接入 + 全 17 步计划完成（P0 必做 4 + P1 应做 5 + P2 加分 8 + P3 优化 3）
- **v0.2** 27 页面 + 5 组件铺完 + 拍照预览页基础
- **v0.1** 初始 UI 复刻（11 页）
