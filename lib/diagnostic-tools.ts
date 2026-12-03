import { MAX_INDEXNOW_BATCH_SIZE, type SitemapEntry } from './seo-tools.ts';

/* -------------------------------------------------------------------------- */
/*  1. Sitemap Viewer & Health Analysis                                       */
/* -------------------------------------------------------------------------- */

export type SitemapHealthIssue =
  | 'mixed_hosts'
  | 'non_https_urls'
  | 'missing_lastmod'
  | 'invalid_lastmod'
  | 'future_lastmod'
  | 'duplicate_urls'
  | 'invalid_locations'
  | 'exceeds_10k_batch';

export type CountBucket = {
  key: string;
  count: number;
};

export type SitemapHealthReport = {
  totalUrls: number;
  uniqueHosts: CountBucket[];
  httpsCount: number;
  httpCount: number;
  withLastModCount: number;
  withoutLastModCount: number;
  invalidLastModCount: number;
  futureLastModCount: number;
  pathBuckets: CountBucket[];
  issues: SitemapHealthIssue[];
};

export function extractPathBucket(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const segments = parsed.pathname.split('/').filter(Boolean);
    if (segments.length === 0) return '/';
    return `/${segments[0]}`;
  } catch {
    return '/';
  }
}

export function analyzeSitemapHealth(
  entries: SitemapEntry[],
  meta: {
    duplicateCount?: number;
    invalidLocationsCount?: number;
    now?: Date;
  } = {}
): SitemapHealthReport {
  const nowMs = (meta.now ?? new Date()).getTime();
  // Allow up to 24h clock skew for date-only ISO strings (e.g. 2026-12-03)
  const futureThresholdMs = nowMs + 24 * 60 * 60 * 1000;

  const hostCounts = new Map<string, number>();
  const pathCounts = new Map<string, number>();

  let httpsCount = 0;
  let httpCount = 0;
  let withLastModCount = 0;
  let withoutLastModCount = 0;
  let invalidLastModCount = 0;
  let futureLastModCount = 0;

  for (const entry of entries) {
    try {
      const parsed = new URL(entry.url);
      if (parsed.protocol === 'https:') {
        httpsCount += 1;
      } else if (parsed.protocol === 'http:') {
        httpCount += 1;
      }
      hostCounts.set(parsed.hostname, (hostCounts.get(parsed.hostname) ?? 0) + 1);
      const bucket = extractPathBucket(entry.url);
      pathCounts.set(bucket, (pathCounts.get(bucket) ?? 0) + 1);
    } catch {
      // Ignore malformed entries already accounted for by parser
    }

    if (!entry.lastModified) {
      withoutLastModCount += 1;
    } else {
      const parsedMs = Date.parse(entry.lastModified);
      if (Number.isNaN(parsedMs)) {
        invalidLastModCount += 1;
      } else {
        withLastModCount += 1;
        if (parsedMs > futureThresholdMs) {
          futureLastModCount += 1;
        }
      }
    }
  }

  const uniqueHosts = Array.from(hostCounts, ([key, count]) => ({ key, count })).sort(
    (a, b) => b.count - a.count || a.key.localeCompare(b.key)
  );
  const pathBuckets = Array.from(pathCounts, ([key, count]) => ({ key, count }))
    .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key))
    .slice(0, 20);

  const issues: SitemapHealthIssue[] = [];
  if (uniqueHosts.length > 1) issues.push('mixed_hosts');
  if (httpCount > 0) issues.push('non_https_urls');
  if (entries.length > 0 && withoutLastModCount > 0) issues.push('missing_lastmod');
  if (invalidLastModCount > 0) issues.push('invalid_lastmod');
  if (futureLastModCount > 0) issues.push('future_lastmod');
  if ((meta.duplicateCount ?? 0) > 0) issues.push('duplicate_urls');
  if ((meta.invalidLocationsCount ?? 0) > 0) issues.push('invalid_locations');
  if (entries.length > MAX_INDEXNOW_BATCH_SIZE) issues.push('exceeds_10k_batch');

  return {
    totalUrls: entries.length,
    uniqueHosts,
    httpsCount,
    httpCount,
    withLastModCount,
    withoutLastModCount,
    invalidLastModCount,
    futureLastModCount,
    pathBuckets,
    issues,
  };
}

function escapeCsvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function serializeSitemapCsv(entries: SitemapEntry[]): string {
  const lines = ['url,lastmod,host,section'];
  for (const entry of entries) {
    let host = '';
    try {
      host = new URL(entry.url).hostname;
    } catch {
      host = '';
    }
    const section = extractPathBucket(entry.url);
    lines.push(
      [
        escapeCsvCell(entry.url),
        escapeCsvCell(entry.lastModified ?? ''),
        escapeCsvCell(host),
        escapeCsvCell(section),
      ].join(',')
    );
  }
  return lines.join('\n');
}

/* -------------------------------------------------------------------------- */
/*  2. Redirect Chain & Canonical Indexing Signals                            */
/* -------------------------------------------------------------------------- */

export type PageIndexingSignals = {
  title: string | null;
  htmlCanonicals: string[];
  httpCanonical: string | null;
  effectiveCanonical: string | null;
  canonicalMatchesFinal: boolean;
  canonicalHostMatchesFinal: boolean;
  multipleCanonicals: boolean;
  metaRobots: string[];
  metaBingbot: string[];
  xRobotsTag: string | null;
  hasNoindex: boolean;
  hasNofollow: boolean;
};

export type RedirectDiagnosticIssue =
  | 'redirect_loop'
  | 'too_many_redirects'
  | 'long_redirect_chain'
  | 'temporary_redirect'
  | 'http_downgrade'
  | 'cross_host_redirect'
  | 'non_200_final'
  | 'missing_canonical'
  | 'multiple_canonicals'
  | 'canonical_mismatch'
  | 'canonical_off_host'
  | 'noindex_detected';

export type RedirectDiagnosticSummary = {
  issues: RedirectDiagnosticIssue[];
  readyForIndexNow: boolean;
  recommendedSubmitUrl: string | null;
};

function decodeBasicHtmlEntities(raw: string): string {
  return raw
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function parseTagAttributes(tagSource: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRegex =
    /([a-zA-Z_:][\w:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let match: RegExpExecArray | null;
  while ((match = attrRegex.exec(tagSource)) !== null) {
    const name = match[1].toLowerCase();
    const value = match[2] ?? match[3] ?? match[4] ?? '';
    attrs[name] = decodeBasicHtmlEntities(value);
  }
  return attrs;
}

function resolveHttpUrl(rawHref: string, baseUrl: string): string | null {
  const trimmed = rawHref.trim();
  if (!trimmed) return null;
  try {
    const resolved = new URL(trimmed, baseUrl);
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
      return null;
    }
    return resolved.toString();
  } catch {
    return null;
  }
}

export function parseHttpCanonicalLink(
  linkHeader: string | null | undefined,
  baseUrl: string
): string | null {
  if (!linkHeader) return null;
  const linkRegex = /<([^>]+)>([^,]*)/g;
  let match: RegExpExecArray | null;
  while ((match = linkRegex.exec(linkHeader)) !== null) {
    const target = match[1];
    const params = match[2];
    const relMatch = /;\s*rel\s*=\s*(?:"([^"]+)"|'([^']+)'|([^;\s,]+))/i.exec(
      params
    );
    const relValue = (relMatch?.[1] ?? relMatch?.[2] ?? relMatch?.[3] ?? '')
      .toLowerCase()
      .split(/\s+/);
    if (relValue.includes('canonical')) {
      const resolved = resolveHttpUrl(target, baseUrl);
      if (resolved) return resolved;
    }
  }
  return null;
}

function containsDirective(values: (string | null | undefined)[], token: string): boolean {
  const regex = new RegExp(`\\b${token}\\b`, 'i');
  return values.some((val) => Boolean(val && regex.test(val)));
}

export function extractPageIndexingSignals(
  html: string,
  headers: {
    xRobotsTag?: string | null;
    linkHeader?: string | null;
    contentType?: string | null;
  },
  finalUrl: string
): PageIndexingSignals {
  const httpCanonical = parseHttpCanonicalLink(headers.linkHeader, finalUrl);
  const xRobotsTag = headers.xRobotsTag?.trim() || null;

  const contentType = (headers.contentType ?? '').toLowerCase();
  const looksHtml =
    !contentType ||
    contentType.includes('text/html') ||
    contentType.includes('application/xhtml+xml');

  const htmlCanonicals: string[] = [];
  const metaRobots: string[] = [];
  const metaBingbot: string[] = [];
  let title: string | null = null;

  if (looksHtml && html) {
    const stripped = html
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');

    const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(stripped);
    if (titleMatch) {
      const decoded = decodeBasicHtmlEntities(titleMatch[1]);
      if (decoded) title = decoded;
    }

    const linkTagRegex = /<link\b([^>]*)>/gi;
    let linkMatch: RegExpExecArray | null;
    while ((linkMatch = linkTagRegex.exec(stripped)) !== null) {
      const attrs = parseTagAttributes(linkMatch[1]);
      const relTokens = (attrs.rel ?? '').toLowerCase().split(/\s+/).filter(Boolean);
      if (relTokens.includes('canonical') && attrs.href) {
        const resolved = resolveHttpUrl(attrs.href, finalUrl);
        if (resolved && !htmlCanonicals.includes(resolved)) {
          htmlCanonicals.push(resolved);
        }
      }
    }

    const metaTagRegex = /<meta\b([^>]*)>/gi;
    let metaMatch: RegExpExecArray | null;
    while ((metaMatch = metaTagRegex.exec(stripped)) !== null) {
      const attrs = parseTagAttributes(metaMatch[1]);
      const name = (attrs.name ?? '').toLowerCase();
      const content = attrs.content?.trim();
      if (!content) continue;
      if (name === 'robots') {
        metaRobots.push(content);
      } else if (name === 'bingbot') {
        metaBingbot.push(content);
      }
    }
  }

  const allCanonicals = new Set<string>(htmlCanonicals);
  if (httpCanonical) allCanonicals.add(httpCanonical);
  const multipleCanonicals = allCanonicals.size > 1 || htmlCanonicals.length > 1;
  const effectiveCanonical = httpCanonical ?? htmlCanonicals[0] ?? null;

  let canonicalMatchesFinal = false;
  let canonicalHostMatchesFinal = true;
  if (effectiveCanonical) {
    try {
      const canonicalUrl = new URL(effectiveCanonical);
      const finalParsed = new URL(finalUrl);
      canonicalMatchesFinal = canonicalUrl.toString() === finalParsed.toString();
      canonicalHostMatchesFinal =
        canonicalUrl.hostname.toLowerCase() === finalParsed.hostname.toLowerCase();
    } catch {
      canonicalMatchesFinal = false;
      canonicalHostMatchesFinal = false;
    }
  }

  const directiveSources = [xRobotsTag, ...metaRobots, ...metaBingbot];
  const hasNoindex =
    containsDirective(directiveSources, 'noindex') ||
    containsDirective(directiveSources, 'none');
  const hasNofollow =
    containsDirective(directiveSources, 'nofollow') ||
    containsDirective(directiveSources, 'none');

  return {
    title,
    htmlCanonicals,
    httpCanonical,
    effectiveCanonical,
    canonicalMatchesFinal,
    canonicalHostMatchesFinal,
    multipleCanonicals,
    metaRobots,
    metaBingbot,
    xRobotsTag,
    hasNoindex,
    hasNofollow,
  };
}

export function evaluateRedirectDiagnostics(
  trace: {
    initialUrl: string;
    finalUrl: string;
    hops: { url: string; status: number; resolvedNextUrl: string | null }[];
    redirectCount: number;
    loopDetected: boolean;
    maxRedirectsExceeded: boolean;
    finalStatus: number;
  },
  signals: PageIndexingSignals
): RedirectDiagnosticSummary {
  const issues: RedirectDiagnosticIssue[] = [];

  if (trace.loopDetected) issues.push('redirect_loop');
  if (trace.maxRedirectsExceeded) issues.push('too_many_redirects');
  if (trace.redirectCount > 2) issues.push('long_redirect_chain');

  const hasTempRedirect = trace.hops.some(
    (hop) => hop.status === 302 || hop.status === 303 || hop.status === 307
  );
  if (hasTempRedirect) issues.push('temporary_redirect');

  const hasHttpDowngrade = trace.hops.some(
    (hop) =>
      hop.url.startsWith('https://') &&
      Boolean(hop.resolvedNextUrl?.startsWith('http://'))
  );
  if (hasHttpDowngrade) issues.push('http_downgrade');

  try {
    const initialHost = new URL(trace.initialUrl).hostname.toLowerCase();
    const finalHost = new URL(trace.finalUrl).hostname.toLowerCase();
    if (initialHost !== finalHost) {
      issues.push('cross_host_redirect');
    }
  } catch {
    // Ignore parse error
  }

  const is200 =
    !trace.loopDetected && !trace.maxRedirectsExceeded && trace.finalStatus === 200;
  if (!is200) {
    issues.push('non_200_final');
  }

  if (is200) {
    if (!signals.effectiveCanonical) {
      issues.push('missing_canonical');
    } else {
      if (signals.multipleCanonicals) issues.push('multiple_canonicals');
      if (!signals.canonicalHostMatchesFinal) {
        issues.push('canonical_off_host');
      } else if (!signals.canonicalMatchesFinal) {
        issues.push('canonical_mismatch');
      }
    }

    if (signals.hasNoindex) {
      issues.push('noindex_detected');
    }
  }

  const readyForIndexNow = is200 && !signals.hasNoindex;
  const recommendedSubmitUrl = readyForIndexNow
    ? signals.effectiveCanonical ?? trace.finalUrl
    : null;

  return {
    issues,
    readyForIndexNow,
    recommendedSubmitUrl,
  };
}

/* -------------------------------------------------------------------------- */
/*  3. robots.txt & AI Crawler Readiness (RFC 9309 + llms.txt)                */
/* -------------------------------------------------------------------------- */

export type RobotsRule = {
  type: 'allow' | 'disallow';
  pattern: string;
};

export type RobotsGroup = {
  userAgents: string[];
  rules: RobotsRule[];
  crawlDelay: number | null;
};

export type ParsedRobotsTxt = {
  groups: RobotsGroup[];
  sitemaps: string[];
  lineCount: number;
};

export type CrawlerCategory = 'search' | 'ai_search' | 'ai_training';

export type TargetCrawler = {
  id: string;
  userAgent: string;
  operator: string;
  category: CrawlerCategory;
};

export const TARGET_CRAWLERS: TargetCrawler[] = [
  { id: 'bingbot', userAgent: 'Bingbot', operator: 'Microsoft Bing / Copilot', category: 'search' },
  { id: 'oaiSearchBot', userAgent: 'OAI-SearchBot', operator: 'OpenAI ChatGPT Search', category: 'ai_search' },
  { id: 'googlebot', userAgent: 'Googlebot', operator: 'Google Search', category: 'search' },
  { id: 'perplexityBot', userAgent: 'PerplexityBot', operator: 'Perplexity Search', category: 'ai_search' },
  { id: 'yandexBot', userAgent: 'YandexBot', operator: 'Yandex (IndexNow)', category: 'search' },
  { id: 'gptBot', userAgent: 'GPTBot', operator: 'OpenAI Training', category: 'ai_training' },
  { id: 'claudeBot', userAgent: 'ClaudeBot', operator: 'Anthropic', category: 'ai_training' },
  { id: 'applebotExtended', userAgent: 'Applebot-Extended', operator: 'Apple AI', category: 'ai_training' },
  { id: 'ccBot', userAgent: 'CCBot', operator: 'Common Crawl', category: 'ai_training' },
];

export type CrawlerAccessVerdict = {
  crawler: TargetCrawler;
  allowed: boolean;
  matchedUserAgent: string | null;
  matchedRule: RobotsRule | null;
  crawlDelay: number | null;
};

export type LlmsTxtSummary = {
  found: boolean;
  status: number | null;
  title: string | null;
  description: string | null;
  sectionCount: number;
  linkCount: number;
  byteLength: number;
  blockedByRobots: boolean;
};

export function parseRobotsTxt(content: string): ParsedRobotsTxt {
  const cleaned = content.replace(/^\uFEFF/, '');
  const lines = cleaned.split(/\r?\n/);

  const groups: RobotsGroup[] = [];
  const sitemaps: string[] = [];
  const seenSitemaps = new Set<string>();

  let currentGroup: RobotsGroup | null = null;
  let seenRuleInCurrentGroup = false;

  for (const rawLine of lines) {
    const withoutComment = rawLine.replace(/#.*$/, '').trim();
    if (!withoutComment) continue;

    const colonIndex = withoutComment.indexOf(':');
    if (colonIndex === -1) continue;

    const field = withoutComment.slice(0, colonIndex).trim().toLowerCase();
    const value = withoutComment.slice(colonIndex + 1).trim();

    if (field === 'sitemap') {
      try {
        const parsed = new URL(value);
        if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
          const normalized = parsed.toString();
          if (!seenSitemaps.has(normalized)) {
            seenSitemaps.add(normalized);
            sitemaps.push(normalized);
          }
        }
      } catch {
        // Skip invalid sitemap directive
      }
      continue;
    }

    if (field === 'user-agent') {
      if (!value) continue;
      if (!currentGroup || seenRuleInCurrentGroup) {
        currentGroup = { userAgents: [value], rules: [], crawlDelay: null };
        groups.push(currentGroup);
        seenRuleInCurrentGroup = false;
      } else {
        currentGroup.userAgents.push(value);
      }
      continue;
    }

    if (!currentGroup) continue;

    if (field === 'allow') {
      seenRuleInCurrentGroup = true;
      if (value) {
        currentGroup.rules.push({ type: 'allow', pattern: value });
      }
    } else if (field === 'disallow') {
      seenRuleInCurrentGroup = true;
      // Per RFC 9309, an empty Disallow value allows all paths and adds no blocking rule.
      if (value) {
        currentGroup.rules.push({ type: 'disallow', pattern: value });
      }
    } else if (field === 'crawl-delay') {
      seenRuleInCurrentGroup = true;
      const delay = Number(value);
      if (Number.isFinite(delay) && delay >= 0) {
        currentGroup.crawlDelay = delay;
      }
    }
  }

  return {
    groups,
    sitemaps,
    lineCount: lines.length,
  };
}

function normalizeTestPath(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (!trimmed) return '/';
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    try {
      const parsed = new URL(trimmed);
      return `${parsed.pathname || '/'}${parsed.search}`;
    } catch {
      return '/';
    }
  }
  return trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
}

function robotsPatternMatches(pattern: string, targetPath: string): boolean {
  const endsWithAnchor = pattern.endsWith('$');
  const body = endsWithAnchor ? pattern.slice(0, -1) : pattern;
  const escaped = body
    .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*');
  const regex = new RegExp(`^${escaped}${endsWithAnchor ? '$' : ''}`);
  return regex.test(targetPath);
}

/**
 * Evaluates whether a given crawler user-agent is allowed to fetch `rawPath`
 * according to RFC 9309 group selection and longest-match precedence.
 */
export function evaluateRobotsAccess(
  parsed: ParsedRobotsTxt,
  userAgent: string,
  rawPath: string
): {
  allowed: boolean;
  matchedUserAgent: string | null;
  matchedRule: RobotsRule | null;
  crawlDelay: number | null;
} {
  const targetPath = normalizeTestPath(rawPath);
  const uaLower = userAgent.trim().toLowerCase();

  // Select the longest matching non-wildcard User-agent token across all groups.
  let bestSpecificLength = 0;
  let matchedSpecificGroups: { token: string; group: RobotsGroup }[] = [];

  for (const group of parsed.groups) {
    for (const token of group.userAgents) {
      const tokenLower = token.trim().toLowerCase();
      if (!tokenLower || tokenLower === '*') continue;
      if (uaLower === tokenLower || uaLower.startsWith(tokenLower)) {
        if (tokenLower.length > bestSpecificLength) {
          bestSpecificLength = tokenLower.length;
          matchedSpecificGroups = [{ token, group }];
        } else if (tokenLower.length === bestSpecificLength) {
          matchedSpecificGroups.push({ token, group });
        }
      }
    }
  }

  let activeGroups: RobotsGroup[];
  let matchedUserAgent: string | null = null;

  if (matchedSpecificGroups.length > 0) {
    activeGroups = matchedSpecificGroups.map((entry) => entry.group);
    matchedUserAgent = matchedSpecificGroups[0].token;
  } else {
    activeGroups = parsed.groups.filter((group) =>
      group.userAgents.some((token) => token.trim() === '*')
    );
    if (activeGroups.length > 0) {
      matchedUserAgent = '*';
    }
  }

  if (activeGroups.length === 0) {
    return {
      allowed: true,
      matchedUserAgent: null,
      matchedRule: null,
      crawlDelay: null,
    };
  }

  let bestRule: RobotsRule | null = null;
  let bestLength = -1;
  let crawlDelay: number | null = null;

  for (const group of activeGroups) {
    if (group.crawlDelay !== null && crawlDelay === null) {
      crawlDelay = group.crawlDelay;
    }
    for (const rule of group.rules) {
      if (!robotsPatternMatches(rule.pattern, targetPath)) continue;
      const specificity = rule.pattern.length;
      if (
        specificity > bestLength ||
        (specificity === bestLength && rule.type === 'allow' && bestRule?.type === 'disallow')
      ) {
        bestLength = specificity;
        bestRule = rule;
      }
    }
  }

  return {
    allowed: bestRule ? bestRule.type === 'allow' : true,
    matchedUserAgent,
    matchedRule: bestRule,
    crawlDelay,
  };
}

export function evaluateAllCrawlers(
  parsed: ParsedRobotsTxt,
  rawPath: string
): CrawlerAccessVerdict[] {
  return TARGET_CRAWLERS.map((crawler) => {
    const verdict = evaluateRobotsAccess(parsed, crawler.userAgent, rawPath);
    return {
      crawler,
      ...verdict,
    };
  });
}

export function parseLlmsTxt(
  content: string,
  meta: { status: number | null; found: boolean; blockedByRobots: boolean }
): LlmsTxtSummary {
  if (!meta.found) {
    return {
      found: false,
      status: meta.status,
      title: null,
      description: null,
      sectionCount: 0,
      linkCount: 0,
      byteLength: 0,
      blockedByRobots: meta.blockedByRobots,
    };
  }

  const cleaned = content.replace(/^\uFEFF/, '');
  const titleMatch = /^#\s+(.+)$/m.exec(cleaned);
  const descMatch = /^>\s+(.+)$/m.exec(cleaned);
  const sectionMatches = cleaned.match(/^##\s+.+$/gm) ?? [];
  const linkMatches = cleaned.match(/\[[^\]]+\]\(https?:\/\/[^)]+\)/g) ?? [];

  return {
    found: true,
    status: meta.status,
    title: titleMatch?.[1]?.trim() || null,
    description: descMatch?.[1]?.trim() || null,
    sectionCount: sectionMatches.length,
    linkCount: linkMatches.length,
    byteLength: new TextEncoder().encode(cleaned).byteLength,
    blockedByRobots: meta.blockedByRobots,
  };
}
