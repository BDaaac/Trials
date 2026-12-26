import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RecentCache } from '../src/cache.js';
import { byCategory, cheapest } from '../src/catalog.js';
import { parseQuery } from '../src/query.js';

test('cache keeps the limit', () => {
  const c = new RecentCache(2);
  c.set('a', 1);
  c.set('b', 2);
  c.set('c', 3);
  assert.equal(c.size, 2);
  assert.equal(c.get('a'), undefined);
  assert.equal(c.get('c'), 3);
});

test('catalog', () => {
  const items = [{ price: 3, category: 'x' }, { price: 1, category: 'y' }, { price: 2, category: 'x' }];
  assert.deepEqual(cheapest(items, 2).map((p) => p.price), [1, 2]);
  assert.equal(byCategory(items).get('x').length, 2);
});

test('query', () => {
  assert.deepEqual({ ...parseQuery('a=1&b=x%20y&&c') }, { a: '1', b: 'x y', c: '' });
});
