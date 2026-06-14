# 错题匠小程序部署指南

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

云环境 ID 不在 `app.js` 里硬编码，由 `scripts/set-env.js` 生成的 `miniprogram/env.local.js`（git-ignored）提供：

```bash
node scripts/set-env.js status   # 查看当前环境
node scripts/set-env.js prod     # 切到生产环境（envId 维护在 set-env.js 顶部 ENVS 表）
```

## 3. 开通云开发

1. 在微信开发者工具左上角点击「云开发」。
2. 新建环境。
3. 复制环境 ID。
4. 填入 `scripts/set-env.js` 顶部 `ENVS.prod.envId`，并同步 `cloudbaserc.json` 的 `envId`。
5. 运行 `node scripts/set-env.js prod` 重新生成 `miniprogram/env.local.js`。

正式上线前不要留空环境 ID。

## 4. 创建数据库集合

**推荐一键脚本**（集合 + 索引 + 权限一次建齐，幂等可重跑）：

```powershell
$env:TENCENTCLOUD_SECRETID  = "AKIDxxx"   # https://console.cloud.tencent.com/cam/capi
$env:TENCENTCLOUD_SECRETKEY = "yyy"
node scripts/init-db.js                    # envId 读 cloudbaserc.json
```

完整集合清单见 `scripts/db-schema.js`（12 个：下面 6 个核心 + reports + 5 个内部集合）。

手动路线：在「云开发 → 数据库」中新建：

- `wrongs`
- `books`
- `papers`
- `users`
- `messages`
- `vipOrders`

权限全部设置为：**仅创建者可读写**。

云存储权限保持默认：**所有用户可读，仅创建者可读写**。
（预设封面图放在 `images/` 由管理员上传，需要所有用户可读才能签出临时链接；用户自己上传的错题图、自定义封面创建者就是本人，不受影响。若改成「仅创建者可读写」，预设封面将全员不可见。）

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

必部署（22 个，即 `cloudfunctions/` 下除 `common` 外全部目录）：

- `quickstart`
- `addWrong`
- `delWrong`
- `updateWrong`
- `updateWrongMany`
- `moveWrong`
- `bookOps`
- `listMine`
- `searchWrongs`
- `composeAndSave`
- `generatePaper`
- `delPaper`
- `markRead`
- `setProfile`
- `syncStreak`
- `secCheck`
- `deleteAccount`
- `vipOrder`
- `eraseHandwriting`
- `cleanupExpiredExports`
- `migrateGrade`
- `aiAnalyzeWrong`（AI 讲题/复习计划；未配环境变量时返回 ai_not_configured，主流程不受影响）

当前项目不使用 OCR。

不要把 `common` 当成云函数部署，它是共享代码目录（改 `common/lib/` 后先 `npm run sync` 再部署各函数）。

## 7. 可选环境变量

### AI 讲题 / AI 复习计划

云函数：`aiAnalyzeWrong`（在云开发控制台 → 云函数 → aiAnalyzeWrong → 配置 → 环境变量）

首选（小米 MiMo，详见 `XIAOMI_MIMO_SETUP.md`）：

```env
XIAOMI_MIMO_API_KEY=你的 API Key
XIAOMI_MIMO_BASE_URL=https://api.xiaomimimo.com/v1
XIAOMI_MIMO_MODEL=mimo-v2.5
```

或任意 OpenAI 兼容服务：

```env
OPENAI_API_KEY=你的 API Key
OPENAI_BASE_URL=https://api.openai.com/v1
OPENAI_MODEL=gpt-4o-mini
```

可选调节：

```env
AI_REVIEW_DAILY_LIMIT=5        # AI 复习计划每日配额（默认 5）
AI_PRACTICE_DAILY_LIMIT=3      # AI 举一反三每日配额（默认 3）
REVIEW_PLAN_REQUIRE_VIP=1      # 复习计划仅 VIP 可用（默认不限制）
```

### VIP 真支付（微信小程序虚拟支付）

云函数：`vipOrder`。不配置时 vip 页保持「体验版（免费开通）」；配齐后自动切换为 `wx.requestVirtualPayment` 真支付。完整启用步骤（后台道具创建、消息推送绑定等）见 `docs/MIGRATION_NEW_ENV.md` 第 7 节。

```env
XPAY_OFFER_ID=虚拟支付后台的offerId
XPAY_APPKEY=现网AppKey
XPAY_APPKEY_SANDBOX=沙箱AppKey
XPAY_ENV=0                  # 0 现网 / 1 沙箱联调
WX_APPSECRET=小程序AppSecret
XPAY_PRICE_EIGHTEEN=16800   # 三档价格（单位：分，¥168=16800），须与后台道具价一致
XPAY_PRICE_YEAR=16800       # ¥168
XPAY_PRICE_SEASON=5800      # ¥58
```

### 全功能会员门禁（2026-06-12 商业模式）

全部功能性云函数默认要求「会员或 3 天试用期内」（`_shared/vip-gate.js`，规则见 `docs/MIGRATION_NEW_ENV.md` 第 9 节）。无需配置即生效；线上紧急放行时给对应云函数设：

```env
VIP_GATE_DISABLED=1   # 急停：对该函数关闭会员门禁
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
