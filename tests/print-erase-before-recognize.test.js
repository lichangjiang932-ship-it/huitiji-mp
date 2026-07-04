// tests/print-erase-before-recognize.test.js
// 组卷页「AI 识别」补图形前，先按需自动去手写：让 AI 在干净图上定位、组卷裁干净几何图。
// print.js 依赖 wx 运行时无法直接 require，故用源码字面量静态校验（同 extract-rename-coverage 风格）。
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(
  path.join(__dirname, '..', 'miniprogram', 'packageTool', 'print', 'print.js'), 'utf8');

// 1) aiRecognize 里调了 eraseHandwriting
assert.ok(/eraseHandwriting/.test(src), 'print.js 应调用 eraseHandwriting（补图形前去手写）');

// 2) 去手写在 aiAnalyzeWrong 之前（位置断言：erase 的 call 出现在 analyze 的 call 之前）
const eraseIdx = src.indexOf("C.call('eraseHandwriting'");
const analyzeIdx = src.indexOf("C.call('aiAnalyzeWrong'");
assert.ok(eraseIdx > 0 && analyzeIdx > 0, '两个云函数调用都应存在');
assert.ok(eraseIdx < analyzeIdx, '去手写应在 aiAnalyzeWrong 之前（先拿干净图再定位）');

// 3) 按需触发：仅「无 erasedFileID 且 needsFigure 且有 imageFileID」才去手写（省额度）
assert.ok(/!w\.erasedFileID\s*&&\s*needsFigure\(w\)\s*&&\s*w\.imageFileID/.test(src),
  '去手写应仅在「无去手写图 且 需要图形 且 有原图」时触发');

// 4) fail-open：去手写失败要被 catch 吞掉、不阻断识别
const eraseBlock = src.slice(eraseIdx - 200, eraseIdx + 400);
assert.ok(/catch\s*\(_\)\s*\{[^}]*\}/.test(eraseBlock), '去手写失败应 fail-open（catch 静默降级）');

// 5) 成功拿到 erasedFileID 要更新 w.erasedFileID，使后续 useErased 走去手写图
assert.ok(/w\.erasedFileID\s*=\s*er\.erasedFileID/.test(src),
  '去手写成功应把 erasedFileID 挂回 w，供后续用去手写图定位');

// 6) 传 wrongId → eraseHandwriting 会把 erasedFileID 写回该题记录（组卷再用）
assert.ok(/eraseHandwriting',\s*\{\s*fileID:\s*w\.imageFileID,\s*wrongId:\s*w\._id\s*\}/.test(src),
  '应传 wrongId 让 eraseHandwriting 回写 erasedFileID 到记录');

// ===== 「图形去手写」开关：选择权交给用户 =====
// 7) 去手写受 this.data.figureErase 开关闸门
assert.ok(/this\.data\.figureErase\s*&&\s*!w\.erasedFileID\s*&&\s*needsFigure\(w\)/.test(src),
  '去手写应受 figureErase 开关控制（关时跳过去手写、用原图裁）');

// 8) figureErase 走完整设置生命周期：默认值 / toggle / 指纹 / 持久化
assert.ok(/figureErase:\s*true/.test(src), 'data 应有 figureErase:true 默认（默认开，更美观）');
assert.ok(/toggleFigureErase\s*\(\)/.test(src), '应有 toggleFigureErase 开关方法');
assert.ok(/figureErase:\s*this\.data\.figureErase/.test(src),
  '_settingsSig / persistSettings 应含 figureErase（拨开关后 exportHash 变、PDF 重生成）');
assert.ok(/figureErase:\s*s\.figureErase\s*!==\s*false/.test(src),
  'loadPaper 应从 settings 读 figureErase（默认开，仅显式关过才关）');

// 9) print.wxml 有「图形去手写」开关 UI
const wxml = fs.readFileSync(
  path.join(__dirname, '..', 'miniprogram', 'packageTool', 'print', 'print.wxml'), 'utf8');
assert.ok(/图形去手写/.test(wxml) && /bindchange="toggleFigureErase"/.test(wxml),
  'print.wxml 应有「图形去手写」开关');

console.log('print erase-before-recognize ok');
