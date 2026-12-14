import { PaymentError } from './errors.js';

const product = Object.freeze({ id: 'test-product-001', name: '綠界串接測試商品', unitPrice: 100, currency: 'TWD' });

export function getTestProduct() { return product; }

export function priceOrder(input) {
  if (!input || input.productId !== product.id || input.quantity !== 1) {
    throw new PaymentError(400, '請選擇測試商品，數量固定為 1。');
  }
  if (Object.keys(input).some(key => !['productId', 'quantity'].includes(key))) {
    throw new PaymentError(400, '建單只接受商品 ID 與數量，價格由後端計算。');
  }
  return { productId: product.id, name: product.name, unitPrice: product.unitPrice, quantity: 1, totalAmount: product.unitPrice };
}
