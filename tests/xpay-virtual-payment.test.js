// xpay-virtual-payment.test.js · 虚拟支付（wx.requestVirtualPayment）接入守门
// ① xpay.js 纯函数：HMAC 公式 / signData 契约 / outTradeNo 规则 / 配置分流
// ② index.js 静态契约：推送分支在 openid 闸门前、真 confirm 必经服务端查单、mock 仍受闸门控制
// ③ vip.js 前端契约：canIUse 守卫、wx.login 取 code、signData 原串透传、取消(-2)静默
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

function read(p) { return fs.readFileSync(path.join(__dirname, '..', p), 'utf8'); }
function hmac(key, data) { return crypto.createHmac('sha256', key).update(data, 'utf8').digest('hex'); }

// —— ① xpay.js 纯函数 ——
// 先清环境再 require（验证未配置态）
['XPAY_OFFER_ID', 'XPAY_APPKEY', 'XPAY_APPKEY_SANDBOX', 'XPAY_ENV', 'WX_APPSECRET',
  'XPAY_PRICE_EIGHTEEN', 'XPAY_PRICE_YEAR', 'XPAY_PRICE_SEASON'].forEach(k => delete process.env[k]);
const XPay = require('../cloudfunctions/vipOrder/xpay.js');

assert.strictEqual(XPay.getConfig().configured, false, '无环境变量时 configured 必须为 false（回落体验版）');

// 配齐后 configured=true；XPAY_ENV=1 时选沙箱 AppKey
process.env.XPAY_OFFER_ID = 'offer123';
process.env.XPAY_APPKEY = 'prodKey';
process.env.XPAY_APPKEY_SANDBOX = 'sandboxKey';
process.env.WX_APPSECRET = 'secretX';
process.env.XPAY_PRICE_EIGHTEEN = '12800';
process.env.XPAY_PRICE_YEAR = '9800';
process.env.XPAY_PRICE_SEASON = '3800';
let cfg = XPay.getConfig();
assert.strictEqual(cfg.configured, true, '环境变量配齐后 configured 应为 true');
assert.strictEqual(cfg.env, 0, '默认现网 env=0');
assert.strictEqual(cfg.appKey, 'prodKey', '现网应取 XPAY_APPKEY');
process.env.XPAY_ENV = '1';
cfg = XPay.getConfig();
assert.strictEqual(cfg.env, 1, 'XPAY_ENV=1 应为沙箱');
assert.strictEqual(cfg.appKey, 'sandboxKey', '沙箱应取 XPAY_APPKEY_SANDBOX');
process.env.XPAY_ENV = '0';
cfg = XPay.getConfig();

// HMAC 公式（key/data 顺序不可换：用独立计算的期望值钉死）
assert.strictEqual(XPay.hmacSha256('k1', 'm1'), hmac('k1', 'm1'), 'hmacSha256(key, data) 顺序/hex 输出');
assert.notStrictEqual(XPay.hmacSha256('k1', 'm1'), hmac('m1', 'k1'), 'key 与 data 交换必须产生不同结果');

// outTradeNo：8-32 位纯字母数字，不以 _ 开头（官方约束）
for (let i = 0; i < 20; i++) {
  const no = XPay.buildOutTradeNo();
  assert.ok(/^[A-Za-z0-9]{8,32}$/.test(no), 'outTradeNo 非法: ' + no);
}

// buildClientPayParams：signData 字段契约 + 双签名公式
const pp = XPay.buildClientPayParams(cfg, {
  productId: 'vip_year', priceFen: 9800, outTradeNo: 'htabc12345', attach: 'htabc12345', sessionKey: 'sess_key_1'
});
assert.strictEqual(pp.mode, 'short_series_goods', '道具直购 mode');
const sd = JSON.parse(pp.signData);
assert.deepStrictEqual(Object.keys(sd).sort(),
  ['attach', 'buyQuantity', 'currencyType', 'env', 'goodsPrice', 'offerId', 'outTradeNo', 'productId'],
  'signData 字段集合（官方必填项）');
assert.strictEqual(sd.offerId, 'offer123');
assert.strictEqual(sd.buyQuantity, 1);
assert.strictEqual(sd.currencyType, 'CNY');
assert.strictEqual(sd.goodsPrice, 9800, 'goodsPrice 单位分，需与后台道具价一致');
assert.strictEqual(pp.paySig, hmac('prodKey', 'requestVirtualPayment&' + pp.signData),
  'paySig = HMAC(AppKey, "requestVirtualPayment&"+signData)');
assert.strictEqual(pp.signature, hmac('sess_key_1', pp.signData),
  'signature = HMAC(session_key, signData)');

// 服务端查单/发货 uri（官方路径，带前导斜杠参与签名）
const xpaySrc = read('cloudfunctions/vipOrder/xpay.js');
assert.ok(xpaySrc.includes("'/xpay/query_order'"), '查单 uri 应为 /xpay/query_order');
assert.ok(xpaySrc.includes("'/xpay/notify_provide_goods'"), '发货确认 uri 应为 /xpay/notify_provide_goods');
assert.ok(/stable_token/.test(xpaySrc), 'access_token 应走 stable_token（平滑模式免缓存）');
assert.ok(/path \+ '&' \+ body/.test(xpaySrc), '服务端 pay_sig = HMAC(AppKey, path&body)');
assert.deepStrictEqual(XPay.PAID_STATUSES, [2, 3, 4], '已收款状态：2 已支付/3 发货中/4 已发货');

// —— ② index.js 静态契约 ——
const idx = read('cloudfunctions/vipOrder/index.js');
const deliverPos = idx.indexOf('xpay_goods_deliver_notify');
const openidGuardPos = idx.indexOf("code: 'unauthenticated'");
assert.ok(deliverPos > 0 && openidGuardPos > 0 && deliverPos < openidGuardPos,
  '发货推送分支必须在 openid 闸门之前（推送无用户态）');
assert.ok(/event\.Event === 'xpay_goods_deliver_notify' && event\.MsgType === 'event' && !op/.test(idx),
  '推送分支按报文形状识别（MsgType event 且无业务 op；安全边界是查单验证而非入口判断）');
assert.ok(/XPay\.queryOrder\(/.test(idx), '真支付 confirm/推送必须服务端查单验证');
assert.ok(/not_paid/.test(idx), '未支付应返回 not_paid 而非发权益');
assert.ok(/ALLOW_MOCK_CONFIRM/.test(idx), 'mock 白送通道仍受 ALLOW_MOCK_CONFIRM 闸门');
assert.ok(/grantVipForOrder/.test(idx), '发权益逻辑应单源（mock 与真支付共用）');
assert.ok(/vipSource: source/.test(idx) && /'xpay'/.test(idx) && /'mock_trial'/.test(idx),
  'vipSource 区分真付费与体验');
assert.ok(/op === 'plans'/.test(idx), '应提供 plans op（价格单源在服务端）');
assert.ok(/sess\.openid && sess\.openid !== openid/.test(idx),
  'create 必须校验 loginCode 属于调用者本人');

// —— ③ vip.js 前端契约 ——
const vip = read('miniprogram/packageMore/vip/vip.js');
assert.ok(/canIUse\('requestVirtualPayment'\)/.test(vip), '低版本基础库需 canIUse 守卫');
assert.ok(/wx\.login\(/.test(vip), '支付前需 wx.login 取新 code');
assert.ok(/signData: r1\.payParams\.signData/.test(vip),
  'signData 必须原串透传（服务端 stringify，前端不可重新序列化）');
assert.ok(/errCode === -2/.test(vip), '用户取消(-2)应静默处理');
assert.ok(/op: 'plans'/.test(vip), '页面应从服务端拉套餐价格');

// —— ④ 退款（管理端，2026-06-12 P1）——
const xpaySrcR = read('cloudfunctions/vipOrder/xpay.js');
assert.ok(/refundOrder/.test(xpaySrcR) && xpaySrcR.includes('/xpay/refund_order'),
  'xpay 应有 refundOrder（/xpay/refund_order）');
assert.ok(/op === 'goodsCheck' \|\| op === 'goodsSetup' \|\| op === 'refund'/.test(idx),
  'refund op 必须与 goods 运维 op 共用 XPAY_GOODS_ADMINS 管理员白名单');
// 文件级断言（left_fee / status:'refunded' / vipRevokedAt 均为 handleRefund 独有，足够特异，
// 不依赖脆弱的函数体边界提取，鲁棒于格式/行尾变化）
assert.ok(/async function handleRefund/.test(idx), 'vipOrder 应有 handleRefund 管理端退款');
assert.ok(/left_fee/.test(idx),
  '退款前应 query_order 拿 left_fee（防超额/重复退）');
assert.ok(/status: 'refunded'/.test(idx) && /vipRevokedAt/.test(idx),
  '退款成功后应标订单 refunded 并回收 users.vip（vipRevokedAt）');

// 清理（防御性：run-node-tests 若同进程跑其他文件不受污染）
['XPAY_OFFER_ID', 'XPAY_APPKEY', 'XPAY_APPKEY_SANDBOX', 'XPAY_ENV', 'WX_APPSECRET',
  'XPAY_PRICE_EIGHTEEN', 'XPAY_PRICE_YEAR', 'XPAY_PRICE_SEASON'].forEach(k => delete process.env[k]);

console.log('xpay virtual payment ok');
