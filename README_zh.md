🌍 *[English](README.md) ∙ [简体中文](README_zh.md) ∙ [日本語](README_ja.md)*

# submitnow

免费、开源、支持多语言的 **IndexNow** 批量提交工作台、浏览器端 SEO 工具箱以及零依赖 CLI / MCP Server，一键触达 Bing（支撑 Microsoft Copilot 与 ChatGPT Search 发现）、Yandex、Seznam.cz、Naver 和 Yep。

## 核心功能

- **多端点与超万条自动分批提交**：支持 `api.indexnow.org`（默认）、Bing、Yandex、Seznam.cz、Naver、Yep，超过 10,000 条自动按批顺序提交
- **在线 Sitemap 与嵌套 Index 拉取**：直接抓取公网 `sitemap.xml`、`.xml.gz` 和嵌套 `<sitemapindex>`，支持按 `lastmod`（24 小时 / 7 天 / 30 天）过滤增量
- **六款浏览器端配套工具**：密钥生成器、带 SSRF 防护的密钥校验器、URL 规范化、批次整理器（按主机与 10,000 条切片）、Sitemap 对比（新增 / 变更 / 已删除）与代码生成器（`curl` / JS / Python / Go / GitHub Actions / JSON）
- **多站点本地 Profile 与历史导出**：纯本地可选保存多站点配置、分域名 Sitemap 基线、历史记录一键重载与 CSV/JSON 导出
- **内置零依赖 CLI 与 MCP Server**：终端直接运行 `cli/submitnow.ts`，或将 `mcp/server.ts` 接入 Claude Code / Cursor / Antigravity
- **[MCP Apps](#mcp-apps)**：在对话中查看站点地图、模拟爬虫访问、追踪重定向，并预览 IndexNow 提交批次
- **安全与隐私加固**：服务端零数据库持久化、出站请求 SSRF 防护、退订链接 HMAC 签名、按 IP 维度的 Upstash / 内存限流
- **完整三语界面与文档**：English / 简体中文 / 日本語

## 环境依赖

- 本地开发使用 Node.js 26.x；单独运行 `submitnow-mcp` npm 包只需 Node.js 20+
- pnpm（推荐）

## 快速开始

```bash
corepack enable
pnpm install
cp .env.example .env
pnpm dev
```

访问 `http://localhost:3000`。

## CLI 与 MCP Server

```bash
# CLI 示例
node cli/submitnow.ts --help
node cli/submitnow.ts check-key --host www.example.com --key "$INDEXNOW_KEY"
node cli/submitnow.ts submit --sitemap https://www.example.com/sitemap.xml --lastmod-days 7 --key "$INDEXNOW_KEY" --dry-run

# 免安装连接托管的 Streamable HTTP 服务（以 Claude Code 为例）
claude mcp add --transport http submitnow https://www.submitnow.dev/mcp

# 或通过 npm 启动本地 stdio 服务
npx -y submitnow-mcp@2.4.0
```

### MCP Apps

从 `submitnow-mcp` v2.4.0 起，支持 [MCP Apps](https://modelcontextprotocol.io/extensions/apps/overview) 的客户端可通过托管的 Streamable HTTP 或本地 stdio 显示五个交互视图。其他客户端仍能收到全部七个工具的 JSON 文本。连接后可以先试试这条只读指令：

> 请用 `seo_inspect_sitemap` 检查 `https://www.submitnow.dev/sitemap.xml`，展示各目录的 URL 数量，不要提交任何 URL。

你可以按路径或 `lastmod` 筛选网址，修改 `robots.txt` 规则来模拟九种搜索和 AI 爬虫的访问，或逐跳追踪重定向，检查最终页面的 canonical 和 `noindex`。

提交自己管理的站点时，在视图中勾选网址、选择端点并输入密钥，预览批次后再确认。**直接调用 `indexnow_submit_urls` 时，除非设置 `dryRun: true`，否则会立即提交。** 详见[连接配置和 MCP Apps 提交指南](https://www.submitnow.dev/zh/docs/integrations/cli-and-mcp)。

## 测试与构建

```bash
pnpm test
pnpm lint
pnpm build
```

## License

MIT
