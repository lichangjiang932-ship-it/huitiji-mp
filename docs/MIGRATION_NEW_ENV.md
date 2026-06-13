# 新环境迁移清单（2026-06-11：bucao-mp → huitiji）

| 项 | 旧 | 新 |
| --- | --- | --- |
| 项目路径 | `D:\destok\error notebook\bucao-mp` | `D:\destok\huitiji` |
| AppID | `wx0d38e5fc47689cdc` | `wxfdd9959aaa54c45c` |
| 云环境 ID | `cloud1-7g56gaj702c99bfd` | `cloud1-d1g5fya62f7319918` |

旧项目目录与旧云环境**完全未动**，可随时回看。

## 代码侧已完成（无需重做）

- `project.config.json` / `project.private.config.json`：新 AppID、项目名 `huitiji`、目录已扁平化到 `D:\destok\huitiji` 根。
- `scripts/set-env.js` `ENVS.prod.envId` → 新环境；`miniprogram/env.local.js` 已重新生成指向新环境。
- `cloudbaserc.json` `envId` → 新环境（`init-db.js`、tcb CLI 默认从这里读）。
- 文档/脚本注释里的旧环境 ID 已全部替换（`cloudfunctions/README.md`、`SCHEMA.md` 索引链接、`RELEASE_NOTES.md`、`scripts/init-db.js`、`scripts/deploy-all.sh`、`docs/archive/CLOUD_BACKEND_DEPLOY_CURRENT.md`）。`AUDIT*.md` 是历史审计记录，保留原样。
- 预设封面 fileID 单源化到 `miniprogram/utils/cloud-assets.js`（旧环境的 cloud:// 地址已移除，未配置前自动降级，见下面第 6 步）。
- 云函数代码**零改动**：全部 `cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })`，自动跟随小程序侧环境。

## 你需要在控制台做的（按顺序）

### 1. 重新打开项目

微信开发者工具删掉旧的项目入口，导入 `D:\destok\huitiji`（AppID 会自动读到 `wxfdd9959aaa54c45c`）。确认右上角「云开发」进得去且环境是 `cloud1-d1g5fya62f7319918`。

**服务器域名（新 AppID 必配，否则真机图片缓存/下载全挂）**：[mp.weixin.qq.com](https://mp.weixin.qq.com) → 开发 → 开发管理 → 开发设置 → 服务器域名：

- **downloadFile 合法域名**加：`https://636c-cloud1-d1g5fya62f7319918-1442474703.tcb.qcloud.la`（新环境云存储 CDN 域名，即 fileID bucket + `.tcb.qcloud.la`）
- request 合法域名确认有 `https://tcb-api.tencentcloudapi.com`（开通云开发时一般自动加）

改完回开发者工具：详情 → 域名信息 → 刷新，重新编译。开发期可临时勾「不校验合法域名」，**上线前必须配好**。

### 2. 创建数据库集合 + 索引 + 权限（一键）

拿腾讯云 API 密钥（<https://console.cloud.tencent.com/cam/capi>，用注册新小程序的那个腾讯云/微信主体账号），然后：

```powershell
$env:TENCENTCLOUD_SECRETID  = "AKIDxxx"
$env:TENCENTCLOUD_SECRETKEY = "yyy"
node scripts/init-db.js
```

一条命令建齐：**12 个集合**（wrongs/books/papers/users/messages/reports + 6 个内部集合，清单 `scripts/db-schema.js`）+ **20 个索引** + 权限全部设为「仅创建者可读写」。幂等，重跑无害。哪个集合权限设置失败会单独提示，到控制台手动补即可。

不想拿密钥也可以全手动：控制台逐个建集合（清单同上）+ 按 `cloudfunctions/SCHEMA.md` 建索引 + 权限逐个选「仅创建者可读写」。

### 3. 本地校验

```bash
npm run sync   # common/lib → 各云函数 _shared，保证部署的是同一份共享代码
npm test       # check-sync + lint + 全部单测
```

### 4. 部署 22 个云函数

开发者工具 `cloudfunctions/` 下除 `common` 外每个目录右键 →「上传并部署：云端安装依赖」。清单见 `DEPLOY.md` 第 6 节。

### 5. 配置 aiAnalyzeWrong 环境变量

云开发控制台 → 云函数 → `aiAnalyzeWrong` → 配置 → 环境变量：`XIAOMI_MIMO_API_KEY` / `XIAOMI_MIMO_BASE_URL` / `XIAOMI_MIMO_MODEL`（或 `OPENAI_*`），可选配额变量见 `DEPLOY.md` 第 7 节。不配也行——AI 功能会友好提示未配置，主流程不受影响。

### 6. 预设封面图（5 张）——✅ 已完成（2026-06-11）

5 张图已上传到新环境 `images/`，`miniprogram/utils/cloud-assets.js` 的 `PRESET_BUCKET` 已填
`cloud://cloud1-d1g5fya62f7319918.636c-cloud1-d1g5fya62f7319918-1442474703`。

唯一注意：存储权限保持默认 **所有用户可读，仅创建者可读写**（预设图需要全员可读；改成「仅创建者可读写」预设封面将全员不可见）。

### 7. 虚拟支付（VIP 真支付，2026-06-11 已接入代码）

代码已完成：`vipOrder` 接入 `wx.requestVirtualPayment`（道具直购）+ 服务端查单验证 + `xpay_goods_deliver_notify` 发货推送处理；前端 vip 页按云端 `configured` 自动在「体验版（免费）/ 真支付」间分流。**环境变量配齐前一切保持体验版现状，不影响上线其他功能。**

启用步骤（小程序管理后台 → 功能 → 虚拟支付）：

1. **基础配置**：记下 `offerId`、现网 `AppKey`、沙箱 `AppKey`。
2. **道具管理**：创建并发布 3 个道具（发布后约 10 分钟生效，未生效下单报 -15014）：

   | 道具 ID（必须一字不差） | 对应套餐 | 价格（2026-06-12 用户定价） |
   | --- | --- | --- |
   | `vip_eighteen` | 1年半会员 | ¥168 |
   | `vip_year` | 1年会员 | ¥168 |
   | `vip_season` | 季度会员 | ¥58 |

3. **二级商户进件**完成（未完成下单报 -15008）。
4. **vipOrder 云函数环境变量**（云开发控制台 → 云函数 → vipOrder → 配置，保存即生效）：

   ```env
   XPAY_OFFER_ID=你的offerId
   XPAY_APPKEY=现网AppKey
   XPAY_APPKEY_SANDBOX=沙箱AppKey
   XPAY_ENV=1                  # 联调用沙箱；上线改 0（iOS 不支持沙箱）
   WX_APPSECRET=小程序AppSecret  # code2Session 取 session_key + stable_token 取调用凭证
   XPAY_PRICE_EIGHTEEN=16800   # ⚠️ 单位是「分」：¥168 = 16800。必须与后台道具价格一致（不一致报 -15013）
   XPAY_PRICE_YEAR=16800       # ¥168
   XPAY_PRICE_SEASON=5800      # ¥58
   ```

   ⚠️ AppKey/AppSecret 是密钥，只进云函数环境变量，不要写进代码/提交到 git。
5. **消息推送绑定**（发货主链路）：云开发控制台 → 设置 → 消息推送 → 添加：消息类型 `event`、事件类型 `xpay_goods_deliver_notify`、数据格式 JSON → 接收云函数选 `vipOrder`。
6. **IP 白名单**：公众平台「开发管理 → 开发设置 → IP 白名单」保持**关闭**——云函数出口 IP 不固定，开启会导致取 access_token 失败、查单/发货确认报错。
7. **重新上传部署 `vipOrder` 云函数**（代码变了；环境变量以后单改不用重传）。
8. 沙箱联调跑通后：`XPAY_ENV` 改 `0`，确认 `XPAY_PRICE_*` 与现网道具价一致，即切真支付。`ALLOW_MOCK_CONFIRM` 无需再管——配置齐后 confirm 自动走真查单，mock 通道退位。

#### 沙箱联调步骤（建议用「真机调试」，模拟器对拉起支付支持不可靠）

1. 开发者工具编译 → 打开 VIP 页：**看到三档价格**（而非「体验版 · 免费开通」）即证明 plans/环境变量链路通；顶部应显示「沙箱测试环境」横幅。
2. 选套餐 → 同意协议 → 立即支付 → 微信拉起收银台（沙箱不真扣款）→ 支付。
3. 成功后应跳转 VIP 权益页；云开发控制台查 `vipOrders`（status=paid、vipSource=xpay）和 `users`（vip=true、vipExpireAt）。
4. 推送链路验证：故意在支付完成前杀掉小程序 → 重新打开 → users 仍应被推送补发为 VIP（控制台云函数日志可看到 `xpay_goods_deliver_notify` 调用记录）。

#### 支付报错速查（fail 回调的 errCode）

| 错误码 | 含义 | 处理 |
| --- | --- | --- |
| -2 | 用户取消 | 正常，前端已静默 |
| -15005 | 用户态签名 signature 错 | session_key 不新鲜：确认每次支付前 wx.login 取新 code；WX_APPSECRET 是否填对 |
| -15006 | 支付签名 paySig 错 | AppKey 填错或沙箱/现网 Key 与 XPAY_ENV 不匹配 |
| -15007 | session_key 过期 | 重试一次（会重新 wx.login） |
| -15008 | 二级商户进件未完成 | 虚拟支付后台完成进件 |
| -15010 | 道具 productId 未发布 | 后台道具 ID 必须是 vip_eighteen / vip_year / vip_season 且已发布 |
| -15011 | 现网版本 env 只能是 0 | 沙箱（XPAY_ENV=1）只能在开发版/体验版里测，正式版必须切 0 |
| -15013 | goodsPrice 价格错误 | XPAY_PRICE_* 与后台道具价格不一致 |
| -15014 | 道具发布未生效 | 等约 10 分钟 |
| -15002 | outTradeNo 重复 | 重新点支付（会新建订单） |

### 8. 冒烟验证

- [ ] 首页打开、同意隐私协议后能拉起会话（quickstart）。
- [ ] 新建错题本 → 拍照 → 框选 → 保存 → 列表可见。
- [ ] 切换年级，首页数量与列表同步变化。
- [ ] 详情页 AI 讲题（配了第 5 步才有）。
- [ ] 组卷保存 `papers`、删除错题清理图片、注销账号。
- [ ] 控制台数据库确认 `wrongs`/`books` 落在**新**环境。
- [ ] VIP：未配支付环境变量时 vip 页显示体验版；配齐后显示价格 → 沙箱下单支付 → `users.vip=true`、订单 `status=paid`、`vipSource='xpay'`。
- [ ] 试用：新账号首次进入 → 首页黄色横幅「免费试用还剩 3 天」；改库把 `users.trialEndAt` 改成过去时间 → 拍题/AI/组卷/搜索弹「试用已结束」、首页橙色横幅；查看/删除/导出仍可用；开通会员后全部恢复。

### 9. 商业模式（2026-06-12 切换：全功能会员 + 3 天试用）

- **规则**：全部功能性操作需要会员；新用户自建档起 **3 天免费试用全部功能**（`users.trialEndAt`，按 openid 一次性，注销落墓碑防重置）。查看/导出/删除自有数据、设置、隐私、注销**永远免费**。
- **服务端硬闸**：`common/lib/vip-gate.js`（已 `npm run sync` 到全部 `_shared/`）。接闸函数：addWrong / updateWrong / updateWrongMany / moveWrong / bookOps(add·rename·reorder) / composeAndSave / generatePaper / eraseHandwriting / aiAnalyzeWrong(全部 op) / searchWrongs。拦截返回 `{ok:false, code:'vip_required'}`。
- **⚠️ 部署：本次必须重新上传全部 22 个云函数**——`_shared/` 共享库全部变更，外加 quickstart / deleteAccount / vipOrder / 上述 10 个函数本体有改动。漏传的函数会因缺 `_shared/vip-gate.js` 而 require 报错。
- **急停开关**：任一函数环境变量 `VIP_GATE_DISABLED=1` 即对该函数放行（线上误杀时先开急停再排查）。
- **前端**：`utils/access.js` 在拍题/组卷/AI/搜索/建本/导出PDF/改错因难度题型等入口提前拦截并引导开通；首页横幅显示试用倒计时/过期引导；会员服务协议在 vip 页可点（`agreement?type=vip`，含试用与退款条款）。
- **复习永久免费**：「会了/还要练」的复习进度推进（updateWrong 仅含复习字段时）豁免门禁——试用结束也能复习已保存错题（兑现承诺）。
- **管理端退款**：`vipOrder` `op:'refund'`（挂 `XPAY_GOODS_ADMINS`，入参 `{orderId|outTradeNo}`）→ query_order 拿可退额 → refund_order → 标订单 refunded + 回收会员。客服收到退款申请后由管理员在云开发控制台云端测试调用。

## 不用做 / 注意

- **用户数据不迁移**：AppID 变了，同一微信用户在新小程序下的 openid 完全不同，旧环境的 `wrongs`/`users` 等数据导过来也对应不上人。当新小程序按全新上线处理。
- 订阅消息模板 ID（`home.js` TMPL_IDS）仍为空守卫状态，新 AppID 下需重新申请模板后再填。
- 切环境以后只改 `scripts/set-env.js` 的 ENVS 表 + 重跑 `node scripts/set-env.js prod`，别处不用动。
