// Chat edits for the kitchen model (kitchen.html). Returns {summary, ops:[{tool, args}]}; the page applies the ops.
import { callTool } from './_claude.js';
const TOOLS = ['set_finish', 'set_paint', 'set_options', 'update_item', 'add_item', 'remove_item', 'use_attached_photo', 'set_view'];
const APPLY = {
  name: 'apply_changes',
  description: 'Apply the requested changes to the kitchen model as a list of operations, in order.',
  input_schema: { type: 'object', properties: {
    summary: { type: 'string', description: 'One or two plain sentences saying what changed, or why nothing could change.' },
    ops: { type: 'array', items: { type: 'object', properties: {
      tool: { type: 'string', enum: TOOLS },
      args: { type: 'object', description: 'set_finish {slot, preset?, color?, color2?, roughness?, scale_in?, link?, note?, door_style?, trim?}; set_paint {slot, query} looks up a real paint by brand name or code (e.g. "Benjamin Moore Hale Navy", "HC-154", "SW 7005") and applies its exact color; set_options {door_style?, hardware?, backsplash?, floor_dir?, plank_w?}; update_item {id, x?, z?, y?, w?, d?, h?, face?, slot?, fronts?, label?}; add_item {type, label, x, z, w, d, h, y?, face?, slot?, fronts?}; remove_item {id}; use_attached_photo {slot, scale_in?}; set_view {view}' }
    }, required: ['tool', 'args'] } }
  }, required: ['summary', 'ops'] }
};

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  const b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  const text = String(b.text || '').slice(0, 2000);
  const guide = String(b.guide || '').slice(0, 14000);
  const model = JSON.stringify(b.model || {}).slice(0, 60000);
  const image = typeof b.image === 'string' && b.image.length < 3_500_000 && /^data:image\/(jpeg|png|webp);base64,/.test(b.image) ? b.image : null;
  if (!text && !image) return res.status(400).json({ error: 'Type a request or attach a photo' });
  const history = (Array.isArray(b.history) ? b.history : []).slice(-8).filter(m => m && (m.role === 'user' || m.role === 'assistant') && m.content).map(m => ({ role: m.role, content: String(m.content).slice(0, 1500) }));
  while (history.length && history[0].role !== 'user') history.shift();
  if (history.length && history[history.length - 1].role === 'user') history.pop();
  const content = [];
  if (image) { const m = image.match(/^data:(image\/[a-z]+);base64,(.+)$/); content.push({ type: 'image', source: { type: 'base64', media_type: m[1], data: m[2] } }); }
  content.push({ type: 'text', text: `Request: ${text || '(see the attached photo)'}${image ? '\n(The user attached a photo; use_attached_photo applies it as a texture.)' : ''}\n\nCurrent model:\n${model}` });
  try {
    const o = await callTool(req, { system: guide + '\nAnswer only by calling apply_changes. Do every part of the request you can; if part is impossible with these tools, say so in summary. When the user names a real paint color, use set_paint rather than guessing a hex.', content, tool: APPLY, history, maxTokens: 3000 });
    const ops = (Array.isArray(o.ops) ? o.ops : []).filter(x => x && TOOLS.includes(x.tool) && x.args && typeof x.args === 'object').slice(0, 40);
    return res.status(200).json({ summary: String(o.summary || '').slice(0, 600), ops });
  } catch (e) { return res.status(e.code || 502).json({ error: String(e.message || e).slice(0, 300) }); }
}
