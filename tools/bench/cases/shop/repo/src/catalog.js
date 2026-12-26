/**
 * Самые дешёвые товары, от дешёвых к дорогим.
 * Переданный массив не изменяется: его порядок видит пользователь.
 */
export function cheapest(products, count) {
  return products.sort((a, b) => a.price - b.price).slice(0, count);
}

/** Группирует товары по категории. Порядок внутри группы сохраняется. */
export function byCategory(products) {
  const groups = new Map();
  for (const p of products) {
    const list = groups.get(p.category);
    if (list) list.push(p);
    else groups.set(p.category, [p]);
  }
  return groups;
}
