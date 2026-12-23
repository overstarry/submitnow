import assert from 'node:assert/strict';
import fs from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { parseCliArgs } from '../cli/submitnow.ts';
import {
  generateSecureKey,
  submitIndexNowBatches,
  verifyRemoteKeyFile,
} from '../lib/indexnow-runtime.ts';
import {
  handleMcpDelete,
  handleMcpGet,
  handleMcpOptions,
  handleMcpPost,
} from '../lib/mcp-http.ts';
import { remainingUrls, reviewedDraft } from '../mcp/apps/preview.ts';
import {
  handleJsonRpcMessage,
  MCP_TOOLS,
  SERVER_INFO,
} from '../mcp/server.ts';

test('parseCliArgs parses commands, flags, key=value pairs, and URL lists', () => {
  const parsed = parseCliArgs([
    'submit',
    '--key=abcdef123456',
    '--endpoint',
    'bing',
    '--dry-run',
    '--urls',
    'https://example.com/a',
    'https://example.com/b',
  ]);

  assert.equal(parsed.command, 'submit');
  assert.equal(parsed.flags.key, 'abcdef123456');
  assert.equal(parsed.flags.endpoint, 'bing');
  assert.equal(parsed.flags['dry-run'], true);
  assert.deepEqual(parsed.urls, [
    'https://example.com/a',
    'https://example.com/b',
  ]);
});

test('runtime submitIndexNowBatches supports dryRun auto-batching and enforces subdirectory scope', async () => {
  const key = generateSecureKey();
  assert.match(key, /^[0-9a-f]{48}$/);

  const urls = Array.from(
    { length: 10_005 },
    (_, i) => `https://example.com/blog/post-${i}`
  );
  const dry = await submitIndexNowBatches({
    urls,
    key,
    keyLocation: `https://example.com/blog/${key}.txt`,
    endpointId: 'indexnow',
    dryRun: true,
  });

  assert.equal(dry.ok, true);
  if (dry.ok) {
    assert.equal(dry.dryRun, true);
    assert.equal(dry.submittedCount, 10_005);
    assert.equal(dry.batches.length, 2);
    assert.equal(dry.batches[0].count, 10_000);
    assert.equal(dry.batches[1].count, 5);
  }

  const outOfScope = await submitIndexNowBatches({
    urls: ['https://example.com/pricing'],
    key,
    keyLocation: `https://example.com/blog/${key}.txt`,
    dryRun: true,
  });
  assert.equal(outOfScope.ok, false);
  if (!outOfScope.ok) {
    assert.equal(outOfScope.errorCode, 'key_location_scope_mismatch');
  }
});

test('runtime verifyRemoteKeyFile blocks private and metadata SSRF targets', async () => {
  const blocked = await verifyRemoteKeyFile({
    host: '169.254.169.254',
    key: 'abcdef1234567890',
  });
  assert.equal(blocked.ok, false);
  if (!blocked.ok) {
    assert.equal(blocked.errorCode, 'blocked_url');
  }
});

test('MCP server handles initialize, notifications, tools/list, and tools/call cleanly', async () => {
  const initRes = await handleJsonRpcMessage({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {},
  });
  assert.ok(initRes && 'result' in initRes);
  const initResult = initRes.result as {
    protocolVersion: string;
    serverInfo: { name: string };
    capabilities: { extensions?: unknown };
  };
  assert.equal(initResult.serverInfo.name, 'submitnow');
  assert.equal(initResult.capabilities.extensions, undefined);

  // Notifications must not emit a response
  const notifRes = await handleJsonRpcMessage({
    jsonrpc: '2.0',
    method: 'notifications/initialized',
  });
  assert.equal(notifRes, null);

  const listRes = await handleJsonRpcMessage({
    jsonrpc: '2.0',
    id: 2,
    method: 'tools/list',
  });
  assert.ok(listRes && listRes.result);
  assert.equal(MCP_TOOLS.length, 7);

  // Generate key via MCP tool call
  const genRes = await handleJsonRpcMessage({
    jsonrpc: '2.0',
    id: 3,
    method: 'tools/call',
    params: { name: 'indexnow_generate_key', arguments: {} },
  });
  assert.ok(genRes && genRes.result);
  const genPayload = JSON.parse(
    (genRes.result as { content: { text: string }[] }).content[0].text
  ) as { key: string; fileName: string };
  assert.match(genPayload.key, /^[0-9a-f]{48}$/);
  assert.equal(genPayload.fileName, `${genPayload.key}.txt`);

  // Dry-run submit via MCP tool call
  const submitRes = await handleJsonRpcMessage({
    jsonrpc: '2.0',
    id: 4,
    method: 'tools/call',
    params: {
      name: 'indexnow_submit_urls',
      arguments: {
        urls: ['https://example.com/a', 'https://example.com/b'],
        key: genPayload.key,
        endpointId: 'bing',
        dryRun: true,
      },
    },
  });
  assert.ok(submitRes && submitRes.result);
  const submitToolResult = submitRes.result as {
    isError?: boolean;
    content: { text: string }[];
  };
  assert.equal(submitToolResult.isError, false);
  const parsedSubmit = JSON.parse(submitToolResult.content[0].text) as {
    ok: boolean;
    endpointUrl: string;
    submittedCount: number;
  };
  assert.equal(parsedSubmit.ok, true);
  assert.equal(parsedSubmit.endpointUrl, 'https://www.bing.com/indexnow');
  assert.equal(parsedSubmit.submittedCount, 2);

  // SSRF checks via new diagnostic MCP tools must fail safely
  for (const [toolName, args] of [
    ['indexnow_fetch_sitemap', { url: 'http://127.0.0.1/sitemap.xml' }],
    ['seo_inspect_sitemap', { url: 'http://127.0.0.1/sitemap.xml' }],
    ['seo_check_redirects', { url: 'http://169.254.169.254/latest/meta-data/' }],
    ['seo_check_robots', { target: 'http://127.0.0.1' }],
  ] as const) {
    const ssrfRes = await handleJsonRpcMessage({
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: {
        name: toolName,
        arguments: args as Record<string, unknown>,
      },
    });
    assert.ok(ssrfRes && ssrfRes.result);
    assert.equal(
      (ssrfRes.result as { isError?: boolean }).isError,
      true,
      `${toolName} should reject private/metadata SSRF target`
    );
  }

  // Offline robots.txt evaluation via seo_check_robots
  const robotsRes = await handleJsonRpcMessage({
    jsonrpc: '2.0',
    id: 55,
    method: 'tools/call',
    params: {
      name: 'seo_check_robots',
      arguments: {
        robotsTxt:
          'User-agent: *\nAllow: /\nUser-agent: GPTBot\nDisallow: /\nSitemap: https://www.example.com/sitemap.xml',
        testPath: '/blog/post',
      },
    },
  });
  assert.ok(robotsRes && robotsRes.result);
  const robotsResult = robotsRes.result as {
    isError?: boolean;
    content: { text: string }[];
    structuredContent: unknown;
  };
  assert.equal(robotsResult.isError, false);
  const robotsPayload = JSON.parse(robotsResult.content[0].text) as {
    ok: boolean;
    sitemaps: string[];
    verdicts: { crawler: { id: string }; allowed: boolean }[];
  };
  assert.equal(robotsPayload.ok, true);
  assert.deepEqual(robotsResult.structuredContent, robotsPayload);
  assert.deepEqual(robotsPayload.sitemaps, ['https://www.example.com/sitemap.xml']);
  assert.equal(
    robotsPayload.verdicts.find((v) => v.crawler.id === 'oaiSearchBot')?.allowed,
    true
  );
  assert.equal(
    robotsPayload.verdicts.find((v) => v.crawler.id === 'gptBot')?.allowed,
    false
  );

  // Unknown method returns JSON-RPC -32601
  const unknownRes = await handleJsonRpcMessage({
    jsonrpc: '2.0',
    id: 6,
    method: 'nonexistent/method',
  });
  assert.equal(unknownRes?.error?.code, -32601);
});

async function rpc(method: string, params = {}) {
  const response = await handleMcpPost(new Request('https://www.submitnow.dev/mcp', {
    method: 'POST',
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  }));
  assert.equal(response.status, 200);
  return response.json();
}

test('MCP Apps hosts can discover and read the five self-contained tool views over HTTP', async () => {
  const mimeType = 'text/html;profile=mcp-app';
  const extension = 'io.modelcontextprotocol/ui';
  const init = await rpc('initialize', {
    capabilities: { extensions: { [extension]: { mimeTypes: [mimeType] } } },
  });
  assert.deepEqual(init.result.capabilities.extensions, { [extension]: {} });
  assert.deepEqual(init.result.capabilities.resources, {});
  const { tools } = (await rpc('tools/list')).result;
  const uiTools = tools.filter((tool: { _meta?: unknown }) => tool._meta);
  assert.deepEqual(uiTools.map((tool: { name: string }) => tool.name).sort(), [
    'indexnow_fetch_sitemap', 'indexnow_submit_urls', 'seo_check_redirects', 'seo_check_robots', 'seo_inspect_sitemap',
  ]);
  const { resources } = (await rpc('resources/list')).result;
  assert.equal(resources.length, uiTools.length);
  for (const tool of uiTools) {
    const uri = tool._meta.ui.resourceUri;
    assert.match(uri, /^ui:\/\//);
    assert.equal(resources.find((r: { uri: string }) => r.uri === uri)?.mimeType, mimeType);
    const [resource] = (await rpc('resources/read', { uri })).result.contents;
    assert.equal(resource.uri, uri);
    assert.equal(resource.mimeType, mimeType);
    assert.match(resource.text, /<!doctype html>/i);
    assert.match(resource.text, /ui\/initialize/);
    assert.ok(resource.text.includes(`data-tool="${tool.name}"`));
    assert.doesNotMatch(resource.text, /<script[^>]+src=|<link[^>]+stylesheet/i);
  }
  assert.equal((await rpc('resources/read', { uri: 'file:///etc/passwd' })).error.code, -32002);
  assert.equal((await rpc('resources/read')).error.code, -32602);
});

test('sitemap UI and text clients receive identical diagnostics even when the URL sample is capped', async (t) => {
  t.mock.method(https, 'request', (_url: URL, _options: unknown, respond: (res: PassThrough) => void) => {
    const response = Object.assign(new PassThrough(), { statusCode: 200, headers: {} });
    respond(response);
    response.end(`<urlset>
      <url><loc>https://example.org/a</loc></url>
      <url><loc>http://example.org/b</loc></url>
    </urlset>`);
    return new PassThrough();
  });
  const { result } = await rpc('tools/call', {
    name: 'seo_inspect_sitemap',
    arguments: { url: 'https://example.org/sitemap.xml', maxUrls: 1 },
  });
  const { content, structuredContent } = result;
  assert.deepEqual(structuredContent, JSON.parse(content[0].text));
  assert.equal(structuredContent.entries.length, 1);
  assert.equal(structuredContent.health.totalUrls, 2);
  assert.equal(structuredContent.health.httpCount, 1);
  const fetched = await rpc('tools/call', {
    name: 'indexnow_fetch_sitemap', arguments: { url: 'https://example.org/sitemap.xml' },
  });
  assert.deepEqual(fetched.result.structuredContent, JSON.parse(fetched.result.content[0].text));
  assert.equal(fetched.result.structuredContent.entries.length, 2);
});

test('redirect view receives the same chain, canonical and noindex warnings as text clients', async (t) => {
  t.mock.method(https, 'request', (url: URL, _options: unknown, respond: (res: PassThrough) => void) => {
    const redirect = url.pathname === '/old';
    const response = Object.assign(new PassThrough(), redirect
      ? { statusCode: 301, headers: { location: '/new' } }
      : { statusCode: 200, headers: { 'x-robots-tag': 'noindex', 'content-type': 'text/html' } });
    respond(response);
    response.end(redirect ? '' : '<link rel="canonical" href="/new">');
    return new PassThrough();
  });
  const { result } = await rpc('tools/call', {
    name: 'seo_check_redirects', arguments: { url: 'https://example.org/old' },
  });
  const report = result.structuredContent;
  assert.deepEqual(report, JSON.parse(result.content[0].text));
  assert.equal(report.redirectCount, 1);
  assert.equal(report.signals.effectiveCanonical, 'https://example.org/new');
  assert.ok(report.diagnostics.issues.includes('noindex_detected'));
  assert.equal(report.diagnostics.readyForIndexNow, false);
});

test('submission review rejects mismatches and retries only failed and unsent batches', async (t) => {
  const sent: string[][] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    sent.push(JSON.parse(String(init.body)).urlList);
    return new Response(null, { status: sent.length === 2 ? 429 : 202 });
  });
  const urls = Array.from({ length: 20_001 }, (_, i) => `https://example.org/post/${i}`);
  const draft = { urls: [urls[0], ...urls], key: generateSecureKey(), endpointId: 'bing' };
  const name = 'indexnow_submit_urls';
  const { result } = await rpc('tools/call', { name, arguments: { ...draft, dryRun: true } });
  const preview = result.structuredContent;
  assert.deepEqual(preview, JSON.parse(result.content[0].text));
  assert.equal(sent.length, 0);
  for (const changes of [
    { dryRun: false }, { host: 'other.org' }, { endpointId: 'yep' }, { endpointUrl: 'https://other.org/' },
    { submittedCount: urls.length + 1 }, { batches: [{ index: 1, count: urls.length, status: 0 }] },
  ]) assert.equal(reviewedDraft(draft, { ...preview, ...changes }), null);
  const reviewed = reviewedDraft(draft, preview);
  assert.ok(reviewed);
  assert.deepEqual(reviewed.urls, urls);
  const failed = await rpc('tools/call', { name, arguments: { ...reviewed, dryRun: false } });
  assert.deepEqual(failed.result.structuredContent, JSON.parse(failed.result.content[0].text));
  assert.equal(failed.result.isError, true);
  assert.deepEqual(sent, [urls.slice(0, 10_000), urls.slice(10_000, 20_000)]);
  const failedBatch = failed.result.structuredContent.details.failedBatch;
  assert.deepEqual(remainingUrls(reviewed.urls, preview.batches, failedBatch), urls.slice(10_000));
  for (const invalid of [undefined, 0, 1.5, 4]) {
    assert.equal(remainingUrls(urls, preview.batches, invalid), null);
  }
});

test('Streamable HTTP MCP endpoint handles GET/OPTIONS/DELETE, handshake, notifications, batches, and rate limits', async () => {
  const getRes = handleMcpGet();
  assert.equal(getRes.status, 405);
  assert.ok(getRes.headers.get('allow')?.includes('POST'));

  const optRes = handleMcpOptions();
  assert.equal(optRes.status, 204);
  assert.equal(optRes.headers.get('access-control-allow-origin'), '*');

  const delRes = handleMcpDelete();
  assert.equal(delRes.status, 204);

  // Initialize negotiates requested protocol version
  const initRes = await handleMcpPost(
    new Request('https://www.submitnow.dev/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-06-18' },
      }),
    })
  );
  assert.equal(initRes.status, 200);
  assert.equal(initRes.headers.get('mcp-protocol-version'), '2025-06-18');
  const initJson = (await initRes.json()) as {
    result: { protocolVersion: string; serverInfo: { name: string } };
  };
  assert.equal(initJson.result.protocolVersion, '2025-06-18');
  assert.equal(initJson.result.serverInfo.name, 'submitnow');

  // Notifications return 202 Accepted with empty body
  const notifRes = await handleMcpPost(
    new Request('https://www.submitnow.dev/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        method: 'notifications/initialized',
      }),
    })
  );
  assert.equal(notifRes.status, 202);

  // Batch JSON-RPC request returns array of responses including tool annotations
  const batchRes = await handleMcpPost(
    new Request('https://www.submitnow.dev/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify([
        { jsonrpc: '2.0', id: 'a', method: 'ping' },
        { jsonrpc: '2.0', id: 'b', method: 'tools/list' },
      ]),
    })
  );
  assert.equal(batchRes.status, 200);
  const batchJson = (await batchRes.json()) as {
    id: string;
    result: { tools?: { name: string; annotations?: { readOnlyHint: boolean } }[] };
  }[];
  assert.equal(batchJson.length, 2);
  assert.equal(batchJson[1].result.tools?.length, 7);
  assert.equal(batchJson[1].result.tools?.[0].annotations?.readOnlyHint, true);

  // Rate-limited diagnostic tool calls return HTTP 429 with matching scopes
  const seenScopes: string[] = [];
  for (const [toolName, args, expectedScope] of [
    ['indexnow_check_key', { host: 'example.com', key: 'abcdef1234567890' }, 'key_check'],
    ['seo_check_redirects', { url: 'https://example.com' }, 'redirect_check'],
    ['seo_check_robots', { target: 'https://example.com' }, 'robots_check'],
  ] as const) {
    const limitedRes = await handleMcpPost(
      new Request('https://www.submitnow.dev/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 9,
          method: 'tools/call',
          params: { name: toolName, arguments: args },
        }),
      }),
      async (scope) => {
        seenScopes.push(scope);
        return { allowed: false, retryAfterSeconds: 42 };
      }
    );
    assert.equal(limitedRes.status, 429);
    assert.equal(limitedRes.headers.get('retry-after'), '42');
    assert.equal(seenScopes[seenScopes.length - 1], expectedScope);
  }

  // Offline seo_check_robots does not consume hosted rate-limit budget
  let offlineLimitCalled = false;
  const offlineRes = await handleMcpPost(
    new Request('https://www.submitnow.dev/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 10,
        method: 'tools/call',
        params: {
          name: 'seo_check_robots',
          arguments: { robotsTxt: 'User-agent: *\nAllow: /' },
        },
      }),
    }),
    async () => {
      offlineLimitCalled = true;
      return { allowed: false, retryAfterSeconds: 60 };
    }
  );
  assert.equal(offlineRes.status, 200);
  assert.equal(offlineLimitCalled, false);

  // Invalid JSON returns 400 with JSON-RPC -32700
  const badRes = await handleMcpPost(
    new Request('https://www.submitnow.dev/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{invalid json',
    })
  );
  assert.equal(badRes.status, 400);
  const badJson = (await badRes.json()) as { error: { code: number } };
  assert.equal(badJson.error.code, -32700);
});

test('server.json and packages/mcp/package.json stay synchronized for Official MCP Registry', () => {
  const root = path.resolve(import.meta.dirname, '..');
  const serverJson = JSON.parse(
    fs.readFileSync(path.join(root, 'server.json'), 'utf8')
  ) as {
    name: string;
    description: string;
    version: string;
    packages: { registryType: string; identifier: string; version: string }[];
    remotes: { type: string; url: string }[];
  };
  const mcpPkg = JSON.parse(
    fs.readFileSync(path.join(root, 'packages/mcp/package.json'), 'utf8')
  ) as {
    name: string;
    version: string;
    mcpName: string;
  };

  const rootPkg = JSON.parse(
    fs.readFileSync(path.join(root, 'package.json'), 'utf8')
  ) as { version: string };

  assert.equal(serverJson.name, mcpPkg.mcpName);
  assert.ok(
    serverJson.description.length <= 100,
    `server.json description must be <= 100 chars (got ${serverJson.description.length})`
  );
  assert.equal(serverJson.version, mcpPkg.version);
  assert.equal(serverJson.version, SERVER_INFO.version);
  assert.equal(serverJson.version, rootPkg.version);
  assert.equal(serverJson.packages[0]?.identifier, mcpPkg.name);
  assert.equal(serverJson.packages[0]?.version, mcpPkg.version);
  assert.equal(serverJson.remotes[0]?.type, 'streamable-http');
  assert.equal(serverJson.remotes[0]?.url, 'https://www.submitnow.dev/mcp');
});
