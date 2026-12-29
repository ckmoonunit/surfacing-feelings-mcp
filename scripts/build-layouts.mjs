// Builds src/layouts.json: the per-condition AI report layouts the report tools return.
// Source: the app repo's docs/ai-layout-panel/<condition_id>.md (one per built-in condition), plus the condition
// ids, names, groups and aliases from src/types/index.ts. Run after any layout or condition change:
//
//   npm run build-layouts         (reads ../surfacing by default; npm run build-data runs it too)
//   SURFACING_APP=/path/to/app npm run build-layouts
//
// Each layout is kept as written, minus "## Panel disagreements" (internal notes on how the panel settled
// its calls; not for the chatbot). Fails if a condition has no layout, a layout has no condition, or any text
// carries an em or en dash.

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const APP = process.env.SURFACING_APP || join(ROOT, '..', 'surfacing');
const DIR = join(APP, 'docs', 'ai-layout-panel');

const types = await import(pathToFileURL(join(APP, 'src/types/index.ts')).href);

let source = 'unknown';
try { source = execFileSync('git', ['-C', APP, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim(); } catch {}

const DROP = /^## Panel disagreements/;
// Cut each "## " block whose heading matches DROP, up to the next "## " heading (or the end).
function strip(md) {
  const out = [];
  let skipping = false;
  for (const line of md.split('\n')) {
    if (line.startsWith('## ')) skipping = DROP.test(line);
    if (!skipping) out.push(line);
  }
  return toExportNames(out.join('\n').replace(/\n{3,}/g, '\n\n').trim());
}

// The panel wrote against the in-report payload names; the AI JSON file uses these (12/29 test: an AI flagged the mismatch).
function toExportNames(md) {
  return md
    .replace(/r190\.med_events/g, 'medication_events')
    .replace(/r190\.medications/g, 'medications')
    .replace(/\bskill_success\b/g, 'skill_helped')
    .replace(/\bskill_attempted\b/g, 'skill_used');
}
// The panel treated "did the skill help" as yes/no; the file has a 1 to 10 rating (12/29 test: an AI caught the clash).
const SKILL_NOTE = 'Field note: skill_helped is a 1 to 10 rating (10 = helped most), not yes or no. Wherever this layout says a skill_helped rate, share, "true", "yes" or "times it helped", report the mean skill_helped rating and the number of rated uses instead. Never invent a cutoff.';

const DASH = /[\u2013\u2014]/;
const conditions = [];
for (const g of types.CONDITION_GROUPS) {
  for (const s of g.subtypes) {
    const file = join(DIR, `${s.id}.md`);
    if (!existsSync(file)) throw new Error(`No layout for condition ${s.id} (${file})`);
    let layout = strip(readFileSync(file, 'utf8'));
    if (/skill_helped/.test(layout)) layout = layout.replace(/^## Order/m, `${SKILL_NOTE}\n\n## Order`);
    if (DASH.test(layout)) throw new Error(`${s.id}.md has an em or en dash`);
    if (!/^## Order/m.test(layout)) throw new Error(`${s.id}.md has no "## Order" section`);
    const aliases = (types.CONDITION_ALIASES?.[s.id] ?? []).filter(a => typeof a === 'string' && a.trim());
    conditions.push({ id: s.id, name: s.name, group: g.name, aliases, layout });
  }
}

const ids = new Set(conditions.map(c => c.id));
const extra = execFileSync('ls', [DIR], { encoding: 'utf8' }).split('\n')
  .filter(f => /^[a-z0-9_]+\.md$/.test(f)).map(f => f.slice(0, -3)).filter(id => !ids.has(id));
if (extra.length) throw new Error(`Layouts with no condition in CONDITION_GROUPS: ${extra.join(', ')}`);

// 12/29: the guide and the general layout come from the app repo too (single source with the AI JSON file).
const guide = readFileSync(join(DIR, 'GUIDE.md'), 'utf8').trim();
const generic = readFileSync(join(DIR, 'GENERIC.md'), 'utf8').trim();
if (DASH.test(guide) || DASH.test(generic)) throw new Error('GUIDE.md or GENERIC.md has an em or en dash');
// 12/29: the fill-in report page (one DATA slot, the app's chart look). get_report_guide appends it; GET /report/template serves it.
const template = readFileSync(join(DIR, 'TEMPLATE.html'), 'utf8').trim();
if (DASH.test(template)) throw new Error('TEMPLATE.html has an em or en dash');
if (!/const DATA = \/\*FILL\*\/[\s\S]*\/\*END\*\/;/.test(template)) throw new Error('TEMPLATE.html has no DATA slot');
writeFileSync(join(ROOT, 'src/layouts.json'), JSON.stringify({ source, guide, generic, template, conditions }) + '\n');
const bytes = conditions.reduce((n, c) => n + c.layout.length, 0);
console.log(`src/layouts.json: ${conditions.length} condition layouts, ${Math.round(bytes / 1024)} KB of text (app ${source})`);
