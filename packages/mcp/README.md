# submitnow-mcp

Zero-dependency **Model Context Protocol (MCP)** server and CLI from [submitnow](https://www.submitnow.dev) for submitting URLs via **IndexNow** to **Bing** (powering **Microsoft Copilot** and **ChatGPT Search**), **Yandex**, **Seznam.cz**, **Naver**, and **Yep**.

- **Zero runtime dependencies** (pure Node.js built-ins, Node 20+)
- **Zero account & zero server storage**
- **SSRF-guarded** public key verification and sitemap / nested `<sitemapindex>` / `.xml.gz` fetching
- **Automatic batching** for lists over 10,000 same-host URLs + subdirectory `keyLocation` scope validation

## Option 1: Hosted Streamable HTTP MCP (No Install)

Connect directly to the hosted stateless endpoint at `https://www.submitnow.dev/mcp`:

```bash
claude mcp add --transport http submitnow https://www.submitnow.dev/mcp
```

## Option 2: Local stdio MCP via `npx` (No Hosted Rate Limits)

Add to Claude Code, Cursor, Windsurf, or Antigravity:

```json
{
  "mcpServers": {
    "submitnow": {
      "command": "npx",
      "args": ["-y", "submitnow-mcp"]
    }
  }
}
```

## Interactive reports and IndexNow submission

[MCP Apps](https://modelcontextprotocol.io/extensions/apps/overview) hosts can display these views over stdio or Streamable HTTP in English, Chinese or Japanese. Other hosts still receive JSON text. The views use the host to call tools and need no external web assets.

- `seo_check_robots`: change the test path or edit the rules to simulate access for nine crawlers locally. Reset restores the original rules. If a live preview is truncated, recheck paths through the host instead of testing incomplete rules.
- `seo_check_redirects`: follow the HTTP hops and inspect the final canonical URL, indexing directives and warnings.
- `seo_inspect_sitemap` and `indexnow_fetch_sitemap`: filter by path, search term or `lastmod`, then select URLs across pages. Inspection statistics cover all matching URLs, but selection only covers returned entries (`maxUrls` defaults to 200 for inspection).

To try the workflow, ask the host to inspect `https://www.submitnow.dev/sitemap.xml`. When the host allows tool calls, select URLs from a site you own, choose an endpoint, enter your key and preview the batches. Preview sends the inputs through the host to SubmitNow for validation. It does not contact the search engine or check the public key file. Review the domain, destination and normalized URLs, then confirm to submit. After a partial failure, review the failed and unsent batches and confirm again. If delivery is uncertain, check the endpoint first. The app never retries automatically.

**Direct tool calls:** set `dryRun: true` on `indexnow_submit_urls` to open a preview. Omitting `dryRun` or setting it to `false` sends the request immediately, as before. The view then shows the result without resubmitting.

## Exposed MCP Tools

| Tool | Description |
| :--- | :--- |
| `indexnow_generate_key` | Generate a cryptographically random 48-character hex IndexNow key locally. |
| `indexnow_check_key` | Verify a public `<key>.txt` file for 404s, soft-404 HTML, UTF-8 BOMs, off-host redirects, and exact body match. |
| `indexnow_fetch_sitemap` | Fetch a public `sitemap.xml`, `.xml.gz`, or nested `<sitemapindex>` with optional `lastmod` day filtering (`maxAgeDays`). |
| `indexnow_submit_urls` | Validate host, protocol, and subdirectory `keyLocation` scope, then submit same-host URLs (auto-chunked in 10,000-URL batches) with optional `dryRun`. |
| `seo_inspect_sitemap` | Inspect a public XML / `.xml.gz` sitemap or nested `<sitemapindex>` and return health diagnostics (mixed hosts, HTTPS coverage, `lastmod` health, path buckets, and warnings) plus a bounded URL sample (`maxUrls`). |
| `seo_check_redirects` | Trace hop-by-hop HTTP redirects (up to 10 hops, SSRF-guarded), detect loops, 302s, downgrades, and cross-host hops, and inspect HTML/HTTP canonical tags and `X-Robots-Tag` / `meta robots` `noindex` directives. |
| `seo_check_robots` | Audit `/robots.txt` (live fetch or offline `robotsTxt`) against 9 Search & AI crawlers (`Bingbot`, `OAI-SearchBot`, `Googlebot`, `PerplexityBot`, `YandexBot`, `GPTBot`, `ClaudeBot`, `Applebot-Extended`, `CCBot`) using RFC 9309 rules, list declared sitemaps, and inspect `/llms.txt`. |

## CLI Usage

```bash
npx -y -p submitnow-mcp submitnow generate-key --write
npx -y -p submitnow-mcp submitnow check-key --host www.example.com --key "$INDEXNOW_KEY"
npx -y -p submitnow-mcp submitnow inspect-sitemap --url https://www.example.com/sitemap.xml
npx -y -p submitnow-mcp submitnow check-redirects --url https://example.com/old-page
npx -y -p submitnow-mcp submitnow check-robots --target https://www.example.com --path /blog/
npx -y -p submitnow-mcp submitnow submit --sitemap https://www.example.com/sitemap.xml --lastmod-days 7 --key "$INDEXNOW_KEY" --dry-run
```

## Links

- Web Workbench: https://www.submitnow.dev
- Documentation: https://www.submitnow.dev/docs/integrations/cli-and-mcp
- Source Code (MIT): https://github.com/overstarry/submitnow
