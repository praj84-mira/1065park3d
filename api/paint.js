// Paint color lookup for kitchen.html. GET ?q=<brand name or code>
// Benjamin Moore and Sherwin-Williams colors are read from the maker's own color page (exact);
// names are first matched to a code by Claude, then confirmed on that page. Other brands get Claude's estimate (exact:false).
import { UA } from './_net.js';
import { callTool } from './_claude.js';

const clean = s => String(s || '').replace(/&amp;/g, '&').replace(/&#39;|&#x27;/g, "'").replace(/\s+/g, ' ').trim();
const norm = s => clean(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
async function page(url) {
  const r = await fetch(url, { headers: { 'user-agent': UA, accept: 'text/html' }, redirect: 'follow', signal: AbortSignal.timeout(10000) });
  return r.ok ? { html: await r.text(), url: r.url } : null;
}
async function bm(code) {
  const c = String(code).trim().toLowerCase().replace(/\s+/g, '-');
  if (!/^[a-z]{0,3}-?\d{1,4}(-\d{2})?$/.test(c)) return null;
  const p = await page('https://www.benjaminmoore.com/en-us/paint-colors/color/' + c).catch(() => null);
  if (!p) return null;
  const hex = (p.html.match(/name="bmc_color_hex" content="#?([0-9a-f]{6})"/i) || [])[1];
  if (!hex) return null;
  const name = clean((p.html.match(/name="bmc_color_name" content="([^"]+)"/i) || [])[1]);
  return { brand: 'Benjamin Moore', code: c.toUpperCase(), name, hex: '#' + hex.toLowerCase(), exact: true, url: p.url };
}
async function sw(num) {
  const n = String(num).replace(/\D/g, '');
  if (!/^\d{4}$/.test(n)) return null;
  const p = await page(`https://www.sherwin-williams.com/en-us/color/color-family/white-paint-colors/SW${n}`).catch(() => null);
  if (!p) return null;
  const rgb = (p.html.match(/"name":"RGB","value":"(\d+),\s*(\d+),\s*(\d+)"/) || []).slice(1).map(Number);
  if (rgb.length !== 3) return null;
  const name = clean(((p.html.match(/<title>([^<|]+)/) || [])[1] || '').replace(/SW\s*\d{4}.*/, ''));
  return { brand: 'Sherwin-Williams', code: 'SW ' + n, name, hex: '#' + rgb.map(v => v.toString(16).padStart(2, '0')).join(''), exact: true, url: p.url };
}
const IDENT = { name: 'identify_paint', description: 'Identify the paint color the user means.', input_schema: { type: 'object', properties: {
  brand: { type: 'string', description: 'Paint maker, e.g. Benjamin Moore, Sherwin-Williams, Farrow & Ball, or "generic" for a plain color word' },
  code: { type: 'string', description: 'Maker color code if known, e.g. HC-154, OC-17, 2133-60, SW 7005, No. 30; empty if unsure' },
  name: { type: 'string' }, hex: { type: 'string', description: 'Best estimate of the color as #rrggbb' } }, required: ['brand', 'name', 'hex'] } };

export default async function handler(req, res) {
  res.setHeader('cache-control', 'public, s-maxage=86400');
  let q = String(req.query.q || '').trim().slice(0, 120);
  if (!q) return res.status(400).json({ error: 'Type a paint name or code' });
  try {
    const isSW = /sherwin|\bsw\b/i.test(q);
    const swCode = q.match(/\bSW\s*-?\s*(\d{4})\b/i) || (isSW && q.match(/\b(\d{4})\b/));
    if (swCode) { const r = await sw(swCode[1]); if (r) return res.status(200).json(r); }
    const bmCode = !isSW && q.replace(/benjamin\s*moore|\bbm\b/ig, '').trim().match(/^\s*((?:OC|HC|AF|CC|CSP|CW|AC|PM)[-\s]?\d{1,4}|\d{4}-\d{2}|\d{3,4})\s*$/i);
    if (bmCode) { const r = await bm(bmCode[1]); if (r) return res.status(200).json(r); }
    const o = await callTool(req, { system: 'You identify interior paint colors. Use your knowledge of maker color codes. If the user gives only a name (e.g. "White Dove", "Hale Navy"), assume Benjamin Moore unless the name clearly belongs to another maker.', content: [{ type: 'text', text: q }], tool: IDENT, maxTokens: 400 });
    const brand = String(o.brand || ''), code = String(o.code || '');
    let r = null;
    if (/benjamin/i.test(brand) && code) r = await bm(code);
    else if (/sherwin/i.test(brand) && code) r = await sw(code);
    if (r) { if (o.name && norm(r.name) !== norm(o.name)) r.check = `You asked for "${q}"; the maker's page for ${r.code} is "${r.name}". Check it's the one you mean.`; return res.status(200).json(r); }
    const hex = /^#[0-9a-f]{6}$/i.test(String(o.hex || '')) ? String(o.hex).toLowerCase() : null;
    if (!hex) return res.status(404).json({ error: 'Couldn’t identify that color' });
    return res.status(200).json({ brand: brand || 'Unknown', code, name: clean(o.name), hex, exact: false, url: '', check: 'Estimated color, not from the maker. Compare against a physical sample.' });
  } catch (e) { return res.status(e.code || 502).json({ error: String(e.message || e).slice(0, 200) }); }
}
