import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkoutFields, generateCheckMacValue, parseForm, positiveAmount, queryTrade, readPaymentConfig, taiwanTradeDate, verifyCheckMacValue } from '../src/payments/ecpay.js';

const config = { environment: 'stage', merchantId: '3002607', hashKey: 'pwFHCqoQZGmho4w6', hashIv: 'EkRm7iFT261dpevs',
  returnUrl: 'https://callback.example.com/api/payments/ecpay/notify', appOrigin: 'http://127.0.0.1:5173' };
// 將官方知識庫公開向量保留於測試 fixture，乾淨 checkout 不依賴本機 .ecpay-skill。
const vectors = JSON.parse(readFileSync(new URL('./fixtures/ecpay-checkmacvalue.json', import.meta.url), 'utf8')).vectors;
for (const vector of vectors.filter(value => value.method === 'SHA256' && !value.name.includes('E-Ticket') && value.params)) {
  test(`官方知識庫簽章向量：${vector.name}`, () => {
    const keys = { hashKey: vector.hashKey, hashIv: vector.hashIV };
    assert.equal(generateCheckMacValue(vector.params, keys), vector.expected);
    assert.equal(verifyCheckMacValue({ ...vector.params, CheckMacValue: vector.expected }, keys), true);
  });
}
test('通知不能省略空欄位，簽章篡改及錯誤長度必須拒絕', () => {
  const params = { MerchantID: '3002607', CustomField1: '', ItemName: "中文 ~ ' + &" };
  const CheckMacValue = generateCheckMacValue(params, config);
  assert.equal(verifyCheckMacValue({ ...params, CheckMacValue }, config), true);
  assert.equal(verifyCheckMacValue({ ...params, CheckMacValue: 'x' }, config), false);
  assert.equal(verifyCheckMacValue({ ...params, MerchantID: 'wrong', CheckMacValue }, config), false);
  assert.notEqual(generateCheckMacValue({ MerchantID: params.MerchantID, ItemName: params.ItemName }, config), CheckMacValue);
});
test('表單解析保留字串、加號與空欄位，拒絕重複欄位及錯誤編碼', () => {
  assert.deepEqual({ ...parseForm('RtnCode=1&CustomField1=&ItemName=%E4%B8%AD%E6%96%87%2B+A') }, { RtnCode: '1', CustomField1: '', ItemName: '中文+ A' });
  for (const body of ['RtnCode=1&RtnCode=2', 'RtnCode=1&rtncode=2', 'A=%ZZ', 'A=%FF', '__proto__=1']) assert.throws(() => parseForm(body));
  for (const value of ['0', '-1', '1.5', '1e2', ' 100', '100x', '0100']) assert.throws(() => positiveAmount(value));
});
test('設定預設關閉，啟用後只允許測試環境與公開 HTTPS 通知', () => {
  assert.equal(readPaymentConfig({}), null);
  const env = { ECPAY_ENABLED: 'true', ECPAY_ENV: 'stage', ECPAY_MERCHANT_ID: '3002607', ECPAY_HASH_KEY: config.hashKey,
    ECPAY_HASH_IV: config.hashIv, ECPAY_RETURN_URL: config.returnUrl, APP_PUBLIC_URL: config.appOrigin };
  assert.equal(readPaymentConfig(env).appOrigin, config.appOrigin);
  for (const patch of [{ ECPAY_ENV: 'production' }, { ECPAY_HASH_KEY: '' }, { ECPAY_HASH_KEY: 'wrong' },
    { ECPAY_HASH_IV: ' EkRm7iFT261dpevs' }, { ECPAY_HASH_KEY: 'HashKey=pwFHCqoQZGmho4w6' },
    { ECPAY_RETURN_URL: 'http://localhost:8787/api/payments/ecpay/notify' },
    { ECPAY_RETURN_URL: 'https://example.com:8787/api/payments/ecpay/notify' }, { APP_PUBLIC_URL: 'https://example.com/path' }]) {
    assert.throws(() => readPaymentConfig({ ...env, ...patch }));
  }
});
test('建單使用台灣時間，付款表單只有簽章不包含金鑰', () => {
  assert.equal(taiwanTradeDate(new Date('2026-12-09T18:01:02Z')), '2026/12/10 02:01:02');
  const fields = checkoutFields({ id: 'test', totalAmount: 100, item: { name: '測試商品' } }, { merchantTradeNo: 'OD123' }, config);
  assert.equal(fields.TotalAmount, '100');
  assert.equal(fields.ChoosePayment, 'Credit');
  assert.equal(verifyCheckMacValue(fields, config), true);
  assert.equal(JSON.stringify(fields).includes(config.hashKey), false);
});
test('查單以表單傳 Unix 秒數，驗證回應簽章、金額及編號', async () => {
  const attempt = { merchantId: '3002607', environment: 'stage', merchantTradeNo: 'OD123', amount: 100 };
  const result = { MerchantID: '3002607', MerchantTradeNo: 'OD123', TradeNo: '123', TradeAmt: '100', TradeStatus: '1' };
  const mock = async (url, options) => {
    assert.equal(url, 'https://payment-stage.ecpay.com.tw/Cashier/QueryTradeInfo/V5');
    const sent = parseForm(options.body);
    assert.equal(sent.TimeStamp.length, 10);
    assert.equal(verifyCheckMacValue(sent, config), true);
    return new Response(new URLSearchParams({ ...result, CheckMacValue: generateCheckMacValue(result, config) }));
  };
  assert.equal((await queryTrade(attempt, config, mock)).TradeStatus, '1');
  await assert.rejects(queryTrade({ ...attempt, amount: 200 }, config, mock));
  await assert.rejects(queryTrade(attempt, config, async () => new Response('error', { status: 403 })), error => error.retryAfterMs === 1800000);
});
