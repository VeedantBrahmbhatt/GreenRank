// GreenRank: live search re-ranked by relevance + website carbon footprint.
// Run: npm ci && npm start  ->  http://localhost:3000
// Optional: BRAVE_API_KEY=... for full web results (otherwise Hacker News + Wikipedia + Marginalia, no key).
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { handleMcp } = require('./mcp');
const { publicRequest, publicUrl } = require('./public-request');
const PORT = process.env.PORT || 3000;
const UA = 'Mozilla/5.0 (compatible; GreenRankMVP/0.1)';
const PAGE_HEADERS = { 'user-agent': UA, 'accept-encoding': 'identity' };
const MAX_CACHE_ENTRIES = 5000;
const ESTIMATE_TTL = 6 * 60 * 60 * 1000;
const FAILED_ESTIMATE_TTL = 5 * 60 * 1000;

// ---------- Search providers ----------
async function braveSearch(q) {
  const r = await fetch(`https://api.search.brave.com/res/v1/web/search?count=20&q=${encodeURIComponent(q)}`, {
    headers: { 'X-Subscription-Token': process.env.BRAVE_API_KEY, accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error('brave ' + r.status);
  const j = await r.json();
  return (j.web?.results || []).map(x => ({ url: x.url, title: x.title, snippet: strip(x.description || ''), source: 'Brave' }));
}
async function marginalia(q) {
  const r = await fetch(`https://api2.marginalia-search.com/search?count=15&query=${encodeURIComponent(q)}`, {
    headers: { 'API-Key': process.env.MARGINALIA_KEY || 'public', 'user-agent': UA }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error('marginalia ' + r.status);
  const j = await r.json();
  return (j.results || []).map(x => ({ url: x.url, title: x.title || x.url, snippet: x.description || '', source: 'Marginalia' }));
}
async function wikipedia(q) {
  const r = await fetch(`https://en.wikipedia.org/w/api.php?action=query&list=search&srlimit=8&format=json&srsearch=${encodeURIComponent(q)}`, {
    headers: { 'user-agent': UA }, signal: AbortSignal.timeout(8000) });
  const j = await r.json();
  return (j.query?.search || []).map(x => ({ url: 'https://en.wikipedia.org/wiki/' + encodeURIComponent(x.title.replace(/ /g, '_')),
    title: x.title + ' - Wikipedia', snippet: strip(x.snippet), source: 'Wikipedia' }));
}
async function hackerNews(q, sinceSeconds, count) {
  const filter = sinceSeconds ? `&numericFilters=created_at_i>${sinceSeconds}` : '';
  const r = await fetch(`https://hn.algolia.com/api/v1/search?tags=story&hitsPerPage=${count}&query=${encodeURIComponent(q)}${filter}`, {
    headers: { 'user-agent': UA }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error('hn ' + r.status);
  const j = await r.json();
  return (j.hits || []).filter(h => h.url && h.points > 2).map(h => ({ url: h.url, title: strip(h.title || h.url),
    snippet: `${h.points} points on Hacker News`, source: 'Hacker News', date: h.created_at_i * 1000 }));
}
const strip = s => String(s || '').replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&#0?39;/g, "'");

const DAY = 864e5;
// Relevance from provider order, then favour fresh stories: a dated item keeps 50% of its weight plus up to
// 50% more that decays over about a year. Undated reference pages (Wikipedia, Marginalia, Brave) keep 85%.
function rankByRelevanceAndRecency(items, now = Date.now()) {
  const list = items.slice(0, 24), n = list.length;
  const scored = list.map((x, i) => {
    const base = n ? 1 - i / n : 0;
    const rel = x.date ? base * (0.5 + 0.5 * Math.exp(-(now - x.date) / DAY / 365)) : base * 0.85;
    return { ...x, rel };
  }).sort((a, b) => b.rel - a.rel);
  const top = scored[0]?.rel || 1;
  return scored.map(x => ({ ...x, rel: x.rel / top }));
}

async function search(q) {
  const since = Math.floor(Date.now() / 1000) - 548 * 86400; // last 18 months
  const providers = process.env.BRAVE_API_KEY
    ? [braveSearch(q), hackerNews(q, since, 10)]
    : [hackerNews(q, since, 16), wikipedia(q), marginalia(q), hackerNews(q, 0, 6)];
  const lists = (await Promise.allSettled(providers)).map(p => p.status === 'fulfilled' ? p.value : []);
  if (process.env.BRAVE_API_KEY && !lists[0].length) lists.push(await wikipedia(q).catch(() => []));
  // Interleave lists, dedupe by URL; provider order is the relevance signal.
  const seen = new Set(), out = [];
  for (let i = 0; i < 20; i++) for (const l of lists) { const x = l[i]; if (x && !seen.has(x.url)) { seen.add(x.url); out.push(x); } }
  return rankByRelevanceAndRecency(out);
}

// ---------- Carbon estimate (Sustainable Web Design model v4, simplified) ----------
const GRID = 494, KWH_PER_GB = 0.300, DC_OPERATIONAL = 0.055;
const co2Grams = (bytes, green) => bytes / 1e9 * (KWH_PER_GB - (green ? DC_OPERATIONAL : 0)) * GRID;
const grade = g => [[0.040,'A+'],[0.079,'A'],[0.145,'B'],[0.209,'C'],[0.278,'D'],[0.359,'E']].find(([t]) => g <= t)?.[1] || 'F';

async function pageWeight({ url, body }) {
  let bytes = body.length, assets = 0;
  const html = body.toString('utf8');
  const refs = [...html.matchAll(/(?:src|href)=["']([^"']+?\.(?:js|css|png|jpe?g|webp|gif|svg|avif|woff2?)(?:\?[^"']*)?)["']/gi)]
    .map(m => { try { return new URL(m[1], url).href; } catch { return null; } }).filter(Boolean);
  const heads = await Promise.allSettled([...new Set(refs)].slice(0, 30).map(async ref => {
    const { headers } = await publicRequest(ref, { method: 'HEAD', headers: PAGE_HEADERS, timeout: 4000 });
    return Number(headers['content-length']);
  }));
  for (const head of heads) {
    if (head.status === 'fulfilled' && Number.isSafeInteger(head.value) && head.value > 0) {
      bytes += head.value;
      assets++;
    }
  }
  return { bytes, assets };
}
const greenCache = new Map();
async function greenCheck(host) {
  const cached = greenCache.get(host);
  if (cached?.expiresAt > Date.now()) return cached.promise;
  const entry = { expiresAt: Infinity };
  entry.promise = fetch(`https://api.thegreenwebfoundation.org/api/v3/greencheck/${encodeURIComponent(host)}`, {
    signal: AbortSignal.timeout(6000)
  }).then(async response => {
    if (!response.ok) throw new Error('Green hosting lookup failed');
    const data = await response.json();
    if (typeof data.green !== 'boolean') throw new Error('Green hosting status unavailable');
    entry.expiresAt = Date.now() + ESTIMATE_TTL;
    return { green: data.green, hostedBy: data.hosted_by || null };
  }).catch(() => {
    entry.expiresAt = Date.now() + FAILED_ESTIMATE_TTL;
    return { green: null, hostedBy: null };
  });
  greenCache.set(host, entry);
  if (greenCache.size > MAX_CACHE_ENTRIES) greenCache.delete(greenCache.keys().next().value);
  return entry.promise;
}
const carbonCache = new Map();
async function estimateCarbon(url) {
  const page = await publicRequest(url, { headers: PAGE_HEADERS, timeout: 8000 });
  const [weight, hosting] = await Promise.all([pageWeight(page), greenCheck(page.url.hostname)]);
  const grams = co2Grams(weight.bytes, hosting.green === true);
  return { ok: true, ...weight, ...hosting, grams, grade: grade(grams) };
}

async function carbon(input) {
  let url;
  try { url = publicUrl(input); }
  catch (error) { return { url: input, ok: false, error: error.message }; }
  url.hash = '';
  const key = url.href;
  let entry = carbonCache.get(key);
  if (!entry || entry.expiresAt <= Date.now()) {
    entry = { expiresAt: Infinity };
    const cached = entry;
    entry.promise = estimateCarbon(url).catch(error => ({ ok: false, error: error.message })).then(result => {
      cached.expiresAt = Date.now() + (result.ok ? ESTIMATE_TTL : FAILED_ESTIMATE_TTL);
      return result;
    });
    carbonCache.set(key, entry);
    if (carbonCache.size > MAX_CACHE_ENTRIES) carbonCache.delete(carbonCache.keys().next().value);
  }
  return { url: input, ...await entry.promise };
}

// ---------- HTTP ----------
const send = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)); };
function createServer(greenrank = { search, carbon }) {
  return http.createServer(async (req, res) => {
    try {
      const u = new URL(req.url, 'http://x');
      if (u.pathname === '/mcp') {
        await handleMcp(req, res, greenrank);
        return;
      }
      if (u.pathname === '/api/search') {
        const q = (u.searchParams.get('q') || '').slice(0, 200).trim();
        return send(res, 200, { q, provider: process.env.BRAVE_API_KEY ? 'Brave + Hacker News' : 'Hacker News + Wikipedia + Marginalia', results: q ? await greenrank.search(q) : [] });
      }
      if (u.pathname === '/api/carbon') return send(res, 200, await greenrank.carbon(u.searchParams.get('url') || ''));
      if (u.pathname === '/health') return send(res, 200, { ok: true });
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      fs.createReadStream(path.join(__dirname, 'public', 'index.html')).pipe(res);
    } catch (error) {
      if (res.headersSent) res.destroy(error);
      else send(res, 500, { error: error.message });
    }
  });
}

if (require.main === module) {
  createServer().listen(PORT, () => console.log(`GreenRank on http://localhost:${PORT} (MCP: /mcp)`));
}

module.exports = { createServer, rankByRelevanceAndRecency };
