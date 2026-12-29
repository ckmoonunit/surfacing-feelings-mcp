import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { handleMessage, callTool, TOOLS } from '../src/mcp.js';
import { resolveCondition, REPORT_GUIDE, GENERIC_LAYOUT } from '../src/report.js';
import { layoutCounter, COUNT_SQL } from '../src/counts.js';
import worker from '../src/index.js';

const base = JSON.parse(readFileSync(new URL('../src/data.json', import.meta.url)));
const layouts = JSON.parse(readFileSync(new URL('../src/layouts.json', import.meta.url)));
const data = { ...base, layouts };
const call = (name, args, opts) => callTool(data, name, args, opts);
const textOf = r => r.content[0].text;
const DASH = /[\u2013\u2014]/;
const REPORT_TOOLS = ['get_report_guide', 'get_condition_layout', 'list_report_conditions'];

test('report tools exist with title, full annotations, and closed input schemas', () => {
  for (const n of REPORT_TOOLS) {
    const t = TOOLS.find(x => x.name === n);
    assert.ok(t, n);
    assert.ok(t.title && t.annotations.title === t.title, n);
    assert.deepEqual(
      [t.annotations.readOnlyHint, t.annotations.destructiveHint, t.annotations.idempotentHint, t.annotations.openWorldHint],
      [true, false, true, false], n);
    assert.equal(t.inputSchema.additionalProperties, false, n);
  }
  const layout = TOOLS.find(t => t.name === 'get_condition_layout');
  assert.deepEqual(Object.keys(layout.inputSchema.properties), ['condition'], 'condition is the only input');
  assert.deepEqual(layout.inputSchema.required, ['condition']);
  assert.equal(layout.inputSchema.properties.condition.maxLength, 100);
  assert.deepEqual(TOOLS.find(t => t.name === 'get_report_guide').inputSchema.properties, {});
  // The old five are still there
  for (const n of ['list_categories', 'get_feeling_words', 'get_body_sensations', 'search_words', 'get_app_info']) {
    assert.ok(TOOLS.some(t => t.name === n), n);
  }
});

test('descriptions and instructions tell the AI the user data never comes here', () => {
  assert.match(TOOLS.find(t => t.name === 'get_condition_layout').description, /no entries or personal data/);
  assert.match(TOOLS.find(t => t.name === 'get_condition_layout').inputSchema.properties.condition.description, /never entries/);
  assert.match(TOOLS.find(t => t.name === 'get_report_guide').description, /nothing from it goes to this server/);
  const init = handleMessage(data, { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }).result.instructions;
  assert.match(init, /Never send the file/);
});

test('layouts cover every built-in condition and drop the internal panel notes', () => {
  assert.equal(layouts.conditions.length, 47);
  for (const c of layouts.conditions) {
    assert.match(c.layout, /^# /, c.id);
    assert.match(c.layout, /^## Order/m, c.id);
    assert.doesNotMatch(c.layout, /^## Panel disagreements/m, c.id);
  }
});

test('the guide has the consent step, the structure, the field reference and the privacy line', () => {
  const t = textOf(call('get_report_guide', {}));
  assert.match(t, /not covered by HIPAA/);
  assert.match(t, /HIPAA-aligned/);
  assert.doesNotMatch(t.replace(/Never call Surfacing or this report "HIPAA compliant"/, ''), /HIPAA compliant/i);
  assert.match(t, /exactly two paragraphs/);
  assert.match(t, /one combined two-paragraph summary/);
  assert.match(t, /data_i18n/);
  assert.match(t, /Recharts/);
  assert.match(t, /Never add diagnosis disclaimers/);
  for (const f of ['selected_conditions', 'condition_events', 'segments', 'medications', 'cycle_days', 'skill_helped', 'condition_data', 'local_date']) {
    assert.ok(t.includes(f), f);
  }
  assert.match(t, /never receives the user's file/);
  assert.match(t, /988/);
});

test('get_condition_layout matches id, name, name part and alias, any case', () => {
  const idOf = q => resolveCondition(layouts, q);
  for (const [q, id] of [
    ['ocd', 'ocd'], ['OCD', 'ocd'], ['OCD (General)', 'ocd'], ['ptsd', 'ptsd'], ['PTSD', 'ptsd'], ['c-ptsd', 'ptsd'],
    ['Grief', 'grief'], ['grief / bereavement', 'grief'], ['bereavement', 'grief'], ['ADHD', 'adhd'], ['add', 'adhd'],
    ['depression', 'mdd'], ['Bipolar', 'bipolar'], ['skin picking', 'excoriation'], ['Type 1', 'type1_diabetes'],
    ['type2 diabetes', 'type2_diabetes'], ['Contamination OCD', 'contamination_ocd'], ['  Migraine  ', 'migraine'],
    ['ROCD', 'relationship_ocd'], ['sad', 'sad'], ['social_anxiety', 'social_anxiety'], ['panic', 'panic'],
    ['Panic Attack', 'panic_attack'], ['type1_diabetes', 'type1_diabetes'], ['Social Anxiety', 'social_anxiety'], ['Généralized anxiety disorder', 'gad'],
  ]) {
    const r = idOf(q);
    assert.equal(r.kind, 'found', q);
    assert.equal(r.condition.id, id, q);
  }
  const t = textOf(call('get_condition_layout', { condition: 'Grief' }));
  assert.match(t, /^# Grief \/ Bereavement: AI report layout/);
  assert.match(t, /never receives the user's file/);
});

test('aliases the app shares between conditions come back as ambiguous with the choices', () => {
  for (const [q, ids] of [['SAD', ['social_anxiety', 'sad']], ['ASD', ['acute_stress', 'autism']], ['diabetes', ['type1_diabetes', 'type2_diabetes']]]) {
    const r = call('get_condition_layout', { condition: q });
    assert.equal(r.isError, true, q);
    for (const id of ids) assert.ok(textOf(r).includes(`- ${id}:`), `${q} lists ${id}`);
  }
});

test('unknown and custom conditions get the valid ids and the general layout', () => {
  const r = call('get_condition_layout', { condition: 'my knee thing' });
  assert.ok(!r.isError);
  const t = textOf(r);
  assert.match(t, /No built-in condition matches "my knee thing"/);
  assert.match(t, /- ocd: OCD \(General\)/);
  assert.match(t, /- type2_diabetes: Type 2 Diabetes/);
  assert.ok(t.includes(GENERIC_LAYOUT));
  for (const part of ['Intensity over time', 'Feelings and body', 'Triggers', 'Places', 'Alone or with others', 'What helped', 'Medication before and after', 'From the journal']) {
    assert.ok(GENERIC_LAYOUT.includes(part), part);
  }
  const c = textOf(call('get_condition_layout', { condition: 'custom_3' }));
  assert.match(c, /^# Custom or other condition/);
  assert.equal(call('get_condition_layout', {}).isError, true);
  assert.equal(call('get_condition_layout', { condition: 42 }).isError, true);
});

test('list_report_conditions lists all 47', () => {
  const t = textOf(call('list_report_conditions', {}));
  for (const c of layouts.conditions) assert.ok(t.includes(`- ${c.id}: ${c.name}`), c.id);
});

test('no em or en dashes in any returned text, across every layout and tool', () => {
  assert.ok(!DASH.test(REPORT_GUIDE));
  assert.ok(!DASH.test(GENERIC_LAYOUT));
  for (const c of layouts.conditions) {
    assert.ok(!DASH.test(textOf(call('get_condition_layout', { condition: c.id }))), c.id);
    assert.ok(!DASH.test(textOf(call('get_condition_layout', { condition: c.name }))), c.name);
  }
  for (const q of ['zzz', 'SAD', '', 'custom']) assert.ok(!DASH.test(textOf(call('get_condition_layout', { condition: q }))), q);
  assert.ok(!DASH.test(textOf(call('list_report_conditions', {}))));
  for (const t of TOOLS) assert.ok(!DASH.test(t.description + t.title + JSON.stringify(t.inputSchema)), t.name);
  assert.ok(!DASH.test(handleMessage(data, { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }).result.instructions));
});

test('the layout hook gets only the resolved id, never the raw input', () => {
  const seen = [];
  call('get_condition_layout', { condition: 'Grief' }, { onLayout: id => seen.push(id) });
  call('get_condition_layout', { condition: 'my private thing about Bob' }, { onLayout: id => seen.push(id) });
  call('get_condition_layout', { condition: 'SAD' }, { onLayout: id => seen.push(id) });
  call('get_report_guide', {}, { onLayout: id => seen.push(id) });
  assert.deepEqual(seen, ['grief', 'custom']);
  // A throwing hook never breaks the answer
  assert.ok(!call('get_condition_layout', { condition: 'ocd' }, { onLayout: () => { throw new Error('x'); } }).isError);
});

// A fake D1 binding: records what would be written.
function fakeD1() {
  const writes = [];
  return {
    writes,
    prepare(sql) { return { bind: (...args) => ({ run: async () => { writes.push({ sql, args }); return {}; } }) }; },
  };
}

test('layout counter is off unless COUNT_LAYOUTS="1" AND the binding exist', async () => {
  const db = fakeD1();
  assert.equal(layoutCounter({}), null);
  assert.equal(layoutCounter({ COUNT_LAYOUTS: '0', LAYOUT_COUNTS: db }), null);
  assert.equal(layoutCounter({ COUNT_LAYOUTS: '1' }), null);
  const waits = [];
  const count = layoutCounter({ COUNT_LAYOUTS: '1', LAYOUT_COUNTS: db }, { waitUntil: p => waits.push(p) }, () => new Date('2026-12-29T23:59:00Z'));
  count('ocd');
  count('custom');
  count('Bob said hi'); // not an id shape: dropped
  await Promise.all(waits);
  assert.deepEqual(db.writes.map(w => w.args), [['2026-12-29', 'ocd'], ['2026-12-29', 'custom']]);
  assert.ok(db.writes.every(w => w.sql === COUNT_SQL && w.args.length === 2), 'day and condition id only');
});

const post = body => new Request('https://example.test/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const layoutCall = { jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'get_condition_layout', arguments: { condition: 'PTSD' } } };

test('worker: counting off by default writes nothing; on, it writes one aggregate row', async () => {
  const db = fakeD1();
  const off = await worker.fetch(post(layoutCall), { COUNT_LAYOUTS: '0', LAYOUT_COUNTS: db }, { waitUntil() {} });
  assert.match((await off.json()).result.content[0].text, /^# PTSD/);
  assert.equal(db.writes.length, 0);
  const none = await worker.fetch(post(layoutCall), {}, undefined);
  assert.equal(none.status, 200);
  const waits = [];
  await worker.fetch(post(layoutCall), { COUNT_LAYOUTS: '1', LAYOUT_COUNTS: db }, { waitUntil: p => waits.push(p) });
  await Promise.all(waits);
  assert.equal(db.writes.length, 1);
  assert.equal(db.writes[0].args[1], 'ptsd');
});

test('wrangler.toml keeps counting off and has no storage binding', () => {
  const toml = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
  assert.match(toml, /COUNT_LAYOUTS = "0"/);
  assert.doesNotMatch(toml, /^\s*\[\[(d1_databases|kv_namespaces|r2_buckets)\]\]/m);
  assert.doesNotMatch(toml, /^\s*binding\s*=/m);
});

test('GET /report/<ids> returns the guide plus each layout, and writes nothing', async () => {
  const { default: worker } = await import('../src/index.js');
  const res = await worker.fetch(new Request('https://x/report/ptsd+grief'), {}, {});
  const t = await res.text();
  assert.equal(res.status, 200);
  assert.match(t, /REPORT GUIDE/);
  assert.match(t, /LAYOUT FOR: ptsd/);
  assert.match(t, /LAYOUT FOR: grief/);
  assert.doesNotMatch(t, /[\u2013\u2014]/);
  const bare = await (await worker.fetch(new Request('https://x/report'), {}, {})).text();
  assert.match(bare, /ptsd\+grief/);
});

test('the server serves its icon (connectors show it): /favicon.ico, /icon.png and serverInfo.icons', async () => {
  const { default: worker } = await import('../src/index.js');
  for (const [p, type] of [['/favicon.ico', 'image/x-icon'], ['/icon.png', 'image/png']]) {
    const r = await worker.fetch(new Request('https://x' + p), {}, {});
    assert.equal(r.status, 200, p);
    assert.equal(r.headers.get('Content-Type'), type, p);
    assert.ok((await r.arrayBuffer()).byteLength > 1000, p);
  }
  const init = handleMessage({}, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } });
  assert.ok(init.result.serverInfo.icons?.[0]?.src?.endsWith('/icon.png'));
});

test('the fill-in report template is in layouts.json with its DATA slot, the icon link and no dashes', () => {
  const t = layouts.template;
  assert.ok(typeof t === 'string' && t.length > 10000, 'template present');
  assert.match(t, /^<!DOCTYPE html>/);
  assert.match(t, /const DATA = \/\*FILL\*\/[\s\S]*?\/\*END\*\/;/);
  assert.equal(t.split('/*FILL*/').length, 2, 'exactly one DATA slot');
  assert.match(t, /<link rel="icon" href="https:\/\/mcp\.surfacingapp\.com\/icon\.png">/);
  assert.doesNotMatch(t, DASH);
  assert.doesNotMatch(t, /<script[^>]+src=|<link[^>]+stylesheet|@import|fonts\.googleapis/, 'self-contained');
  for (const type of ['line', 'bars', 'stacked_bars', 'heatmap', 'timeline', 'dot_compare', 'scatter']) assert.ok(t.includes(type), type);
});

test('get_report_guide output ends with the template and a one-line lead; its description does not mention it', () => {
  const out = textOf(call('get_report_guide', {}));
  assert.ok(out.startsWith(REPORT_GUIDE));
  assert.match(out, /build the report by filling DATA in this page/);
  assert.ok(out.endsWith(layouts.template));
  assert.match(out, /report\/template/, 'the guide names the web copy');
  assert.doesNotMatch(TOOLS.find(t => t.name === 'get_report_guide').description, /template|DATA/);
});

test('GET /report/template returns the template as HTML with CORS, and is not read as a condition id', async () => {
  const res = await worker.fetch(new Request('https://x/report/template'), {}, {});
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Content-Type'), 'text/html; charset=utf-8');
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), '*');
  const t = await res.text();
  assert.equal(t, layouts.template);
  assert.doesNotMatch(t, /LAYOUT FOR:/);
});
