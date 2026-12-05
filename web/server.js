// GreenRank: live search re-ranked by relevance + website carbon footprint.
// Node 18+, zero dependencies.  Run: node server.js  ->  http://localhost:3000
// Optional: BRAVE_API_KEY=... for full web results (otherwise Marginalia + Wikipedia, no key).
const http = require('http'), fs = require('fs'), path = require('path'), dns = require('dns').promises, net = require('net');
const PORT = process.env.PORT || 3000;
const UA = 'Mozilla/5.0 (compatible; GreenRankMVP/0.1)';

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
const strip = s => s.replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&#0?39;/g, "'");

async function search(q) {
  const lists = process.env.BRAVE_API_KEY
    ? [await braveSearch(q).catch(() => [])]
    : (await Promise.allSettled([marginalia(q), wikipedia(q)])).map(p => p.status === 'fulfilled' ? p.value : []);
  if (process.env.BRAVE_API_KEY && !lists[0].length) lists.push(await wikipedia(q).catch(() => []));
  // Interleave lists, dedupe by URL, relevance = 1 - rank/N (provider order is the relevance signal).
  const seen = new Set(), out = [];
  for (let i = 0; i < 20; i++) for (const l of lists) { const x = l[i]; if (x && !seen.has(x.url)) { seen.add(x.url); out.push(x); } }
  const n = out.length;
  return out.slice(0, 20).map((x, i) => ({ ...x, rel: n ? 1 - i / n : 0 }));
}

// ---------- Safety: only fetch public http(s) hosts ----------
function privateIp(ip) {
  if (net.isIPv4(ip)) { const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127); }
  const l = ip.toLowerCase(); return l === '::1' || l.startsWith('fc') || l.startsWith('fd') || l.startsWith('fe80') || l.startsWith('::ffff:127.');
}
async function assertPublic(u) {
  const url = new URL(u);
  if (!/^https?:$/.test(url.protocol)) throw new Error('bad protocol');
  const addrs = await dns.lookup(url.hostname, { all: true });
  if (!addrs.length || addrs.some(a => privateIp(a.address))) throw new Error('private host');
  return url;
}

// ---------- Carbon estimate (Sustainable Web Design model v4, simplified) ----------
const GRID = 494, KWH_PER_GB = 0.300, DC_OPERATIONAL = 0.055;
const co2Grams = (bytes, green) => bytes / 1e9 * (KWH_PER_GB - (green ? DC_OPERATIONAL : 0)) * GRID;
const grade = g => [[0.040,'A+'],[0.079,'A'],[0.145,'B'],[0.209,'C'],[0.278,'D'],[0.359,'E']].find(([t]) => g <= t)?.[1] || 'F';

async function pageWeight(u) {
  const res = await fetch(u, { headers: { 'user-agent': UA }, redirect: 'follow', signal: AbortSignal.timeout(8000) });
  const buf = Buffer.from(await res.arrayBuffer());
  let bytes = buf.length, assets = 0;
  const html = buf.toString('utf8');
  const refs = [...html.matchAll(/(?:src|href)=["']([^"']+?\.(?:js|css|png|jpe?g|webp|gif|svg|avif|woff2?)(?:\?[^"']*)?)["']/gi)]
    .map(m => { try { return new URL(m[1], res.url).href; } catch { return null; } }).filter(Boolean);
  const heads = await Promise.allSettled([...new Set(refs)].slice(0, 30).map(r =>
    fetch(r, { method: 'HEAD', headers: { 'user-agent': UA }, signal: AbortSignal.timeout(4000) }).then(x => +x.headers.get('content-length') || 0)));
  for (const h of heads) if (h.status === 'fulfilled' && h.value) { bytes += h.value; assets++; }
  return { bytes, assets };
}
const greenCache = new Map();
async function greenCheck(host) {
  if (greenCache.has(host)) return greenCache.get(host);
  const p = fetch(`https://api.thegreenwebfoundation.org/api/v3/greencheck/${host}`, { signal: AbortSignal.timeout(6000) })
    .then(r => r.json()).then(j => ({ green: !!j.green, hostedBy: j.hosted_by || null })).catch(() => ({ green: null, hostedBy: null }));
  greenCache.set(host, p); return p;
}
const carbonCache = new Map();
async function carbon(u) {
  if (carbonCache.has(u)) return carbonCache.get(u);
  const p = (async () => {
    const url = await assertPublic(u);
    const [w, g] = await Promise.all([pageWeight(url.href).catch(() => null), greenCheck(url.hostname)]);
    if (!w) return { url: u, ok: false, ...g };
    const grams = co2Grams(w.bytes, g.green === true);
    return { url: u, ok: true, ...w, ...g, grams, grade: grade(grams) };
  })().catch(e => ({ url: u, ok: false, error: e.message }));
  carbonCache.set(u, p);
  if (carbonCache.size > 5000) carbonCache.delete(carbonCache.keys().next().value);
  return p;
}

// ---------- HTTP ----------
const send = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)); };
http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  try {
    if (u.pathname === '/api/search') {
      const q = (u.searchParams.get('q') || '').slice(0, 200).trim();
      return send(res, 200, { q, provider: process.env.BRAVE_API_KEY ? 'Brave' : 'Marginalia + Wikipedia', results: q ? await search(q) : [] });
    }
    if (u.pathname === '/api/carbon') return send(res, 200, await carbon(u.searchParams.get('url') || ''));
    if (u.pathname === '/health') return send(res, 200, { ok: true });
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    fs.createReadStream(path.join(__dirname, 'public', 'index.html')).pipe(res);
  } catch (e) { send(res, 500, { error: e.message }); }
}).listen(PORT, () => console.log(`GreenRank on http://localhost:${PORT}  (search: ${process.env.BRAVE_API_KEY ? 'Brave' : 'Marginalia + Wikipedia'})`));
