// Optional aggregate counter: how many times each condition layout was asked for, per UTC day.
// OFF by default and NOT LIVE: privacy.html section 8 says the server stores nothing, so this stays off until that
// section is updated (see NEED-TO-DO.md). It turns on only when BOTH are true:
//   - wrangler var COUNT_LAYOUTS = "1"
//   - a D1 binding named LAYOUT_COUNTS exists (table from migrations/0001_layout_counts.sql)
// What it stores: (UTC day, condition id, count). Nothing else: no IP, no headers, no request body, no user agent,
// no time of day. The condition id is the resolved built-in id or "custom", never the raw input text.

const ID = /^[a-z0-9_]{1,40}$/;

export const COUNT_SQL =
  'INSERT INTO layout_counts (day, condition_id, n) VALUES (?1, ?2, 1) ' +
  'ON CONFLICT (day, condition_id) DO UPDATE SET n = n + 1';

// Returns a callback(conditionId) or null when counting is off. ctx.waitUntil keeps the write off the response path;
// a failed write is dropped silently (the answer never depends on it).
export function layoutCounter(env = {}, ctx, now = () => new Date()) {
  if (env.COUNT_LAYOUTS !== '1' || !env.LAYOUT_COUNTS || typeof env.LAYOUT_COUNTS.prepare !== 'function') return null;
  return conditionId => {
    if (typeof conditionId !== 'string' || !ID.test(conditionId)) return;
    const day = now().toISOString().slice(0, 10);
    const write = env.LAYOUT_COUNTS.prepare(COUNT_SQL).bind(day, conditionId).run().catch(() => {});
    if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(write);
  };
}
