// cloudfunctions/vipOrder/xpay.js · 微信小程序虚拟支付（wx.requestVirtualPayment）服务端工具
//
// 签名公式（官方《签名详解》，与 silenceper/wechat、yansongda/pay 等生产 SDK 交叉验证一致）：
//   paySig    = HMAC-SHA256(AppKey, uri + '&' + body)
//               客户端下单时 uri 固定为 'requestVirtualPayment'；
//               服务端 xpay API 时 uri 为带斜杠路径，如 '/xpay/query_order'
//   signature = HMAC-SHA256(session_key, signData)   用户态签名（session_key 原文作 key，不做 base64 解码）
//
// 配置全部走 vipOrder 云函数环境变量（见 docs/MIGRATION_NEW_ENV.md「虚拟支付」节）：
//   XPAY_OFFER_ID         虚拟支付后台「基础配置」的 offerId
//   XPAY_APPKEY           现网 AppKey
//   XPAY_APPKEY_SANDBOX   沙箱 AppKey（XPAY_ENV=1 联调时用）
//   XPAY_ENV              '1' 沙箱 / 其他或缺省 现网（iOS 不支持沙箱）
//   WX_APPSECRET          小程序 AppSecret（code2Session 取 session_key + stable_token 取调用凭证）
//   XPAY_PRICE_EIGHTEEN / XPAY_PRICE_YEAR / XPAY_PRICE_SEASON
//                         三档套餐价格（单位：分），必须与虚拟支付后台已发布道具的价格一致（错误码 -15013）
//
// access_token 用 stable_token 平滑模式（幂等、不互踢、无每日次数额度），因此无需缓存集合。

const crypto = require('crypto');
const https = require('https');

const PAID_STATUSES = [2, 3, 4]; // 订单状态：2 已支付待发货 / 3 发货中 / 4 已发货

function hmacSha256(key, data) {
  return crypto.createHmac('sha256', String(key)).update(String(data), 'utf8').digest('hex');
}

// env: 0 现网 / 1 沙箱。configured=false 时 vipOrder 自动回落体验版（mock）流程。
function getConfig() {
  const env = process.env.XPAY_ENV === '1' ? 1 : 0;
  const appKey = env === 1 ? (process.env.XPAY_APPKEY_SANDBOX || '') : (process.env.XPAY_APPKEY || '');
  const prices = {
    eighteen: parseInt(process.env.XPAY_PRICE_EIGHTEEN, 10) || 0,
    year:     parseInt(process.env.XPAY_PRICE_YEAR, 10) || 0,
    season:   parseInt(process.env.XPAY_PRICE_SEASON, 10) || 0,
    // 单次试卷分析（按次付费，独立于 VIP 套餐）。须与虚拟支付后台道具 paper_analysis_once 价格一致（-15013）。
    paperAnalysis: parseInt(process.env.XPAY_PRICE_PAPER_ANALYSIS, 10) || 0
  };
  const cfg = {
    env,
    offerId: process.env.XPAY_OFFER_ID || '',
    appKey,
    appSecret: process.env.WX_APPSECRET || '',
    prices
  };
  cfg.configured = !!(cfg.offerId && cfg.appKey && cfg.appSecret
    && prices.eighteen > 0 && prices.year > 0 && prices.season > 0);
  // 真支付基础设施就绪（offerId+appKey+appSecret）。单次试卷分析按次付费只依赖这套基础设施
  // + 自己的道具价格，不要求 VIP 三档价齐配（与 configured 解耦）。
  cfg.payInfraReady = !!(cfg.offerId && cfg.appKey && cfg.appSecret);
  // 诊断：缺了哪些环境变量（只回变量名，不回值，安全）。排查「页面一直体验版」用。
  cfg.missing = [];
  if (!cfg.offerId) cfg.missing.push('XPAY_OFFER_ID');
  if (!cfg.appKey) cfg.missing.push(env === 1 ? 'XPAY_APPKEY_SANDBOX (XPAY_ENV=1 沙箱必须配)' : 'XPAY_APPKEY');
  if (!cfg.appSecret) cfg.missing.push('WX_APPSECRET');
  if (!(prices.eighteen > 0)) cfg.missing.push('XPAY_PRICE_EIGHTEEN');
  if (!(prices.year > 0)) cfg.missing.push('XPAY_PRICE_YEAR');
  if (!(prices.season > 0)) cfg.missing.push('XPAY_PRICE_SEASON');
  return cfg;
}

// outTradeNo 官方要求：8-32 位，数字/大小写字母/_-|*@，不能以 _ 开头。
// 这里只用字母数字，'ht' 前缀 + 时间 36 进制 + 随机尾，长约 18 位。
function buildOutTradeNo() {
  return 'ht' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

// 极简 JSON HTTP（vipOrder 只依赖 wx-server-sdk，不引入 node-fetch）
function httpJson(method, url, bodyObj) {
  return new Promise((resolve, reject) => {
    const body = bodyObj ? JSON.stringify(bodyObj) : null;
    const req = https.request(url, {
      method,
      timeout: 8000,
      headers: body ? { 'Content-Type': 'application/json;charset=utf-8', 'Content-Length': Buffer.byteLength(body) } : {}
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        try { resolve(JSON.parse(text)); } catch (e) { reject(new Error('xpay: bad json response: ' + text.slice(0, 200))); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('xpay: request timeout')));
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

// wx.login 的 code 换 session_key（用户态签名需要）。返回 { openid, sessionKey }。
async function code2Session(appid, secret, jsCode) {
  const url = 'https://api.weixin.qq.com/sns/jscode2session'
    + '?appid=' + encodeURIComponent(appid)
    + '&secret=' + encodeURIComponent(secret)
    + '&js_code=' + encodeURIComponent(jsCode)
    + '&grant_type=authorization_code';
  const r = await httpJson('GET', url);
  if (!r || r.errcode || !r.session_key) {
    const err = new Error('code2Session failed: ' + (r && r.errcode) + ' ' + (r && r.errmsg));
    err.code = 'login_failed';
    throw err;
  }
  return { openid: r.openid, sessionKey: r.session_key };
}

// stable_token 平滑模式：重复获取返回同一 token，不使其他 token 失效
async function getStableToken(appid, secret) {
  const r = await httpJson('POST', 'https://api.weixin.qq.com/cgi-bin/stable_token', {
    grant_type: 'client_credential', appid, secret
  });
  if (!r || !r.access_token) {
    throw new Error('stable_token failed: ' + (r && r.errcode) + ' ' + (r && r.errmsg));
  }
  return r.access_token;
}

// 调 xpay 服务端 API（自动二次签名 pay_sig）
async function callXpay(path, bodyObj, appKey, accessToken) {
  const body = JSON.stringify(bodyObj);
  const paySig = hmacSha256(appKey, path + '&' + body);
  const url = 'https://api.weixin.qq.com' + path
    + '?access_token=' + encodeURIComponent(accessToken)
    + '&pay_sig=' + paySig;
  return new Promise((resolve, reject) => {
    const req = https.request(url, {
      method: 'POST',
      timeout: 8000,
      headers: { 'Content-Type': 'application/json;charset=utf-8', 'Content-Length': Buffer.byteLength(body) }
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        try { resolve(JSON.parse(text)); } catch (e) { reject(new Error('xpay: bad json response: ' + text.slice(0, 200))); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('xpay: request timeout')));
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

// 生成 wx.requestVirtualPayment 所需参数（道具直购 short_series_goods）。
// signData 在服务端一次性 stringify，前端原样透传——签名校验的是这个精确字符串。
function buildClientPayParams(cfg, { productId, priceFen, outTradeNo, attach, sessionKey }) {
  const signData = JSON.stringify({
    offerId: cfg.offerId,
    buyQuantity: 1,
    env: cfg.env,
    currencyType: 'CNY',
    productId,
    goodsPrice: priceFen,
    outTradeNo,
    attach: attach || outTradeNo
  });
  return {
    mode: 'short_series_goods',
    signData,
    paySig: hmacSha256(cfg.appKey, 'requestVirtualPayment&' + signData),
    signature: hmacSha256(sessionKey, signData)
  };
}

// 查单。order_id 传业务单号 outTradeNo。返回 { paid, status, raw }。
async function queryOrder(cfg, accessToken, openid, outTradeNo) {
  const r = await callXpay('/xpay/query_order', {
    openid,
    env: cfg.env,
    order_id: outTradeNo
  }, cfg.appKey, accessToken);
  if (!r || r.errcode !== 0) {
    throw new Error('query_order failed: ' + (r && r.errcode) + ' ' + (r && r.errmsg));
  }
  const status = r.order && r.order.status;
  return { paid: PAID_STATUSES.indexOf(status) >= 0, status, raw: r.order || {} };
}

// 退款单号：8-32 位字母数字，'rf' 前缀
function buildRefundNo() {
  return 'rf' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

// 退款（管理端）。refundFee 单位分，需 ≤ 当前可退；reason/reqFrom 见官方枚举（默认 3 其它 / 1 人工客服）。
async function refundOrder(cfg, accessToken, { openid, outTradeNo, refundFee, refundNo, reason = '3', reqFrom = '1' }) {
  const r = await callXpay('/xpay/refund_order', {
    openid,
    env: cfg.env,
    order_id: outTradeNo,
    refund_order_id: refundNo,
    refund_fee: refundFee,
    refund_reason: String(reason),
    req_from: String(reqFrom)
  }, cfg.appKey, accessToken);
  if (!r || r.errcode !== 0) {
    throw new Error('refund_order failed: ' + (r && r.errcode) + ' ' + (r && r.errmsg));
  }
  return r;
}

// 通知米大师已发货（兜底接口；消息推送应答成功时本不需要，失败不阻塞主流程）
async function notifyProvideGoods(cfg, accessToken, outTradeNo) {
  const r = await callXpay('/xpay/notify_provide_goods', {
    order_id: outTradeNo,
    env: cfg.env
  }, cfg.appKey, accessToken);
  if (!r || r.errcode !== 0) {
    throw new Error('notify_provide_goods failed: ' + (r && r.errcode) + ' ' + (r && r.errmsg));
  }
  return true;
}

module.exports = {
  PAID_STATUSES,
  hmacSha256,
  getConfig,
  buildOutTradeNo,
  buildRefundNo,
  code2Session,
  getStableToken,
  callXpay,
  buildClientPayParams,
  queryOrder,
  refundOrder,
  notifyProvideGoods
};
