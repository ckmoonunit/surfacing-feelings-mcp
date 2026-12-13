import { challengeResponse } from './challenge.js';
// Cloudflare Worker entry: MCP over Streamable HTTP at /mcp, stateless, JSON responses only.
// Nothing here logs request bodies, and the worker has no storage bindings (see wrangler.toml).

import data from './data.json';
import { handleMessage, SERVER_VERSION } from './mcp.js';

const MAX_BODY = 64 * 1024;
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version, Authorization',
  'Access-Control-Expose-Headers': 'Mcp-Session-Id',
};

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...CORS } });

export default {
  async fetch(request, env = {}) {
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

    if (url.pathname === '/' && request.method === 'GET') {
      return new Response(
        `Surfacing Feelings MCP server v${SERVER_VERSION}\n\n` +
        `MCP endpoint (Streamable HTTP): ${url.origin}/mcp\n` +
        `Feeling words and body sensations from the Surfacing app, in its 46 languages. Read-only, stores nothing.\n` +
        `Browse the same list: https://surfacingapp.com/feelings.html\n` +
        `Privacy: https://surfacingapp.com/privacy.html#mcp\n`,
        { headers: { 'Content-Type': 'text/plain; charset=utf-8', ...CORS } });
    }

    // OpenAI plugin domain check: the portal shows a token, which is set as the OPENAI_APPS_CHALLENGE var
    // (wrangler secret put OPENAI_APPS_CHALLENGE). Plain text, the exact token only. 404 until it is set.
    if (url.pathname === '/.well-known/openai-apps-challenge' && request.method === 'GET') return challengeResponse(env, CORS);
    if (url.pathname !== '/mcp') return new Response('Not found', { status: 404, headers: CORS });

    // Stateless server: no SSE stream to open and no session to delete.
    if (request.method !== 'POST') {
      return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'POST, OPTIONS', ...CORS } });
    }

    const raw = await request.text();
    if (raw.length > MAX_BODY) return json({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Request too large' } }, 413);

    let msg;
    try { msg = JSON.parse(raw); } catch {
      return json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400);
    }

    const opts = { protocolVersion: request.headers.get('MCP-Protocol-Version') || undefined };
    if (Array.isArray(msg)) {
      const out = msg.map(m => handleMessage(data, m, opts)).filter(Boolean);
      return out.length ? json(out) : new Response(null, { status: 202, headers: CORS });
    }
    const out = handleMessage(data, msg, opts);
    return out ? json(out) : new Response(null, { status: 202, headers: CORS });
  },
};
