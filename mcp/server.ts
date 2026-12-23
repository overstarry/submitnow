#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { pathToFileURL } from 'node:url';
import {
  inspectRedirectAndCanonical,
  inspectRemoteSitemap,
  inspectRobotsAndAiCrawlers,
} from '../lib/diagnostic-runtime.ts';
import {
  fetchRemoteSitemapEntries,
  generateSecureKey,
  submitIndexNowBatches,
  verifyRemoteKeyFile,
} from '../lib/indexnow-runtime.ts';
import { appHtml } from './dist/apps.ts';

const UI_EXTENSION = 'io.modelcontextprotocol/ui';
const UI_MIME = 'text/html;profile=mcp-app';
const views = {
  seo_inspect_sitemap: 'sitemap',
  indexnow_fetch_sitemap: 'urls',
  seo_check_robots: 'robots',
  seo_check_redirects: 'redirects',
  indexnow_submit_urls: 'submission',
};

function ui(tool: keyof typeof views) {
  return { ui: { resourceUri: `ui://submitnow/${views[tool]}.html` } };
}

export const SUPPORTED_PROTOCOL_VERSIONS = [
  '2025-06-18',
  '2025-03-26',
  '2024-11-05',
] as const;

export const DEFAULT_PROTOCOL_VERSION = '2025-03-26';

export const SERVER_INFO = {
  name: 'submitnow',
  version: '2.4.0',
} as const;

export type JsonRpcId = string | number | null;

export type JsonRpcRequest = {
  jsonrpc: '2.0';
  id?: JsonRpcId;
  method: string;
  params?: Record<string, unknown>;
};

export type JsonRpcResponse = {
  jsonrpc: '2.0';
  id: JsonRpcId;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
};

export const MCP_TOOLS = [
  {
    name: 'indexnow_generate_key',
    description:
      'Generate a cryptographically random 48-character hexadecimal IndexNow ownership key locally.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    annotations: {
      title: 'Generate IndexNow Key',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  {
    name: 'indexnow_check_key',
    description:
      'Verify a public IndexNow key file for 404s, soft-404 HTML, UTF-8 BOMs, off-host redirects, and exact body match (SSRF-guarded).',
    inputSchema: {
      type: 'object',
      properties: {
        host: {
          type: 'string',
          description: 'Target hostname, e.g. www.example.com',
        },
        key: {
          type: 'string',
          description: 'IndexNow key string (8–128 chars)',
        },
        keyLocation: {
          type: 'string',
          description: 'Optional custom key file URL on the same host',
        },
      },
      required: ['host', 'key'],
      additionalProperties: false,
    },
    annotations: {
      title: 'Check IndexNow Key File',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  },
  {
    name: 'indexnow_fetch_sitemap',
    _meta: ui('indexnow_fetch_sitemap'),
    description:
      'Fetch a public XML sitemap, .xml.gz file, or nested sitemapindex with optional lastmod day filtering (SSRF-guarded).',
    inputSchema: {
      type: 'object',
      properties: {
        url: {
          type: 'string',
          description: 'Public http(s) URL to sitemap.xml or sitemap index',
        },
        maxAgeDays: {
          type: 'number',
          description: 'Optional lastmod lookback window in days (e.g. 1, 7, 30)',
        },
      },
      required: ['url'],
      additionalProperties: false,
    },
    annotations: {
      title: 'Fetch XML Sitemap',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  },
  {
    name: 'indexnow_submit_urls',
    _meta: ui('indexnow_submit_urls'),
    description:
      'Validate host, protocol, and subdirectory keyLocation scope. Use dryRun: true for an interactive preview before submission. Omitting dryRun or setting it to false immediately sends same-host URLs in batches to the chosen IndexNow endpoint.',
    inputSchema: {
      type: 'object',
      properties: {
        urls: {
          type: 'array',
          items: { type: 'string' },
          description: 'List of absolute http(s) URLs belonging to one host',
        },
        key: {
          type: 'string',
          description: 'IndexNow ownership key hosted on the target domain',
        },
        host: {
          type: 'string',
          description: 'Optional hostname override (inferred from urls if omitted)',
        },
        keyLocation: {
          type: 'string',
          description: 'Optional custom key file URL on the same host',
        },
        endpointId: {
          type: 'string',
          enum: ['indexnow', 'bing', 'yandex', 'seznam', 'naver', 'yep'],
          description: 'IndexNow endpoint (defaults to api.indexnow.org)',
        },
        dryRun: {
          type: 'boolean',
          description: 'Validate and preview batches without sending HTTP requests',
        },
      },
      required: ['urls', 'key'],
      additionalProperties: false,
    },
    annotations: {
      title: 'Submit URLs via IndexNow',
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  },
  {
    name: 'seo_inspect_sitemap',
    _meta: ui('seo_inspect_sitemap'),
    description:
      'Inspect a public XML sitemap, .xml.gz file, or nested sitemapindex and return health diagnostics (mixed hosts, HTTPS coverage, lastmod completeness, top path sections, and IndexNow readiness warnings) plus a bounded list of entries (SSRF-guarded).',
    inputSchema: {
      type: 'object',
      properties: {
        url: {
          type: 'string',
          description:
            'Public http(s) URL to sitemap.xml / sitemap index, or bare domain (auto-discovers via robots.txt)',
        },
        maxAgeDays: {
          type: 'number',
          description: 'Optional lastmod lookback window in days (e.g. 1, 7, 30)',
        },
        maxUrls: {
          type: 'number',
          description:
            'Maximum URL entries to include in the response payload (default 200, max 50000; health stats always cover all extracted URLs)',
        },
      },
      required: ['url'],
      additionalProperties: false,
    },
    annotations: {
      title: 'Inspect XML Sitemap Health',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  },
  {
    name: 'seo_check_redirects',
    _meta: ui('seo_check_redirects'),
    description:
      'Trace hop-by-hop HTTP redirects (up to 10 hops) under SSRF guards, detect redirect loops, temporary redirects, HTTP downgrades, and cross-host hops, and inspect HTML/HTTP canonical tags and X-Robots-Tag / meta robots noindex directives.',
    inputSchema: {
      type: 'object',
      properties: {
        url: {
          type: 'string',
          description: 'Public http(s) URL or domain to trace',
        },
      },
      required: ['url'],
      additionalProperties: false,
    },
    annotations: {
      title: 'Check HTTP Redirects & Canonical Tags',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  },
  {
    name: 'seo_check_robots',
    _meta: ui('seo_check_robots'),
    description:
      'Audit /robots.txt (live fetch or inline text) against 9 Search & AI crawlers (Bingbot, OAI-SearchBot, Googlebot, PerplexityBot, YandexBot, GPTBot, ClaudeBot, Applebot-Extended, CCBot) using RFC 9309 rules, inspect declared Sitemap directives, and check /llms.txt.',
    inputSchema: {
      type: 'object',
      properties: {
        target: {
          type: 'string',
          description:
            'Public domain or URL to fetch /robots.txt and /llms.txt from (optional when robotsTxt is provided)',
        },
        testPath: {
          type: 'string',
          description: 'URL path to test against robots.txt rules (defaults to /)',
        },
        robotsTxt: {
          type: 'string',
          description:
            'Optional raw robots.txt content to evaluate offline without making network requests',
        },
      },
      additionalProperties: false,
    },
    annotations: {
      title: 'Check robots.txt, AI Crawlers & llms.txt',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  },
] as const;

const resources = MCP_TOOLS.flatMap(tool => '_meta' in tool ? [{
  uri: tool._meta.ui.resourceUri,
  name: tool.annotations.title,
  mimeType: UI_MIME,
  tool: tool.name,
}] : []);

function appResult(result: { ok: boolean } & Record<string, unknown>) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }],
    structuredContent: result,
    isError: !result.ok,
  };
}

function negotiateProtocolVersion(requested: unknown): string {
  if (
    typeof requested === 'string' &&
    (SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(requested)
  ) {
    return requested;
  }
  return DEFAULT_PROTOCOL_VERSION;
}

async function callTool(
  name: string,
  args: Record<string, unknown>
): Promise<{
  content: { type: 'text'; text: string }[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}> {
  if (name === 'indexnow_generate_key') {
    const key = generateSecureKey();
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            { key, fileName: `${key}.txt`, content: key },
            null,
            2
          ),
        },
      ],
    };
  }

  if (name === 'indexnow_check_key') {
    const result = await verifyRemoteKeyFile({
      host: String(args.host ?? ''),
      key: String(args.key ?? ''),
      keyLocation:
        typeof args.keyLocation === 'string' ? args.keyLocation : undefined,
    });
    return {
      content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
      isError: !result.ok,
    };
  }

  if (name === 'indexnow_fetch_sitemap') {
    const result = await fetchRemoteSitemapEntries({
      url: String(args.url ?? ''),
      maxAgeDays:
        typeof args.maxAgeDays === 'number' ? args.maxAgeDays : undefined,
    });
    return appResult(result);
  }

  if (name === 'indexnow_submit_urls') {
    const urls = Array.isArray(args.urls)
      ? args.urls.map((u) => String(u))
      : [];
    const result = await submitIndexNowBatches({
      urls,
      key: String(args.key ?? ''),
      host: typeof args.host === 'string' ? args.host : undefined,
      keyLocation:
        typeof args.keyLocation === 'string' ? args.keyLocation : undefined,
      endpointId:
        typeof args.endpointId === 'string' ? args.endpointId : undefined,
      dryRun: Boolean(args.dryRun),
    });
    return appResult(result);
  }

  if (name === 'seo_inspect_sitemap') {
    const result = await inspectRemoteSitemap({
      url: String(args.url ?? ''),
      maxAgeDays:
        typeof args.maxAgeDays === 'number' ? args.maxAgeDays : undefined,
      maxUrls: typeof args.maxUrls === 'number' ? args.maxUrls : undefined,
    });
    return appResult(result);
  }

  if (name === 'seo_check_redirects') {
    const result = await inspectRedirectAndCanonical({
      url: String(args.url ?? ''),
    });
    return appResult(result);
  }

  if (name === 'seo_check_robots') {
    const result = await inspectRobotsAndAiCrawlers({
      target: typeof args.target === 'string' ? args.target : undefined,
      testPath: typeof args.testPath === 'string' ? args.testPath : undefined,
      robotsTxt:
        typeof args.robotsTxt === 'string' ? args.robotsTxt : undefined,
    });
    return appResult(result);
  }

  return {
    content: [
      {
        type: 'text',
        text: JSON.stringify({ ok: false, error: `Unknown tool: ${name}` }),
      },
    ],
    isError: true,
  };
}

/**
 * Handles one JSON-RPC 2.0 request. Returns null for notifications (requests
 * without an `id`), which must not produce a response on stdio or return HTTP 202.
 */
export async function handleJsonRpcMessage(
  message: JsonRpcRequest
): Promise<JsonRpcResponse | null> {
  const hasId = message.id !== undefined;
  const id: JsonRpcId = message.id ?? null;

  if (message.method.startsWith('notifications/') && !hasId) {
    return null;
  }

  if (message.method === 'initialize') {
    const protocolVersion = negotiateProtocolVersion(
      message.params?.protocolVersion
    );
    const capabilities = message.params?.capabilities as {
      extensions?: Record<string, { mimeTypes?: unknown }>;
    } | undefined;
    const types = capabilities?.extensions?.[UI_EXTENSION]?.mimeTypes;
    const supportsUi = Array.isArray(types) && types.includes(UI_MIME);
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion,
        capabilities: {
          tools: {},
          resources: {},
          ...(supportsUi && { extensions: { [UI_EXTENSION]: {} } }),
        },
        serverInfo: SERVER_INFO,
      },
    };
  }

  if (message.method === 'ping') {
    return { jsonrpc: '2.0', id, result: {} };
  }

  if (message.method === 'resources/list') {
    return { jsonrpc: '2.0', id, result: {
      resources: resources.map(({ uri, name, mimeType }) => ({ uri, name, mimeType })),
    } };
  }

  if (message.method === 'resources/templates/list') {
    return { jsonrpc: '2.0', id, result: { resourceTemplates: [] } };
  }

  if (message.method === 'resources/read') {
    const uri = message.params?.uri;
    if (typeof uri !== 'string') {
      return { jsonrpc: '2.0', id, error: { code: -32602, message: 'Expected a resource URI' } };
    }
    const resource = resources.find(item => item.uri === uri);
    if (!resource) {
      return { jsonrpc: '2.0', id, error: { code: -32002, message: 'Resource not found' } };
    }
    const text = appHtml.replace('data-tool=""', `data-tool="${resource.tool}"`);
    return {
      jsonrpc: '2.0',
      id,
      result: { contents: [{ uri, mimeType: UI_MIME, text }] },
    };
  }

  // HTTP is stateless. Keep discovery stable across clients and always return text.
  if (message.method === 'tools/list') {
    return {
      jsonrpc: '2.0',
      id,
      result: { tools: MCP_TOOLS },
    };
  }

  if (message.method === 'tools/call') {
    const params = message.params ?? {};
    const toolName = typeof params.name === 'string' ? params.name : '';
    const toolArgs =
      params.arguments && typeof params.arguments === 'object'
        ? (params.arguments as Record<string, unknown>)
        : {};

    const result = await callTool(toolName, toolArgs);
    return { jsonrpc: '2.0', id, result };
  }

  if (!hasId) {
    return null;
  }

  return {
    jsonrpc: '2.0',
    id,
    error: {
      code: -32601,
      message: `Method not found: ${message.method}`,
    },
  };
}

function isExecutedDirectly(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    const resolvedEntry = fs.realpathSync(entry);
    return import.meta.url === pathToFileURL(resolvedEntry).href;
  } catch {
    return import.meta.url === pathToFileURL(path.resolve(entry)).href;
  }
}

function startStdioServer(): void {
  const rl = readline.createInterface({
    input: process.stdin,
    crlfDelay: Infinity,
  });

  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;

    let parsed: JsonRpcRequest;
    try {
      parsed = JSON.parse(trimmed) as JsonRpcRequest;
    } catch {
      const parseError: JsonRpcResponse = {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32700, message: 'Parse error' },
      };
      process.stdout.write(`${JSON.stringify(parseError)}\n`);
      return;
    }

    void handleJsonRpcMessage(parsed)
      .then((response) => {
        if (response) {
          process.stdout.write(`${JSON.stringify(response)}\n`);
        }
      })
      .catch((error) => {
        if (parsed.id !== undefined) {
          const internalError: JsonRpcResponse = {
            jsonrpc: '2.0',
            id: parsed.id,
            error: {
              code: -32603,
              message:
                error instanceof Error ? error.message : 'Internal server error',
            },
          };
          process.stdout.write(`${JSON.stringify(internalError)}\n`);
        }
      });
  });
}

if (isExecutedDirectly()) {
  startStdioServer();
}
