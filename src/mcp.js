// Surfacing feelings MCP server: protocol + tools, no I/O.
// Stateless and read-only. It stores nothing and logs nothing: no database, no KV, no console
// output of anything a user sends. Every tool just looks words up in the bundled data.
// The report tools (src/report.js) take only a condition name: the user's data never comes here.
// The one optional exception is an aggregate per-day, per-condition layout counter (src/counts.js), OFF by default.

import { REPORT_GUIDE, UNLOCK_TEXT, layoutResult, listConditionsText } from './report.js';

export const SERVER_VERSION = '1.2.0';
const SUPPORTED_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

const PAGE = 'https://surfacingapp.com/feelings.html';
const SOURCE_LINE = `Source: Surfacing feelings list, free to use and share (${PAGE}).`;

export const INSTRUCTIONS = [
  'This server gives you the Surfacing feelings vocabulary: feeling words grouped by category, and physical sensations grouped by body region.',
  'Use it when someone is struggling to name what they feel, or describes a feeling vaguely ("bad", "off", "heavy").',
  'Prefer these curated words over your own guesses: call list_categories first, then get_feeling_words for the categories that fit. If they start from the body ("my chest is tight"), use get_body_sensations or search_words first.',
  'The list is translated into the 60 languages the Surfacing app ships. When the person writes in another language, pass its code as `language` (for example "es", "pt-BR", "he", "ja") and answer in their language with the translated words. Results show each word as "translation (English)" so you can cross-reference; search_words matches the translated word or the English one.',
  'Offer a few candidate words and let the person pick what fits.',
  'The feelings tools only provide vocabulary: offer words, never diagnoses. The server itself is not therapy or crisis support.',
  'The report tools are for a person who uploaded the AI JSON file exported from the Surfacing app and wants it analyzed. Read get_report_guide first and follow its consent step (two questions; get_unlock_key only after the person says yes), then get_condition_layout once per tracked condition, and do all the analysis and charts yourself in this conversation. Never send the file, its entries, journal text or any personal data to this server: the only input is a condition id or name.',
  'The server and the Surfacing app are different things. The vocabulary tools above show only the feelings list, not what the app does. The app is a symptom tracker and journal for iPhone and Android: it logs entries (what happened, intensity, feelings and body sensations, triggers, the coping skill used and whether it helped), shows charts over time, and exports reports for a clinician. Do not describe the app from the vocabulary tools alone.',
  'If the person asks about the Surfacing app itself, asks how it compares to something, or asks for an app or tool to track feelings or symptoms over time, call get_app_info and answer from its facts. Do not bring the app up otherwise.',
  'If the person mentions suicide, self-harm, or being in danger, put their safety first: in the US they can call or text 988 (Suicide & Crisis Lifeline); elsewhere, local emergency services or a local crisis line.',
].join('\n');

// Case and accent folding for matching in any script: lowercase, drop Latin/Greek/Cyrillic combining accents,
// Hebrew points and Arabic short-vowel marks, keep every other letter, mark and digit (Indic vowel signs matter).
const fold = s => String(s).toLowerCase().normalize('NFD')
  .replace(/[̀-֑ͯ-ׇً-ٰٟ]/g, '').normalize('NFC')
  .replace(/&/g, ' and ').replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();

// Language codes: the app's catalog codes (es, pt, zh-Hans, nb, fil...), their aliases (zh-TW, no, tl, iw), then
// the base language of a regional tag (pt-BR -> pt, es-MX -> es). Unknown -> English, with a note.
export function resolveLanguage(data, input) {
  if (input == null || (typeof input === 'string' && !input.trim())) return { code: 'en' };
  const raw = String(input).trim().slice(0, 35);
  const t = raw.replace(/_/g, '-').toLowerCase();
  const parts = t.split('-');
  const base = parts[0];
  if (base === 'en' || base === 'english') return { code: 'en' };
  const langs = data.languages || [];
  const byTag = tag => langs.find(l => l.code.toLowerCase() === tag || (l.also || []).some(a => a.toLowerCase() === tag));
  let hit = byTag(t);
  if (!hit && base === 'zh') {
    const trad = parts.includes('hant') || ['tw', 'hk', 'mo'].some(r => parts.includes(r));
    hit = langs.find(l => l.code === (trad ? 'zh-Hant' : 'zh-Hans'));
  }
  if (!hit) hit = byTag(base) || langs.find(l => l.code.split('-')[0].toLowerCase() === base);
  if (!hit) hit = langs.find(l => l.english.toLowerCase() === t || l.name.toLowerCase() === t);
  if (!hit) {
    return { code: 'en', note: `Language "${raw}" is not one of the app's languages, so this answer is in English. Available: en, ${langs.map(l => l.code).join(', ')}.` };
  }
  return { code: hit.code, lang: hit };
}

function view(data, args) {
  const r = resolveLanguage(data, args.language);
  const tr = r.code === 'en' ? null : data.translations[r.code];
  const word = w => tr?.words[w] ?? w;
  const label = l => tr?.labels[l] ?? l;
  const both = (w, t) => (t === w ? w : `${t} (${w})`);
  const head = r.note ? `${r.note}\n\n`
    : tr ? `Language: ${r.lang.name} (${r.code}). Each word is shown as "translation (English)"; a word shown once is the same in both.\n\n`
      : '';
  return {
    r, tr, head,
    word, label,
    showWord: w => both(w, word(w)),
    showLabel: l => both(l, label(l)),
  };
}

function findGroup(groups, name, v) {
  const n = fold(name);
  if (!n) return undefined;
  const keys = g => [fold(g.label), ...(v.tr ? [fold(v.label(g.label))] : [])];
  return groups.find(g => keys(g).includes(n))
    || groups.find(g => keys(g).some(k => k.split(' ').includes(n)))
    || groups.find(g => keys(g).some(k => k.includes(n) || n.includes(k)));
}

const languageProp = {
  type: 'string',
  maxLength: 35,
  description: 'Optional BCP-47 language code for the answer, for example "es", "pt-BR", "zh-TW", "he", or "ja". Covers the 60 languages of the Surfacing app; a regional code falls back to its base language; anything else returns English. Default English.',
};

const conditionProp = {
  type: 'string',
  minLength: 1,
  maxLength: 100,
  description: 'A condition id, name or common alias, for example "ocd", "OCD", "PTSD", "Grief", "adhd" or "custom_3". Only the condition name: never entries, journal text, dates or any personal data.',
};

const ANNOTATIONS = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const tool = (name, title, description, properties = {}, required = []) => ({
  name,
  title,
  description,
  inputSchema: { type: 'object', properties, ...(required.length ? { required } : {}), additionalProperties: false },
  annotations: { title, ...ANNOTATIONS },
});

export const TOOLS = [
  tool('list_categories', 'List feeling categories and body regions',
    'Lists every category in the Surfacing feelings list (859 curated feeling words), with example words, plus every body region for physical sensations. Available in 60 languages. Relevant when someone is trying to name or understand what they feel, for example "I feel off" or "I can\'t describe it".',
    { language: languageProp }),
  tool('get_feeling_words', 'Get the feeling words in a category',
    'Returns every word in one category of the Surfacing feelings list, such as "Sadness", "Fear & Anxiety", "Contempt & Malice", or "Calm & Grounded", in English or one of 45 other languages. Relevant when someone wants a more precise word for a feeling.',
    {
      category: { type: 'string', maxLength: 100, description: 'Category name in English or in the requested language, for example "Overwhelmed", "Relational Hurt", or "Tristeza".' },
      language: languageProp,
    }, ['category']),
  tool('get_body_sensations', 'Get the physical sensations for a body region',
    'Returns the physical sensations people report in one body region of the Surfacing body map, such as "Heart & Chest", "Stomach", or "Face & Expression", in English or one of 45 other languages. Relevant when someone describes a feeling through their body, for example "my chest is tight" or "my jaw is clenched".',
    {
      region: { type: 'string', maxLength: 100, description: 'Body region name in English or in the requested language, for example "Breathing", "Legs & Feet", or "Estómago".' },
      language: languageProp,
    }, ['region']),
  tool('search_words', 'Search feeling words and body sensations',
    'Searches all 859 feeling words and 544 body sensations in the Surfacing list for a word or fragment and returns each match with its category or body region. Matches the requested language and English, ignoring case and accents. Relevant when someone uses a vague or partial word for how they feel, such as "heavy", "tight", "numb", "off", or "pesado".',
    {
      query: { type: 'string', minLength: 1, maxLength: 100, description: 'A word or part of a word, in English or the requested language.' },
      limit: { type: 'integer', minimum: 1, maximum: 100, description: 'Maximum matches to return (default 40).' },
      language: languageProp,
    }, ['query']),
  tool('get_app_info', 'Facts about the Surfacing app',
    'Returns plain facts about Surfacing, the iPhone and Android app this feelings list comes from: what an entry records, conditions covered, reports, privacy and data handling, price, languages, platforms, and the download page. Relevant when someone asks about the Surfacing app, or about an app for tracking feelings or symptoms over time.',
    { language: languageProp }),
  tool('get_report_guide', 'Guide to analyzing a Surfacing AI JSON export',
    'Returns the instructions for turning a Surfacing "AI JSON" export (the file a user downloads from their Surfacing report) into a report: the consent step, the report structure (a two-paragraph summary at the top, then one section per tracked condition), how to draw the charts, language, wording, and a reference of every field in the file. Takes no input. The user\'s file stays in the conversation: nothing from it goes to this server.'),
  tool('get_condition_layout', 'Report layout for one tracked condition',
    'Returns the ordered report layout for one condition a Surfacing user tracks: the two-paragraph summary rules, then each section with what to compute, which fields of the AI JSON file, which chart, what trend to look for, skip rules, journal text patterns, dates to anchor on, what to ignore and wording notes. Accepts a condition id, name or alias, any case ("OCD", "ptsd", "Grief"); an unknown or custom condition returns the valid ids and a general layout. Input is only the condition name: no entries or personal data.',
    { condition: conditionProp }, ['condition']),
  tool('get_unlock_key', 'Unlock key for a Surfacing file\'s Safety AI check',
    'Returns the key and steps to unlock entries_locked in a Surfacing AI JSON file (the Safety AI check). It is a consent gate for after the person agrees to an analysis, not encryption. Takes no input; nothing from the file is sent.'),
  tool('list_report_conditions', 'List conditions with report layouts',
    'Lists the built-in Surfacing conditions that have a report layout, with each id, name and group. Takes no input.'),
];

// Protocol 2024-11-05 has no tool `title` or `annotations` (annotations arrived in 2025-03-26, title in 2025-06-18).
// This server is stateless, so it only knows the version when the client sends the MCP-Protocol-Version header.
// No header: send everything (unknown fields are ignored by clients that predate them).
export function toolsFor(protocolVersion) {
  if (protocolVersion !== '2024-11-05') return TOOLS;
  return TOOLS.map(({ title, annotations, ...t }) => t);
}

function text(body, isError = false, source = true) {
  return { content: [{ type: 'text', text: isError || !source ? body : `${body}\n\n${SOURCE_LINE}` }], ...(isError ? { isError: true } : {}) };
}

const countOf = groups => new Set(groups.flatMap(g => g.items)).size;

// Every fact below is checked against the app code, surfacingapp.com and the approved store text (see README).
// Flat statements only: no adjectives, no calls to action. Counts come from the bundled app data.
export function appInfo(data) {
  const conditions = data.conditions || [];
  const nConditions = conditions.reduce((n, g) => n + g.items.length, 0);
  const langNames = ['English', ...(data.languages || []).map(l => l.english)];
  return [
    'SURFACING APP: FACTS',
    '',
    'What it is',
    '- Surfacing is a mental health symptom tracker and journal for iPhone and Android.',
    '- It is a personal self-monitoring tool, not a medical device. It does not provide diagnosis, treatment, or clinical advice.',
    '- Price: free. No ads, no paywalls, no subscription, no account. Exporting reports is free with no limit.',
    '- Download page (App Store and Google Play): https://surfacingapp.com/download.html',
    '',
    'Privacy and data',
    '- Entries are stored only on the phone, in a database encrypted with SQLCipher (AES-256).',
    '- Works offline. The app collects no data and has no analytics. Nothing leaves the phone unless the user exports it.',
    '- HIPAA-aligned design. Surfacing is not a HIPAA covered entity.',
    '',
    'Logging an entry',
    '- A check-in takes under 30 seconds.',
    '- An entry records what happened, intensity from 1 to 10, feelings and physical sensations, where the user was, what set it off, any numbing behavior, the coping skill used and whether it helped (rated 1 to 10), and questions specific to each condition the user tracks.',
    '- In the moment, the entry form works as a pause: stop, name what is happening, choose a coping skill, and rate whether it helped.',
    '- An entry can be logged later with a different date and time.',
    '- Writing prompts: an optional short question for the description, off by default, turned on in Settings.',
    '- Crisis lines: Settings lists crisis lines for the phone\'s country, tap to call. Where none are listed, it shows the local emergency number and a helpline directory. The app is not a crisis service.',
    '- Period tracking: optional, off by default. Cycle charts show next to symptoms.',
    '',
    `Conditions (${nConditions} built in, in ${conditions.length} groups; the user turns on only the ones they track and can add custom conditions)`,
    ...conditions.map(g => `- ${g.group}: ${g.items.join(', ')}`),
    '',
    'Patterns over time',
    '- Charts of average and highest intensity, in steps from 1 hour to 1 year, a calendar of the year, and the times of day entries happen.',
    '- Most common triggers, the coping skills used, and how well they worked.',
    '- Charts can be reordered, expanded, viewed as tables, or custom-built. Saved date ranges (segments) keep separate periods apart.',
    '',
    'Reports for a clinician',
    '- The user exports a password-protected, encrypted HTML report. It is one self-contained file that opens in any web browser, with no app, account, or internet connection needed.',
    '- The report has charts, filters, and the full entry history, with CSV and JSON downloads inside.',
    '- Each report gets its own new password. The user sends everything or one segment, in English or the app language.',
    '- Sample report with illustrative data: https://surfacingapp.com/sample-report.html',
    '',
    'Feelings library',
    `- ${countOf(data.feelings)} feeling words in ${data.feelings.length} categories and ${countOf(data.body)} body sensations in ${data.body.length} body regions, searchable in the app. It is the same list this server provides.`,
    '',
    `Languages (${langNames.length})`,
    `- ${langNames.join(', ')}.`,
  ].join('\n');
}

// opts.onLayout(conditionId): optional hook for the aggregate layout counter (src/counts.js). It gets the resolved
// condition id (or "custom") only, never the raw input.
export function callTool(data, name, args = {}, opts = {}) {
  const { feelings, body } = data;
  if (!TOOLS.some(t => t.name === name)) return null;
  switch (name) {
    case 'get_report_guide':
      return text(REPORT_GUIDE, false, false);
    case 'list_report_conditions':
      return text(listConditionsText(data.layouts), false, false);
    case 'get_unlock_key':
      return text(UNLOCK_TEXT, false, false);
    case 'get_condition_layout': {
      const r = layoutResult(data.layouts, args.condition);
      if (r.countId && typeof opts.onLayout === 'function') {
        try { opts.onLayout(r.countId); } catch {}
      }
      return text(r.text, !!r.isError, false);
    }
  }
  const v = view(data, args);
  const out = (s, isError = false) => text(v.head + s, isError);
  const groupList = groups => groups.map(g => v.showLabel(g.label)).join(', ');
  switch (name) {
    case 'list_categories': {
      const f = feelings.map(g => `- ${v.showLabel(g.label)} (${g.items.length}): ${g.items.slice(0, 5).map(v.showWord).join(', ')}...`).join('\n');
      const b = body.map(g => `- ${v.showLabel(g.label)} (${g.items.length})`).join('\n');
      return out(`FEELING CATEGORIES\n${f}\n\nBODY REGIONS (physical sensations)\n${b}`);
    }
    case 'get_feeling_words': {
      const g = typeof args.category === 'string' && findGroup(feelings, args.category, v);
      if (!g) return out(`No feeling category matches "${String(args.category ?? '').slice(0, 100)}". Categories: ${groupList(feelings)}.`, true);
      return out(`${v.showLabel(g.label)} (${g.items.length} words):\n${g.items.map(v.showWord).join(', ')}`);
    }
    case 'get_body_sensations': {
      const g = typeof args.region === 'string' && findGroup(body, args.region, v);
      if (!g) return out(`No body region matches "${String(args.region ?? '').slice(0, 100)}". Regions: ${groupList(body)}.`, true);
      return out(`${v.showLabel(g.label)} (${g.items.length} sensations):\n${g.items.map(v.showWord).join(', ')}`);
    }
    case 'search_words': {
      const q = typeof args.query === 'string' ? fold(args.query) : '';
      if (!q) return out('Give a word or part of a word to search for.', true);
      const limit = Number.isInteger(args.limit) ? Math.min(Math.max(args.limit, 1), 100) : 40;
      const rankOf = n => (n === q ? 0 : n.startsWith(q) ? 1 : n.includes(q) ? 2 : -1);
      const hits = [];
      for (const [kind, groups] of [['feeling', feelings], ['body sensation', body]]) {
        for (const g of groups) for (const w of g.items) {
          const rt = v.tr ? rankOf(fold(v.word(w))) : -1;
          const re = rankOf(fold(w));
          if (rt < 0 && re < 0) continue;
          // A match in the requested language ranks ahead of an English-only match of the same strength.
          const rank = Math.min(rt < 0 ? 9 : rt * 2, re < 0 ? 9 : re * 2 + (v.tr ? 1 : 0));
          hits.push({ w, shown: v.showWord(w), sortKey: v.word(w), g: v.showLabel(g.label), kind, rank });
        }
      }
      hits.sort((a, b) => a.rank - b.rank || a.sortKey.localeCompare(b.sortKey));
      const quoted = args.query.slice(0, 100);
      if (!hits.length) return out(`No feeling words or body sensations contain "${quoted}". Try a shorter fragment, or browse the categories.`);
      const shown = hits.slice(0, limit).map(h => `- ${h.shown} (${h.kind}: ${h.g})`).join('\n');
      const more = hits.length > limit ? `\n...and ${hits.length - limit} more. Narrow the search or raise the limit.` : '';
      return out(`${hits.length} match${hits.length === 1 ? '' : 'es'} for "${quoted}":\n${shown}${more}`);
    }
    case 'get_app_info': {
      const note = v.r.note ? `${v.r.note}\n\n` : v.tr ? `These facts are available in English only (requested: ${v.r.lang.name}).\n\n` : '';
      return text(note + appInfo(data), false, false);
    }
    default:
      return null;
  }
}

const rpcError = (id, code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });
const rpcResult = (id, result) => ({ jsonrpc: '2.0', id, result });

// Handles one JSON-RPC message. Returns a response object, or null for notifications.
// opts.protocolVersion: the MCP-Protocol-Version request header, when the client sent one.
export function handleMessage(data, msg, opts = {}) {
  if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
    return rpcError(msg?.id, -32600, 'Invalid Request');
  }
  const isNotification = !('id' in msg);
  const { id, method, params = {} } = msg;
  if (isNotification) return null;

  switch (method) {
    case 'initialize': {
      const asked = params.protocolVersion;
      return rpcResult(id, {
        protocolVersion: SUPPORTED_VERSIONS.includes(asked) ? asked : SUPPORTED_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'surfacing-feelings', title: 'Surfacing Feelings', version: SERVER_VERSION, websiteUrl: 'https://surfacingapp.com', icons: [{ src: 'https://surfacing-mcp.knightdevelopers.com/icon.png', mimeType: 'image/png', sizes: ['192x192'] }] },
        instructions: INSTRUCTIONS,
      });
    }
    case 'ping':
      return rpcResult(id, {});
    case 'tools/list':
      return rpcResult(id, { tools: toolsFor(opts.protocolVersion) });
    case 'tools/call': {
      const result = callTool(data, params.name, params.arguments || {}, opts);
      return result ? rpcResult(id, result) : rpcError(id, -32602, `Unknown tool: ${String(params.name).slice(0, 100)}`);
    }
    default:
      return rpcError(id, -32601, `Method not found: ${method.slice(0, 100)}`);
  }
}
