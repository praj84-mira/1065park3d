// Chat edits for the kitchen model (kitchen.html). Returns {summary, ops:[{tool, args}]}; the page applies the ops.
// Auth: same as api/ai.js - ANTHROPIC_API_KEY if set, otherwise Vercel AI Gateway (AI_GATEWAY_API_KEY or the deployment's OIDC token).
const TOOLS = ['set_finish', 'set_options', 'update_item', 'add_item', 'remove_item', 'use_attached_photo', 'set_view'];
const APPLY = {
  name: 'apply_changes',
  description: 'Apply the requested changes to the kitchen model as a list of operations, in order.',
  input_schema: { type: 'object', properties: {
    summary: { type: 'string', description: 'One or two plain sentences saying what changed, or why nothing could change.' },
    ops: { type: 'array', items: { type: 'object', properties: {
      tool: { type: 'string', enum: TOOLS },
      args: { type: 'object', description: 'set_finish {slot, preset?, color?, color2?, roughness?, scale_in?, link?, note?}; set_options {door_style?, hardware?, backsplash?, floor_dir?, plank_w?}; update_item {id, x?, z?, y?, w?, d?, h?, face?, slot?, fronts?, label?}; add_item {type, label, x, z, w, d, h, y?, face?, slot?, fronts?}; remove_item {id}; use_attached_photo {slot, scale_in?}; set_view {view}' }
    }, required: ['tool', 'args'] } }
  }, required: ['summary', 'ops'] }
};

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  const b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  const text = String(b.text || '').slice(0, 2000);
  const guide = String(b.guide || '').slice(0, 12000);
  const model = JSON.stringify(b.model || {}).slice(0, 60000);
  const image = typeof b.image === 'string' && b.image.length < 3_500_000 && /^data:image\/(jpeg|png|webp);base64,/.test(b.image) ? b.image : null;
  if (!text && !image) return res.status(400).json({ error: 'Type a request or attach a photo' });
  const history = (Array.isArray(b.history) ? b.history : []).slice(-8).filter(m => m && (m.role === 'user' || m.role === 'assistant') && m.content).map(m => ({ role: m.role, content: String(m.content).slice(0, 1500) }));
  while (history.length && history[0].role !== 'user') history.shift();
  if (history.length && history[history.length - 1].role === 'user') history.pop();

  const content = [];
  if (image) { const m = image.match(/^data:(image\/[a-z]+);base64,(.+)$/); content.push({ type: 'image', source: { type: 'base64', media_type: m[1], data: m[2] } }); }
  content.push({ type: 'text', text: `Request: ${text || '(see the attached photo)'}${image ? '\n(The user attached a photo; use_attached_photo applies it as a texture.)' : ''}\n\nCurrent model:\n${model}` });
  const system = guide + '\nAnswer only by calling apply_changes. Do every part of the request you can; if part is impossible with these tools, say so in summary.';

  const gw = !process.env.ANTHROPIC_API_KEY && (process.env.AI_GATEWAY_API_KEY || req.headers['x-vercel-oidc-token'] || process.env.VERCEL_OIDC_TOKEN);
  if (!process.env.ANTHROPIC_API_KEY && !gw) return res.status(503).json({ error: 'AI isn’t set up on this site yet' });
  const models = gw ? (process.env.AI_MODEL_MESSAGES || 'anthropic/claude-opus-5.5,anthropic/claude-sonnet-5.5,anthropic/claude-sonnet-4.5').split(',')
    : (process.env.ANTHROPIC_MODEL || 'claude-opus-5-5,claude-sonnet-5-5,claude-sonnet-4-5').split(',');
  const url = gw ? 'https://ai-gateway.vercel.sh/v1/messages' : 'https://api.anthropic.com/v1/messages';
  const auth = gw ? { authorization: 'Bearer ' + gw } : { 'x-api-key': process.env.ANTHROPIC_API_KEY };
  let last = 'No model answered';
  for (const m of models) {
    try {
      const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'anthropic-version': '2023-06-01', ...auth },
        body: JSON.stringify({ model: m.trim(), max_tokens: 3000, system, tools: [APPLY], tool_choice: { type: 'tool', name: 'apply_changes' }, messages: [...history, { role: 'user', content }] }), signal: AbortSignal.timeout(100000) });
      const j = await r.json().catch(() => ({}));
      if (r.ok) {
        const tu = (j.content || []).find(c => c.type === 'tool_use');
        const o = (tu && tu.input) || {};
        const ops = (Array.isArray(o.ops) ? o.ops : []).filter(x => x && TOOLS.includes(x.tool) && x.args && typeof x.args === 'object').slice(0, 40);
        return res.status(200).json({ summary: String(o.summary || '').slice(0, 600), ops });
      }
      last = (j.error && j.error.message) || ('HTTP ' + r.status);
      if (r.status === 401 || r.status === 403) break;
    } catch (e) { last = String((e && e.message) || e); }
  }
  return res.status(502).json({ error: String(last).slice(0, 300) });
}
