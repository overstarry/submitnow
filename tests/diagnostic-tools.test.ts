import assert from 'node:assert/strict';
import test from 'node:test';
import {
  analyzeSitemapHealth,
  evaluateAllCrawlers,
  evaluateRedirectDiagnostics,
  evaluateRobotsAccess,
  extractPageIndexingSignals,
  parseHttpCanonicalLink,
  parseLlmsTxt,
  parseRobotsTxt,
  serializeSitemapCsv,
} from '../lib/diagnostic-tools.ts';
import { SafeFetchError, traceSafeFetch } from '../lib/safe-fetch.ts';

test('analyzeSitemapHealth flags mixed hosts, non-HTTPS, lastmod issues, and path buckets', () => {
  const now = new Date('2026-12-03T12:00:00Z');
  const report = analyzeSitemapHealth(
    [
      { url: 'https://www.example.com/blog/post-1', lastModified: '2026-12-01' },
      { url: 'https://www.example.com/blog/post-2', lastModified: 'not-a-date' },
      { url: 'http://example.com/docs/intro', lastModified: '2027-01-10' },
      { url: 'https://www.example.com/' },
    ],
    { duplicateCount: 2, invalidLocationsCount: 1, now }
  );

  assert.equal(report.totalUrls, 4);
  assert.equal(report.uniqueHosts.length, 2);
  assert.equal(report.uniqueHosts[0].key, 'www.example.com');
  assert.equal(report.uniqueHosts[0].count, 3);
  assert.equal(report.httpsCount, 3);
  assert.equal(report.httpCount, 1);
  assert.equal(report.withLastModCount, 2);
  assert.equal(report.withoutLastModCount, 1);
  assert.equal(report.invalidLastModCount, 1);
  assert.equal(report.futureLastModCount, 1);
  assert.equal(report.pathBuckets[0].key, '/blog');
  assert.equal(report.pathBuckets[0].count, 2);

  for (const expected of [
    'mixed_hosts',
    'non_https_urls',
    'missing_lastmod',
    'invalid_lastmod',
    'future_lastmod',
    'duplicate_urls',
    'invalid_locations',
  ] as const) {
    assert.ok(report.issues.includes(expected), `expected issue ${expected}`);
  }
});

test('serializeSitemapCsv neutralizes spreadsheet formula prefixes and quotes cells', () => {
  const csv = serializeSitemapCsv([
    { url: 'https://www.example.com/blog/a', lastModified: '=CMD()' },
  ]);
  const lines = csv.split('\n');
  assert.equal(lines[0], 'url,lastmod,host,section');
  assert.equal(
    lines[1],
    '"https://www.example.com/blog/a","\'=CMD()","www.example.com","/blog"'
  );
});

test('extractPageIndexingSignals parses HTML/HTTP canonicals and ignores commented tags', () => {
  const html = `<!doctype html>
  <html>
    <head>
      <title>Demo &amp; Guide</title>
      <!-- <link rel="canonical" href="https://evil.example.com/ignored" /> -->
      <script>const s = '<meta name="robots" content="noindex">';</script>
      <link href="/blog/post" rel="canonical" />
      <meta name="robots" content="index, follow" />
    </head>
    <body>Hello</body>
  </html>`;

  const signals = extractPageIndexingSignals(
    html,
    {
      contentType: 'text/html; charset=utf-8',
      linkHeader: '<https://www.example.com/blog/post>; rel="canonical"',
      xRobotsTag: null,
    },
    'https://www.example.com/blog/post'
  );

  assert.equal(signals.title, 'Demo & Guide');
  assert.equal(signals.effectiveCanonical, 'https://www.example.com/blog/post');
  assert.equal(signals.canonicalMatchesFinal, true);
  assert.equal(signals.multipleCanonicals, false);
  assert.equal(signals.hasNoindex, false);
});

test('parseHttpCanonicalLink handles multiple links and unquoted rel=canonical', () => {
  const link =
    '<https://www.example.com/feed>; rel=alternate, </docs/guide>; rel=canonical';
  assert.equal(
    parseHttpCanonicalLink(link, 'https://www.example.com/docs/old'),
    'https://www.example.com/docs/guide'
  );
});

test('evaluateRedirectDiagnostics detects loops, 302s, downgrades, cross-host hops, and noindex', () => {
  const signals = extractPageIndexingSignals(
    '<html><head><link rel="canonical" href="https://other.example.org/p" /></head></html>',
    { contentType: 'text/html', xRobotsTag: 'noindex, nofollow' },
    'https://www.example.com/p'
  );

  const diag = evaluateRedirectDiagnostics(
    {
      initialUrl: 'https://example.com/p',
      finalUrl: 'https://www.example.com/p',
      hops: [
        {
          url: 'https://example.com/p',
          status: 302,
          resolvedNextUrl: 'http://example.com/p2',
        },
        {
          url: 'http://example.com/p2',
          status: 301,
          resolvedNextUrl: 'https://www.example.com/p3',
        },
        {
          url: 'https://www.example.com/p3',
          status: 301,
          resolvedNextUrl: 'https://www.example.com/p',
        },
        {
          url: 'https://www.example.com/p',
          status: 200,
          resolvedNextUrl: null,
        },
      ],
      redirectCount: 3,
      loopDetected: false,
      maxRedirectsExceeded: false,
      finalStatus: 200,
    },
    signals
  );

  assert.equal(diag.readyForIndexNow, false);
  assert.equal(diag.recommendedSubmitUrl, null);
  for (const issue of [
    'long_redirect_chain',
    'temporary_redirect',
    'http_downgrade',
    'cross_host_redirect',
    'canonical_off_host',
    'noindex_detected',
  ] as const) {
    assert.ok(diag.issues.includes(issue), `expected issue ${issue}`);
  }
});

test('parseRobotsTxt and evaluateRobotsAccess implement RFC 9309 grouping and longest-match precedence', () => {
  const raw = `
# Global rules
User-agent: *
Disallow: /private/
Allow: /private/public-page
Disallow: /tmp/*.json$
Crawl-delay: 2

User-agent: OAI-SearchBot
Allow: /

User-agent: GPTBot
User-agent: ClaudeBot
Disallow: /

Sitemap: https://www.example.com/sitemap.xml
Sitemap: https://www.example.com/sitemap.xml
`;

  const parsed = parseRobotsTxt(raw);
  assert.deepEqual(parsed.sitemaps, ['https://www.example.com/sitemap.xml']);
  assert.equal(parsed.groups.length, 3);

  // Wildcard group with longest-match Allow overriding shorter Disallow
  const bingPrivate = evaluateRobotsAccess(parsed, 'Bingbot', '/private/secret');
  assert.equal(bingPrivate.allowed, false);
  assert.equal(bingPrivate.matchedUserAgent, '*');
  assert.equal(bingPrivate.crawlDelay, 2);

  const bingAllowOverride = evaluateRobotsAccess(
    parsed,
    'Bingbot',
    '/private/public-page'
  );
  assert.equal(bingAllowOverride.allowed, true);
  assert.equal(bingAllowOverride.matchedRule?.type, 'allow');

  // Wildcard * and end-anchor $
  assert.equal(
    evaluateRobotsAccess(parsed, 'Bingbot', '/tmp/data.json').allowed,
    false
  );
  assert.equal(
    evaluateRobotsAccess(parsed, 'Bingbot', '/tmp/data.json.bak').allowed,
    true
  );

  // Specific User-agent overrides * (OAI-SearchBot allowed even on /private/)
  const oai = evaluateRobotsAccess(parsed, 'OAI-SearchBot', '/private/secret');
  assert.equal(oai.allowed, true);
  assert.equal(oai.matchedUserAgent, 'OAI-SearchBot');

  // Grouped User-agent blocks both GPTBot and ClaudeBot
  const all = evaluateAllCrawlers(parsed, '/blog/post');
  const byId = new Map(all.map((v) => [v.crawler.id, v]));
  assert.equal(byId.get('bingbot')?.allowed, true);
  assert.equal(byId.get('oaiSearchBot')?.allowed, true);
  assert.equal(byId.get('gptBot')?.allowed, false);
  assert.equal(byId.get('claudeBot')?.allowed, false);
});

test('parseLlmsTxt extracts heading, summary, sections, and link count', () => {
  const sample = `# submitnow\n\n> Free IndexNow workbench\n\n## Tools\n- [Viewer](https://www.submitnow.dev/tools/sitemap-viewer)\n- [Redirects](https://www.submitnow.dev/tools/redirect-checker)\n\n## Docs\n- [Guide](https://www.submitnow.dev/docs)\n`;
  const summary = parseLlmsTxt(sample, {
    status: 200,
    found: true,
    blockedByRobots: false,
  });

  assert.equal(summary.found, true);
  assert.equal(summary.title, 'submitnow');
  assert.equal(summary.description, 'Free IndexNow workbench');
  assert.equal(summary.sectionCount, 2);
  assert.equal(summary.linkCount, 3);
  assert.equal(summary.blockedByRobots, false);
});

test('traceSafeFetch blocks private, loopback, and metadata URLs before network I/O', async () => {
  for (const blocked of [
    'http://127.0.0.1/admin',
    'http://169.254.169.254/latest/meta-data/',
    'http://localhost:3000/',
  ]) {
    await assert.rejects(
      () =>
        traceSafeFetch(new URL(blocked), {
          timeoutMs: 2000,
          maxBytes: 4096,
        }),
      (err: unknown) =>
        err instanceof SafeFetchError && err.code === 'blocked_url'
    );
  }
});
