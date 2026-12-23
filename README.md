🌍 *[English](README.md) ∙ [简体中文](README_zh.md) ∙ [日本語](README_ja.md)*

# submitnow

A free, multilingual web workbench, browser-first SEO toolkit, and zero-dependency CLI & MCP server for submitting URL batches via **IndexNow** to Bing (Microsoft Copilot & ChatGPT Search discovery), Yandex, Seznam.cz, Naver, and Yep.

## Features

- **Multi-endpoint IndexNow submission**: Target `api.indexnow.org` (default), Bing, Yandex, Seznam.cz, Naver, or Yep, with automatic sequential batching for lists over 10,000 URLs
- **Live sitemap & sitemap-index import**: Fetch remote `sitemap.xml`, `.xml.gz`, and nested `<sitemapindex>` files with optional `lastmod` filtering (24h / 7d / 30d)
- **Six browser-first utilities**: Key Generator, SSRF-guarded Key File Checker, URL Normalizer, Batch Builder (10,000-URL chunking), Sitemap Diff (added / changed / removed), and Code Generator (`curl`, JavaScript, Python, Go, GitHub Actions, JSON)
- **Local multi-site profiles & exportable history**: Opt-in browser `localStorage` profiles, per-host sitemap baselines, one-click reload/retry, and CSV/JSON history exports
- **Zero-dependency CLI & MCP server**: Run `pnpm cli` or connect `pnpm mcp` to Claude Code, Cursor, or Antigravity
- **[MCP Apps](#mcp-apps)**: Inspect sitemaps, test crawler access, trace redirects, and review IndexNow batches in your conversation
- **Privacy & security hardened**: No server database persistence, SSRF protection on outbound fetches, HMAC-signed newsletter unsubscribe tokens, and per-IP rate limiting (Upstash Redis + production in-memory fallback)
- **Multilingual UI & documentation**: English, Simplified Chinese, and Japanese

## Prerequisites

- Node.js 26.x for repository development, or 20+ for the standalone `submitnow-mcp` npm package
- pnpm (recommended)

## Quick start

```bash
corepack enable
pnpm install
cp .env.example .env
pnpm dev
```

Open `http://localhost:3000`.

## CLI & MCP Server

```bash
# Hosted Streamable HTTP MCP (zero install, Claude Code)
claude mcp add --transport http submitnow https://www.submitnow.dev/mcp

# Local stdio MCP via npm (zero hosted IP rate limits)
npx -y submitnow-mcp@2.4.0

# CLI usage (via npm or local repo)
npx -y -p submitnow-mcp submitnow check-key --host www.example.com --key "$INDEXNOW_KEY"
node cli/submitnow.ts submit --sitemap https://www.example.com/sitemap.xml --lastmod-days 7 --key "$INDEXNOW_KEY" --dry-run
```

### MCP Apps

With `submitnow-mcp` v2.4.0, clients that support [MCP Apps](https://modelcontextprotocol.io/extensions/apps/overview) can display five interactive views over hosted Streamable HTTP or local stdio. Other clients still receive JSON text from all seven tools. Try this read-only prompt:

> Use `seo_inspect_sitemap` to inspect `https://www.submitnow.dev/sitemap.xml`. Show me the directory breakdown. Do not submit any URLs.

Filter sitemap entries by path or `lastmod`, test `robots.txt` rules against nine search and AI crawlers, or follow redirects to check the final page’s canonical URL and `noindex` directives.

For a site you control, select URLs, choose an endpoint, enter your key, then preview and confirm the batches in the app. **Direct calls to `indexnow_submit_urls` send immediately unless you set `dryRun: true`.** See the [MCP Apps setup and submission guide](https://www.submitnow.dev/docs/integrations/cli-and-mcp).

### Try submitnow MCP on Glama

You can inspect `submitnow` on Glama before installing it locally:

- [submitnow MCP Server on Glama](https://glama.ai/mcp/servers/overstarry/submitnow) (local stdio package `submitnow-mcp`)
- [submitnow Remote MCP Connector on Glama](https://glama.ai/mcp/connectors/io.github.overstarry/submitnow) (hosted Streamable HTTP endpoint `https://www.submitnow.dev/mcp`)

From the Glama listing you can browse all available MCP tools, review the server's quality score, and test the server online using [MCP Inspector](https://glama.ai/mcp/inspector).

## Testing & Verification

```bash
pnpm test
pnpm lint
pnpm build
```

## License

MIT
