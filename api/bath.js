// Primary bath tile renders (Replicate google/nano-banana-pro).
// POST {mode:'fresh', image, walls, focus, ar}  -> photoreal render of the 3D view from the door
// POST {mode:'swap', base, target:'walls'|'focus', walls, focus} -> edits an earlier render, changing only one tile
// GET  ?id=<prediction id>                       -> poll; on success saves to Blob and lists it in data.json -> bathRenders
// walls / focus = { id, name, desc, swatch (data URL of the tile pattern), photo (product photo URL, optional) }
import { put } from '@vercel/blob';
import { read, write } from './_store.js';
import { rep, bumpCount, blobDataUrl, readJson, writeJson, MODEL } from './_rep.js';
import { UA, safeUrl } from './_net.js';

const MAX_BODY = 4.2e6;
const JOB = id => `lr13ab/jobs/bath-${id}.json`;

const ROOM = `The room: primary bathroom of a pre-war Park Avenue apartment in New York, about 10'-10" wide and 5'-0" deep, 8'-0" ceiling.
Left wall (the long wall facing the door): a toilet at the far left, then a 5'-5" double vanity with two undermount sinks, a mirror over each sink.
Far end: a 28"-wide walk-in shower behind a frameless clear glass panel, with a point drain, shower head and valve.
Right wall: the wall the camera's door is in, running to the shower.`;

const ZONES = {
  walls: 'the large-format tile on ALL the shower walls (back, end and side walls inside the glass) and on the right-hand wall from the camera to the shower',
  focus: 'the accent tile on the long wall behind the toilet and vanity, floor to ceiling, around the two mirrors',
};

const clean = (s, n) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);
const tileIn = t => ({ id: clean(t && t.id, 40), name: clean(t && t.name, 90), desc: clean(t && t.desc, 700), swatch: /^data:image\/(jpeg|png);base64,/.test(String(t && t.swatch || '')) ? String(t.swatch) : '', photo: clean(t && t.photo, 600) });

async function photoData(u) {
  const url = safeUrl(u); if (!url) return null;
  try {
    const r = await fetch(url, { headers: { 'user-agent': UA, accept: 'image/*', referer: url.origin + '/' }, redirect: 'follow', signal: AbortSignal.timeout(9000) });
    const ct = r.headers.get('content-type') || '';
    if (!r.ok || !/^image\/(jpeg|png|webp)/.test(ct)) return null;
    const buf = Buffer.from(await r.arrayBuffer()); if (buf.length > 6e6) return null;
    return `data:${ct.split(';')[0]};base64,` + buf.toString('base64');
  } catch { return null; }
}

// images for one tile: the pattern swatch, plus the product photo when one was given
async function tileImages(t, label, list) {
  const lines = [];
  if (t.swatch) { list.push(t.swatch); lines.push(`Image ${list.length} is a flat drawing of the ${label} pattern (layout, shape, scale and colour; it is a diagram, not a photo).`); }
  const p = t.photo ? await photoData(t.photo) : null;
  if (p) { list.push(p); lines.push(`Image ${list.length} is the manufacturer's photo of the ${label}; match its real colour, veining, sheen and texture.`); }
  return lines;
}

export default async function handler(req, res) {
  res.setHeader('cache-control', 'no-store');
  try {
    if (req.method === 'POST') {
      const b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
      if (JSON.stringify(b).length > MAX_BODY) return res.status(413).json({ error: 'Request too large' });
      const walls = tileIn(b.walls), focus = tileIn(b.focus);
      if (!walls.desc || !focus.desc) return res.status(400).json({ error: 'Pick a wall tile and an accent tile' });
      const by = clean(b.by, 40), extra = clean(b.extra, 400);
      const images = []; let prompt, parent = null, mode;

      if (b.mode === 'swap') {
        mode = 'swap';
        const target = b.target === 'walls' ? 'walls' : 'focus';
        const base = String(b.base || '');
        if (!/^lr13ab\/files\/b[a-z0-9]+\.jpg$/.test(base)) return res.status(400).json({ error: 'Pick a render to swap the tile on' });
        const baseImg = await blobDataUrl(base); if (!baseImg) return res.status(404).json({ error: 'That render was not found' });
        images.push(baseImg); parent = base;
        const t = target === 'walls' ? walls : focus;
        const lines = await tileImages(t, 'new tile', images);
        prompt = `Edit image 1, a photograph of a bathroom.
Replace ONLY ${ZONES[target]} with this tile: ${t.desc}
${lines.join('\n')}
Cover exactly the same wall area the old tile covered, edge to edge, with correct real-world tile size and perspective (the long wall is about 10'-10" wide, ceiling 8'). Grout lines must follow the wall planes.
Keep everything else in image 1 exactly as it is: camera, framing, the other tile, floor, vanity, sinks, mirrors, toilet, fixtures, shower glass, ceiling and lighting. Photorealistic and seamless. No text, no people.${extra ? '\nAlso: ' + extra : ''}`;
      } else {
        mode = 'fresh';
        const img = String(b.image || '');
        if (!/^data:image\/(jpeg|png);base64,/.test(img)) return res.status(400).json({ error: 'Missing view capture' });
        images.push(img);
        const wl = await tileImages(walls, 'shower-wall tile', images);
        const fl = await tileImages(focus, 'accent-wall tile', images);
        prompt = `Turn image 1 into a photorealistic interior photograph, as if shot for Architectural Digest with a wide lens from the bathroom doorway.
Image 1 is a 3D model and the SOURCE OF TRUTH for geometry: keep the exact camera position, lens and framing; keep every wall, the vanity, sinks, mirrors, toilet, shower glass, drain and fixtures exactly where and how large they are in image 1. Do not add windows, niches, benches, doors, towels on hooks or fixtures that are not in image 1.
${ROOM}
The tile is the point of this picture. Reproduce each tile exactly: size, layout, grout width and colour, finish and pattern, at correct real-world scale, following the wall planes in perspective.
1) ${ZONES.walls[0].toUpperCase() + ZONES.walls.slice(1)}: ${walls.desc}
2) ${ZONES.focus[0].toUpperCase() + ZONES.focus.slice(1)}: ${focus.desc}
3) Bathroom floor: Daltile Pearl Arabesque 12x24 porcelain, satin, light grey grout. Shower floor: the same marble-look in a 2x2 matte mosaic.
${[...wl, ...fl].join('\n')}
Vanity, mirrors and fixtures: keep the colours shown in image 1, with simple polished-nickel faucets and shower trim. Soft, even, believable light from the ceiling; realistic reflections in the glass, mirrors and tile; crisp detail. No people, no text, no watermark.${extra ? '\nAdditional direction from the owner: ' + extra : ''}`;
      }

      await bumpCount();
      const ar = ['4:3', '3:4', '16:9', '9:16', '1:1', '3:2', '2:3'].includes(b.ar) ? b.ar : 'match_input_image';
      const p = await rep(`models/${MODEL}/predictions`, { method: 'POST', body: JSON.stringify({ input: { prompt, image_input: images, resolution: '2K', output_format: 'jpg', aspect_ratio: mode === 'swap' ? 'match_input_image' : ar } }) });
      await writeJson(JOB(p.id), { mode, parent, target: mode === 'swap' ? (b.target === 'walls' ? 'walls' : 'focus') : null,
        walls: { id: walls.id, name: walls.name }, focus: { id: focus.id, name: focus.name }, by });
      return res.status(200).json({ id: p.id, status: p.status });
    }

    if (req.method === 'GET') {
      const id = String(req.query.id || '');
      if (!/^[a-z0-9]{10,40}$/.test(id)) return res.status(400).json({ error: 'Bad id' });
      const p = await rep('predictions/' + id);
      if (p.status === 'failed' || p.status === 'canceled') return res.status(200).json({ status: p.status, error: p.error || 'Render failed' });
      if (p.status !== 'succeeded') return res.status(200).json({ status: p.status });
      const d = await read();
      let r = d.bathRenders.find(x => x.id === id);
      if (!r) {
        const job = (await readJson(JOB(id))) || {};
        const url = Array.isArray(p.output) ? p.output[0] : p.output;
        const img = await fetch(url); if (!img.ok) throw new Error('Could not fetch render output');
        const path = `lr13ab/files/b${id}.jpg`;
        await put(path, Buffer.from(await img.arrayBuffer()), { access: 'private', contentType: 'image/jpeg', addRandomSuffix: false, allowOverwrite: true });
        r = { id, path, at: Date.now(), mode: job.mode || 'fresh', target: job.target || null, parent: job.parent || null, walls: job.walls || null, focus: job.focus || null, by: job.by || '' };
        d.bathRenders.push(r); await write(d);
      }
      return res.status(200).json({ status: 'succeeded', render: r, bathRenders: d.bathRenders });
    }
    return res.status(405).json({ error: 'Method not allowed' });
  } catch (e) {
    return res.status(e.code && e.code < 600 ? e.code : 500).json({ error: String((e && e.message) || e) });
  }
}
