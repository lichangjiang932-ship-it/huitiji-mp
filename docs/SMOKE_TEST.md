# 烟雾测试清单（手工 walkthrough）

> 用途：每次发版前在 staging envId 上跑一遍，覆盖核心链路。
> 自动化 smoke-cloud.sh 仅校验云函数可达 / contract，业务全链路需人工。
> 预估耗时：15 ~ 20 分钟（一个测试号一遍）。

---

## 准备
- [ ] 测试机：iOS + Android 各一台（不同分辨率）
- [ ] 测试号：a) 成年用户 b) 儿童（minor）模式用户
- [ ] staging envId 已配置于 `app.js`（不要用生产 envId）
- [ ] 云函数已部署：`bash scripts/smoke-cloud.sh staging`（应全绿）
- [ ] `cloudfunctions/vipOrder` 环境变量 `ALLOW_MOCK_CONFIRM` **未设** 或非 `'1'`
- [ ] `cloudfunctions/generatePaper` 环境变量 `ALLOW_TEMP_URL` **未设** 或非 `'1'`

---

## 链路 1：注册 + 协议
| 步骤 | 操作 | 预期 |
|------|------|------|
| 1 | 首次进入 | 弹隐私协议同意弹窗（含「未满 14 岁请在监护人陪同下使用」告知）；可查看用户协议/隐私政策/儿童隐私政策 |
| 2 | 拒绝协议 | 阻断主功能；可重新弹（POLICY 重弹生效） |
| 3 | 同意协议 | 进入主页。**零打扰**（2026-06-04 产品决策）：无年龄选择 / AI 授权二次勾选；AI 入口对所有用户显示，未成年人保护靠协议告知 + 监护人指导 |

## 链路 2：拍照 → 保存
| 步骤 | 操作 | 预期 |
|------|------|------|
| 1 | shoot 页拍照（横屏 + 竖屏） | 进度条不卡顿 |
| 2 | preview 旋转图片后框选 | 旋转后已有标注不丢失 |
| 3 | 保存到错题本 | 成功返回 wrongId；home 页 +1 |
| 4 | 重复保存同一张 | 不去重报错；新增独立条目（业务允许） |
| 5 | 保存时网络断开 | 友好提示「NET_ERROR」，无白屏 |

## 链路 3：错题列表 + AI 分析
| 步骤 | 操作 | 预期 |
|------|------|------|
| 1 | home 进入错题列表 | 骨架屏不闪回；分页加载平滑 |
| 2 | 切学科 tab | 数据正确切换 |
| 3 | 进入 detail 触发 AI 分析（试用期内/会员） | 返 200/可见解析；零打扰：无年龄 / aiConsent 限制 |
| 4 | 试用结束 + 非会员尝试 AI | `vip_required` 拦（会员门禁，非未成年人闸门） |
| 5 | AI 调用失败 | 配额已扣的部分自动回滚（chargeQuota 原子） |
| 6 | 删除一条错题 | account-guard 校验通过 → 成功 |
| 7 | 注销中用户尝试删除 | code=ACCOUNT_DELETING 拒 |

## 链路 4：组卷 → PDF → 鉴权下载
| 步骤 | 操作 | 预期 |
|------|------|------|
| 1 | 选 ≥3 条错题 → 组卷 | 后端 papers 写入；TOCTOU 已用 atomic |
| 2 | 同时连点 5 次 | 同一日只创建一份（日配额原子）|
| 3 | 生成 PDF | 返 `{ ok, fileID, tempURL: '' }`（tempURL 默认空）|
| 4 | 前端 `wx.cloud.downloadFile({ fileID })` | 走鉴权，仅 owner 可读 |
| 5 | 跨用户用别人 fileID 下载 | 失败（云存储规则 owner-only） |
| 6 | PDF 打开 | 整页有 `wm-cell` 平铺水印（删除外层后题目区也有内嵌一层） |

## 链路 5：注销账号
| 步骤 | 操作 | 预期 |
|------|------|------|
| 1 | settings → 注销账号 | 弹二次确认 |
| 2 | 确认后 | users.deleting=true；deleteAccount 幂等锁触发 |
| 3 | 注销过程中尝试 addWrong / vipOrder | 全部 ACCOUNT_DELETING 拒 |
| 4 | 完成后重登 | 视为新用户重新弹协议 |

## 链路 6：橡皮擦（试卷擦除）
| 步骤 | 操作 | 预期 |
|------|------|------|
| 1 | 首次进入 erase | 强制弹免责 modal（不能跳过）|
| 2 | 顶部常驻 banner | 显示「实验性功能 / 仅本机使用」 |
| 3 | 环境变量 `ERASE_ENABLED` 未设 | 后端 eraseHandwriting 拒（feature flag） |

## 链路 7：限频 + 安全
| 步骤 | 操作 | 预期 |
|------|------|------|
| 1 | searchWrongs kw=单字 | 拒（防全表正则 DoS） |
| 2 | searchWrongs 60s 内 > 上限 | 限频生效（rate_limit 集合多实例可靠） |
| 3 | bookOps reorder 1s 内连点 10 次 | 限流 + dedupe + diff-only 写 |
| 4 | updateWrong 试图改 bookId/subject/grade | 字段越权封堵 |
| 5 | 设置非白名单 BASE_URL | aiAnalyzeWrong 拒（白名单收紧） |

## 链路 8：客服 / 协议联系信息
| 步骤 | 操作 | 预期 |
|------|------|------|
| 1 | settings ICP 备案号 | 读 `contact.js` 单一来源，无占位 |
| 2 | 协议页底部联系方式 | 显示真实 contact，无 `huitiji.example` / `待补充` |

---

## 异常回归（必须各跑一次）
- [ ] 弱网（chrome devtools 模拟 3G）：所有 loading 配对，无白屏
- [ ] 后台杀进程重进：home 骨架不闪回 (booksLoaded)
- [ ] 切换前后台 30 次：无内存泄漏（小程序 perf 面板）
- [ ] 测试号 minor + 大龄数据：grade=K 路径不触发 mascot/share

## 测试号清理
- [ ] 每轮 smoke 完跑 `deleteAccount` 清理，避免污染下次

---

## 结果记录格式（贴回 PR）
```
SMOKE v2.0.0-rc1 @ <envId>
日期：YYYY-MM-DD
机型：iPhone 14 / Mi 13 Ultra
链路 1-8：8/8 通过
异常回归：4/4 通过
失败 / 待跟进：（无 / 列条目）
```
