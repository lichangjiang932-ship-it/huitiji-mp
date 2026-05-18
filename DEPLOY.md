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

编辑 `app.js`（项目根下），把 `env: 'xxx-xxxxx'` 改成你的 envId。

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

### 5.1 最小可跑集（必装 8 个，不需要任何 .env）

部署完这 8 个，无需任何 API key，主流程就能跑通：

| 序 | 云函数 | 说明 |
|---|---|---|
| 1 | `bookOps` | 错题本增/删/改名/排序 |
| 2 | `composeAndSave` | 组卷保存 |
| 3 | `generatePaper` | 生成 PDF 链接 |
| 4 | `listMine` | 首页/文档页统计 |
| 5 | `moveWrong` | 移动错题 |
| 6 | `searchWrongs` | 搜索（只能按标题，没 OCR 时搜不到题干文字）|
| 7 | `updateWrong` | 改错题字段（练习+1 等）|
| 8 | `markRead` | 消息已读 |

### 5.2 增强集（可选，要什么时候要什么时候装）

| 云函数 | 装了才能用的功能 | 需要 .env |
|---|---|---|
| `aiAnalyzeWrong` | 错题详情「AI 讲题」按钮 | `OPENAI_API_KEY` |
| `ocrImage` | 拍照入库后台自动 OCR → 搜索能按题干文字查 | `TENCENT_SECRET_ID/KEY` |
| `eraseHandwriting` | 试卷擦除 / 框选页「去手迹」| `ERASE_PROVIDER` + 提供方 key |

> 没部署这 3 个不会崩：前端调不到 → 静默处理，或弹「功能开发中」。

### 5.3 以前版本遗留的孤儿云函数（勿部署）

`addWrong / delWrong / quickstart / statsAggregate` —— 前端从不调用，已从仓库删除。本地有残留也不用上传。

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
- [ ] 错题详情页点「AI 讲题」能出答案（要 DeepSeek 配好 + OCR 能识别出文字）
- [ ] 文档页「复习分析」三个数字非 0
- [ ] 「复习分析」详情页能切日期 / 切学科
- [ ] 「组卷」→「生成 PDF」复制链接 → 浏览器打开能看到打印页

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
