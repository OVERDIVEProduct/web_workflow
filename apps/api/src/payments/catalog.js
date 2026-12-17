import { PaymentError } from './errors.js';
import { paidTemplates } from '../../../../packages/shared/src/templateAccess.js';

const product = Object.freeze({ id: 'test-product-001', name: '綠界串接測試商品', unitPrice: 100, currency: 'TWD' });

export function getTestProduct() { return product; }
export function getTemplateProducts() {
  return paidTemplates.map(item => ({ id: item.productId, templateId: item.id, name: item.name, unitPrice: item.price, currency: 'TWD' }));
}

export function priceOrder(input) {
  const selected = [product, ...getTemplateProducts()].find(item => item.id === input?.productId);
  if (!selected || input.quantity !== 1) {
    throw new PaymentError(400, '請選擇有效商品，數量固定為 1。');
  }
  if (Object.keys(input).some(key => !['productId', 'quantity'].includes(key))) {
    throw new PaymentError(400, '建單只接受商品 ID 與數量，價格由後端計算。');
  }
  return { productId: selected.id, name: selected.name, unitPrice: selected.unitPrice, quantity: 1, totalAmount: selected.unitPrice };
}
