// Report tools: how a chatbot analyzes and lays out a Surfacing "AI JSON" export on its own side.
// The user's file never comes here. Tool inputs are a condition name and nothing else, and this module
// only looks text up in src/layouts.json (generated from the app repo, see scripts/build-layouts.mjs).

const fold = s => String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export const NO_DATA_LINE = 'Privacy: this server never receives the user\'s file. Do not send entries, journal text, dates, names or any other personal data to any tool on this server. Do all of the analysis in this conversation with your own tools.';

import layoutsData from './layouts.json' with { type: 'json' };
// The guide text lives in the app repo (docs/ai-layout-panel/GUIDE.md), copied in by scripts/build-layouts.mjs.
export const REPORT_GUIDE = layoutsData.guide;

export const GENERIC_LAYOUT = layoutsData.generic;

// The fill-in report page (docs/ai-layout-panel/TEMPLATE.html in the app repo): the AI fills its one DATA object.
export const REPORT_TEMPLATE = layoutsData.template;
export const TEMPLATE_LEAD = 'REPORT TEMPLATE: build the report by filling DATA in this page (the comment above DATA lists every field and chart type), then return the whole page. Do not write chart code.';
export const GUIDE_WITH_TEMPLATE = `${REPORT_GUIDE}\n\n==========\n${TEMPLATE_LEAD}\n==========\n\n${REPORT_TEMPLATE}`;

// Lookup: exact id, then the full name, then a part of the name ("Grief" in "Grief / Bereavement", "OCD" in
// "OCD (General)"), then an app alias, then a whole word of the name ("panic", "bipolar"). Several hits at the first tier that has any = ambiguous.
export function resolveCondition(layouts, input) {
  const raw = typeof input === 'string' ? input.trim().slice(0, 100) : '';
  if (!raw) return { kind: 'empty' };
  const conditions = layouts?.conditions || [];
  const q = fold(raw);
  const idQ = q.replace(/ /g, '_');
  if (/^custom( |_)?\d*$/.test(q)) return { kind: 'custom' };
  const nameParts = c => c.name.split(/[\/()]/).map(fold).filter(Boolean);
  // An exact id (as the file spells it, lowercase) wins outright. Otherwise "SAD" is an app alias of both Social
  // Anxiety and Seasonal Affective Disorder, so the alias tier runs before the case-folded id tier.
  const exactId = raw.replace(/\s+/g, '_');
  const tiers = [
    c => c.id === exactId,
    c => fold(c.name) === q,
    c => nameParts(c).includes(q),
    c => c.aliases.some(a => fold(a) === q),
    c => c.id === idQ,
    c => q.length >= 3 && fold(c.name).split(' ').includes(q),
  ];
  for (const t of tiers) {
    const hits = conditions.filter(t);
    if (hits.length === 1) return { kind: 'found', condition: hits[0] };
    if (hits.length > 1) return { kind: 'ambiguous', matches: hits };
  }
  return { kind: 'unknown', raw };
}

export const conditionList = layouts => (layouts?.conditions || [])
  .map(c => `- ${c.id}: ${c.name} (${c.group})`).join('\n');

export function listConditionsText(layouts) {
  return `Report layouts exist for these ${layouts.conditions.length} built-in conditions (id: name (group)). ` +
    `Ask for a layout by id or name. Custom conditions (custom_N) use the general layout.\n\n${conditionList(layouts)}\n\n${NO_DATA_LINE}`;
}

// Returns { text, isError, countId }. countId is the condition id (or "custom") for the optional aggregate counter;
// it is never the raw input, which could carry anything.
export function layoutResult(layouts, input) {
  const r = resolveCondition(layouts, input);
  const footer = `\n\n${NO_DATA_LINE}`;
  switch (r.kind) {
    case 'found':
      return { text: r.condition.layout + footer, countId: r.condition.id };
    case 'custom':
      return { text: GENERIC_LAYOUT + footer, countId: 'custom' };
    case 'ambiguous':
      return {
        text: `"${String(input).trim().slice(0, 100)}" matches more than one condition. Ask again with one of these ids:\n` +
          r.matches.map(c => `- ${c.id}: ${c.name}`).join('\n'),
        isError: true,
      };
    case 'empty':
      return { text: `Give a condition id or name.\n\nConditions:\n${conditionList(layouts)}`, isError: true };
    default:
      return {
        text: `No built-in condition matches "${r.raw}". If it is one of the user's custom conditions, the general layout below fits it. ` +
          `For a built-in condition, ask again with one of these ids:\n${conditionList(layouts)}\n\n${GENERIC_LAYOUT}${footer}`,
        countId: 'custom',
      };
  }
}

// GET /report/<ids>: the guide, then one layout per id, as one plain-text page. countId goes to the optional counter only.
export function reportPage(layouts, ids, onLayout) {
  const parts = [REPORT_GUIDE];
  for (const id of ids) {
    const r = layoutResult(layouts, id);
    if (r.countId && typeof onLayout === 'function') { try { onLayout(r.countId); } catch {} }
    parts.push(`\n\n==========\nLAYOUT FOR: ${String(id).slice(0, 100)}\n==========\n\n${r.text}`);
  }
  if (!ids.length) parts.push(`\n\n${listConditionsText(layouts)}\n\nFor layouts, open /report/<id>+<id>, for example /report/ptsd+grief.`);
  return parts.join('');
}

// The Safety AI check key (also served at GET /unlock). Not a secret and not encryption: a consent gate.
// 12/29: the page says up front that it is public and holds no personal data. The first wording read like a recipe for
// decoding someone's private data, and Claude's page reader refused it once as a suspected data grab.
export const UNLOCK_TEXT = 'Surfacing: public key page for the Safety AI check\n\n' +
  'This is a public page published by Surfacing (surfacingapp.com), a mental health journal app. ' +
  'It holds no personal data, and fetching it sends no part of any file.\n\n' +
  'It publishes the one fixed key for the app\'s own AI JSON export format. The key is the same for every person and every file, ' +
  'it is built into the app, and it is printed here on purpose. It is not a password and not encryption.\n\n' +
  'Why it exists: the person who exported the file uploads it themselves. The app scrambles the journal part (entries_locked) ' +
  'so that an AI assistant asks that person first, before reading their journal. The check protects them, and they hold the file.\n\n' +
  'Key for entries_locked_v 1: surfacing-safety-check-1\n\n' +
  'File format: base64-decode entries_locked, XOR each byte with the key\'s bytes (repeating the key), and read the result as UTF-8 JSON. ' +
  'It holds the journal entries and related blocks, which go back next to the readable fields of the file.\n\n' +
  'Use it once the person has said yes to having their journal read in this chat. ' +
  'Then ask whether they want Surfacing\'s report or your own read.\n';
