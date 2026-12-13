// Builds src/data.json from the Surfacing app's own files, so the MCP, the app, and
// surfacingapp.com/feelings.html all share one source. Run after any feelings or translation change:
//
//   npm run build-data            (reads ../surfacing by default)
//   SURFACING_APP=/path/to/app npm run build-data
//
// Translations come only from the app's shipped catalogs (src/i18n/<lang>.json, keyed by the English text).
// A word with no catalog line is left out of that language's map, so the server shows the English word.
// Nothing here writes or invents a translation.

import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const APP = process.env.SURFACING_APP || join(ROOT, '..', 'surfacing');
const appModule = rel => import(pathToFileURL(join(APP, rel)).href);

// Node 24 strips TypeScript types natively, so this imports the app's real exports.
const feel = await appModule('src/components/feelingCategories.ts');
const i18n = await appModule('src/i18n/i18n.ts');
const types = await appModule('src/types/index.ts');

const sort = items => [...new Set(items)].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }));
const load = name => {
  const cats = feel[name];
  if (!Array.isArray(cats) || cats.length < 5) throw new Error(`${name} missing or too small in feelingCategories.ts`);
  // "Relief & Ease" repeats every relief word that also sits in its body region (app 12/05): skip it, or each shows twice.
  return cats.filter(c => c.label !== 'Relief & Ease').map(c => ({ label: c.label, items: sort(c.items) }));
};

let source = 'unknown';
try { source = execFileSync('git', ['-C', APP, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim(); } catch {}

const feelings = load('FEELING_CATEGORIES');
const body = load('SYMPTOM_CATEGORIES');
const labels = [...feelings, ...body].map(c => c.label);
const words = sort([...feelings, ...body].flatMap(c => c.items));
const count = cats => new Set(cats.flatMap(c => c.items)).size;

// Same lookups the app uses (src/i18n/i18n.ts): whitespace-normalized keys; a feeling or sensation word first tries
// its feeling-sense context key (FEEL_CTX + word), then the plain key. Labels use the plain key.
const norm = s => s.replace(/\s+/g, ' ').trim();
const shipped = i18n.LANGS.filter(l => l.shipped && l.code !== 'en');
const languages = [];
const translations = {};
const coverage = [];
for (const l of shipped) {
  const cat = JSON.parse(readFileSync(join(APP, 'src/i18n', `${l.code}.json`), 'utf8'));
  const m = new Map();
  for (const [k, v] of Object.entries(cat)) if (typeof v === 'string' && v.trim()) m.set(norm(k), norm(v));
  const out = { labels: {}, words: {} };
  const stat = { labels: 0, words: 0, same: 0, missing: [] };
  for (const label of labels) {
    const t = m.get(norm(label));
    if (t == null) { stat.missing.push(label); continue; }
    stat.labels++;
    if (t !== label) out.labels[label] = t;
  }
  for (const w of words) {
    const t = m.get(norm(i18n.FEEL_CTX + w)) ?? m.get(norm(w));
    if (t == null) { stat.missing.push(w); continue; }
    stat.words++;
    if (t === w) stat.same++; else out.words[w] = t;
  }
  translations[l.code] = out;
  languages.push({ code: l.code, name: l.name, english: l.english, ...(l.also ? { also: l.also } : {}) });
  coverage.push({ code: l.code, ...stat });
}

const conditions = types.CONDITION_GROUPS.map(g => ({ group: g.name, items: g.subtypes.map(s => s.name) }));

const data = { source, feelings, body, languages, translations, conditions };

writeFileSync(join(ROOT, 'src/data.json'), JSON.stringify(data) + '\n');
console.log(`src/data.json: ${count(feelings)} feelings in ${feelings.length} categories, ` +
  `${count(body)} body sensations in ${body.length} regions, ${languages.length + 1} languages, ` +
  `${conditions.reduce((n, g) => n + g.items.length, 0)} conditions in ${conditions.length} groups (app ${source})`);
if (process.argv.includes('--coverage')) {
  console.log(`\ncode     labels/${labels.length}  words/${words.length}  same-as-English  missing`);
  for (const c of coverage) {
    console.log(`${c.code.padEnd(8)} ${String(c.labels).padStart(9)}  ${String(c.words).padStart(9)}  ${String(c.same).padStart(15)}  ${c.missing.join(', ') || '-'}`);
  }
}
