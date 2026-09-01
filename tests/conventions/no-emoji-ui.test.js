// 用户界面统一使用项目线性图标或 CSS 图形，避免系统 Emoji 字体造成风格漂移。
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '../..', 'miniprogram');
const emojiLike = /[\u2600-\u27BF\uFE0F]|[\uD800-\uDBFF][\uDC00-\uDFFF]/;
const failures = [];

function walk(dir) {
  for (const name of fs.readdirSync(dir)) {
    const file = path.join(dir, name);
    const stat = fs.statSync(file);
    if (stat.isDirectory()) walk(file);
    else if (file.endsWith('.wxml')) {
      const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
      lines.forEach((line, index) => {
        if (emojiLike.test(line)) failures.push(`${path.relative(root, file)}:${index + 1}`);
      });
    }
  }
}

walk(root);
assert.deepStrictEqual(failures, [], `WXML 中禁止直接使用 Emoji/装饰符号：${failures.join(', ')}`);

console.log('no emoji ui ok');
