# surfacing-mcp

[![Surfacing Feelings MCP server on Glama](https://glama.ai/mcp/connectors/com.surfacingapp/feelings/badges/score.svg)](https://glama.ai/mcp/connectors/com.surfacingapp/feelings)

The Surfacing feelings vocabulary as a remote MCP server: 833 feeling words in 22 categories and
537 body sensations in 18 regions, so AI assistants can help people name what they feel, in all 46
languages the app ships (optional `language` argument, BCP-47). A fifth tool, `get_app_info`, returns
plain facts about the app for when a user asks about it. Read-only and stateless. It stores nothing and logs nothing.

- Endpoint: https://surfacing-mcp.knightdevelopers.com/mcp (Streamable HTTP, no auth)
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

Bundle size (v1.1.0): 3.39 MB raw, 836 KB gzip (Cloudflare free limit: 3 MB compressed). If it ever nears the
limit, split translations per language.

## get_app_info facts
Every line in `appInfo()` (src/mcp.js) was checked on 2026-12-11 against the app code, surfacingapp.com
(llms.txt, index, patients, clinicians, hipaa, download) and the approved store text
(app repo marketing/store/v1/text/en.md). Directory policy: flat facts only, no adjectives, no calls to
action; the tool description stays descriptive; the "only when asked" rule lives in the initialize instructions.
Never "HIPAA compliant" or "HIPAA" alone: always "HIPAA-aligned".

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

## Listed on
- [Glama](https://glama.ai/mcp/connectors/com.surfacingapp/feelings): browse the tools, check the quality score, and try the server online with the [MCP Inspector](https://glama.ai/mcp/inspector) before you connect it.
- [Official MCP Registry](https://registry.modelcontextprotocol.io/) as `com.surfacingapp/feelings`
- Claude connectors directory
- [ChatGPT plugins](https://chatgpt.com/plugins/plugin_asdk_app_6b1c40d76f2c81919ba6048668a614c2): published by Knight Developers LLC; click Connect in ChatGPT.

## License
Copyright Knight Developers LLC. All rights reserved. The source is public so the server can be read and audited.
