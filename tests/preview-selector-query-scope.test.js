const assert = require('assert');
const fs = require('fs');
const path = require('path');

function listJsFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).reduce((files, entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return files.concat(listJsFiles(full));
    if (entry.isFile() && entry.name.endsWith('.js')) files.push(full);
    return files;
  }, []);
}

const source = fs.readFileSync(
  path.join(__dirname, '..', 'miniprogram', 'pages', 'preview', 'preview.js'),
  'utf8'
);
const searchCameraSource = fs.readFileSync(
  path.join(__dirname, '..', 'miniprogram', 'pages', 'search-camera', 'search-camera.js'),
  'utf8'
);

assert.ok(
  !/createSelectorQuery\(\)\.in\(this\)/.test(source),
  'Page 级 selector query 不应调用 .in(this)，否则开发者工具会访问不存在的 _getData'
);
assert.ok(
  /createSelectorQuery\(\)\s*\.select\('#annoCanvas'\)/.test(source),
  '涂鸦 Canvas 应使用 Page 默认作用域查询'
);
assert.ok(
  !/createSelectorQuery\(\)\.in\(this\)/.test(searchCameraSource),
  '拍照解题页不应把 Page 实例传给 selector query'
);

const miniprogramRoot = path.join(__dirname, '..', 'miniprogram');
const pageFiles = ['pages', 'packageHelp', 'packageTool', 'packageMore']
  .reduce((files, root) => files.concat(listJsFiles(path.join(miniprogramRoot, root))), [])
  .filter(file => /\bPage\s*\(/.test(fs.readFileSync(file, 'utf8')));
const unsafePages = pageFiles.filter(file =>
  /createSelectorQuery\(\)\s*\.in\(this\)/.test(fs.readFileSync(file, 'utf8'))
);
assert.deepStrictEqual(unsafePages, [], '所有 Page 应使用默认 selector query 作用域');

console.log('preview selector query scope ok');
