const assert = require('node:assert/strict');
const { once } = require('node:events');
const test = require('node:test');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js');
const { publicRequest } = require('./public-request');
const { createServer } = require('./server');

test('an MCP client can discover and call the read-only GreenRank search tool', async t => {
  const heavy = 'https://example.com/heavy';
  const light = 'https://example.com/light';
  const unknown = 'https://example.com/unknown';
  const candidates = [heavy, light, unknown, ...Array.from({ length: 8 }, (_, i) => `https://example.com/${i}`)];
  const queries = [];
  const checked = [];
  const server = createServer({
    search: async query => {
      queries.push(query);
      if (query === 'no results') return [];
      return [{ url: 'file:///example', rel: 1 }, ...candidates.map((url, i) => ({
        url, title: `Result ${i + 1}`, snippet: 'Search snippet', source: 'Provider', rel: 1 - i / 10
      }))];
    },
    carbon: async url => {
      checked.push(url);
      if (url === heavy) return { ok: true, grams: 0.4, grade: 'F', green: false };
      if (url === light) return { ok: true, grams: 0.01, grade: 'A+', green: true };
      return { ok: false };
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  const client = new Client({ name: 'greenrank-test', version: '1.0.0' });
  t.after(async () => {
    await client.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`)));

  assert.equal(client.getServerVersion().name, 'GreenRank');
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(tool => tool.name), ['search']);
  assert.deepEqual(tools[0].annotations, { readOnlyHint: true, destructiveHint: false, openWorldHint: true });

  const result = await client.callTool({ name: 'search', arguments: { query: ' bicycle repair ', limit: 3 } });
  const { results } = result.structuredContent;
  assert.deepEqual(queries, ['bicycle repair']);
  assert.deepEqual(checked, candidates.slice(0, 8));
  assert.deepEqual(results.map(item => item.url), [light, heavy, unknown]);
  assert.deepEqual(results.map(item => item.estimatedGramsCo2e), [0.01, 0.4, null]);
  assert.deepEqual(results.map(item => item.grade), ['A+', 'F', null]);
  assert.deepEqual(results.map(item => item.verifiedGreenHost), [true, false, null]);

  const defaults = await client.callTool({ name: 'search', arguments: { query: 'bicycle repair' } });
  assert.equal(defaults.structuredContent.results.length, 5);
  const empty = await client.callTool({ name: 'search', arguments: { query: 'no results' } });
  assert.deepEqual(empty.structuredContent.results, []);

  const invalid = await client.callTool({ name: 'search', arguments: { query: '   ' } });
  assert.equal(invalid.isError, true);
  assert.equal(queries.length, 3);

  assert.deepEqual(await fetch(`${base}/health`).then(response => response.json()), { ok: true });
  const web = await fetch(`${base}/api/search?q=bicycle+repair`).then(response => response.json());
  assert.equal(web.results[1].url, heavy);
  const origin = await fetch(`${base}/mcp`, { headers: { origin: 'https://example.com' } });
  assert.equal(origin.status, 403);
  const oversized = await fetch(`${base}/mcp`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify('a'.repeat(17 * 1024))
  });
  assert.equal(oversized.status, 413);
});

test('carbon estimation rejects non-public destinations before making a request', async () => {
  const options = { timeout: 1000 };
  for (const url of ['http://127.0.0.1/', 'http://[::1]/', 'http://localhost/', 'file:///example']) {
    await assert.rejects(publicRequest(url, options), /Expected a public/);
  }
});
