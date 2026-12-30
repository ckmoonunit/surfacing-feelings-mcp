import { challengeResponse } from './challenge.js';
// Cloudflare Worker entry: MCP over Streamable HTTP at /mcp, stateless, JSON responses only.
// Nothing here logs request bodies, and the worker has no storage bindings (see wrangler.toml). The optional
// layout counter (src/counts.js) is off unless COUNT_LAYOUTS="1" AND a LAYOUT_COUNTS binding exist; neither is set.

import baseData from './data.json' with { type: 'json' };
import layouts from './layouts.json' with { type: 'json' };
import { handleMessage, SERVER_VERSION } from './mcp.js';
import { layoutCounter } from './counts.js';
import { reportPage, UNLOCK_TEXT, REPORT_TEMPLATE } from './report.js';
import { FAVICON_ICO, ICON_PNG } from './icons.js';

const bytes = b64 => Uint8Array.from(atob(b64), c => c.charCodeAt(0));

const data = { ...baseData, layouts };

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
  async fetch(request, env = {}, ctx) {
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

    if (url.pathname === '/' && request.method === 'GET') {
      // A small HTML page (not plain text) so favicon services and crawlers find the icon for this host.
      return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8">
<title>Surfacing Feelings MCP server</title>
<meta name="description" content="Feeling words, body sensations and AI JSON report layouts from the Surfacing app, as a read-only MCP server. Stores nothing.">
<link rel="icon" href="/favicon.ico" sizes="any"><link rel="icon" href="/icon.png" type="image/png" sizes="192x192"><link rel="apple-touch-icon" href="/icon.png">
<meta property="og:image" content="https://surfacingapp.com/assets/og-image.png"></head>
<body style="font:16px/1.5 system-ui,sans-serif;max-width:40em;margin:3em auto;padding:0 1em">
<p><img src="/icon.png" alt="Surfacing app icon" width="64" height="64"></p>
<h1>Surfacing Feelings MCP server v${SERVER_VERSION}</h1>
<p>MCP endpoint (Streamable HTTP): <code>${url.origin}/mcp</code></p>
<p>Feeling words and body sensations from the Surfacing app, in its 60 languages, and report layouts for its AI JSON export. Read-only, stores nothing.</p>
<p><a href="https://surfacingapp.com/mcp.html">Setup steps</a> · <a href="https://surfacingapp.com/feelings.html">Browse the feelings list</a> · <a href="https://surfacingapp.com/privacy.html#mcp">Privacy</a></p>
</body></html>`, { headers: { 'Content-Type': 'text/html; charset=utf-8', ...CORS } });
    }

    if ((url.pathname === '/favicon.ico' || url.pathname === '/icon.png') && request.method === 'GET') {
      const ico = url.pathname === '/favicon.ico';
      return new Response(bytes(ico ? FAVICON_ICO : ICON_PNG),
        { headers: { 'Content-Type': ico ? 'image/x-icon' : 'image/png', 'Cache-Control': 'public, max-age=86400', ...CORS } });
    }

    // OpenAI plugin domain check: the portal shows a token, which is set as the OPENAI_APPS_CHALLENGE var
    // (wrangler secret put OPENAI_APPS_CHALLENGE). Plain text, the exact token only. 404 until it is set.
    if (url.pathname === '/.well-known/openai-apps-challenge' && request.method === 'GET') return challengeResponse(env, CORS);
    // Safety AI check (12/29): the fixed unlock key for the AI JSON file's entries_locked. Not a secret and not
    // encryption: a consent gate that makes an assistant ask the person first. entries_locked_v picks the key.
    if (url.pathname === '/unlock' && request.method === 'GET') {
      return new Response(UNLOCK_TEXT,
        { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'X-Robots-Tag': 'noindex', ...CORS } });
    }

    // The fill-in report page (12/29): the same HTML get_report_guide appends. Static, no input, nothing logged.
    // Same page as plain text (12/29): some assistants' page readers turn HTML into markdown and lose the page; text/plain
    // reaches them byte for byte.
    if (url.pathname === '/report/template.txt' && request.method === 'GET') {
      return new Response(REPORT_TEMPLATE,
        { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=3600', 'X-Robots-Tag': 'noindex', ...CORS } });
    }
    if (url.pathname === '/report/template' && request.method === 'GET') {
      return new Response(REPORT_TEMPLATE,
        { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=3600', 'X-Robots-Tag': 'noindex', ...CORS } });
    }

    // Plain web version of the report tools, for assistants that only have a web fetch tool (no connector).
    // GET /report = the guide; GET /report/ptsd+grief = the guide plus each layout. The path holds condition ids
    // only (the app never writes custom condition names here). Nothing is logged or stored.
    if ((url.pathname === '/report' || url.pathname.startsWith('/report/')) && request.method === 'GET') {
      const ids = decodeURIComponent(url.pathname.slice('/report'.length).replace(/^\//, ''))
        .split(/[+, ]+/).map(x => x.trim()).filter(Boolean).slice(0, 12);
      const onLayout = layoutCounter(env, ctx);
      return new Response(reportPage(layouts, ids, onLayout),
        { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=3600', 'X-Robots-Tag': 'noindex', ...CORS } });
    }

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
    const onLayout = layoutCounter(env, ctx);
    if (onLayout) opts.onLayout = onLayout;
    if (Array.isArray(msg)) {
      const out = msg.map(m => handleMessage(data, m, opts)).filter(Boolean);
      return out.length ? json(out) : new Response(null, { status: 202, headers: CORS });
    }
    const out = handleMessage(data, msg, opts);
    return out ? json(out) : new Response(null, { status: 202, headers: CORS });
  },
};
