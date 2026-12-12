// Kitchen 3D model (kitchen.html): current state + named schemes, stored in Blob at lr13ab/kitchen.json.
import { put } from '@vercel/blob';
import { readJson, writeJson } from './_rep.js';

const PATH = 'lr13ab/kitchen.json';
const MAX = 900000;
const load = async () => { const d = await readJson(PATH); return { current: d && d.current || null, schemes: Array.isArray(d && d.schemes) ? d.schemes : [] }; };

export default async function handler(req, res) {
  res.setHeader('cache-control', 'no-store');
  try {
    if (req.method === 'GET') return res.status(200).json(await load());
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    const b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const state = typeof b.state === 'string' ? b.state : null;
    if (state && state.length > MAX) return res.status(413).json({ error: 'Too large' });
    if (state) { try { JSON.parse(state); } catch { return res.status(400).json({ error: 'Bad state' }); } }
    const d = await load();
    switch (b.op) {
      case 'save': if (!state) return res.status(400).json({ error: 'Missing state' }); d.current = { state, at: Date.now() }; break;
      case 'addScheme': if (!state) return res.status(400).json({ error: 'Missing state' });
        d.schemes.push({ id: 's' + Date.now().toString(36), name: String(b.name || 'Scheme').slice(0, 80), at: Date.now(), state });
        if (d.schemes.length > 40) d.schemes = d.schemes.slice(-40); break;
      case 'delScheme': d.schemes = d.schemes.filter(x => x.id !== b.id); break;
      default: return res.status(400).json({ error: 'Unknown op' });
    }
    await writeJson(PATH, d);
    if (b.op !== 'save') await put(`lr13ab/backups/kitchen-${Date.now()}.json`, JSON.stringify(d), { access: 'private', contentType: 'application/json' }).catch(() => {});
    return res.status(200).json({ ok: true, at: Date.now() });
  } catch (e) {
    return res.status(500).json({ error: String((e && e.message) || e).slice(0, 300) });
  }
}
