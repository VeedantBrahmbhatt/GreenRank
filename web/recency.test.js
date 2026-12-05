const assert = require('node:assert/strict');
const test = require('node:test');
const { rankByRelevanceAndRecency } = require('./server');

test('recent stories outrank old ones that were slightly more relevant', () => {
  const now = Date.UTC(2026, 11, 5);
  const ranked = rankByRelevanceAndRecency([
    { url: 'https://a.example/old', date: Date.UTC(2023, 10, 17) },
    { url: 'https://b.example/new', date: Date.UTC(2026, 9, 1) },
    { url: 'https://en.wikipedia.org/wiki/X' }
  ], now);
  assert.equal(ranked[0].url, 'https://b.example/new');
  assert.ok(ranked.findIndex(r => r.url.includes('/old')) > ranked.findIndex(r => r.url.includes('/new')));
  assert.equal(ranked[0].rel, 1);
  for (const r of ranked) assert.ok(r.rel > 0 && r.rel <= 1);
});
