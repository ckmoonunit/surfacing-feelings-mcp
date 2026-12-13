// OpenAI plugin domain check. The portal shows a token; set it with `npx wrangler secret put OPENAI_APPS_CHALLENGE`.
// The response is the exact token as plain text, nothing else. 404 until it is set.
export function challengeResponse(env = {}, headers = {}) {
  const token = String(env.OPENAI_APPS_CHALLENGE || '').trim();
  return token
    ? new Response(token, { headers: { 'content-type': 'text/plain; charset=utf-8', ...headers } })
    : new Response('Not found', { status: 404, headers });
}
