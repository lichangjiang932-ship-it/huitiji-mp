# 部署指南（妙摄错题本小程序）

> 适用：第一次拉代码到本地，要把小程序 + 云函数 + 数据库全跑起来。

## 0. 准备

| 需要 | 哪里拿 | 说明 |
|---|---|---|
| 微信开发者工具 | https://developers.weixin.qq.com/miniprogram/dev/devtools/download.html | 稳定版即可 |
| 小程序 AppID | https://mp.weixin.qq.com | 注册后在「设置 → 开发设置」拿 |
| 微信云开发环境 | 开发者工具左上角「云开发」按钮 | 第一次会让你新建环境，建议「按量付费」 |
| DeepSeek API Key | https://platform.deepseek.com/api_keys | AI 讲题用 |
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

## 4. 配置云函数环境变量（AI / OCR Key）

### 4.1 aiAnalyzeWrong（DeepSeek）

把 `cloudfunctions/aiAnalyzeWrong/.env.example` 复制成 `cloudfunctions/aiAnalyzeWrong/.env`：

```bash
cp cloudfunctions/aiAnalyzeWrong/.env.example cloudfunctions/aiAnalyzeWrong/.env
```

填进去：

```
DEEPSEEK_API_KEY=sk-xxxxxxxxxxxxxxxx
DEEPSEEK_BASE_URL=https://api.deepseek.com
DEEPSEEK_MODEL=deepseek-chat
```

> DeepSeek 不支持图片输入。所以 aiAnalyzeWrong 会先调 `ocrImage` 把图变成文字，再发给 DeepSeek。**要先把 ocrImage 也配好。**

### 4.2 ocrImage（腾讯云 OCR）

```bash
cp cloudfunctions/ocrImage/.env.example cloudfunctions/ocrImage/.env  # 若没 example 自己建
```

`cloudfunctions/ocrImage/.env`：

```
TENCENT_SECRET_ID=AKIDxxxxxxxxxxxxxxxx
TENCENT_SECRET_KEY=xxxxxxxxxxxxxxxxxxxx
```

## 5. 部署云函数

工具左侧「云开发」面板 → 选你的环境 → **逐个右键云函数目录 → 「上传并部署：云端安装依赖」**。

| 顺序 | 云函数 | 说明 |
|---|---|---|
| 1 | `quickstart` | 获取 openid，初始化用户档案 |
| 2 | `addWrong` | 新增错题 |
| 3 | `delWrong` | 删除错题 |
| 4 | `ocrImage` | aiAnalyzeWrong 依赖它 |
| 5 | `aiAnalyzeWrong` | AI 讲题 |
| 6 | `generatePaper` | 出 PDF |
| 7 | `composeAndSave` | 组卷 |
| 8 | `bookOps` | 错题本增删改名排序 |
| 9 | `listMine` | 文档页 / 首页统计 |
| 10 | `searchWrongs` | 搜索 |
| 11 | `moveWrong` | 移动错题到别的本 |
| 12 | `updateWrong` | 改写错题字段（练习+1 等）|
| 13 | `markRead` | 消息已读 |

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
| AI 讲题报 `OCR 未识别到文字` | 图片太糊 / OCR 没配 / DeepSeek 不支持图 | 配 OCR；图片清晰一点 |
| `DeepSeek 401` | API Key 错 / 余额 0 | 检查 platform.deepseek.com 充值 |
| 错题列表只显示 20 条 | 旧版 bug | 已修 (utils/cloud.js `getAll` 分页) |
| 生成 PDF 链接打不开 | tempURL 过期（仅 2h） | 重新点「生成」 |

## 11. 月度账单参考（10 人测试 1 个月）

| 项 | 估算 |
|---|---|
| 微信云开发（按量） | < ¥10 |
| 腾讯云 OCR（前 1k 次免费） | ¥0 |
| DeepSeek（约 200 题）| < ¥1 |
| **合计** | **< ¥15** |
