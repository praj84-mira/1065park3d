// Crown molding renders (crown.html). POST {prompt, refs:[{url,label}]} -> {path} of the generated image in Blob.
// Nano Banana Pro (google/gemini-3-pro-image) through Vercel AI Gateway; auth is the deployment's OIDC token. Counts toward the shared daily cap.
import { generateText } from 'ai';
import { put } from '@vercel/blob';
import { bumpCount } from './_rep.js';
import { safeUrl, UA } from './_net.js';

async function fetchImage(raw) {
  const u = safeUrl(raw); if (!u) return null;
  const r = await fetch(u, { headers: { 'user-agent': UA, accept: 'image/*', referer: u.origin + '/' }, redirect: 'follow', signal: AbortSignal.timeout(15000) }).catch(() => null);
  if (!r || !r.ok) return null;
  const mediaType = (r.headers.get('content-type') || 'image/jpeg').split(';')[0];
  if (!/^image\/(jpeg|png|webp)$/.test(mediaType)) return null;
  const buf = Buffer.from(await r.arrayBuffer()); return buf.length < 8e6 ? { buf, mediaType } : null;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  try {
    const b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const prompt = String(b.prompt || '').slice(0, 6000);
    if (!prompt) return res.status(400).json({ error: 'Missing prompt' });
    if (!process.env.AI_GATEWAY_API_KEY && !process.env.VERCEL_OIDC_TOKEN && req.headers['x-vercel-oidc-token']) process.env.VERCEL_OIDC_TOKEN = req.headers['x-vercel-oidc-token'];
    const content = [], used = [];
    for (const r of (Array.isArray(b.refs) ? b.refs : []).slice(0, 6)) {
      const img = await fetchImage(r && r.url);
      if (!img) continue;
      content.push({ type: 'text', text: `Reference: ${String(r.label || '').slice(0, 200)}` }, { type: 'image', image: img.buf, mediaType: img.mediaType });
      used.push(r.url);
    }
    content.push({ type: 'text', text: prompt });
    await bumpCount();
    const result = await generateText({
      model: 'google/gemini-3-pro-image',
      messages: [{ role: 'user', content }],
      providerOptions: { google: { responseModalities: ['TEXT', 'IMAGE'], imageConfig: { aspectRatio: '3:2', imageSize: '2K' } } }
    });
    const f = (result.files || []).find(x => String(x.mediaType || '').startsWith('image/'));
    if (!f) return res.status(502).json({ error: 'No image returned', text: String(result.text || '').slice(0, 500) });
    const ext = /png/.test(f.mediaType) ? 'png' : /webp/.test(f.mediaType) ? 'webp' : 'jpg';
    const path = `lr13ab/files/crown${Date.now().toString(36)}.${ext}`;
    await put(path, Buffer.from(f.uint8Array), { access: 'private', contentType: f.mediaType, addRandomSuffix: false, allowOverwrite: true });
    return res.status(200).json({ path, refsUsed: used, text: String(result.text || '').slice(0, 500) });
  } catch (e) {
    return res.status(e.code && e.code < 600 ? e.code : 500).json({ error: String((e && e.message) || e).slice(0, 400) });
  }
}
