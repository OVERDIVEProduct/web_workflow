import test from 'node:test';
import assert from 'node:assert/strict';
import { translations, t } from '../src/features/preferences/translations.ts';
import { orderDate, orderMoney, productName, paymentErrorKey, orderStatusKeys } from '../src/features/payments/orderPresentation.ts';
import { matchingProductIds } from '../../api/src/payments/productSearch.js';
import { getTemplateProducts, getTestProduct } from '../../api/src/payments/catalog.js';

test('訂單搜尋名稱涵蓋所有商品的前端中英文顯示', () => {
  const products = [...getTemplateProducts(), getTestProduct()];
  assert.equal(products.length, 4);
  for (const product of products) {
    for (const language of ['zh-TW', 'en']) {
      const displayed = productName(language, product.id, product.name);
      assert.ok(matchingProductIds(displayed).includes(product.id), `${product.id}: ${language} ${displayed}`);
    }
  }
});

test('金流翻譯完整且保留變數及狀態原值', () => {
  for (const key of Object.keys(translations['zh-TW']).filter(k => /^(order|payment)/.test(k))) {
    const en = translations.en[key];
    assert.ok(en && !/\p{Script=Han}/u.test(en), key);
    assert.deepEqual(en.match(/\{\w+\}/g), translations['zh-TW'][key].match(/\{\w+\}/g));
  }
  assert.deepEqual(Object.keys(orderStatusKeys), ['pending_payment', 'payment_confirming', 'paid', 'payment_failed']);
  assert.deepEqual(Object.values(orderStatusKeys).map(key => t('en', key)),
    ['Awaiting payment', 'Confirming payment', 'Paid', 'Payment failed']);
});

test('商品、金額及台北時間只依語系改變顯示', () => {
  assert.equal(productName('en', 'template-mind-map', '心智圖'), 'Mind Map');
  assert.equal(productName('en', 'legacy', '歷史商品'), '歷史商品');
  for (const language of ['zh-TW', 'en']) {
    assert.match(orderDate(language, '2026-03-01T17:15:00Z'), /01:15/);
    assert.equal(orderDate(language, null), '—');
    assert.match(orderMoney(language, 1500, 'TWD'), /1,500$/);
  }
  assert.match(orderMoney('en', 500, 'TWD'), /NT\$|TWD/);
});

test('409 保留個別原因，未知錯誤依操作顯示', () => {
  for (const key of ['paymentOwned', 'paymentAlreadyPaid', 'paymentChecking', 'paymentPrevious', 'paymentUnlocked']) {
    const reason = new Error(t('zh-TW', key));
    assert.equal(paymentErrorKey(reason, 409, 'paymentOpenError'), key);
    assert.equal(reason.message, t('zh-TW', key));
  }
  assert.equal(paymentErrorKey(new Error('unknown'), 409, 'paymentOpenError'), 'paymentConflict');
  for (const key of ['paymentCatalogError', 'paymentCreateError', 'paymentOpenError', 'ordersLoadError']) {
    assert.equal(paymentErrorKey(new Error('unknown'), 502, key), 'requestGatewayError');
  }
});
