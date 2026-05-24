// tests/utils-cloud-fmtdate.test.js · Batch B2
// utils/cloud.js 大部分是 wx.cloud 薄封装无法离线测；
// 只对纯函数 fmtDate 加守护测试（多类型 → 统一 ISO + 月日 label）。
// 需要 mock global.getApp 避免 require 时立即崩。

const assert = require('assert');
const path = require('path');

global.getApp = () => ({ globalData: { cloudReady: false, openid: '' } });
global.wx = global.wx || { cloud: {} };

const cloudPath = require.resolve(path.join(__dirname, '..', 'miniprogram', 'utils', 'cloud.js'));
delete require.cache[cloudPath];
const { fmtDate } = require(cloudPath);

// 空值类
assert.deepStrictEqual(fmtDate(null), { iso: '', label: '' });
assert.deepStrictEqual(fmtDate(undefined), { iso: '', label: '' });
assert.deepStrictEqual(fmtDate(0), { iso: '', label: '' });
assert.deepStrictEqual(fmtDate(''), { iso: '', label: '' });

// 各类型
const ref = new Date('2026-03-15T08:30:00.000Z');
const expected = { iso: ref.toISOString(), label: `${ref.getMonth() + 1}月${ref.getDate()}日` };

assert.deepStrictEqual(fmtDate(ref), expected, 'Date 实例');
assert.deepStrictEqual(fmtDate(ref.getTime()), expected, 'Unix ms 数字');
assert.deepStrictEqual(fmtDate('2026-03-15T08:30:00.000Z'), expected, 'ISO 字符串');
assert.deepStrictEqual(fmtDate({ $date: ref.getTime() }), expected, '云 SDK { $date } 对象');

// 解析失败
assert.deepStrictEqual(fmtDate('not-a-date'), { iso: '', label: '' });
assert.deepStrictEqual(fmtDate({ foo: 1 }), { iso: '', label: '' });
assert.deepStrictEqual(fmtDate(NaN), { iso: '', label: '' });

console.log('utils-cloud-fmtdate ok');
