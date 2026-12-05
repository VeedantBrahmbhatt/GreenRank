// Search providers. No key: Marginalia + Wikipedia. Set BRAVE_API_KEY for full web results.
const UA = 'Mozilla/5.0 (compatible; GreenRankBrowser/0.1)';
const strip = s => String(s || '').replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&#0?39;/g, "'");

async function brave(q, key) {
  const r = await fetch(`https://api.search.brave.com/res/v1/web/search?count=20&q=${encodeURIComponent(q)}`, {
    headers: { 'X-Subscription-Token': key, accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error('brave ' + r.status);
  const j = await r.json();
  return (j.web?.results || []).map(x => ({ url: x.url, title: strip(x.title), snippet: strip(x.description), source: 'Brave' }));
}
async function marginalia(q) {
  const r = await fetch(`https://api2.marginalia-search.com/search?count=15&query=${encodeURIComponent(q)}`, {
    headers: { 'API-Key': process.env.MARGINALIA_KEY || 'public', 'user-agent': UA }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error('marginalia ' + r.status);
  const j = await r.json();
  return (j.results || []).map(x => ({ url: x.url, title: strip(x.title || x.url), snippet: strip(x.description), source: 'Marginalia' }));
}
async function wikipedia(q) {
  const r = await fetch(`https://en.wikipedia.org/w/api.php?action=query&list=search&srlimit=8&format=json&srsearch=${encodeURIComponent(q)}`, {
    headers: { 'user-agent': UA }, signal: AbortSignal.timeout(8000) });
  const j = await r.json();
  return (j.query?.search || []).map(x => ({ url: 'https://en.wikipedia.org/wiki/' + encodeURIComponent(x.title.replace(/ /g, '_')),
    title: x.title + ' - Wikipedia', snippet: strip(x.snippet), source: 'Wikipedia' }));
}

async function search(q, braveKey) {
  let lists;
  if (braveKey) {
    lists = [await brave(q, braveKey).catch(() => [])];
    if (!lists[0].length) lists.push(await wikipedia(q).catch(() => []));
  } else {
    lists = (await Promise.allSettled([marginalia(q), wikipedia(q)])).map(p => p.status === 'fulfilled' ? p.value : []);
  }
  const seen = new Set(), out = [];
  for (let i = 0; i < 20; i++) for (const l of lists) { const x = l[i]; if (x && x.url && !seen.has(x.url)) { seen.add(x.url); out.push(x); } }
  const n = Math.min(out.length, 20);
  return { provider: braveKey ? 'Brave Search' : 'Marginalia + Wikipedia', results: out.slice(0, 20).map((x, i) => ({ ...x, rel: 1 - i / n })) };
}
module.exports = { search };
