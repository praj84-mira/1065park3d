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
// exact: FLUX Canny Pro (edges of the 3D view lock cabinets, doors, heights); depth: FLUX Depth Pro (volumes locked, softer);
// creative: nano-banana-pro (uses reference photos but redraws the room freely).
const STRUCT = { exact: 'black-forest-labs/flux-canny-pro', depth: 'black-forest-labs/flux-depth-pro' };
const FLUX_PRE = `Photorealistic interior photograph of a kitchen and pantry in a pre-war Park Avenue apartment in New York, shot by an Architectural Digest photographer, full-frame camera, natural daylight from the windows and warm recessed ceiling lights, soft realistic shadows and reflections, real wood grain, real stone veining, crisp detail, no people, no text. Keep the room exactly as framed: 8-foot ceiling, every cabinet, door, drawer, appliance, island, counter, shelf and window exactly where it is. Materials: `;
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
      const mode = STRUCT[b.mode] ? b.mode : (b.mode === 'creative' ? 'creative' : 'exact');
      await bumpCount();
      if (mode !== 'creative') {
        const p = await rep(`models/${STRUCT[mode]}/predictions`, { method: 'POST', body: JSON.stringify({ input: { prompt: (FLUX_PRE + desc).slice(0, 3500), control_image: img, steps: 50, guidance: mode === 'exact' ? 25 : 20, output_format: 'jpg', safety_tolerance: 2, prompt_upsampling: false } }) });
        // keep the 3D capture for the second pass, which recolors the photo using the capture as a color map
        const cap = `lr13ab/jobs/kcap-${p.id}.jpg`;
        await put(cap, Buffer.from(img.split(',')[1], 'base64'), { access: 'private', contentType: 'image/jpeg', addRandomSuffix: false, allowOverwrite: true });
        await writeJson(`lr13ab/jobs/kitchen-${p.id}.json`, { view: String(b.view || '').slice(0, 40), label: String(b.label || '').slice(0, 120), mode, cap, desc, refs: (Array.isArray(b.refs) ? b.refs : []).slice(0, 2), ar: String(b.ar || '') });
        return res.status(200).json({ id: p.id, status: p.status });
      }
      const refText = labels.length ? `\nReference images (use them only for the look of the material or door they show, never their room or camera): ${labels.map((l, i) => `image ${i + 2} = ${l}`).join('; ')}.` : '';
      const prompt = `${LOCK}\nMaterials and finishes: ${desc}${refText}`;
      const p = await rep(`models/${MODEL}/predictions`, { method: 'POST', body: JSON.stringify({ input: { prompt, image_input: [img, ...refs], resolution: '2K', output_format: 'jpg', aspect_ratio: ['4:3', '3:4', '16:9', '9:16', '1:1', '3:2', '2:3'].includes(b.ar) ? b.ar : 'match_input_image' } }) });
      await writeJson(`lr13ab/jobs/kitchen-${p.id}.json`, { view: String(b.view || '').slice(0, 40), label: String(b.label || '').slice(0, 120), mode });
      return res.status(200).json({ id: p.id, status: p.status });
    }
    if (req.method === 'GET') {
      if (req.query.list) { const d = await readJson(LIST); return res.status(200).json({ renders: (d && d.renders) || [] }); }
      const id = String(req.query.id || '');
      if (!/^[a-z0-9]{10,40}$/.test(id)) return res.status(400).json({ error: 'Bad id' });
      let p = await rep('predictions/' + id);
      if (p.status === 'failed' || p.status === 'canceled') return res.status(200).json({ status: p.status, error: p.error || 'Render failed' });
      if (p.status !== 'succeeded') return res.status(200).json({ status: p.status });
      const jobPath = `lr13ab/jobs/kitchen-${id}.json`, job = (await readJson(jobPath)) || {};
      if (job.cap && !job.done) {
        if (!job.stage2) {
          const capUrl = await blobDataUrl(job.cap);
          const refs = [], labels = [];
          for (const r of job.refs || []) { const u = r && r.url && safeUrl(r.url); const src = u ? await fetchData(u) : null; if (src) { refs.push(src); labels.push(String(r.label || '').slice(0, 120)); } }
          const prompt = `Image 1 is a photograph of a kitchen. Image 2 is a 3D model of the same kitchen from exactly the same camera; it shows which color and material belongs on each surface.
Edit image 1 so every surface takes the color and material shown at the same place in image 2: cabinets, island, tall pantry and refrigerator panels, range, hood, countertops, backsplash, floor, walls, hardware, stool seats. Use these finishes: ${job.desc}${labels.length ? `\nImages 3-${labels.length + 2} are product photos for exact material appearance: ${labels.map((l, i) => `image ${i + 3} = ${l}`).join('; ')}.` : ''}
Keep image 1's camera, framing, geometry, cabinet and door layout, objects and lighting exactly; only change surface colors and materials. Photorealistic. Remove any text, logos or watermarks.`;
          const ar = ['4:3', '3:4', '16:9', '9:16', '1:1', '3:2', '2:3'].includes(job.ar) ? job.ar : 'match_input_image';
          const first = Array.isArray(p.output) ? p.output[0] : p.output;
          const p2 = capUrl ? await rep(`models/${MODEL}/predictions`, { method: 'POST', body: JSON.stringify({ input: { prompt, image_input: [first, capUrl, ...refs], resolution: '2K', output_format: 'jpg', aspect_ratio: ar } }) }).catch(() => null) : null;
          if (!p2) { job.done = true; await writeJson(jobPath, job); }
          else { job.stage2 = p2.id; await writeJson(jobPath, job); return res.status(200).json({ status: 'refining' }); }
        } else {
          const p2 = await rep('predictions/' + job.stage2);
          if (p2.status === 'succeeded') p = p2;
          else if (p2.status !== 'failed' && p2.status !== 'canceled') return res.status(200).json({ status: 'refining' });
          // on failure fall back to the first-pass image
        }
      }
      const d = (await readJson(LIST)) || { renders: [] };
      let r = d.renders.find(x => x.id === id);
      if (!r) {
        const url = Array.isArray(p.output) ? p.output[0] : p.output;
        const out = await fetch(url); if (!out.ok) throw new Error('Could not fetch render output');
        const path = `lr13ab/files/k${id}.jpg`;
        await put(path, Buffer.from(await out.arrayBuffer()), { access: 'private', contentType: 'image/jpeg', addRandomSuffix: false, allowOverwrite: true });
        r = { id, path, at: Date.now(), view: job.view || '', label: job.label || '', mode: job.mode || 'creative' };
        d.renders.push(r); if (d.renders.length > 200) d.renders = d.renders.slice(-200); await writeJson(LIST, d);
      }
      return res.status(200).json({ status: 'succeeded', render: r });
    }
    return res.status(405).json({ error: 'Method not allowed' });
  } catch (e) {
    return res.status(e.code && e.code < 600 ? e.code : 500).json({ error: String((e && e.message) || e).slice(0, 300) });
  }
}
