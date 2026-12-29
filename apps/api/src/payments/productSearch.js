import { getTemplateProducts, getTestProduct } from './catalog.js';

// Search aliases are checked against the existing frontend translations in payment-i18n.test.mjs.
const englishNames = new Map([
  ['template-mind-map', 'Mind Map'],
  ['template-learning-map', 'Learning Map'],
  ['template-journey-map', 'User Journey Map'],
  ['test-product-001', 'ECPay test product'],
]);

export function matchingProductIds(search) {
  if (!search) return [];
  const keyword = search.toLowerCase();
  return [...getTemplateProducts(), getTestProduct()]
    .filter(product => [product.name, englishNames.get(product.id)]
      .some(name => name?.toLowerCase().includes(keyword)))
    .map(product => product.id);
}
