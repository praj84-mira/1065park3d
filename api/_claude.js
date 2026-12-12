// Shared Claude call (forced tool use). ANTHROPIC_API_KEY if set, otherwise Vercel AI Gateway (AI_GATEWAY_API_KEY or OIDC token).
export async function callTool(req, { system, content, tool, history = [], maxTokens = 2000 }) {
  const gw = !process.env.ANTHROPIC_API_KEY && (process.env.AI_GATEWAY_API_KEY || req.headers['x-vercel-oidc-token'] || process.env.VERCEL_OIDC_TOKEN);
  if (!process.env.ANTHROPIC_API_KEY && !gw) throw Object.assign(new Error('AI isn’t set up on this site yet'), { code: 503 });
  const models = gw ? (process.env.AI_MODEL_MESSAGES || 'anthropic/claude-opus-5.5,anthropic/claude-sonnet-5.5,anthropic/claude-sonnet-4.5').split(',')
    : (process.env.ANTHROPIC_MODEL || 'claude-opus-5-5,claude-sonnet-5-5').split(',');
  for (const f of gw ? ['anthropic/claude-opus-5.5', 'anthropic/claude-sonnet-5.5'] : ['claude-opus-5-5', 'claude-sonnet-5-5']) if (!models.map(x => x.trim()).includes(f)) models.push(f); // fallbacks if a pinned model is retired
  const url = gw ? 'https://ai-gateway.vercel.sh/v1/messages' : 'https://api.anthropic.com/v1/messages';
  const auth = gw ? { authorization: 'Bearer ' + gw } : { 'x-api-key': process.env.ANTHROPIC_API_KEY };
  let last = 'No model answered';
  for (const m of models) for (const forced of [true, false]) {
    try {
      const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'anthropic-version': '2023-06-01', ...auth },
        body: JSON.stringify({ model: m.trim(), max_tokens: maxTokens + (forced ? 0 : 4000), system: forced ? system : system + `\nYou must respond by calling the ${tool.name} tool.`, tools: [tool], tool_choice: forced ? { type: 'tool', name: tool.name } : { type: 'auto' }, messages: [...history, { role: 'user', content }] }), signal: AbortSignal.timeout(110000) });
      const j = await r.json().catch(() => ({}));
      if (r.ok) { const tu = (j.content || []).find(c => c.type === 'tool_use'); if (tu) return tu.input || {};
        const t = (j.content || []).map(c => c.text || '').join(''); const a = t.indexOf('{'), b = t.lastIndexOf('}'); if (a >= 0 && b > a) { try { return JSON.parse(t.slice(a, b + 1)); } catch {} }
        last = 'Model answered without using the tool'; break; }
      last = (j.error && j.error.message) || ('HTTP ' + r.status);
      if (r.status === 401 || r.status === 403) return Promise.reject(Object.assign(new Error(last), { code: 502 })); // bad key: other models won't help
      if (forced && /tool_choice/i.test(last)) continue; // this model needs tool_choice auto
      break;
    } catch (e) { last = String((e && e.message) || e); break; }
  }
  throw Object.assign(new Error(String(last).slice(0, 300)), { code: 502 });
}
