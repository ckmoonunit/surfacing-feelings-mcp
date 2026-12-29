import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { handleMessage, callTool, TOOLS, resolveLanguage, toolsFor } from '../src/mcp.js';

const data = {
  ...JSON.parse(readFileSync(new URL('../src/data.json', import.meta.url))),
  layouts: JSON.parse(readFileSync(new URL('../src/layouts.json', import.meta.url))),
};
const call = (name, args) => callTool(data, name, args);
const textOf = r => r.content[0].text;

test('initialize negotiates a supported version and sends instructions', () => {
  const r = handleMessage(data, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } });
  assert.equal(r.result.protocolVersion, '2025-06-18');
  assert.ok(r.result.capabilities.tools);
  assert.match(r.result.instructions, /988/);
  // 12/11: the model read "not therapy or crisis support" as a description of the APP. Keep server and app apart.
  assert.match(r.result.instructions, /server and the Surfacing app are different things/);
  assert.match(r.result.instructions, /symptom tracker and journal/);
  assert.match(r.result.instructions, /compares/);
  assert.doesNotMatch(r.result.instructions, /This is vocabulary, not therapy or crisis support/);
  const odd = handleMessage(data, { jsonrpc: '2.0', id: 2, method: 'initialize', params: { protocolVersion: '1999-01-01' } });
  assert.equal(odd.result.protocolVersion, '2025-11-25');
});

test('notifications get no response, unknown methods get -32601', () => {
  assert.equal(handleMessage(data, { jsonrpc: '2.0', method: 'notifications/initialized' }), null);
  assert.equal(handleMessage(data, { jsonrpc: '2.0', id: 3, method: 'resources/list' }).error.code, -32601);
  assert.equal(handleMessage(data, { id: 4, method: 'ping' }).error.code, -32600);
});

test('every tool has a title and the full annotation set (Claude + OpenAI directory requirements)', () => {
  assert.ok(TOOLS.some(t => t.name === 'get_app_info'));
  for (const t of TOOLS) {
    assert.ok(t.title && t.annotations.title, t.name);
    assert.equal(t.annotations.readOnlyHint, true, t.name);
    assert.equal(t.annotations.destructiveHint, false, t.name);
    assert.equal(t.annotations.idempotentHint, true, t.name);
    assert.equal(t.annotations.openWorldHint, false, t.name);
  }
  const list = handleMessage(data, { jsonrpc: '2.0', id: 5, method: 'tools/list' }).result.tools;
  assert.ok(list.every(t => t.annotations && t.title));
  // 2024-11-05 has no title or annotations on tools: leave them out when the client says it speaks that version.
  const old = handleMessage(data, { jsonrpc: '2.0', id: 6, method: 'tools/list' }, { protocolVersion: '2024-11-05' }).result.tools;
  assert.equal(old.length, TOOLS.length);
  assert.ok(old.every(t => !('annotations' in t) && !('title' in t) && t.inputSchema));
  assert.equal(toolsFor('2025-06-18'), TOOLS);
});

test('data covers everything the app has', () => {
  const n = cats => new Set(cats.flatMap(c => c.items)).size;
  assert.ok(n(data.feelings) >= 796);
  assert.ok(n(data.body) >= 243);
  assert.ok(!data.feelings.some(c => /positive|negative/i.test(c.label)), 'no good/bad category labels');
});

test('list_categories lists all categories and regions', () => {
  const t = textOf(call('list_categories'));
  for (const c of [...data.feelings, ...data.body]) assert.ok(t.includes(c.label), c.label);
});

test('get_feeling_words matches loosely and fails helpfully', () => {
  assert.match(textOf(call('get_feeling_words', { category: 'sadness' })), /^Sadness \(/);
  assert.match(textOf(call('get_feeling_words', { category: 'fear and anxiety' })), /^Fear & Anxiety/);
  assert.match(textOf(call('get_feeling_words', { category: 'contempt' })), /Malicious/);
  const bad = call('get_feeling_words', { category: 'zzz' });
  assert.equal(bad.isError, true);
  assert.match(textOf(bad), /Categories: /);
});

test('get_body_sensations finds a region', () => {
  assert.match(textOf(call('get_body_sensations', { region: 'chest' })), /Chest tightness/);
  assert.equal(call('get_body_sensations', {}).isError, true);
});

test('search_words ranks exact and prefix matches first, labels the kind', () => {
  const t = textOf(call('search_words', { query: 'numb' }));
  assert.match(t, /- Numb \(feeling: Numb & Disconnected\)/);
  assert.match(t, /body sensation/);
  assert.ok(t.indexOf('- Numb (') < t.indexOf('- Numbness'));
  assert.match(textOf(call('search_words', { query: 'heavy', limit: 2 })), /more\. Narrow/);
  assert.equal(call('search_words', { query: '' }).isError, true);
});

test('results carry the source line; unknown tools are an error', () => {
  assert.match(textOf(call('list_categories')), /surfacingapp\.com\/feelings\.html/);
  const r = handleMessage(data, { jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'nope' } });
  assert.equal(r.error.code, -32602);
});

test('tool descriptions carry no instructions about other tools or model behavior (directory policy)', () => {
  const names = TOOLS.map(t => t.name);
  for (const t of TOOLS) {
    for (const other of names) assert.ok(!t.description.includes(other), `${t.name} mentions ${other}`);
    assert.doesNotMatch(t.description, /\b(call|use this|offer|let the person|pair it)\b/i, t.name);
  }
});

const es = { language: 'es' };

test('language codes resolve like the app: exact, alias, region -> base, unknown -> English with a note', () => {
  assert.equal(resolveLanguage(data, 'es').code, 'es');
  assert.equal(resolveLanguage(data, 'pt-BR').code, 'pt');
  assert.equal(resolveLanguage(data, 'es_MX').code, 'es');
  assert.equal(resolveLanguage(data, 'zh-TW').code, 'zh-Hant');
  assert.equal(resolveLanguage(data, 'zh-Hant-HK').code, 'zh-Hant');
  assert.equal(resolveLanguage(data, 'zh').code, 'zh-Hans');
  assert.equal(resolveLanguage(data, 'no').code, 'nb');
  assert.equal(resolveLanguage(data, 'tl').code, 'fil');
  assert.equal(resolveLanguage(data, 'iw').code, 'he');
  assert.equal(resolveLanguage(data, 'Spanish').code, 'es');
  assert.equal(resolveLanguage(data, 'en-GB').code, 'en');
  assert.equal(resolveLanguage(data, undefined).code, 'en');
  const xx = resolveLanguage(data, 'xx-YY');
  assert.equal(xx.code, 'en');
  assert.match(xx.note, /not one of the app's languages/);
  assert.equal(data.languages.length + 1, 60, '60 app languages including English');
});

test('unknown language answers in English with the note, not an error', () => {
  const r = call('get_feeling_words', { category: 'Sadness', language: 'klingon' });
  assert.ok(!r.isError);
  assert.match(textOf(r), /not one of the app's languages/);
  assert.match(textOf(r), /Sadness \(\d+ words\):\nAching, /);
});

test('translations come only from the app catalogs; English shows when a word is the same', () => {
  assert.equal(data.translations.es.words.Afraid, 'Con miedo');
  assert.equal(data.translations.es.labels.Sadness, 'Tristeza');
  assert.equal(data.translations.es.words.Zen, undefined, 'same-as-English words are not stored');
  const t = textOf(call('get_feeling_words', { category: 'Fear & Anxiety', ...es }));
  assert.match(t, /^Language: Español \(es\)/);
  assert.match(t, /Miedo y ansiedad \(Fear & Anxiety\)/);
  assert.match(t, /Con miedo \(Afraid\)/);
});

test('categories and regions match by their translated name too', () => {
  assert.match(textOf(call('get_feeling_words', { category: 'tristeza', ...es })), /Tristeza \(Sadness\) \(\d+ words\)/);
  assert.match(textOf(call('get_body_sensations', { region: 'estomago', ...es })), /Estómago \(Stomach\)/);
  assert.match(textOf(call('get_feeling_words', { category: 'Sadness', ...es })), /Tristeza \(Sadness\)/);
  const bad = call('get_feeling_words', { category: 'zzz', ...es });
  assert.equal(bad.isError, true);
  assert.match(textOf(bad), /Miedo y ansiedad \(Fear & Anxiety\)/);
});

test('search_words matches the requested language, accent-insensitive, and still finds English input', () => {
  const t = textOf(call('search_words', { query: 'MIEDO', ...es }));
  assert.match(t, /- Con miedo \(Afraid\) \(feeling: Miedo y ansiedad \(Fear & Anxiety\)\)/);
  assert.match(textOf(call('search_words', { query: 'estomago', ...es })), /Estómago|estómago/);
  const en = textOf(call('search_words', { query: 'afraid', ...es }));
  assert.match(en, /Con miedo \(Afraid\)/);
  const he = textOf(call('search_words', { query: 'עצוב', language: 'he' }));
  assert.match(he, /עצוב \(Sad\)/);
  const ja = textOf(call('search_words', { query: '胸', language: 'ja' }));
  assert.match(ja, /\(Chest tightness\)/);
});

test('get_app_info returns flat facts, counted from the data, with no promotion', () => {
  const r = call('get_app_info', {});
  const t = textOf(r);
  assert.match(t, /HIPAA-aligned/);
  assert.doesNotMatch(t, /HIPAA[- ]compliant|HIPAA compliance/i);
  assert.match(t, /SQLCipher/);
  assert.match(t, /not a medical device/);
  assert.match(t, /https:\/\/surfacingapp\.com\/download\.html/);
  assert.match(t, /Conditions \(47 built in, in 10 groups/);
  assert.match(t, /859 feeling words in 22 categories and 544 body sensations in 18 body regions/);
  assert.match(t, /Languages \(60\)/);
  assert.match(t, /Grief \/ Bereavement/);
  assert.match(t, /PTSD \/ Complex PTSD/);
  assert.match(t, /Crisis lines: Settings lists crisis lines/);
  assert.doesNotMatch(t, /\b(best|powerful|amazing|leading|award|download now|try it|get it|revolutionary|easy|simple|seamless|world-class|military)\b/i);
  assert.doesNotMatch(t, /!/);
  assert.doesNotMatch(t, /\u2014/);
  assert.doesNotMatch(t, /feelings list, free to use/, 'no feelings source line on the facts');
  assert.match(textOf(call('get_app_info', es)), /^These facts are available in English only/);
});

test('results carry no request ids, timestamps or internal identifiers', () => {
  const r = handleMessage(data, { jsonrpc: '2.0', id: 'abc-123', method: 'tools/call', params: { name: 'search_words', arguments: { query: 'tight' } } });
  assert.deepEqual(Object.keys(r.result).sort(), ['content']);
  assert.deepEqual(Object.keys(r.result.content[0]).sort(), ['text', 'type']);
  for (const name of TOOLS.map(t => t.name)) {
    const t = textOf(call(name, { category: 'Sadness', region: 'Stomach', query: 'sad' }));
    assert.ok(!t.includes('abc-123'));
    assert.ok(!t.includes(data.source), `${name} leaks the build hash`);
    assert.ok(!t.includes(data.layouts.source), `${name} leaks the layouts build hash`);
    assert.doesNotMatch(t, /\d{4}-\d{2}-\d{2}T\d{2}:/, `${name} carries a timestamp`);
  }
});

test('openai-apps-challenge: 404 without a token, exact token when set', async () => {
  const { challengeResponse } = await import('../src/challenge.js');
  assert.equal(challengeResponse({}).status, 404);
  const r = challengeResponse({ OPENAI_APPS_CHALLENGE: ' tok123\n' });
  assert.equal(r.status, 200);
  assert.equal(await r.text(), 'tok123');
});

test('every count in tool descriptions and instructions matches the data (an AI caught 45 vs 60 on 12/29)', () => {
  const langs = data.languages.length + 1;
  const all = TOOLS.map(t => t.description).join('\n');
  for (const m of all.matchAll(/(\d+) other languages/g)) assert.equal(+m[1], langs - 1, m[0]);
  for (const m of all.matchAll(/(\d+) languages/g)) if (!/other/.test(all.slice(m.index - 6, m.index))) assert.equal(+m[1], langs, m[0]);
});
