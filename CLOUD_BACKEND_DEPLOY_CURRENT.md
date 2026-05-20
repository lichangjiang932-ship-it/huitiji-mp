# 汇题辑 · 微信云开发后端部署清单（当前版本）

> 适用代码：当前 GitHub 拉取后的版本，包含新增云函数 `migrateGrade`、`updateWrongMany`、性能埋点与数据迁移逻辑。
>
> 目标：即使不配置 OCR / AI / 百度擦除，也能正常上线基础功能：拍照、保存错题、错题本、搜索、组卷、打印预览、VIP 占位、消息、注销。

---

## 0. 先确认环境 ID

打开：

```text
D:\destok\error notebook\bucao-mp\miniprogram\app.js
```

确认这里是你自己的云开发环境 ID：

```js
globalData: {
  env: 'cloud1-xxxxxxx'
}
```

当前代码里已有一个环境 ID：

```js
env: 'cloud1-7g56gaj702c99bfd'
```

如果这不是你现在云开发控制台里的环境 ID，请改成你自己的。

---

## 1. 云数据库集合

在微信开发者工具：

```text
云开发 → 数据库 → 添加集合
```

创建这些集合：

```text
wrongs
books
papers
users
messages
vipOrders
perfLogs
```

说明：

| 集合 | 用途 |
|---|---|
| `wrongs` | 错题主表 |
| `books` | 错题本 / 科目本 |
| `papers` | 组卷记录 |
| `users` | 用户档案 |
| `messages` | 消息 / 通知 |
| `vipOrders` | VIP 订单占位 / mock |
| `perfLogs` | 性能埋点日志，新版本新增 |

如果你以前已经创建过其中一些，不用重复创建。

---

## 2. 数据库权限

每个集合建议设置：

```text
仅创建者可读写
```

如果控制台没有这个快捷选项，就用“自定义安全规则”。基础规则可用：

```json
{
  "read": "doc._openid == auth.openid",
  "write": "doc._openid == auth.openid"
}
```

注意：云函数使用服务端权限，会绕过前端数据库权限；代码里已经加了 `_openid` 校验。

---

## 3. 云存储权限

路径：

```text
云开发 → 存储 → 权限设置
```

建议设置：

```text
仅创建者可读写
```

项目里图片主要存这些路径：

```text
wrong/
erase/
erased/
papers/
```

不用手动创建目录，上传时会自动出现。

---

## 4. 必须部署的云函数

在微信开发者工具左侧文件树找到：

```text
cloudfunctions/
```

对下面每个函数右键：

```text
上传并部署：云端安装依赖
```

必须部署：

```text
quickstart
addWrong
delWrong
updateWrong
updateWrongMany
moveWrong
bookOps
listMine
searchWrongs
composeAndSave
generatePaper
markRead
deleteAccount
vipOrder
eraseHandwriting
```

可选增强，但建议也部署：

```text
ocrImage
aiAnalyzeWrong
```

一次性迁移函数：

```text
migrateGrade
```

`common` 目录不用部署；它是共享/说明目录，不作为业务云函数直接调用。

---

## 5. 新增云函数说明

### 5.1 `updateWrongMany`

用途：批量更新错题。

当前主要用于：

```text
OCR 后把 ocrText 批量写回多道错题
```

你需要部署它，否则 OCR 后台写回可能失败。

---

### 5.2 `migrateGrade`

用途：把旧数据的年级字段补齐 / 规范化。

如果你是新库、没有旧错题数据，可以先不执行，只部署即可。

如果有旧数据，要执行前必须先改代码里的管理员白名单：

文件：

```text
cloudfunctions/migrateGrade/index.js
```

找到：

```js
const ADMIN_OPENIDS = [];
```

改成你的 openid：

```js
const ADMIN_OPENIDS = ['你的openid'];
```

你的 openid 可以通过 `quickstart` 云函数返回值看到，也可以在开发者工具云函数调用结果里看。

执行迁移建议顺序：

1. 先 dry run：

```json
{
  "op": "dry",
  "collection": "wrongs",
  "limit": 200
}
```

2. 确认结果正常后再 run：

```json
{
  "op": "run",
  "collection": "wrongs",
  "limit": 200
}
```

3. 再对 `books`、`papers` 分别执行：

```json
{
  "op": "run",
  "collection": "books",
  "limit": 200
}
```

```json
{
  "op": "run",
  "collection": "papers",
  "limit": 200
}
```

---

## 6. 云函数环境变量

路径：

```text
云开发 → 云函数 → 选择函数 → 配置 → 环境变量
```

### 6.1 不配置也能正常运营的函数

这些不用环境变量：

```text
quickstart
addWrong
delWrong
updateWrong
updateWrongMany
moveWrong
bookOps
listMine
searchWrongs
composeAndSave
generatePaper
markRead
deleteAccount
vipOrder
migrateGrade
```

---

### 6.2 `eraseHandwriting` 试卷擦除

默认不配置也能跑，使用本地算法：

```env
ERASE_PROVIDER=jimp
```

如果你不填，代码默认也是 `jimp`。

如果你要用百度试卷擦除，配置：

```env
ERASE_PROVIDER=baidu
BAIDU_API_KEY=你的百度APIKey
BAIDU_SECRET_KEY=你的百度SecretKey
```

如果你只是想先上线，推荐先用默认 `jimp`，不用配百度。

---

### 6.3 `ocrImage` 腾讯云 OCR

不配置时：拍照保存错题仍然正常，只是不会自动识别文字。

要启用 OCR，在 `ocrImage` 云函数环境变量里填：

```env
TENCENT_SECRET_ID=你的腾讯云SecretId
TENCENT_SECRET_KEY=你的腾讯云SecretKey
```

注意：这里是腾讯云 API 密钥，不是微信云开发环境 ID。

---

### 6.4 `aiAnalyzeWrong` AI 讲题

不配置时：错题详情页能打开，基础功能正常；点击 AI 讲题会提示未配置。

要启用 AI 讲题，在 `aiAnalyzeWrong` 云函数环境变量里填：

```env
OPENAI_API_KEY=你的APIKey
OPENAI_BASE_URL=https://api.openai.com/v1
OPENAI_MODEL=gpt-4o-mini
```

如果你用的是兼容 OpenAI 的国内/中转服务，就把 `OPENAI_BASE_URL` 改成对方给你的地址。

---

## 7. 推荐索引

路径：

```text
云开发 → 数据库 → 集合 → 索引管理 → 新建索引
```

### 7.1 `wrongs`

```text
_openid 升序, grade 升序, subject 升序, createdAt 降序
_openid 升序, grade 升序, bookId 升序, createdAt 降序
_openid 升序, gradeBase 升序, createdAt 降序
_openid 升序, bookId 升序, createdAt 降序
_openid 升序, lastPracticeAt 降序
```

### 7.2 `books`

```text
_openid 升序, grade 升序, sort 升序, createdAt 降序
_openid 升序, gradeBase 升序, sort 升序
_openid 升序, name 升序
```

### 7.3 `papers`

```text
_openid 升序, grade 升序, createdAt 降序
_openid 升序, gradeBase 升序, createdAt 降序
_openid 升序, subject 升序, createdAt 降序
```

### 7.4 `messages`

```text
_openid 升序, read 升序, createdAt 降序
```

### 7.5 `users`

```text
_openid 升序
```

### 7.6 `vipOrders`

```text
_openid 升序, status 升序, createdAt 降序
```

### 7.7 `perfLogs`

```text
_openid 升序, createdAt 降序
```

---

## 8. 部署顺序建议

推荐照这个顺序做：

1. 确认 `miniprogram/app.js` 里的 `env` 是你的环境 ID。
2. 创建数据库集合。
3. 设置数据库权限。
4. 设置云存储权限。
5. 部署 `quickstart`。
6. 部署所有基础云函数。
7. 部署 `eraseHandwriting`。
8. 部署 `updateWrongMany`。
9. 可选部署 `ocrImage`、`aiAnalyzeWrong`。
10. 如果有旧数据，再配置并执行 `migrateGrade`。
11. 建索引。
12. 开发者工具点“编译”，测试完整链路。

---

## 9. 最小可用测试

不配置 OCR / AI 的情况下，应该能完成：

```text
拍照 → 裁剪/框选 → 选科目年级 → 保存 → 错题本显示 → 搜索 → 组卷 → 预览/生成
```

重点看这些页面：

```text
首页
错题收集
错题本
错题详情
搜索
组卷
试卷擦除
我的/VIP
```

---

## 10. 常见问题

### Q1：云函数部署时提示依赖安装失败？

请确认你右键选择的是：

```text
上传并部署：云端安装依赖
```

不是“只上传”。

---

### Q2：AI 讲题提示未配置？

正常。你没有给 `aiAnalyzeWrong` 配 `OPENAI_API_KEY`。

基础功能不受影响。

---

### Q3：OCR 没有文字？

如果 `ocrImage` 没配置腾讯云密钥，会自动跳过。

基础保存错题不受影响。

---

### Q4：migrateGrade 调用提示非管理员？

需要把你的 openid 写进：

```text
cloudfunctions/migrateGrade/index.js
```

```js
const ADMIN_OPENIDS = ['你的openid'];
```

然后重新部署 `migrateGrade`。

---

### Q5：哪些函数必须重新部署？

这次拉取后，建议全部重新部署。尤其是：

```text
addWrong
bookOps
listMine
searchWrongs
updateWrong
updateWrongMany
migrateGrade
eraseHandwriting
generatePaper
vipOrder
```

这些和新版本数据结构、安全校验、年级过滤有关。
