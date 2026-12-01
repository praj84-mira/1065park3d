// Shared Replicate + render-budget helpers for the bath renders (api/bath.js).
import { put, get } from '@vercel/blob';

export const MODEL = 'google/nano-banana-pro';
const DAILY_CAP = Number(process.env.RENDER_DAILY_CAP || 30); // shared with api/render.js

function token() { const t = process.env.REPLICATE_API_TOKEN; if (!t) throw Object.assign(new Error('Rendering is not set up yet (missing REPLICATE_API_TOKEN).'), { code: 503 }); return t; }
export async function rep(path, init = {}) {
  const r = await fetch('https://api.replicate.com/v1/' + path, { ...init, headers: { authorization: 'Bearer ' + token(), 'content-type': 'application/json', ...(init.headers || {}) } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.detail || j.title || ('Replicate error ' + r.status)), { code: r.status === 429 ? 429 : 502 });
  return j;
}
export async function bumpCount() {
  const day = new Date().toISOString().slice(0, 10), p = `lr13ab/render-count/${day}.json`;
  let n = 0;
  const r = await get(p, { access: 'private', useCache: false }).catch(() => null);
  if (r && r.statusCode === 200 && r.stream) { try { n = JSON.parse(await new Response(r.stream).text()).n || 0; } catch {} }
  if (n >= DAILY_CAP) throw Object.assign(new Error(`Daily render limit (${DAILY_CAP}) reached. Try again tomorrow.`), { code: 429 });
  await put(p, JSON.stringify({ n: n + 1 }), { access: 'private', allowOverwrite: true, addRandomSuffix: false, contentType: 'application/json' });
}
export async function blobDataUrl(path) {
  const r = await get(path, { access: 'private' }).catch(() => null);
  if (!r || r.statusCode !== 200 || !r.stream) return null;
  return `data:${r.blob.contentType || 'image/jpeg'};base64,` + Buffer.from(await new Response(r.stream).arrayBuffer()).toString('base64');
}
export async function readJson(path) {
  const r = await get(path, { access: 'private', useCache: false }).catch(() => null);
  if (!r || r.statusCode !== 200 || !r.stream) return null;
  try { return JSON.parse(await new Response(r.stream).text()); } catch { return null; }
}
export const writeJson = (path, o) => put(path, JSON.stringify(o), { access: 'private', contentType: 'application/json', addRandomSuffix: false, allowOverwrite: true });
