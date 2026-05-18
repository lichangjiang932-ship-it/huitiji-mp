# 云开发开通指南（5 步）

## 1. 准备你自己的 AppID

- 微信公众平台 → 注册一个小程序（个人就行）
- 拿到 AppID，填到 `project.config.json` 的 `"appid": "你的AppID"`

## 2. 在微信开发者工具里导入项目

- 文件 → 导入项目 → 选 `bucao-mp/` 目录
- 一定要选你自己的 AppID（不要选「测试号」，云开发不支持）

## 3. 开通云开发

- 工具栏点「云开发」按钮（橙色云朵图标）
- 第一次点会让你创建环境，按提示走
- 环境创建好后会有一个 **环境 ID**（形如 `cloud1-xxxxxxx`）

## 4. 环境 ID

如果你已经有环境 ID，打开 `miniprogram/app.js`，把：

```js
env: '__ENV_ID__',
```

改成：

```js
env: 'cloud1-xxxxxxx',  // 你的环境 ID
```

如果这里暂时留空，程序也会先尝试用默认环境初始化，不会直接跳过云能力。

## 5. 上传云函数

`cloudfunctions/` 目录下的函数都要上传。当前项目至少会直接调用：

- `quickstart`
- `addWrong`
- `delWrong`
- `bookOps`
- `composeAndSave`
- `generatePaper`
- `listMine`
- `markRead`
- `moveWrong`
- `ocrImage`
- `searchWrongs`
- `updateWrong`
- `aiAnalyzeWrong`

## 6. 建数据库集合（首次运行会自动建，手动建也行）

云开发控制台 → 数据库 → 新建集合：

| 集合名 | 说明 | 权限建议 |
|---|---|---|
| `books`  | 错题本 | 仅创建者可读写 |
| `wrongs` | 错题   | 仅创建者可读写 |
| `papers` | 试卷   | 仅创建者可读写 |

权限：每个集合点右上角「权限设置」→ 选「仅创建者可读写」

## 7. 完成

编译 → 真机预览。

- 拍照会自动上传到云存储，元数据写 `wrongs`
- 新建错题本写 `books`
- 文档页统计走云函数 `listMine`
- 多设备同步自动生效（同 openid）

## 失败兜底

代码做了降级：如果云开发未开通 / 集合不存在 / 网络失败，会自动退回 `wx.setStorageSync`，UI 不会崩。Toast 会显示「云未开通，已存本地」之类的提示。

## 不做的事

- OCR 识别（要 C 档接腾讯/百度 OCR）
- 微信支付（个人号开不了，要企业号）
- 自动组卷 PDF 导出（要后端渲染）
