# Installing Surfacing Feelings

This is a remote MCP server. There is nothing to install, build, or run, and it needs no API key or account.

Add it to the MCP settings as a remote (Streamable HTTP) server:

```json
{
  "mcpServers": {
    "surfacing-feelings": {
      "type": "streamableHttp",
      "url": "https://surfacing-mcp.knightdevelopers.com/mcp"
    }
  }
}
```

To check it works, call `list_categories`. It returns the 22 feeling categories.

Tools: `list_categories`, `get_feeling_words`, `get_body_sensations`, `search_words`, `get_app_info`. All are read-only. An optional `language` argument (BCP-47, for example `es`) returns words in any of the 46 languages the Surfacing app ships.
