# 部署指南（妙摄错题本小程序）

> 适用：第一次拉代码到本地，要把小程序 + 云函数 + 数据库全跑起来。

## 0. 准备

| 需要 | 哪里拿 | 说明 |
|---|---|---|
| 微信开发者工具 | https://developers.weixin.qq.com/miniprogram/dev/devtools/download.html | 稳定版即可 |
| 小程序 AppID | https://mp.weixin.qq.com | 注册后在「设置 → 开发设置」拿 |
| 微信云开发环境 | 开发者工具左上角「云开发」按钮 | 第一次会让你新建环境，建议「按量付费」 |
| OpenAI API Key | https://platform.openai.com/api-keys | AI 讲题用 (vision 模型, gpt-4o-mini) |
| 腾讯云 OCR Secret | https://console.cloud.tencent.com/cam/capi | OCR 图片转文字用，前 1k 次/月免费 |

## 1. 拉代码 + 改 AppID

```bash
git clone https://github.com/lichangjiang932-ship-it/bucao-mp.git
cd bucao-mp
```

编辑 `project.config.json`，把 `appid` 改成你自己的。

## 2. 在开发者工具里打开

「导入项目」→ 选 `bucao-mp` 目录 → AppID 填你自己的 → 完成。

## 3. 开通云开发 + 抓 envId

工具左上角「云开发」→「开通」→ 新建环境（按量付费）→ 复制环境 ID。

编辑 `miniprogram/app.js`，把 `env: 'xxx-xxxxx'` 改成你的 envId。

## 4. 配置云函数环境变量（全部可选）

> **重要**：下面 3 个 .env 都不填，主流程也跑通（拍照→错题本→组卷→PDF）。
> 只是「AI 讲题」「搜索识题干」「试卷擦除」3 个增强功能暂不可用，点了会提示「未配置」。
> 想先把整体跑通，**直接跳到 §5**。

### 4.1 aiAnalyzeWrong（OpenAI，可选）

把 `cloudfunctions/aiAnalyzeWrong/.env.example` 复制成 `cloudfunctions/aiAnalyzeWrong/.env`：

```bash
cp cloudfunctions/aiAnalyzeWrong/.env.example cloudfunctions/aiAnalyzeWrong/.env
```

填进去：

```
OPENAI_API_KEY=sk-xxxxxxxxxxxxxxxx
OPENAI_BASE_URL=https://api.openai.com/v1
OPENAI_MODEL=gpt-4o-mini
```

> OpenAI 支持 vision (gpt-4o / gpt-4o-mini)，直接读图，OCR 文本只作辅助。
> 国内访问 api.openai.com 有可能不通，可以填你自己的代理 BASE_URL（保持 OpenAI 兼容格式）。

### 4.2 ocrImage（腾讯云 OCR，可选）

不配也行。配了之后：拍照入库后台自动 OCR 写 ocrText，让搜索能按题干文字查。

```bash
cp cloudfunctions/ocrImage/.env.example cloudfunctions/ocrImage/.env
```

```
TENCENT_SECRET_ID=AKIDxxxxxxxxxxxxxxxx
TENCENT_SECRET_KEY=xxxxxxxxxxxxxxxxxxxx
```

### 4.3 eraseHandwriting（试卷擦除，可选）

占位云函数。点「去手迹」会提示「功能开发中」，主流程不受影响。
要启用 → 填 `ERASE_PROVIDER=baidu` + 百度智能云 key（见 .env.example）。

## 5. 部署云函数

工具左侧「云开发」面板 → 选你的环境 → **逐个右键云函数目录 → 「上传并部署：云端安装依赖」**。

### 5.1 云函数清单 (14 个)

| 序 | 云函数 | 必装 | 说明 |
|---|---|---|---|
| 1 | `quickstart` | 是 | 获取 openid，初始化用户档案 |
| 2 | `addWrong` | 是 | 新增错题 |
| 3 | `delWrong` | 是 | 删除错题 |
| 4 | `bookOps` | 是 | 错题本增删改名排序 |
| 5 | `composeAndSave` | 是 | 组卷保存 |
| 6 | `generatePaper` | 是 | 生成 PDF 链接 |
| 7 | `listMine` | 是 | 首页/文档页统计 |
| 8 | `moveWrong` | 是 | 移动错题到别的本 |
| 9 | `searchWrongs` | 是 | 搜索 |
| 10 | `updateWrong` | 是 | 改写错题字段（练习+1 等）|
| 11 | `markRead` | 是 | 消息已读 |
| 12 | `aiAnalyzeWrong` | 可选 | AI 讲题 (需 `OPENAI_API_KEY`) |
| 13 | `ocrImage` | 可选 | OCR 辅助搜索 (需 `TENCENT_SECRET_ID/KEY`) |
| 14 | `eraseHandwriting` | 可选 | 试卷擦除/去手迹 (需 `ERASE_PROVIDER` + 提供方 key) |

> **最小可跑**：装前 11 个, 不需任何 .env, 主流程 (拍照→错题本→组卷→PDF) 就能跑通。
> 后 3 个增强可选，不装不会崩 (前端会弹"功能开发中")。

## 6. 建数据库集合

工具云开发面板 → 数据库 → 新建以下集合：

| 集合 | 权限 | 说明 |
|---|---|---|
| `wrongs` | 「仅创建者可读写」 | 错题 |
| `books` | 「仅创建者可读写」 | 错题本 |
| `papers` | 「仅创建者可读写」 | 组卷记录 |
| `messages` | 「仅创建者可读写」 | 系统消息 |
| `users` | 「仅创建者可读写」 | 用户档案 |

### 索引（性能必加）

`wrongs` 集合 → 索引 → 新建：

| 索引名 | 字段 | 说明 |
|---|---|---|
| `idx_owner_subject` | `_openid:1, subject:1, createdAt:-1` | 错题列表按学科 + 时间 |
| `idx_owner_book`    | `_openid:1, bookId:1, createdAt:-1` | 本子内列表 |
| `idx_owner_practice`| `_openid:1, lastPracticeAt:-1` | 复习分析 |

`books`：`_openid:1, sort:1, createdAt:-1`
`papers`：`_openid:1, createdAt:-1`

## 7. 跑起来

工具左上角「编译」→ 真机预览扫码（或模拟器）→ 第一次会拉隐私协议 + 引导页 → 拍一道题试试。

## 8. 验证清单

- [ ] 首页能看到「全科错题本」+ 创建新本子
- [ ] 拍照 → 标注 → 入库后跳成功页
- [ ] 错题详情页点「AI 讲题」能出答案（要 OpenAI 配好）
- [ ] 文档页「复习分析」三个数字非 0
- [ ] 「复习分析」详情页能切日期 / 切学科
- [ ] 「组卷」→「生成 PDF」复制链接 → 浏览器打开能看到打印页

## 8.1 错题收集步骤（主流程，必通）

依赖云函数：`quickstart / addWrong / bookOps / listMine`（增强：`ocrImage / aiAnalyzeWrong`）。

```
1. 首页 → 点底部「拍」按钮（或「错题收集」入口）
   → 进 pages/shoot 相机页

2. 授权相机 → 正对错题拍照
   或点左下「相册」从图库选
   → 拍后跳 pages/preview

3. preview 页操作：
   a. 顶部 toggle 切「原图 / 打印版」（打印版本地 Canvas 灰度+对比度，纯前端）
   b. 在图上拖框圈出每道错题（支持多框 → 一张图入多条记录）
   c. 多页模式：底部缩略图切页，每页 rects 独立缓存
   d. 底部输入标题（可选） + 选学科 + 选年级 + 选错题本
      - 学科 11 项：语文/数学/英语/物理/化学/生物/政治/历史/地理/信息技术/其他
      - 本子选「全科」= bookId 留空，进虚拟「全科错题本」
   e. 点「保存」

4. 后端链路：
   ├─ wx.cloud.uploadFile  上传裁切后的图到云存储 cloud://.../wrongs/openid/
   ├─ addWrong 云函数      每个 rect 写一条 wrongs 文档 (含 imageFileID + rect + subject + grade + bookId)
   ├─ bookOps op:syncCount 后台异步更新本子计数 (不阻塞)
   └─ ocrImage 云函数      后台异步 OCR 写 ocrText (装了才有, 没装静默失败)

5. 跳 pages/success：
   - 标题「<学科><年级>错题试卷」 + 题数 + 双按钮
   - 「继续收集错题›」回 shoot 页继续拍
   - 「查看错题本›」跳对应 book 详情
```

**坑位**
- preview 选图后必须至少画 1 个框，否则保存按钮无响应
- 「全科」本子在前端是 `_id:'all'` 虚拟本，写库时被转成 `bookId:''`（不要写 `'all'` 字符串脏数据）
- 单次最多入 9 个框（防止一张图刷爆 wrongs）

## 8.2 试卷擦除步骤（增强功能，可选）

依赖云函数：`eraseHandwriting`（**必须装 + 配 .env**，否则只能看原图，点擦除会弹「功能开发中」）。

```
1. 首页/工具栏 → 「试卷擦除」入口
   → 进 pages/erase

2. 授权相机 → 正对试卷拍
   或点「相册」选已有图
   → 显示在画布

3. 点「开始擦除」：
   ├─ 前端 wx.cloud.uploadFile  上传原图到云存储 erase/openid/
   ├─ eraseHandwriting 云函数   按 ERASE_PROVIDER 路由
   │    ├─ baidu   → 百度智能云「图像内容擦除」API
   │    ├─ openai  → vision 识别手迹位置 + inpainting (实验)
   │    └─ jimp    → 纯算法 (颜色阈值, 仅能擦深色手写)
   └─ 返回 erasedFileID + tempURL

4. 切换查看：
   - 顶部 toggle「原图 / 已擦除」(本地缓存 erasedSrc, 切来切去不重发请求)

5. 点「保存到相册」→ wx.saveImageToPhotosAlbum
```

**当前状态**
- `cloudfunctions/eraseHandwriting/index.js` **是占位实现**：未填 `ERASE_PROVIDER` 时返回 `{ok:false, pending:true}`，前端弹「功能开发中」友好提示，不崩
- 选型决定后只需补 provider 路由代码 + .env，不动前端

**坑位**
- 相机权限被拒 → 点「重拍」会再次触发授权
- 擦除接口最长 30s，超时前端会自动 hideLoading 并提示「擦除失败」
- 保存到相册需要 `scope.writePhotosAlbum` 权限，第一次会弹授权框

## 9. 二次开发常用命令

```bash
# 推送（凭据在 .secrets/github.env）
source .secrets/github.env
git push "https://${GITHUB_USER}:${GITHUB_TOKEN}@github.com/lichangjiang932-ship-it/bucao-mp.git" main
git remote set-url origin https://github.com/lichangjiang932-ship-it/bucao-mp.git
```

## 10. 常见坑

| 现象 | 原因 | 修 |
|---|---|---|
| 云函数报 `OPENID 为空` | 没开通云开发或 envId 错 | 重检 `app.js` env |
| AI 讲题报 `OCR 未识别到文字` | 旧版提示 (已换回 vision 不需要) | 拉最新代码 |
| `OpenAI 401` | API Key 错 / 余额 0 | 检查 platform.openai.com 账单 |
| `OpenAI 请求超时` | 国内云函数访问不了 api.openai.com | 填代理 OPENAI_BASE_URL |
| 错题列表只显示 20 条 | 旧版 bug | 已修 (utils/cloud.js `getAll` 分页) |
| 生成 PDF 链接打不开 | tempURL 过期（仅 2h） | 重新点「生成」 |

## 11. 月度账单参考（10 人测试 1 个月）

| 项 | 估算 |
|---|---|
| 微信云开发（按量） | < ¥10 |
| 腾讯云 OCR（前 1k 次免费） | ¥0 |
| DeepSeek/OpenAI（约 200 题）| < ¥10 (gpt-4o-mini) |
| **合计** | **< ¥15** |
