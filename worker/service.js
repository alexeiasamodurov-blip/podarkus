import { GENERATE_SYSTEM, parseGenerated } from './generation.js';
import { validate, restrictionsFor } from './constraints.js';
import { isAllowedOrigin } from './origins.js';
export const MODEL = '@cf/google/gemma-4-26b-a4b-it';
const MAX_BODY = 16000;
async function readBody(request) {
  if (Number(request.headers.get('content-length')) > MAX_BODY) throw Error('Body too large');
  const reader = request.body?.getReader();
  if (!reader) throw Error('Missing body');
  let bytes = 0, chunks = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.length;
      if (bytes > MAX_BODY) { await reader.cancel(); throw Error('Body too large'); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const body = new Uint8Array(bytes);
  let offset = 0;
  for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.length; }
  return JSON.parse(new TextDecoder().decode(body));
}

export function createHandler({ verifyToken }) {
  return async function handle(request, env) {
    const origin = request.headers.get('Origin');
    const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Vary': 'Origin', 'X-Content-Type-Options': 'nosniff' };
    if (isAllowedOrigin(origin, env)) headers['Access-Control-Allow-Origin'] = origin;
    const response = (data, status = 200) => Response.json(data, { status, headers });
    const path = new URL(request.url).pathname;
    if (path === '/health' && request.method === 'GET') return response({ ok: true, service: 'podarkus-ai', model: MODEL, mode:'ai-only' });
    if (!isAllowedOrigin(origin, env)) return response({ error: 'origin_not_allowed' }, 403);
    if (path !== '/recommend') return response({ error: 'not_found' }, 404);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: {
      ...headers, 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Max-Age': '600'
    } });
    if (request.method !== 'POST') return response({ error: 'method_not_allowed' }, 405);
    const bearer = request.headers.get('Authorization') || '';
    if (!/^Bearer [A-Za-z0-9_.-]{50,8000}$/.test(bearer)) return response({ error: 'sign_in_required' }, 401);
    let identity;
    try { identity = await verifyToken(bearer.slice(7), env.FIREBASE_PROJECT_ID, env); }
    catch { return response({ error: 'sign_in_required' }, 401); }
    if (!request.headers.get('content-type')?.startsWith('application/json')) return response({ error: 'invalid_answers' }, 400);
    let answers, clarification;
    try {
      const payload = await readBody(request);
      answers = validate(payload?.answers);
      clarification = payload.clarification ?? '';
      if (typeof clarification !== 'string' || clarification.length > 800) throw Error('Invalid clarification');
    } catch { return response({ error: 'invalid_answers' }, 400); }
    try {
      const allowed = await env.USER_LIMIT.limit({ key: identity.sub });
      if (!allowed.success) return response({ error: 'rate_limited' }, 429);
      const refined = {...answers, interests:[answers.interests, clarification].join('. ')};
      const checks = restrictionsFor(refined);
      const prompt = {answers:{...answers,exclude_codes:checks.applied_exclusions},clarification};
      const output = await env.AI.run(MODEL, {
        messages:[{role:'system',content:GENERATE_SYSTEM},{role:'user',content:JSON.stringify(prompt)}],
        max_completion_tokens:2200,temperature:0.4,chat_template_kwargs:{enable_thinking:false},response_format:{type:'json_object'}
      });
      return response(parseGenerated(output, refined, checks));
    } catch {
      // Includes exhausted free allocation, provider outage, and malformed model output.
      return response({ error: 'ai_unavailable' }, 503);
    }
  };
}
