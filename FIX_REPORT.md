# FIX_REPORT - 零打扰审查补充修复（2026-06-04）

本轮修复基于已确认的产品规则：

1. 主隐私协议是唯一云能力闸门。
2. 不设置年龄选择、监护人勾选或单独 AI 授权开关。
3. 只有用户主动点击 AI 讲题、AI 出题、试题提取或 AI 复习方案时，相关内容才发送至第三方 AI 服务。
4. 不主动使用 AI 功能时，不向第三方 AI 服务发送错题内容。

隐私协议已升级为 `POLICY_VERSION: 4`，生效日期为 `2026-06-04`。旧版本用户需要重新确认。

## 本轮修复

| 项目 | 修复内容 |
|---|---|
| 隐私真闸门 | 未同意当前协议前不初始化云 SDK、不建立会话、不打卡、不拉 VIP、不重传反馈；同意后走幂等启用入口 |
| 协议一致性 | 删除 `ageGroup` / `aiConsent` 新写入及单独授权、关闭开关、撤回授权等过时文案 |
| 复习调度 | 点击“还要练”不再增加练习次数或拉长复习间隔，改为安排近期重试，也不会误解锁“完全掌握” |
| 弱网反馈 | 反馈截图使用 `{ localPath, fileID }` 队列模型，保留部分上传结果，重传只补缺失图片 |
| 资料同步 | 首次登录和资料编辑共用白名单同步；空字符串可跨设备清除；失败补丁在下次会话自动补发 |
| 头像生命周期 | 新头像上传成功并更新资料后，服务端尽力删除旧的本人头像；上传期间禁止保存临时路径 |
| 多页草稿 | 拍摄图片复制到 `USER_DATA_PATH`，保存当前页、每页编辑快照和路由上下文；普通中断不清草稿 |
| 试卷缓存 | `paperList` 改为持续维护的离线镜像，覆盖列表读取、单卷读取、组卷创建、设置修改和删除 |

## 关键回归测试

- `tests/zero-interruption-privacy-gate.test.js`
- `tests/review-still-practicing.test.js`
- `tests/report-image-retry.test.js`
- `tests/profile-sync-avatar.test.js`
- `tests/preview-draft-persistence.test.js`
- `tests/paper-cache-mirror.test.js`

## 验证

最终验证结果：

```powershell
$env:Path = 'C:\Program Files\Git\bin;' + $env:Path
npm test
git diff --check
```

- `npm test`：通过
- `check-sync`：通过
- `check-cf-deps`：通过
- `eslint --max-warnings 0`：通过
- Node 测试：`113` 个文件全部通过

## 提审前仍需运营方处理

- `miniprogram/utils/contact.js` 中的 `ENTITY_NAME` 仍为占位值，提审前必须填写真实运营主体。
- 云开发数据库、云存储权限及所需索引仍需按 `cloudfunctions/SCHEMA.md` 和 `docs/DEPLOY_CHECKLIST.md` 在控制台确认。
