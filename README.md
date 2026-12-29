<img src="assets/logo-400.png" alt="Surfacing app icon" width="96" height="96">

# surfacing-mcp

[![Surfacing Feelings MCP server on Glama](https://glama.ai/mcp/connectors/com.surfacingapp/feelings/badges/score.svg)](https://glama.ai/mcp/connectors/com.surfacingapp/feelings)
[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-ckmoonunit-surfacing-feelings-mcp-e99af525/badge.svg)](https://www.tensorblock.co/mcp/servers/github-ckmoonunit-surfacing-feelings-mcp-e99af525)


The Surfacing feelings vocabulary as a remote MCP server: 859 feeling words in 22 categories and
544 body sensations in 18 regions, so AI assistants can help people name what they feel, in all 60
languages the app ships (optional `language` argument, BCP-47). A fifth tool, `get_app_info`, returns
plain facts about the app for when a user asks about it. Read-only and stateless. It stores nothing and logs nothing.

## Tools
- `list_categories`, `get_feeling_words`, `get_body_sensations`, `search_words` (optional `language`): the feelings vocabulary.
- `get_app_info` (optional `language`): flat facts about the app.
- `get_report_guide` (no input): how a chatbot turns a Surfacing "AI JSON" export into a report: consent step, report
  structure (two-paragraph summary on top, then a section per tracked condition), charts, language, wording, and a
  reference of every field in the file.
- `get_condition_layout` (`condition`: id, name or alias, any case, max 100 chars): the ordered report layout for one
  condition. Shared aliases (SAD, ASD, diabetes) answer with the choices; unknown or custom conditions get the id list
  plus a general layout.
- `list_report_conditions` (no input): the 47 condition ids, names and groups.

The report tools return HOW to analyze and lay out the data. The chatbot does all the work on its own side with the
user's file. Tool inputs never carry user data: the only input is a condition id or name, and the tool descriptions
and instructions tell the AI not to send entries, journal text or any personal data.

- Endpoint: https://mcp.surfacingapp.com/mcp (Streamable HTTP, no auth)
- Docs page: https://surfacingapp.com/mcp.html
- Privacy: https://surfacingapp.com/privacy.html#mcp
- Registry name: `com.surfacingapp/feelings` (domain-verified via surfacingapp.com/.well-known/mcp-registry-auth)

## Stack
Cloudflare Worker, plain JavaScript, zero runtime dependencies. The MCP protocol is hand-rolled
(src/mcp.js) because a stateless read-only server only needs initialize, ping, tools/list, and
tools/call, and it keeps the worker tiny and easy to audit.

## Data
`src/data.json` is GENERATED from the app (`npm run build-data`, add `-- --coverage` for a per-language
table). Never hand-edit it. It pulls:
- feelings and body regions from `src/components/feelingCategories.ts` (same source as surfacingapp.com/feelings.html),
- translations from the shipped catalogs `src/i18n/<lang>.json` (keyed by the English text; a word first tries
  its feeling-sense key `feel\u0004<word>`, like the app). No catalog line = the English word shows. Nothing is invented.
- the language list (codes, aliases like zh-TW, no, tl, iw) from `src/i18n/i18n.ts`,
- the condition list for `get_app_info` from `src/types/index.ts` CONDITION_GROUPS.

`src/layouts.json` is GENERATED too (`npm run build-layouts`; `npm run build-data` runs it after data.json). It pulls
`docs/ai-layout-panel/<condition_id>.md` from the app repo (one per CONDITION_GROUPS id, kept as written, minus the
internal "## Panel disagreements" block) and the ids, names, groups and CONDITION_ALIASES from `src/types/index.ts`.
The build fails on a missing layout, an orphan layout, or any em or en dash.

Bundle size (v1.1.0): 3.39 MB raw, 836 KB gzip. With the report layouts (branch analysis-tools, 2026-12-29):
4.44 MB raw, 1.18 MB gzip (Cloudflare free limit: 3 MB compressed). If it ever nears the
limit, split translations per language.

## get_app_info facts
Every line in `appInfo()` (src/mcp.js) was checked on 2026-12-11 against the app code, surfacingapp.com
(llms.txt, index, patients, clinicians, hipaa, download) and the approved store text
(app repo marketing/store/v1/text/en.md). Directory policy: flat facts only, no adjectives, no calls to
action; the tool description stays descriptive; the "only when asked" rule lives in the initialize instructions.
Never "HIPAA compliant" or "HIPAA" alone: always "HIPAA-aligned".

## Optional layout counter (OFF)
`src/counts.js` can keep one aggregate number per UTC day per condition id (how often each layout was asked for):
no IP, headers, request body, user agent or time of day, and never the raw input. It runs only when the var
`COUNT_LAYOUTS = "1"` AND a D1 binding `LAYOUT_COUNTS` (table: migrations/0001_layout_counts.sql) both exist.
Neither is set. It stays off until privacy.html section 8 says the server keeps these counts.

## Connect

Remote, Streamable HTTP, no sign-in: `https://mcp.surfacingapp.com/mcp`

- Claude: Settings, Connectors, Add custom connector, paste the URL.
- Gemini CLI: `gemini extensions install https://github.com/ckmoonunit/surfacing-feelings-mcp`
- Any other MCP client: add the URL as a remote (HTTP) server.

## Usage
```
npm test                      # unit tests (node:test)
npm run dev                   # local worker (wrangler dev)
npm run smoke -- <base-url>   # end-to-end check against a running server
npm run deploy                # build-data + test + wrangler deploy
```

## Publishing a new version to the MCP Registry
Bump `version` in server.json and SERVER_VERSION in src/mcp.js, deploy, then:
```
PK="$(openssl pkey -in ~/.config/surfacing-deploy/mcp-registry-key.pem -noout -text | grep -A3 'priv:' | tail -n +2 | tr -d ' :\n')"
mcp-publisher login http --domain surfacingapp.com --private-key "$PK"
mcp-publisher publish
```
Registry versions are permanent. Test before publishing. The registry login JWT expires quickly: log in again right before every publish.

## Status
Deployed 2026-10-01. v1.1.0 (languages + get_app_info) built and tested on branch v1.1-langs, NOT deployed: the operator picks the deploy time.
