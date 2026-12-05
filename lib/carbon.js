// Carbon estimates: simplified Sustainable Web Design model v4.
// 0.300 kWh/GB total; a verified green host removes the 0.055 kWh/GB data-centre slice; grid 494 gCO2e/kWh.
const dns = require('dns').promises, net = require('net');
const UA = 'Mozilla/5.0 (compatible; GreenRankBrowser/0.1)';
const GRID = 494, KWH_PER_GB = 0.300, DC_OPERATIONAL = 0.055;
const co2Grams = (bytes, green) => bytes / 1e9 * (KWH_PER_GB - (green ? DC_OPERATIONAL : 0)) * GRID;
const grade = g => [[0.040, 'A+'], [0.079, 'A'], [0.145, 'B'], [0.209, 'C'], [0.278, 'D'], [0.359, 'E']].find(([t]) => g <= t)?.[1] || 'F';
const carbonScore = g => (g == null ? 0.3 : Math.exp(-g / 0.25));

const greenCache = new Map();
function greenCheck(host) {
  if (!host) return Promise.resolve({ green: null, hostedBy: null });
  if (greenCache.has(host)) return greenCache.get(host);
  const p = fetch(`https://api.thegreenwebfoundation.org/api/v3/greencheck/${host}`, { signal: AbortSignal.timeout(6000) })
    .then(r => r.json()).then(j => ({ green: !!j.green, hostedBy: j.hosted_by || null }))
    .catch(() => { greenCache.delete(host); return { green: null, hostedBy: null }; });
  greenCache.set(host, p);
  return p;
}

function privateIp(ip) {
  if (net.isIPv4(ip)) { const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127); }
  const l = ip.toLowerCase(); return l === '::1' || l.startsWith('fc') || l.startsWith('fd') || l.startsWith('fe80') || l.startsWith('::ffff:127.');
}

// Estimate a page we have not visited: HTML bytes + Content-Length of up to 30 linked assets.
async function estimateWeight(u) {
  const url = new URL(u);
  if (!/^https?:$/.test(url.protocol)) throw new Error('bad protocol');
  const addrs = await dns.lookup(url.hostname, { all: true });
  if (!addrs.length || addrs.some(a => privateIp(a.address))) throw new Error('private host');
  const res = await fetch(url.href, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(8000) });
  const buf = Buffer.from(await res.arrayBuffer());
  let bytes = buf.length;
  const refs = [...buf.toString('utf8').matchAll(/(?:src|href)=["']([^"']+?\.(?:js|css|png|jpe?g|webp|gif|svg|avif|woff2?)(?:\?[^"']*)?)["']/gi)]
    .map(m => { try { return new URL(m[1], res.url).href; } catch { return null; } }).filter(Boolean);
  const heads = await Promise.allSettled([...new Set(refs)].slice(0, 30).map(r =>
    fetch(r, { method: 'HEAD', headers: { 'user-agent': UA }, signal: AbortSignal.timeout(4000) }).then(x => +x.headers.get('content-length') || 0)));
  for (const h of heads) if (h.status === 'fulfilled') bytes += h.value;
  return bytes;
}

module.exports = { co2Grams, grade, carbonScore, greenCheck, estimateWeight };
