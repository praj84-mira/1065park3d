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
const POLISH = `Image 1 is a picture of a room. Make it indistinguishable from a real, unretouched photograph taken by an interiors photographer with a full-frame camera and a 20mm lens.
Keep the camera, framing, layout and every object exactly where they are. Keep every tile, stone slab and wallcovering exactly as it is: pattern, piece shape, tile size and the number of tiles across and up each wall, colour, veining, grout width and grout colour, and where each finish starts and stops. Keep the vanity colour, mirrors, toilet, fixtures and glass.
Change only how real it looks: true material response (satin porcelain with soft broad reflections, polished tile with crisp highlights, clear glass with faint reflections and a slight green edge, polished nickel), physically correct soft light with gentle falloff into corners and soft contact shadows, real grout recess and slight natural variation tile to tile, natural white balance, a touch of sensor grain. Remove any CG look, glowing hotspots, plastic sheen or over-smooth surfaces. No text, no people.`;

// per-room geometry text, the two swappable zones, and the fixed finishes
const ROOMS = {
  primary: {
    room: `The room: primary bathroom of a pre-war Park Avenue apartment in New York, about 10'-10" wide and 5'-0" deep, 8'-0" ceiling.
Left wall (the long wall facing the door): a toilet at the far left, then a 5'-5" double vanity with two undermount sinks, a mirror over each sink.
Far end: a 28"-wide walk-in shower behind a frameless clear glass panel, with a point drain, shower head and valve.
Right wall: the wall the camera's door is in, running to the shower.`,
    zones: {
      walls: 'the large-format tile on ALL the shower walls (back, end and side walls inside the glass) and on the right-hand wall from the camera to the shower',
      focus: 'the accent tile on the long wall behind the toilet and vanity, floor to ceiling, around the two mirrors',
    },
    fixed: v => `3) Bathroom floor: Daltile Pearl Arabesque 12x24 porcelain, satin, light grey grout. Shower floor: the same marble look in a 2x2 matte mosaic.
Vanity: ${v || 'a floating flat-front white lacquer double vanity with a white quartz top'}. Wall-hung white toilet with a concealed tank and a small flush plate. GRAFF polished-nickel widespread faucets, polished-nickel shower trim and glass hardware, frameless clear glass. Mirrors reflect the opposite side of the room.`,
    light: 'soft, natural light from recessed ceiling lights and a warm fill, gentle falloff into corners, soft contact shadows under the floating vanity, realistic reflections in the glass, mirrors and polished tile',
  },
  powder: {
    room: v => `The room: an L-shaped powder room in a pre-war Park Avenue apartment in New York, 8'-0" ceiling. The main area is about 6'-6" wide and 5'-10" deep. Beside it is an entry alcove about 3'-6" wide and 4'-5" deep, where the door is, so the wall steps in where the alcove meets the main area.
The stone wall (the main area's long back wall): a compact wall-hung toilet in the corner by the mural wall, then a floating teak console vanity running to the corner where the wall steps in to form the alcove. On the console sits the London Basin Company "Celestine" basin with a deck-mounted faucet behind it, and above it a 28" round halo-lit mirror.
The mural wall is the main area's short end wall opposite the alcove. All other walls, including the alcove, are deep ink blue paint with no tile. There is no shower, no bath and no glass anywhere in this room. The alcove's end wall holds a 36" door that swings into the alcove; it stands fully open against the alcove side wall.
${{
  door: 'The camera stands in the entry alcove just inside the door, looking diagonally into the room: the near left foreground is the plain ink-blue painted wall of the alcove, seen edge-on, with the alcove floor and the corner where the wall steps in, the stone wall with the vanity and toilet runs along the left, and the mural wall is straight ahead at the far end.',
  corner: 'The camera stands where the alcove opens into the main area, looking into the far corner: the vanity is nearest on the left, the toilet in the far corner, the mural wall on the right.',
  back: 'The camera stands by the mural wall near the toilet, looking back toward the entry: the alcove and its open door are ahead, the ink-blue walls around them, and the end of the stone wall and the vanity on the right. The mural is behind the camera and not visible.',
}[v] || ''}`,
    zones: {
      walls: 'the wallcovering on the mural wall (the end wall opposite the alcove), floor to ceiling, edge to edge',
      focus: 'the stone on the far wall behind the toilet and vanity, floor to ceiling, around the round mirror',
    },
    fixed: v => `3) Floor: ${v || 'honed marble checkerboard of white Casablanca Carrara and grey Bardiglio, 12"x12" squares laid straight'}.
Vanity: a family teak console (about 36" wide, 20" deep, 8" thick) floating at counter height. On it, the London Basin Company "Celestine" countertop basin: a round 18" (460 mm) porcelain bowl, 6.5" tall on a 9" foot, with a softly scalloped, flower-like rim, in a celadon crackle glaze: the whole bowl is a pale celadon green-blue (not white, not grey) with fine crackle lines. A tall single-hole unlacquered-brass faucet is mounted on the console top behind the basin, its spout arching over the bowl; no wall-mounted faucet. Brass flush plate for the wall-hung toilet. The round mirror has a soft halo glow behind it.`,
    refs: [{ url: 'https://www.londonbasincompany.com/app/uploads/2022/06/Celestine3.jpg', label: 'the Celestine basin that sits on the teak console (copy its shape, scalloped rim and celadon crackle glaze)' }],
    light: 'warm, intimate evening light from the halo mirror and a recessed ceiling light, deeper shadows in the corners, soft reflections in the polished stone and the silk wallcovering',
  },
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
  const p = t.photo ? await photoData(t.photo) : null;
  if (p) { list.push(p); lines.push(`Image ${list.length} is the manufacturer's photo of the ${label}. This is what it really looks like: copy its exact colour, veining, sheen and texture.`); }
  if (t.swatch) { list.push(t.swatch); lines.push(p ? `Image ${list.length} is a flat line diagram of the ${label} layout (tile size, grout grid, piece shape) only; take colour and veining from the photo, not from the diagram.`
    : `Image ${list.length} is a flat computer drawing of the ${label} pattern (layout, piece shape, scale and colour). Reproduce it as the real material, never as a flat printed texture.`); }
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
      const by = clean(b.by, 40), extra = clean(b.extra, 400), room = b.room === 'powder' ? 'powder' : 'primary', R = ROOMS[room], view = clean(b.view, 20);
      const roomText = typeof R.room === 'function' ? R.room(view) : R.room;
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
Replace ONLY ${R.zones[target]} with this: ${t.desc}
${lines.join('\n')}
Cover exactly the same wall area the old finish covered, edge to edge, at correct real-world size and perspective (ceiling 8'). Tile sizes and grout spacing must match the description exactly; joints follow the wall planes.
Keep everything else in image 1 exactly as it is: camera, framing, the other wall, floor, vanity, sinks, mirrors, toilet, fixtures, glass, ceiling and lighting. Photorealistic and seamless. No text, no people.${extra ? '\nAlso: ' + extra : ''}`;
      } else {
        mode = 'fresh';
        const img = String(b.image || '');
        if (!/^data:image\/(jpeg|png);base64,/.test(img)) return res.status(400).json({ error: 'Missing view capture' });
        images.push(img);
        const wl = await tileImages(walls, room === 'powder' ? 'mural-wall finish' : 'shower-wall tile', images);
        const fl = await tileImages(focus, room === 'powder' ? 'stone-wall slab' : 'accent-wall tile', images);
        const refLines = [];
        for (const rf of R.refs || []) { const d = await photoData(rf.url); if (d) { images.push(d); refLines.push(`Image ${images.length} shows ${rf.label}.`); } }
        const vanity = clean(b.vanity, 200), floor = clean(b.floor, 300);
        prompt = `Create a real photograph of this room, shot for Architectural Digest by an interiors photographer on a full-frame camera with a 20mm lens from the doorway.
Image 1 is a rough grey 3D blockout. Use it ONLY for the camera position, framing and the layout: where each wall, the vanity, sinks, mirrors, toilet, glass and fixtures are and how big they are. Do NOT copy its look: its flat colours, plastic shading, lighting and simplified textures are placeholders. Every surface must be re-made as real material photographed in real light. Do not add windows, niches, benches, doors or fixtures that are not in image 1. Keep left and right exactly as in image 1: never mirror or flip the room, and keep every wall on the same side of the picture as in image 1.
${roomText}
The wall finishes are the point of this photo. Get each one right in size, layout, joint width and colour, finish and pattern, at true real-world scale, following the wall planes in perspective.
1) ${R.zones.walls[0].toUpperCase() + R.zones.walls.slice(1)}: ${walls.desc}
2) ${R.zones.focus[0].toUpperCase() + R.zones.focus.slice(1)}: ${focus.desc}
${R.fixed(room === 'powder' ? floor : vanity)}
${[...wl, ...fl, ...refLines].join('\n')}
Light and finish: ${R.light}, visible joint recess and natural variation in the material. It must read as an unretouched photograph, not a 3D render: no CG glow, no plastic sheen, no over-smooth surfaces. No people, no text, no watermark.${extra ? '\nAdditional direction from the owner: ' + extra : ''}`;
      }

      await bumpCount();
      const ar = ['4:3', '3:4', '16:9', '9:16', '1:1', '3:2', '2:3'].includes(b.ar) ? b.ar : 'match_input_image';
      const p = await rep(`models/${MODEL}/predictions`, { method: 'POST', body: JSON.stringify({ input: { prompt, image_input: images, resolution: '2K', output_format: 'jpg', aspect_ratio: mode === 'swap' ? 'match_input_image' : ar } }) });
      await writeJson(JOB(p.id), { room, mode, parent, target: mode === 'swap' ? (b.target === 'walls' ? 'walls' : 'focus') : null,
        walls: { id: walls.id, name: walls.name }, focus: { id: focus.id, name: focus.name }, by });
      return res.status(200).json({ id: p.id, status: p.status });
    }

    if (req.method === 'GET') {
      const id = String(req.query.id || '');
      if (!/^[a-z0-9]{10,40}$/.test(id)) return res.status(400).json({ error: 'Bad id' });
      const p = await rep('predictions/' + id);
      if (p.status === 'failed' || p.status === 'canceled') return res.status(200).json({ status: p.status, error: p.error || 'Render failed' });
      if (p.status !== 'succeeded') return res.status(200).json({ status: p.status });
      let out = Array.isArray(p.output) ? p.output[0] : p.output;
      const job = (await readJson(JOB(id))) || {};
      // second pass for fresh renders: re-shoot the first result as a real photograph without moving anything
      if (job.mode === 'fresh' && !job.done) {
        if (!job.polish) {
          let throttled = false;
          const p2 = await rep(`models/${MODEL}/predictions`, { method: 'POST', body: JSON.stringify({ input: { prompt: POLISH, image_input: [out], resolution: '2K', output_format: 'jpg', aspect_ratio: 'match_input_image' } }) }).catch(e => { throttled = e.code === 429; return null; });
          if (p2) { job.polish = p2.id; await writeJson(JOB(id), job); return res.status(200).json({ status: 'refining' }); }
          if (throttled && Date.now() - (job.t0 || (job.t0 = Date.now(), await writeJson(JOB(id), job), job.t0)) < 180000) return res.status(200).json({ status: 'refining' }); // Replicate rate limit: try again on the next poll
        } else {
          const p2 = await rep('predictions/' + job.polish).catch(() => null);
          if (p2 && !['succeeded', 'failed', 'canceled'].includes(p2.status)) return res.status(200).json({ status: 'refining' });
          if (p2 && p2.status === 'succeeded') out = Array.isArray(p2.output) ? p2.output[0] : p2.output; // otherwise keep the first pass
        }
      }
      const d = await read();
      let r = d.bathRenders.find(x => x.id === id);
      if (!r) {
        const img = await fetch(out); if (!img.ok) throw new Error('Could not fetch render output');
        const path = `lr13ab/files/b${id}.jpg`;
        await put(path, Buffer.from(await img.arrayBuffer()), { access: 'private', contentType: 'image/jpeg', addRandomSuffix: false, allowOverwrite: true });
        r = { id, path, at: Date.now(), room: job.room || 'primary', mode: job.mode || 'fresh', target: job.target || null, parent: job.parent || null, walls: job.walls || null, focus: job.focus || null, by: job.by || '' };
        d.bathRenders.push(r); await write(d);
      }
      return res.status(200).json({ status: 'succeeded', render: r, bathRenders: d.bathRenders });
    }
    return res.status(405).json({ error: 'Method not allowed' });
  } catch (e) {
    return res.status(e.code && e.code < 600 ? e.code : 500).json({ error: String((e && e.message) || e) });
  }
}
