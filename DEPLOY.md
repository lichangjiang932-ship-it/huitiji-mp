# 汇题辑小程序部署指南

这份文档是从零部署清单。按顺序做完后，项目可以在**不配置 AI API、不配置 OCR** 的情况下正常上线运营；AI 讲题、增强擦除属于后续增强。

> v0.4 整合：原 `CLOUD_BACKEND_DEPLOY_CURRENT.md` / `CLOUD_SETUP.md` 已归档到 `docs/archive/`。所有部署以本文为准。

## 1. 本地准备

需要：

- 微信开发者工具稳定版
- 小程序 AppID
- 微信云开发环境
- 本项目代码

导入项目：

1. 打开微信开发者工具。
2. 选择「导入项目」。
3. 目录选择 `huitiji-mp` 项目根目录。
4. AppID 填你自己的小程序 AppID。

## 2. 检查项目配置

打开 `project.config.json`，确认有：

```json
{
  "miniprogramRoot": "miniprogram/",
  "cloudfunctionRoot": "cloudfunctions/",
  "compileType": "miniprogram",
  "appid": "你的 AppID"
}
```

打开 `miniprogram/app.js`，确认云环境 ID：

```js
globalData: {
  env: 'cloud1-xxxxxxx'
}
```

## 3. 开通云开发

1. 在微信开发者工具左上角点击「云开发」。
2. 新建环境。
3. 复制环境 ID。
4. 写入 `miniprogram/app.js` 的 `globalData.env`。

正式上线前不要留空环境 ID。

## 4. 创建数据库集合

在「云开发 → 数据库」中新建：

- `wrongs`
- `books`
- `papers`
- `users`
- `messages`
- `vipOrders`

权限全部设置为：**仅创建者可读写**。

云存储权限建议也设置为：**仅创建者可读写**。

## 5. 建立数据库索引

> P0-8: 改动共享模块后必跑同步
>
> ```bash
> npm run sync         # 将 cloudfunctions/common/lib/* 同步到各云函数 _shared/
> npm test             # 会先跑 check-sync，不一致会 exit 1
> ```
>
> 未同步就部署会造成某些云函数仍走旧逻辑（如 quota-tier / account-guard 不生效）。

### `wrongs`

- `_openid:1, grade:1, subject:1, createdAt:-1`
- `_openid:1, grade:1, bookId:1, createdAt:-1`
- `_openid:1, bookId:1, createdAt:-1`   ← book 详情页 fetch by bookId
- `_openid:1, subject:1, createdAt:-1`  ← wrong 页 fetch by subject(年级在内存过滤)
- `_openid:1, gradeBase:1, createdAt:-1`
- `_openid:1, lastPracticeAt:-1`

### `books`

- `_openid:1, grade:1, sort:1, createdAt:-1`
- `_openid:1, name:1`

### `papers`

- `_openid:1, grade:1, createdAt:-1`
- `_openid:1, subject:1, createdAt:-1`

### `messages`

- `_openid:1, read:1, createdAt:-1`

### `users`

- `_openid:1`

### `vipOrders`

- `_openid:1, status:1, createdAt:-1`

### 一键创建(微信开发者工具控制台)

如果云开发提示 "建议建立索引",会给出一条 `cloud://createindex?...` 链接。点开链接,在云开发控制台一键创建即可,不用手动配每个字段。

## 6. 部署云函数

在开发者工具中，展开 `cloudfunctions/`。

对下面每个目录右键：

**上传并部署：云端安装依赖**

必部署：

- `quickstart`
- `addWrong`
- `delWrong`
- `updateWrong`
- `moveWrong`
- `bookOps`
- `listMine`
- `searchWrongs`
- `composeAndSave`
- `generatePaper`
- `markRead`
- `deleteAccount`
- `vipOrder`
- `eraseHandwriting`

可选部署：

- `aiAnalyzeWrong`

当前项目不使用 OCR，`ocrImage` 不需要部署。

不要把 `common` 当成云函数部署，它是共享代码目录。

## 7. 可选环境变量

### AI 讲题

云函数：`aiAnalyzeWrong`

```env
OPENAI_API_KEY=你的 API Key
OPENAI_BASE_URL=https://api.openai.com/v1
OPENAI_MODEL=gpt-4o-mini
```

### OCR

当前项目不使用 OCR：保存错题后不会调用 `ocrImage`，也不会写入新的 `ocrText`。

因此不需要配置腾讯云 OCR 密钥，不需要部署 `ocrImage`。

### 增强试卷擦除

云函数：`eraseHandwriting`

不配置时默认使用 `jimp` 基础擦除。需要百度增强效果时配置：

```env
ERASE_PROVIDER=baidu
BAIDU_API_KEY=你的百度 API Key
BAIDU_SECRET_KEY=你的百度 Secret Key
```

## 8. 上线前功能验证

### 主流程，不依赖 AI，不使用 OCR

- [ ] 首页能打开。
- [ ] 首次进入能创建用户档案。
- [ ] 拍照页能拍照或选择相册图片。
- [ ] 预览页能框选错题。
- [ ] 能选择科目、年级、学期。
- [ ] 保存后能进入对应错题本。
- [ ] 错题列表能看到新保存的题。
- [ ] 切换年级后，首页数量和列表同步变化。
- [ ] 搜索只返回当前年级的数据。
- [ ] 组卷能保存 `papers` 记录。
- [ ] 生成预览链接可打开。
- [ ] 删除错题会清理数据库记录和云存储图片。
- [ ] 注销账号会清理用户数据。

### 增强流程，配置后验证

- [ ] 配置 `aiAnalyzeWrong` 后，详情页 AI 讲题可用。
- [ ] 配置百度擦除后，试卷擦除效果优于默认基础擦除。

## 9. 年级过滤规则

所有新错题会保存：

- `grade`：精确年级，如 `高一上`
- `gradeBase`：基础年级，如 `高一`
- `term`：学期，如 `上学期`

全局当前年级由 `miniprogram/utils/user-grade.js` 管理。用户切换年级后，这些位置都会按年级过滤：

- 首页数量
- 错题本
- 文档页
- 搜索
- 组卷
- 分析
- 科目列表页

## 10. 发布体验版

1. 微信开发者工具点击「上传」。
2. 填写版本号和说明。
3. 到微信公众平台后台 →「版本管理」。
4. 设置体验成员。
5. 扫码体验。

建议先用至少两个微信号测试：

- 同一用户多设备数据同步。
- 不同用户数据隔离。

## 11. 提审前检查

- [ ] 小程序类目符合教育工具/学习工具定位。
- [ ] 隐私协议已配置。
- [ ] 用户能注销账号。
- [ ] 没有强制分享。
- [ ] 没有未接入真实支付却展示真实支付成功的逻辑。
- [ ] AI 能力如果面向未成年人，需要在产品文案中谨慎描述。

## 12. 常见故障

### 云函数提示找不到

对应函数没有部署，或部署到错误环境。重新右键云函数目录，选择「上传并部署：云端安装依赖」。

### 数据库没有数据

检查集合权限是否为「仅创建者可读写」，并确认云函数和小程序使用同一个云环境 ID。

### 切换年级后数量不对

检查 `wrongs` 是否写入了 `grade` 字段。旧数据如果没有 `grade`，不会出现在具体年级过滤结果里。

### AI 不可用

AI 是可选增强。未配置环境变量时，主流程仍然可用。OCR 当前不使用。

### 临时链接打不开

云存储临时链接会过期，重新生成即可。
