# fdic-bank-failures-institutions-mcp

Live FDIC-insured U.S. bank profiles, quarterly Call Report financials, failed bank records, branch locations, and structural change history over Model Context Protocol (MCP). Risk analysts, treasury teams, and FinTech engineers can query `api.fdic.gov` directly with zero API keys and zero sign-up. It works right out of the box.

## Hosted endpoint

Point any Streamable HTTP MCP client at the free hosted Cloudflare Worker endpoint.

```text
https://fdic-bank-failures-institutions-mcp.lipmichal.workers.dev/mcp
```

## Available tools

| Tool | Purpose |
| --- | --- |
| `search_institutions` | Search FDIC-insured U.S. banks and thrifts by name, CERT number, state, city, active status, or minimum asset size |
| `get_bank_financials` | Fetch quarterly Call Report financials including assets, deposits, equity, net income, ROA, ROE, and capital ratios by CERT |
| `search_bank_failures` | Query the official FDIC Failed Bank List by bank name, state, or failure year sorted newest first |
| `get_branch_locations` | Look up physical bank branch offices and main offices by CERT number, institution name, state, city, or ZIP code |
| `get_institution_history` | Inspect structural change history including mergers, acquisitions, charter conversions, and name changes |

## Client configuration

Add the remote URL to Claude Desktop, Cursor, or VS Code MCP settings.

```json
{
  "mcpServers": {
    "fdic-bank-failures-institutions": {
      "url": "https://fdic-bank-failures-institutions-mcp.lipmichal.workers.dev/mcp"
    }
  }
}
```

## Run locally over stdio

You can also run the server locally on Node 20 or newer over stdio.

```bash
npm install
npm run build
npm start
```

## Compliance and reliability

Every upstream request to `api.fdic.gov` sends a clear `User-Agent` header (`McpStamp-FDIC/1.0 (hello@mcpstamp.com)`). Cloudflare edge caching applies only to HTTP 2xx responses, so upstream errors don't stick in cache. All five tools declare read-only, non-destructive, idempotent, open-world annotations, and the Worker negotiates protocol version `2026-07-28` cleanly to `2025-11-25`.

## More MCP Servers and Readiness Check

This server belongs to the public MCP directory maintained by MCPStamp and Zovo.

- [Free live-data MCP directory](https://www.mcpstamp.com/free-servers/) with hosted keyless endpoints and client setup guides.
- [Free MCP readiness checker](https://www.mcpstamp.com/check/) to score any MCP server for Claude, ChatGPT, and registry submission.
- [MCP Readiness Audit ($490)](https://www.mcpstamp.com/services/#audit) for teams shipping a production server who want a hands-on security, schema, and store review.
- [Zovo Pro MCP Bundle ($39 one-time)](https://mcp.zovo.one/buy/bundle?src=gh.fdic-bank-failures-institutions-mcp) with hosted commercial servers and priority endpoints.
