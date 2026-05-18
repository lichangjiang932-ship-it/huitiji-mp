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

**以竟品视频为准的正确交互：**

```
1. 首页点「拍」→ pages/shoot
   - 顶部 tab：高清 / 普通(默认) / 演示
   - 中间提示「为保证图片质量, 请正对文档拍摄」
   - 底部模式：整页拍摄 / 跨页拍摄
   - 底部功能 tab：**错题收集**(绿色选中) / 试卷擦除
   - 左下相册图标 + 圆形快门

2. 拍照 或 点相册选图 → pages/preview
   - 顶部：返回 + toggle「打印版 / 原图」 + 右上「保存」
   - 下方一行：拍摄参数（设备 + 镜头 + 时间）+ 「原图对比」
   - 底部工具栏：裁剪 / 画笔 / **框选错题** / 旋转 / 删除
   - 右下绿色「导出」 + 「剩 N 次体验」

3. 两条路径进「框选错题」页：
   A. 直接点底部「框选错题」工具
   B. 点「导出」→ 弹 sheet (打印版/原图/预览PDF + 缩略图选择 + 5 按钮) → 点红色「收集错题」

4. pages/wrong-select（框选错题页）：
   - 顶部：返回 + 标题「框选错题」 + 右上「原图 / 去手迹」切换
   - 图上拖动画蓝色选框（可多框）
   - 底部：「错题标签(选填)」输入框 + 左「再加一题」 + 右「下一步」或「保存(N)」

5. 点「下一步」→ 弹「选择科目和年级」底部 sheet：
   - 科目：语文/数学/英语/物理/化学/生物/政治/历史/地理/信息技术/其他
   - 年级：初二/初三/高一/高二/高三
   - 学期：上学期/下学期
   - 点「确定」→ 弹「加载中…」

6. 后端链路（与视频同步）：
   ├─ wx.cloud.uploadFile  裁切后的 rect 图上传云存储
   ├─ addWrong 云函数    每个 rect 一条 wrongs 文档
   │                       (含 imageFileID + rect + subject + grade + bookId + title)
   ├─ books 集合         按 「<科目><年级>错题试卷」自动创建/匹配本子
   ├─ bookOps syncCount    后台异步更新 books.count
   └─ ocrImage             后台异步 OCR（装了才有）

7. 跳 pages/book（错题试卷详情）：
   - 顶部标题「政治高一上学期错题试卷」
   - 下方一行「科目年级：政治/高一 上▾」可点重选
   - 入库后的错题图在列表中
   - 空状态提示「本试卷还没收集错题」+ 绿色「去收集错题›」按钮
   - 底部：导出 / 添加 / 全部删除
   - 右上红色「剩 N 次体验」
```

**与当前代码的 GAP**（未按视频实现的部分）：
- shoot 页现在没有「高清 / 普通 / 演示」顶部 tab
- shoot 底部还没有「错题收集 / 试卷擦除」二选一 tab（现是两个独立入口）
- preview 没有「裁剪 / 画笔 / 旋转 / 删除」工具栏，也没有「导出 sheet」
- 摆台在 preview，没拆出独立的「框选错题」页
- 学科/年级 现在是 preview 页底部直接选器，不是保存后弹 sheet
- 本子现在是手动选 + 「全科」虚拟本，**视频里是自动按「<科目><年级>错题试卷」命名 + 自建**
- success 页不存在，视频是直接跳 book 详情页（空列表状态）

**坑位**
- preview 选图后必须至少画 1 个框，否则保存按钮无响应
- 「全科」本子在前端是 `_id:'all'` 虚拟本，写库时被转成 `bookId:''`（不要写 `'all'` 字符串脏数据）
- 单次最多入 9 个框（防止一张图刷爆 wrongs）

## 8.2 试卷擦除步骤（增强功能，可选）

依赖云函数：`eraseHandwriting`（**必须装 + 配 .env**，否则点「去手迹」会弹「功能开发中」）。

**以竟品视频为准的正确交互：**

```
竟品中没有独立「试卷擦除」页，是作为 shoot 底部 tab 与「错题收集」并列：

1. shoot 页底部 点「试卷擦除」 tab
   → 拍照郻动转为「试卷擦除」模式 (绿色选中)

2. 正对试卷拍 / 相册选图 → 跳 preview
   - 顶部 toggle：「打印版(默认选中) / 原图」 ← 这就是「去手迹」效果
   - 「打印版」= 后端调 eraseHandwriting 返回的擦除后图
   - 「原图」= 拍摄原图
   - 其他与「错题收集」一致（底部工具栏 + 导出按钮）

3. 点右上「保存」或「导出」：
   - 「保存」→ 保存到手机相册
   - 「导出」→ 弹 sheet 选 PDF分享 / 保存图片 / 打印 / 邮箱

后端链路：
├─ wx.cloud.uploadFile  上传原图到云存储 erase/openid/
├─ eraseHandwriting 云函数  按 ERASE_PROVIDER 路由
│    ├─ baidu   → 百度智能云「图像内容擦除」API
│    ├─ openai  → vision 识别手迹位置 + inpainting (实验)
│    └─ jimp    → 纯算法 (颜色阈值)
└─ 返回 erasedFileID + tempURL → preview 页「打印版」显示
```

**与当前代码的 GAP**（未按视频实现的部分）：
- 现在 `pages/erase` 是独立页，视频中是 shoot 底部 tab 切换 → 需重构成 shoot 页的一个模式
- 现在 preview 页的「打印版」是**本地 Canvas 灰度+对比度**，视频中它是后端真擦除 → 需改为调 eraseHandwriting
- 现在没有「导出 sheet」（PDF分享 / 保存图片 / 打印 / 邮箱）

**坑位**
- 相机权限被拒 → 点「重拍」会再次触发授权
- 擦除接口最长 30s，超时前端会自动 hideLoading 并提示失败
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
