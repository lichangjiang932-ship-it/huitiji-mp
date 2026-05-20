# E2E 真机测试清单 · bucao-mp

每次发版前在**真机**（建议安卓 + iOS 各一台）按本清单走完。
☐ = 待测；填日期/结果即视为完成。

---

## 0. 前置准备

- [ ] 切到目标小程序账号
- [ ] 清缓存（开发版菜单 → 清缓存 → 全部）
- [ ] 准备测试图：1 张错题图 + 1 张带手写笔迹的图
- [ ] 网络：常态 WiFi + 弱网（开发者工具网络限制）

---

## 1. 冷启动 / 隐私 / 登录

- [ ] 首启进 onboarding，跳过/完成都能正常进 home
- [ ] 隐私协议弹窗出现一次，同意后下次启动不再弹
- [ ] `wx.cloud.init` 完成（控制台无 cloudReady=false 报错）
- [ ] quickstart 返回 openid（看 storage `user.openid`）
- [ ] 二次启动无白屏，<2s 出 home

---

## 2. 拍照 → 入库（核心路径，不走 OCR）

- [ ] shoot 拍照能裁剪；上传成功；fileID 含当前 openid
- [ ] preview 出现学科/年级 picker，默认值不强制为「政治/高一」
- [ ] 多选错题后入库 → mywrong 列表立即看到
- [ ] **F8 验证**：抓包改 imageFileID 指向他人 fileID 调 addWrong，应返回「fileID 不属于当前用户」
- [ ] **F1 验证**：一次入 5 张错题，后端 RPC 只多一次 updateWrongMany（看控制台日志）
- [ ] **F3 验证**：连续滚动 mywrong 100+ 条，主线程不卡顿（dev tool perf 看 setStorage 调用次数）

---

## 3. detail 详情页

- [ ] 点开有 erasedFileID 的错题，默认显示擦除图
- [ ] **切换按钮** 在原图/擦除间正常切（F-batch 新加）
- [ ] AI 解析按钮：点击后 loading → 出答案 → 刷新页面答案仍在（F2 验证）
- [ ] AI 解析触发后云写失败（断网测）→ toast「云端暂存失败，已存本地」→ 重启 app，详情仍有 AI 结果
- [ ] 删除错题 → mywrong/书本 count 同步少 1

---

## 4. 错题本 book

- [ ] 新建错题本：picker 默认选当前学期，trialLeft 假按钮已删
- [ ] book 内学科 tab 切换生效（不再永远显示全部）
- [ ] book.count 与 wrongs 实际命中数相等

---

## 5. 组卷 papers

- [ ] 新组卷：勾错题 → 生成 → 预览出来
- [ ] 混合年级模式：勾跨年级错题，年级筛选能命中（grade OR gradeBase）
- [ ] **F6 验证**：同 paperId 二次生成 → 云存储里只有最新一份 HTML（看控制台「存储」）
- [ ] **F7 验证**：另一个账号尝试 generatePaper(paperId=别人的) → 「无权限」
- [ ] 打印分页：长卷有正确分页，不串行溢出

---

## 6. VIP

- [ ] 未购买：home/profile 头像区不显示 VIP 标
- [ ] 进 vip 页选套餐 → mock 支付 → 立即跳 vip-privilege
- [ ] 回到 home：VIP 标显示（F5 验证：clearVipCache 生效，5 分钟内即时刷新）
- [ ] **F-α 性能**：home/profile/vip-privilege onShow 不再阻塞等云（首屏 < 500ms）

---

## 7. 擦除 erase

- [ ] 选张含手写图，触发 eraseHandwriting，10s 内出结果
- [ ] **越权测试**：抓包改 fileID 为别人路径 → 「无权限」
- [ ] 多次擦除同一张：旧 erasedFileID 已删（不留孤儿）

---

## 8. 举报 report（F11 新行为）

- [ ] 选类型、填描述、传 1-3 图 → 提交 → toast「已收到」
- [ ] 云开发控制台 `reports` 集合能看到记录
- [ ] 断网状态提交 → toast「已记录，下次联网上报」→ storage `__reports_pending` 有数据

---

## 9. 扫码 scan（F9 新行为）

- [ ] 扫任意二维码 → 弹「扫描结果」+「我知道了」（不再有「查看批改」）

---

## 10. 消息 messages

- [ ] **F10 验证**：home 红点数 = 云端 `messages` 集合 read=false 的总数
- [ ] markRead 后红点立即减少

---

## 11. 账号注销 deleteAccount

- [ ] 走完注销流程，wrongs/papers/books 全部清空
- [ ] 重登后无残留数据

---

## 12. 数据迁移（migrateGrade 上线时一次性）

- [ ] 部署 `migrateGrade`（先把管理员 openid 填入 ADMIN_OPENIDS）
- [ ] 控制台调用 `{ "op": "dry" }` 看 hit 数
- [ ] 调用 `{ "op": "run", "collection": "wrongs", "limit": 500 }` 分批跑
- [ ] dry 再跑一次，hit 应为 0
- [ ] 老用户登录看历史错题年级显示是否正常（'初一' → '七年级'）

---

## 13. 性能 perf 抽查

- [ ] 开发者工具 → Performance Panel 录 10s 首屏：
  - 主线程长任务 < 3 个
  - `setStorageSync` 调用次数 < 20（F3 之前 >100）
  - 总 RPC 数 < 5
- [ ] Network Panel：home onShow 不再串行等 vipOrder
- [ ] 真机长按 mywrong 滚动列表，FPS > 50

---

## 14. 弱网 / 离线

- [ ] 开发者工具切「2G」：home 仍能出 UI（用 VipCache + 本地 wrongList）
- [ ] 彻底离线：所有页面不崩溃；只有 toast 提示而不是空白

---

## 15. 回归 PR #3 五批 32 bug

- [ ] Batch A grade/subject：picker 默认正确
- [ ] Batch B 查询：grade OR gradeBase 都命中
- [ ] Batch C/D：混合卷、mastery、composeAndSave 主线流畅
- [ ] Batch E 安全：越权链路都被拒
- [ ] Batch F：上面 #2/#5/#6/#7/#8/#9/#10 已覆盖

---

## 结果归档

测试完成后保存为 `tests/e2e-records/YYYY-MM-DD-tester.md`，记录：
- 真机型号 + 微信版本
- 不通过项的复现步骤
- 截图/录屏
