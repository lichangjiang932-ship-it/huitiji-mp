# fix-ai-unescaped-quote · 完成报告

> 修复 huitiji-mp 云函数 `aiAnalyzeWrong` 的真实线上 AI JSON 解析失败 bug：
> 小米 mimo 在 JSON 字符串值里写未转义英文双引号（例 `…符合"是中心对称但不是轴对称"的条件`），
> `JSON.parse` 在字符串中间提前结束，整段崩成 `ai_bad_response`。
> 这与既有的"截断修复"`tryRepairTruncatedJson` 是两类问题，新加一支字符串内部修复，
> 并把 3 处 parse 失败链路用同一个 `tryParseAIJson` DRY 起来。

## 改动文件清单

| 文件 | 变更 | 估算 +/- |
| --- | --- | --- |
| `cloudfunctions/aiAnalyzeWrong/index.js` | 新增 `repairUnescapedQuotes` + `tryParseAIJson`；3 处 parse 失败路径替换为同一辅助；SYSTEM_PROMPT × 3 处强化「字符串内禁用英文双引号，改用「」/『』」 | +128 / −29（净 +99）|
| `tests/ai-json-repair.test.js` | 新文件，6 case 覆盖 | +201 / −0 |

`git diff --stat`：

```
cloudfunctions/aiAnalyzeWrong/index.js | 157 +++++++++++++++++++++++++++------
 1 file changed, 128 insertions(+), 29 deletions(-)
```

加上新文件 `tests/ai-json-repair.test.js`（201 行）。

## `repairUnescapedQuotes` 算法说明（in-string state machine 关键逻辑）

```
输入: AI 原始返回字符串(可能带 ```json 围栏)

1. 去围栏 + 截到首个 { 与末尾 }（与 stripJsonFence 同口径）
2. 若 [first..last+1] 段已合法 → 原样返回, 不改一字
3. 否则单趟扫描, 维护两个状态:
     inStr (bool)   当前指针是否处在字符串值内部
     i (int)        当前下标
   规则:
     a) 不在字符串内:
        - 字符直接拷贝到 out
        - 遇到 "  → inStr = true
     b) 在字符串内:
        - 遇到 \ (反斜杠) → 这是转义序列起点。
            把 \ 和下一字符整体拷贝, i += 2。
            ★ 这条规则天然兼容已正确转义的 \"：因为 " 前的 \ 走了这条分支,
              我们绝不会去 lookahead 那个被转义的 "。
        - 遇到 "  → lookahead 决定真假闭合:
            跳过尾部 ASCII 空白(空格/Tab/\n/\r), 看下一字符:
              ∈ { '', ',', '}', ']', ':' }  → 真闭合, 出字符串
              否则                            → 误用的内嵌引号,
                                                替换为 \" 写入 out, i++ 继续在字符串内
        - 其他字符 → 拷贝
4. 最终 out 再次 JSON.parse:
     成功 → 返回 out
     失败 → 返回 null（不抛, 让 tryParseAIJson 走下一层兜底）
```

关键 lookahead 集合 `{ ',', '}', ']', ':' }` 中 `:` 是为防御未来 key 出现引号（虽然 AI key 一般是 ASCII），保留 safety。

**与 `tryRepairTruncatedJson` 的边界**：
- 截断修复要求"有最后一个 `\",` 锚点"，会**贪心截到锚点处再补 } / ]**，必然丢尾部字段。
- 引号修复要求**字符串本身有闭合 `}`**（否则直接返 null），对真截断不会误命中。
- 所以新 `tryParseAIJson` 把顺序调成：直 parse → **引号修复(无损)** → 截断修复(有损兜底)。
  原方案是反过来的，案例 (a) 会被截断修复"先抢救"，丢掉 `explain` 字段——故意改顺序，理由写在 `tryParseAIJson` 上方注释里。

## 测试覆盖（6 case 实际结果）

```
$ node tests/ai-json-repair.test.js
[aiAnalyzeWrong] BASE_URL not in whitelist: https://api.openai.com/v1   ← 预期: 单测无 env 配置, 加载期 warn
  ok 1 - a) 修复字符串值内未转义英文双引号 (真实线上 raw)
  ok 2 - b) 已正确转义的 \" 原样 parse, 不被误改
  ok 3 - c) 截断 JSON (旧 truncated 路径仍工作)
  ok 4 - d) markdown 围栏 + 内含未转义引号
  ok 5 - e) 完全正常 JSON 走直 parse 分支, 不动结构
  ok 6 - f) 完全无法救的乱码: 返回 ok:false 不抛异常
ai-json-repair ok (6 cases)
```

每 case 关键断言：
- **a** — 真实线上 raw（`title="对称图形与角的计算两题"` / `subject="数学"` / explain 含 `符合"是中心对称但不是轴对称"的条件`）：必须 `ok:true` 且 `truncated:false`（不算截断），3 个字段值正确，`explain` 完整保留到结尾 `，选A。`。
- **b** — 合法 JSON 且字符串含 `\"`（`'单位是 "J" (焦耳)。'`）：直 parse 通过，且单独验 `repairUnescapedQuotes(raw) === raw`（完全不改一字）。
- **c** — 真截断（在字符串中间 EOF）：不抛，若 ok 则 `truncated:true`；再补一个有 `",` 锚点的标准截断，断言至少 `title/subject` 保留 + `knowledge[0]==='a'`（截断本就有损，不强求 `b`）。
- **d** — ```` ```json …{"explain":"…符合"中心对称"特征。"}… ``` ````：剥围栏 + 修引号联动，三字段全对。
- **e** — 完美 JSON：`deepStrictEqual` 整对象，`truncated:false`。
- **f** — 6 种垃圾输入（HTML、未闭合数组、空串、null、undefined、`{"a":}`）：`assert.doesNotThrow`，要么 ok 要么 `ok:false` 且 `typeof raw === 'string'`。

## npm test 输出尾 3 行

```
wrongs cap ok (limit=10000)
xiaomi mimo compatibility ok
All 132 node-style test files passed
```

总数 131 → 132（+1 新测试文件），全绿。`npm run check-sync / check-cf-deps / lint` 也都过了（包含在 `npm test` 里）。

## 偏离任务书的地方

1. **`tryParseAIJson` 的修复顺序与任务书"在 truncated 返回 null 前再试 repairUnescapedQuotes"略有不同**：
   - 任务书的描述顺序是 *直 parse → truncated → unescaped quotes*。
   - 我改成了 *直 parse → unescaped quotes → truncated*。
   - 原因：truncated 修复对真截断有效，但对"完整 + 内嵌引号"的输入会**贪心抢救成功并丢字段**（`lastIndexOf('",')` 锚到 `"subject":"数学",` 后面，把 explain 整段砍掉）。这样 test case (a) 就会拿到一个缺 explain 的对象，但本意是要无损保留全部字段。
   - 引号修复要求字符串本身有闭合 `}`（否则返 null），对真截断不会误命中，所以放前面没有副作用。
   - 该决策的"为什么"以注释形式写在 `tryParseAIJson` 上方。

2. **`_repairUnescapedQuotes` / `_tryParseAIJson` 没加 `NODE_ENV !== 'production'` 守卫**：
   - 同文件的 `_verifyConsent` 是因为它是真实的安全闸门，被生产侧 require 会绕过 chargeOrFail。
   - 但 `_tryRepairTruncatedJson` / `_isAllowedBaseUrl` 本来也是无条件导出（MULTILENS_REVIEW.md 提过这是同类问题，但未修），新加的两个属同类纯函数测试钩子，跟既有 `_tryRepairTruncatedJson` 同等无害。保持一致风格，未额外加守卫。如果后续审计统一收口，可一并 patch。

3. **测试 case (c) 没硬断言截断修复救回某个特定字段**：
   - 因为截断修复策略本就有损，强行断言会写出一个脆弱的 test（依赖 `lastIndexOf` 锚点位置）。
   - 退而求其次：断言"不抛 + 至少救回 title/subject + knowledge 首元素"，对 explain 字段允许丢失。

4. **未触碰 `_shared/`、`wx-server-sdk` 版本、`vipOrder`、新增依赖** —— 按硬约束执行。

---

DONE fix-ai-quote
