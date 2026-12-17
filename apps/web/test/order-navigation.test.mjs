import test from 'node:test';
import assert from 'node:assert/strict';
import { safeOrderReturn, orderLoginUrl } from '../src/features/payments/orderPresentation.ts';

test('登入返回路徑保留訂單搜尋，但拒絕外站與非訂單路徑', () => {
  const path = '/orders?q=%E5%BF%83%E6%99%BA%E5%9C%96&status=paid&page=2';
  const login = new URL(orderLoginUrl(path), 'https://example.test');
  assert.equal(safeOrderReturn(login.searchParams.get('returnTo')), path);
  assert.equal(safeOrderReturn('/orders/2418a7db-fb5d-4b84-9b17-080bf14e4cf0'), '/orders/2418a7db-fb5d-4b84-9b17-080bf14e4cf0');
  for (const value of ['https://evil.example/orders', '//evil.example/orders', '/orders-evil', '/settings', '/orders/../../settings', 'javascript:alert(1)', '/orders#evil', null]) {
    assert.equal(safeOrderReturn(value), null);
  }
});
