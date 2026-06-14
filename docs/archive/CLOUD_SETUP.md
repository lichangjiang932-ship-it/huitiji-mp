# 错题匠小程序云开发配置指南

这份文档只讲“微信云开发怎么配”。目标是：**不配置 AI API、不配置 OCR，也能正常完成拍照、保存错题、错题本、搜索、组卷和预览；配置增强 API 后再启用 AI 讲题、更强试卷擦除。**

## 1. 准备 AppID

1. 登录微信公众平台：<https://mp.weixin.qq.com>
2. 注册/进入你的小程序。
3. 在「设置 → 开发设置」复制 AppID。
4. 打开项目根目录的 `project.config.json`，确认：

```json
{
  "appid": "你的 AppID"
}
```

> 不要用测试号。测试号不能正常开通云开发。

## 2. 导入项目并开通云开发

1. 打开微信开发者工具。
2. 「导入项目」→ 选择 `huitiji-mp` 项目根目录。
3. AppID 使用你自己的小程序 AppID。
4. 点击开发者工具左上角「云开发」。
5. 新建云环境，复制环境 ID，形如：`cloud1-xxxxxxx`。

然后打开 `miniprogram/app.js`，确认：

```js
env: 'cloud1-xxxxxxx'
```

如果暂时没有填写环境 ID，代码会尝试使用默认云环境初始化；但正式上线前必须填成自己的环境 ID。

## 3. 数据库集合

在「云开发 → 数据库」中新建以下集合：

| 集合 | 用途 | 权限 |
|---|---|---|
| `wrongs` | 错题记录 | 仅创建者可读写 |
| `books` | 错题本 | 仅创建者可读写 |
| `papers` | 组卷记录 | 仅创建者可读写 |
| `users` | 用户档案/VIP 状态 | 仅创建者可读写 |
| `messages` | 消息中心 | 仅创建者可读写 |
| `vipOrders` | VIP 订单占位 | 仅创建者可读写 |

云存储权限也建议设置为：**仅创建者可读写**。

## 4. 推荐索引

在对应集合的「索引」页面新建这些组合索引。

### `wrongs`

| 索引名建议 | 字段 |
|---|---|
| `idx_owner_grade_subject_time` | `_openid:1, grade:1, subject:1, createdAt:-1` |
| `idx_owner_grade_book_time` | `_openid:1, grade:1, bookId:1, createdAt:-1` |
| `idx_owner_grade_base_time` | `_openid:1, gradeBase:1, createdAt:-1` |
| `idx_owner_practice_time` | `_openid:1, lastPracticeAt:-1` |

### `books`

| 索引名建议 | 字段 |
|---|---|
| `idx_owner_grade_sort_time` | `_openid:1, grade:1, sort:1, createdAt:-1` |
| `idx_owner_name` | `_openid:1, name:1` |

### `papers`

| 索引名建议 | 字段 |
|---|---|
| `idx_owner_grade_time` | `_openid:1, grade:1, createdAt:-1` |
| `idx_owner_subject_time` | `_openid:1, subject:1, createdAt:-1` |

### 其他集合

| 集合 | 字段 |
|---|---|
| `messages` | `_openid:1, read:1, createdAt:-1` |
| `users` | `_openid:1` |
| `vipOrders` | `_openid:1, status:1, createdAt:-1` |

## 5. 必部署云函数

在开发者工具里展开 `cloudfunctions/`，右键以下目录，选择：

**上传并部署：云端安装依赖**

必须部署：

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

说明：

- `common` 是共享代码目录，不需要作为云函数单独部署。
- `aiAnalyzeWrong` 是增强能力，可以后面再部署。
- 当前项目不使用 OCR，`ocrImage` 不需要部署。

## 6. 可选增强能力

### OCR

当前项目不使用 OCR：保存错题后不会调用 `ocrImage`，也不会写入新的 `ocrText`。

因此不需要配置腾讯云 OCR 密钥，不需要部署 `ocrImage`。搜索仍会匹配标题、科目、标签、AI 讲题结果；旧数据里已有的 `ocrText` 会继续兼容。

### AI 讲题：`aiAnalyzeWrong`

不配置也能正常使用主流程。配置后，详情页可以使用 AI 讲题。

云函数环境变量：

```env
OPENAI_API_KEY=你的 API Key
OPENAI_BASE_URL=https://api.openai.com/v1
OPENAI_MODEL=gpt-4o-mini
```

如果你使用 OpenAI 兼容代理，把 `OPENAI_BASE_URL` 改成你的代理地址即可。

### 试卷擦除：`eraseHandwriting`

默认使用 `jimp` 基础擦除，不配置第三方 API 也能运行。

如需更强效果，可配置百度智能云：

```env
ERASE_PROVIDER=baidu
BAIDU_API_KEY=你的百度 API Key
BAIDU_SECRET_KEY=你的百度 Secret Key
```

## 7. 年级字段规则

新保存的错题会写入：

| 字段 | 示例 | 用途 |
|---|---|---|
| `grade` | `高一上` | 精确过滤 |
| `gradeBase` | `高一` | 年级聚合 |
| `term` | `上学期` | 展示/归档 |

大学、考研、公务员等没有学期语义的分类，会保存成：

```json
{
  "grade": "大二",
  "gradeBase": "大二",
  "term": ""
}
```

用户在任一页面切换年级后，首页数量、错题本、文档页、搜索、组卷、分析都会按这个全局年级过滤。

## 8. 最小上线验证

不配置 OCR，仅可选配置 AI 的情况下，至少确认这些流程可用：

1. 打开小程序，能正常进入首页。
2. 拍照或从相册选图。
3. 框选错题。
4. 选择科目、年级、学期。
5. 保存后进入对应错题本。
6. 切换年级后，首页数量和错题列表同步变化。
7. 搜索当前年级错题。
8. 勾选错题并组卷。
9. 生成预览链接。
10. 注销账号能清理用户数据。

## 9. 常见问题

### 云开发按钮点不开

通常是项目结构或 AppID 问题。确认：

- `project.config.json` 里有 `"miniprogramRoot": "miniprogram/"`
- `project.config.json` 里有 `"cloudfunctionRoot": "cloudfunctions/"`
- 使用的 AppID 是正式小程序 AppID，不是测试号。

### AI 提示未配置

这是正常的。未配置 API Key 时，主流程不会受影响，只是 AI 讲题不可用。OCR 当前不使用。

### 搜索不到题干文字

当前项目不使用 OCR。搜索主要匹配标题、科目、标签、AI 讲题结果。

### 生成的链接过期

云存储临时链接有有效期。过期后重新点击生成即可。
