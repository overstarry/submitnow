🌍 *[English](README.md) ∙ [简体中文](README_zh.md) ∙ [日本語](README_ja.md)*

# submitnow

Bing（Microsoft Copilot・ChatGPT Search 発見基盤）、Yandex、Seznam.cz、Naver、Yep へ **IndexNow** で URL を一括通知できる、無料・オープンソースの多言語 Web ワークベンチ兼ゼロ依存 CLI / MCP サーバーです。

## 主な機能

- **マルチエンドポイント・自動分割送信**：`api.indexnow.org`（既定）、Bing、Yandex、Seznam.cz、Naver、Yep に対応。10,000 件超の URL も自動分割して順次送信
- **公開サイトマップ・インデックス取得**：`sitemap.xml`、`.xml.gz`、ネストされた `<sitemapindex>` を取得し、`lastmod`（24 時間 / 7 日 / 30 日）で更新分のみ抽出
- **6 つのブラウザ完結型ツール**：キー生成、SSRF 対策付きキー検証、URL 正規化、バッチ整理（10,000 件単位分割）、サイトマップ差分比較（追加・更新・削除）、コード生成（`curl` / JS / Python / Go / GitHub Actions / JSON）
- **複数サイトプロファイル・履歴エクスポート**：端末内 `localStorage` のみで複数サイト設定・ホスト別基準スナップショット・CSV/JSON 履歴出力・ワンクリック再読込に対応
- **ゼロ依存 CLI & MCP サーバー**：`cli/submitnow.ts` をターミナルや CI から実行、または `mcp/server.ts` を Claude Code / Cursor / Antigravity へ接続
- **[MCP Apps](#mcp-apps)**：会話の中でサイトマップの確認、クローラーのアクセス判定、リダイレクトの追跡、IndexNow の送信内容の確認ができます
- **セキュリティ・プライバシー設計**：サーバー側データベース非保存、外部取得の SSRF 対策、HMAC 署名付き配信停止トークン、IP 単位のレート制限
- **3 言語対応**：English / 简体中文 / 日本語

## 前提条件

- リポジトリでの開発には Node.js 26.x、npm パッケージ `submitnow-mcp` の実行には Node.js 20 以上
- pnpm（推奨）

## クイックスタート

```bash
corepack enable
pnpm install
cp .env.example .env
pnpm dev
```

`http://localhost:3000` を開きます。

## CLI・MCP サーバー

```bash
# CLI の実行例
node cli/submitnow.ts --help
node cli/submitnow.ts check-key --host www.example.com --key "$INDEXNOW_KEY"
node cli/submitnow.ts submit --sitemap https://www.example.com/sitemap.xml --lastmod-days 7 --key "$INDEXNOW_KEY" --dry-run

# ホスト型の Streamable HTTP に接続する場合（Claude Code の例）
claude mcp add --transport http submitnow https://www.submitnow.dev/mcp

# npm からローカルの stdio サーバーを起動する場合
npx -y submitnow-mcp@2.4.0
```

### MCP Apps

`submitnow-mcp` v2.4.0 から、[MCP Apps](https://modelcontextprotocol.io/extensions/apps/overview) 対応クライアントでは、ホスト型の Streamable HTTP とローカルの stdio のどちらでも 5 つの対話型ビューを開けます。未対応のクライアントでも全 7 ツールの結果を JSON テキストで受け取れます。まずは次のように依頼してみてください。

> `seo_inspect_sitemap` で `https://www.submitnow.dev/sitemap.xml` を調べ、ディレクトリごとの URL 件数を表示してください。URL は送信しないでください。

パスや `lastmod` で URL を絞り込んだり、`robots.txt` のルールを変えて 9 種類の検索・AI クローラーのアクセス可否を試したりできます。リダイレクトをたどって最終ページの canonical URL や `noindex` も確認できます。

管理するサイトの URL を選び、送信先とキーを指定して、プレビューで各バッチを確認してから送信します。**`indexnow_submit_urls` を直接呼び出すと、`dryRun: true` を指定しない限り即座に送信されます。** 詳しくは [MCP Apps の接続・送信ガイド](https://www.submitnow.dev/ja/docs/integrations/cli-and-mcp) をご覧ください。

## テスト・検証

```bash
pnpm test
pnpm lint
pnpm build
```

## License

MIT
