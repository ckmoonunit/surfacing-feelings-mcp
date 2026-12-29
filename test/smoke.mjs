// End-to-end check against a running server: node test/smoke.mjs [base-url]
const base = (process.argv[2] || 'http://localhost:8787').replace(/\/$/, '');
let id = 0;
async function rpc(method, params) {
  const res = await fetch(`${base}/mcp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify(params === undefined && method.startsWith('notifications/')
      ? { jsonrpc: '2.0', method } : { jsonrpc: '2.0', id: ++id, method, params }),
  });
  if (res.status === 202) return { status: 202 };
  return { status: res.status, body: await res.json() };
}
const check = (ok, label) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`); if (!ok) process.exitCode = 1; };

const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'smoke', version: '1' } });
check(init.body?.result?.serverInfo?.name === 'surfacing-feelings', `initialize (${init.status})`);
check((await rpc('notifications/initialized')).status === 202, 'initialized notification -> 202');
const list = await rpc('tools/list', {});
check(list.body?.result?.tools?.length === 9 && list.body.result.tools.every(t => t.annotations?.readOnlyHint === true && t.annotations.idempotentHint === true && t.annotations.destructiveHint === false), `tools/list (${list.body?.result?.tools?.map(t => t.name).join(', ')})`);
const s = await rpc('tools/call', { name: 'search_words', arguments: { query: 'tight' } });
check(/Chest tightness/.test(s.body?.result?.content?.[0]?.text || ''), 'search_words "tight"');
const g = await rpc('tools/call', { name: 'get_feeling_words', arguments: { category: 'Grief & Longing' } });
check(/Yearning/.test(g.body?.result?.content?.[0]?.text || ''), 'get_feeling_words "Grief & Longing"');
const es = await rpc('tools/call', { name: 'search_words', arguments: { query: 'miedo', language: 'es' } });
check(/Con miedo \(Afraid\)/.test(es.body?.result?.content?.[0]?.text || ''), 'search_words "miedo" in es');
const info = await rpc('tools/call', { name: 'get_app_info', arguments: {} });
check(/HIPAA-aligned/.test(info.body?.result?.content?.[0]?.text || ''), 'get_app_info');
const guide = await rpc('tools/call', { name: 'get_report_guide', arguments: {} });
check(/not covered by HIPAA/.test(guide.body?.result?.content?.[0]?.text || ''), 'get_report_guide');
const ocd = await rpc('tools/call', { name: 'get_condition_layout', arguments: { condition: 'OCD' } });
check(/^# OCD \(General\): AI report layout/.test(ocd.body?.result?.content?.[0]?.text || ''), 'get_condition_layout "OCD"');
const odd = await rpc('tools/call', { name: 'get_condition_layout', arguments: { condition: 'my knee thing' } });
check(/Custom or other condition/.test(odd.body?.result?.content?.[0]?.text || ''), 'get_condition_layout unknown -> general layout');
const get = await fetch(`${base}/mcp`);
check(get.status === 405, `GET /mcp -> ${get.status}`);
