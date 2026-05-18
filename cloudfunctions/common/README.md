# 云函数公共模块

本目录存放各云函数共享的工具代码。

## 使用方式

在各云函数的 `package.json` 中添加：

```json
{
  "dependencies": {
    "common": "file:../common"
  }
}
```

然后在代码中：

```js
const { init, getOpenid, ok, fail, checkOwner } = require('common');
init();
const openid = getOpenid();
```

> 注意：微信开发者工具上传部署时，需确保 `common` 目录已被正确打包。若出现模块找不到，可暂时将 `common/index.js` 的内容复制到对应云函数内。
