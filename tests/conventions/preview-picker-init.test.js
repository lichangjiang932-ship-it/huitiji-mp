// 校验 preview.js onLoad 会调用 initPickerDefaults 注入 picker 初值（修 Bug #1）
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '../../miniprogram/pages/preview/preview.js'), 'utf8');
const flowSrc = fs.readFileSync(path.join(__dirname, '../../miniprogram/pages/preview/helpers/flow.js'), 'utf8');

assert.ok(/initPickerDefaults/.test(src), 'preview.js should declare initPickerDefaults');
assert.ok(/this\.initPickerDefaults\(/.test(src), 'preview.js onLoad should call initPickerDefaults');
// P3-3: 以下两项拆到 helpers/flow.js fetchPickerDefaults
assert.ok(/books'\)\.doc\(bookId\)/.test(src + flowSrc), 'initPickerDefaults should read book by bookId');
assert.ok(/G\.getGrade\(\)/.test(src + flowSrc), 'initPickerDefaults should fall back to global grade');

// subject-picker 默认值改为「语文 / 七年级」
const pickerSrc = fs.readFileSync(path.join(__dirname, '../../miniprogram/components/subject-picker/index.js'), 'utf8');
assert.ok(/'\u8bed\u6587'/.test(pickerSrc), 'subject-picker default should fall back to 语文');
assert.ok(/'\u4e03\u5e74\u7ea7'/.test(pickerSrc), 'subject-picker should include 七年级');
assert.ok(!/'\u521d\u4e00'/.test(pickerSrc), 'subject-picker should drop legacy 初一');
console.log('preview picker init ok');
