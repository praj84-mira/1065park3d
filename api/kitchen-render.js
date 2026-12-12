// Kitchen photoreal render (Replicate google/nano-banana-pro, same token and daily cap as api/render.js and api/bath.js).
// POST {image, desc, refs:[{label, url}|{label, path}], view} -> {id}
// GET ?id=  -> poll; on success saves lr13ab/files/k<id>.jpg and lists it in lr13ab/kitchen-renders.json
import { put } from '@vercel/blob';
import { rep, bumpCount, blobDataUrl, readJson, writeJson, MODEL } from './_rep.js';
import { safeUrl, UA } from './_net.js';

async function fetchData(u) { // download here: some image CDNs refuse Replicate's servers
  const r = await fetch(u, { headers: { 'user-agent': UA, accept: 'image/jpeg,image/png,image/*', referer: u.origin + '/' }, redirect: 'follow', signal: AbortSignal.timeout(10000) }).catch(() => null);
  if (!r || !r.ok) return null; const ct = (r.headers.get('content-type') || '').split(';')[0];
  if (!/^image\/(jpeg|png|webp)$/.test(ct)) return null; const buf = Buffer.from(await r.arrayBuffer()); if (buf.length > 3e6) return null;
  return `data:${ct};base64,` + buf.toString('base64');
}

const LIST = 'lr13ab/kitchen-renders.json';
const LOCK = `Turn image 1 into a photorealistic interior photograph of the same kitchen, as if shot by an Architectural Digest photographer with a full-frame camera.
Image 1 is a 3D model and is the SOURCE OF TRUTH for geometry: keep the exact camera position, lens and framing; keep every wall, window, opening, cabinet, appliance, island, counter edge, shelf and piece of furniture exactly where and how large it is in image 1. Do not move, add or remove cabinets, doors, drawers, appliances, windows or openings. Keep the number of doors and drawers on each cabinet.
Replace the model's flat colors and simple textures with real materials exactly as described below. Cabinet door profiles must match the described style. Natural, believable daylight from the windows plus warm recessed lights; soft realistic shadows and reflections; crisp detail; real grain in the wood, real veining in the stone. No people, no text, no watermark.
Room: kitchen and pantry of a pre-war Park Avenue apartment in New York, 8-foot ceilings.`;

export default async function handler(req, res) {
  res.setHeader('cache-control', 'no-store');
  try {
    if (req.method === 'POST') {
      const b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
      const img = String(b.image || '');
      if (!/^data:image\/(jpeg|png);base64,/.test(img)) return res.status(400).json({ error: 'Missing view capture' });
      if (img.length > 3.5e6) return res.status(413).json({ error: 'Capture too large' });
      const desc = String(b.desc || '').slice(0, 3000);
      const refs = [], labels = [];
      for (const r of (Array.isArray(b.refs) ? b.refs : []).slice(0, 4)) {
        let src = null;
        if (r && /^lr13ab\/files\/[a-z0-9]+\.(jpg|png|webp)$/.test(String(r.path || ''))) src = await blobDataUrl(String(r.path));
        else if (r && r.url) { const u = safeUrl(r.url); if (u) src = await fetchData(u); }
        if (src) { refs.push(src); labels.push(String(r.label || 'material').slice(0, 120)); }
      }
      await bumpCount();
      const refText = labels.length ? `\nReference images (use them only for the look of the material or door they show, never their room or camera): ${labels.map((l, i) => `image ${i + 2} = ${l}`).join('; ')}.` : '';
      const prompt = `${LOCK}\nMaterials and finishes: ${desc}${refText}`;
      const p = await rep(`models/${MODEL}/predictions`, { method: 'POST', body: JSON.stringify({ input: { prompt, image_input: [img, ...refs], resolution: '2K', output_format: 'jpg', aspect_ratio: 'match_input_image' } }) });
      await writeJson(`lr13ab/jobs/kitchen-${p.id}.json`, { view: String(b.view || '').slice(0, 40), label: String(b.label || '').slice(0, 120) });
      return res.status(200).json({ id: p.id, status: p.status });
    }
    if (req.method === 'GET') {
      if (req.query.list) { const d = await readJson(LIST); return res.status(200).json({ renders: (d && d.renders) || [] }); }
      const id = String(req.query.id || '');
      if (!/^[a-z0-9]{10,40}$/.test(id)) return res.status(400).json({ error: 'Bad id' });
      const p = await rep('predictions/' + id);
      if (p.status === 'failed' || p.status === 'canceled') return res.status(200).json({ status: p.status, error: p.error || 'Render failed' });
      if (p.status !== 'succeeded') return res.status(200).json({ status: p.status });
      const d = (await readJson(LIST)) || { renders: [] };
      let r = d.renders.find(x => x.id === id);
      if (!r) {
        const url = Array.isArray(p.output) ? p.output[0] : p.output;
        const out = await fetch(url); if (!out.ok) throw new Error('Could not fetch render output');
        const path = `lr13ab/files/k${id}.jpg`;
        await put(path, Buffer.from(await out.arrayBuffer()), { access: 'private', contentType: 'image/jpeg', addRandomSuffix: false, allowOverwrite: true });
        const job = (await readJson(`lr13ab/jobs/kitchen-${id}.json`)) || {};
        r = { id, path, at: Date.now(), view: job.view || '', label: job.label || '' };
        d.renders.push(r); if (d.renders.length > 200) d.renders = d.renders.slice(-200); await writeJson(LIST, d);
      }
      return res.status(200).json({ status: 'succeeded', render: r });
    }
    return res.status(405).json({ error: 'Method not allowed' });
  } catch (e) {
    return res.status(e.code && e.code < 600 ? e.code : 500).json({ error: String((e && e.message) || e).slice(0, 300) });
  }
}
