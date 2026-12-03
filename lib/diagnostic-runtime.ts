import {
  analyzeSitemapHealth,
  evaluateAllCrawlers,
  evaluateRedirectDiagnostics,
  evaluateRobotsAccess,
  extractPageIndexingSignals,
  parseLlmsTxt,
  parseRobotsTxt,
  type CrawlerAccessVerdict,
  type LlmsTxtSummary,
  type PageIndexingSignals,
  type RedirectDiagnosticSummary,
  type SitemapHealthReport,
} from './diagnostic-tools.ts';
import {
  fetchRemoteSitemapEntries,
  type RuntimeSitemapErrorCode,
} from './indexnow-runtime.ts';
import {
  safeFetch,
  SafeFetchError,
  traceSafeFetch,
  validatePublicHttpUrlSyntax,
  type SafeFetchHop,
} from './safe-fetch.ts';
import type { SitemapEntry } from './seo-tools.ts';

/* -------------------------------------------------------------------------- */
/*  1. Sitemap Inspection Runtime                                             */
/* -------------------------------------------------------------------------- */

export type RuntimeSitemapInspectResult =
  | {
      ok: true;
      sourceUrl: string;
      fetchedSitemapsCount: number;
      childSitemapsFound: number;
      failedSitemapsCount: number;
      duplicateCount: number;
      invalidLocationsCount: number;
      truncatedBySitemapLimit: boolean;
      truncatedByUrlLimit: boolean;
      filteredOutByLastModCount: number;
      health: SitemapHealthReport;
      returnedEntriesCount: number;
      totalMatchingEntriesCount: number;
      entries: SitemapEntry[];
    }
  | {
      ok: false;
      errorCode: RuntimeSitemapErrorCode;
      status?: number;
      message: string;
    };

export async function inspectRemoteSitemap(input: {
  url: string;
  maxAgeDays?: number | null;
  maxUrls?: number;
}): Promise<RuntimeSitemapInspectResult> {
  const fetched = await fetchRemoteSitemapEntries({
    url: input.url,
    maxAgeDays: input.maxAgeDays ?? null,
  });

  if (!fetched.ok) {
    return fetched;
  }

  const health = analyzeSitemapHealth(fetched.entries, {
    duplicateCount: fetched.duplicateCount,
    invalidLocationsCount: fetched.invalidLocationsCount,
  });

  const cap =
    typeof input.maxUrls === 'number' && Number.isFinite(input.maxUrls)
      ? Math.max(0, Math.min(50_000, Math.floor(input.maxUrls)))
      : 200;

  const entries = fetched.entries.slice(0, cap);

  return {
    ok: true,
    sourceUrl: fetched.sourceUrl,
    fetchedSitemapsCount: fetched.fetchedSitemapsCount,
    childSitemapsFound: fetched.childSitemapsFound,
    failedSitemapsCount: fetched.failedSitemapsCount,
    duplicateCount: fetched.duplicateCount,
    invalidLocationsCount: fetched.invalidLocationsCount,
    truncatedBySitemapLimit: fetched.truncatedBySitemapLimit,
    truncatedByUrlLimit: fetched.truncatedByUrlLimit,
    filteredOutByLastModCount: fetched.filteredOutByLastModCount,
    health,
    returnedEntriesCount: entries.length,
    totalMatchingEntriesCount: fetched.entries.length,
    entries,
  };
}

/* -------------------------------------------------------------------------- */
/*  2. Redirect & Canonical Inspection Runtime                                */
/* -------------------------------------------------------------------------- */

export type RuntimeDiagnosticErrorCode =
  | 'invalid_url'
  | 'blocked_url'
  | 'timeout'
  | 'fetch_failed';

export type RuntimeRedirectCheckResult =
  | {
      ok: true;
      initialUrl: string;
      finalUrl: string;
      hops: SafeFetchHop[];
      redirectCount: number;
      loopDetected: boolean;
      maxRedirectsExceeded: boolean;
      finalStatus: number;
      signals: PageIndexingSignals;
      diagnostics: RedirectDiagnosticSummary;
    }
  | {
      ok: false;
      errorCode: RuntimeDiagnosticErrorCode;
      message: string;
    };

function normalizeTargetUrl(raw: string): URL | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    return /^https?:\/\//i.test(trimmed)
      ? new URL(trimmed)
      : new URL(`https://${trimmed}`);
  } catch {
    return null;
  }
}

export async function inspectRedirectAndCanonical(input: {
  url: string;
}): Promise<RuntimeRedirectCheckResult> {
  const parsedUrl = normalizeTargetUrl(input.url);
  if (!parsedUrl) {
    return {
      ok: false,
      errorCode: 'invalid_url',
      message: 'Please provide a valid public http(s) URL or domain.',
    };
  }

  if (!validatePublicHttpUrlSyntax(parsedUrl)) {
    return {
      ok: false,
      errorCode: 'blocked_url',
      message: 'Target URL is not a permitted public HTTP(S) address.',
    };
  }

  try {
    const trace = await traceSafeFetch(parsedUrl, {
      timeoutMs: 10_000,
      maxBytes: 256 * 1024,
      maxRedirects: 10,
      allowTruncate: true,
      accept:
        'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    });

    const html =
      trace.bytes.byteLength > 0
        ? new TextDecoder('utf-8', { fatal: false }).decode(trace.bytes)
        : '';

    const signals = extractPageIndexingSignals(
      html,
      {
        xRobotsTag: trace.headers.get('x-robots-tag'),
        linkHeader: trace.headers.get('link'),
        contentType: trace.headers.get('content-type'),
      },
      trace.finalUrl
    );

    const diagnostics = evaluateRedirectDiagnostics(trace, signals);

    return {
      ok: true,
      initialUrl: trace.initialUrl,
      finalUrl: trace.finalUrl,
      hops: trace.hops,
      redirectCount: trace.redirectCount,
      loopDetected: trace.loopDetected,
      maxRedirectsExceeded: trace.maxRedirectsExceeded,
      finalStatus: trace.finalStatus,
      signals,
      diagnostics,
    };
  } catch (error) {
    if (error instanceof SafeFetchError) {
      if (error.code === 'blocked_url') {
        return {
          ok: false,
          errorCode: 'blocked_url',
          message: error.message,
        };
      }
      if (error.code === 'timeout') {
        return {
          ok: false,
          errorCode: 'timeout',
          message: 'Request timed out while tracing redirects.',
        };
      }
    }
    return {
      ok: false,
      errorCode: 'fetch_failed',
      message: 'Failed to connect to the target host.',
    };
  }
}

/* -------------------------------------------------------------------------- */
/*  3. robots.txt & AI Crawler Inspection Runtime                             */
/* -------------------------------------------------------------------------- */

export type RuntimeRobotsCheckResult =
  | {
      ok: true;
      origin: string;
      robotsUrl: string;
      robotsStatus: number;
      robotsFound: boolean;
      robotsContentType: string | null;
      robotsByteLength: number;
      robotsPreview: string;
      robotsTruncated: boolean;
      testPath: string;
      sitemaps: string[];
      groupCount: number;
      verdicts: CrawlerAccessVerdict[];
      llmsTxtUrl: string;
      llmsTxt: LlmsTxtSummary;
    }
  | {
      ok: false;
      errorCode: RuntimeDiagnosticErrorCode;
      message: string;
    };

const MAX_PREVIEW_CHARS = 24_000;

function parseTargetInput(
  rawTarget: string,
  rawPath: string
): { originUrl: URL; testPath: string } | null {
  const trimmed = rawTarget.trim();
  if (!trimmed) return null;

  let parsed: URL;
  try {
    parsed = /^https?:\/\//i.test(trimmed)
      ? new URL(trimmed)
      : new URL(`https://${trimmed}`);
  } catch {
    return null;
  }

  const originUrl = new URL(parsed.origin);
  const explicitPath = rawPath.trim();
  let testPath = '/';
  if (explicitPath) {
    if (/^https?:\/\//i.test(explicitPath)) {
      try {
        const p = new URL(explicitPath);
        testPath = `${p.pathname || '/'}${p.search}`;
      } catch {
        testPath = '/';
      }
    } else {
      testPath = explicitPath.startsWith('/') ? explicitPath : `/${explicitPath}`;
    }
  } else if (parsed.pathname && parsed.pathname !== '/') {
    testPath = `${parsed.pathname}${parsed.search}`;
  }

  return { originUrl, testPath };
}

export function evaluateOfflineRobotsTxt(input: {
  robotsTxt: string;
  testPath?: string;
}): Extract<RuntimeRobotsCheckResult, { ok: true }> {
  const testPath = input.testPath?.trim()
    ? input.testPath.trim().startsWith('/')
      ? input.testPath.trim()
      : `/${input.testPath.trim()}`
    : '/';
  const parsed = parseRobotsTxt(input.robotsTxt);
  const verdicts = evaluateAllCrawlers(parsed, testPath);
  const llmsBlocked =
    !evaluateRobotsAccess(parsed, 'OAI-SearchBot', '/llms.txt').allowed ||
    !evaluateRobotsAccess(parsed, 'Bingbot', '/llms.txt').allowed;

  return {
    ok: true,
    origin: 'offline://robots.txt',
    robotsUrl: 'offline://robots.txt',
    robotsStatus: 200,
    robotsFound: true,
    robotsContentType: 'text/plain; charset=utf-8',
    robotsByteLength: new TextEncoder().encode(input.robotsTxt).byteLength,
    robotsPreview: input.robotsTxt.slice(0, MAX_PREVIEW_CHARS),
    robotsTruncated: input.robotsTxt.length > MAX_PREVIEW_CHARS,
    testPath,
    sitemaps: parsed.sitemaps,
    groupCount: parsed.groups.length,
    verdicts,
    llmsTxtUrl: 'offline://llms.txt',
    llmsTxt: parseLlmsTxt('', {
      status: null,
      found: false,
      blockedByRobots: llmsBlocked,
    }),
  };
}

export async function inspectRobotsAndAiCrawlers(input: {
  target?: string;
  testPath?: string;
  robotsTxt?: string;
}): Promise<RuntimeRobotsCheckResult> {
  if (typeof input.robotsTxt === 'string' && input.robotsTxt.trim().length > 0) {
    return evaluateOfflineRobotsTxt({
      robotsTxt: input.robotsTxt,
      testPath: input.testPath,
    });
  }

  const parsedInput = parseTargetInput(input.target ?? '', input.testPath ?? '');
  if (!parsedInput) {
    return {
      ok: false,
      errorCode: 'invalid_url',
      message: 'Please provide a valid public domain/URL or inline robotsTxt content.',
    };
  }

  const { originUrl, testPath } = parsedInput;
  if (!validatePublicHttpUrlSyntax(originUrl)) {
    return {
      ok: false,
      errorCode: 'blocked_url',
      message: 'Target host is not a permitted public HTTP(S) address.',
    };
  }

  const robotsUrl = new URL('/robots.txt', originUrl);
  const llmsTxtUrl = new URL('/llms.txt', originUrl);

  const [robotsOutcome, llmsOutcome] = await Promise.allSettled([
    safeFetch(robotsUrl, {
      timeoutMs: 8_000,
      maxBytes: 512 * 1024,
      maxRedirects: 5,
      allowTruncate: true,
      accept: 'text/plain,*/*;q=0.8',
    }),
    safeFetch(llmsTxtUrl, {
      timeoutMs: 6_000,
      maxBytes: 256 * 1024,
      maxRedirects: 5,
      allowTruncate: true,
      accept: 'text/plain,text/markdown,*/*;q=0.8',
    }),
  ]);

  if (robotsOutcome.status === 'rejected') {
    const err = robotsOutcome.reason;
    if (err instanceof SafeFetchError) {
      if (err.code === 'blocked_url') {
        return { ok: false, errorCode: 'blocked_url', message: err.message };
      }
      if (err.code === 'timeout') {
        return {
          ok: false,
          errorCode: 'timeout',
          message: 'Fetching /robots.txt timed out.',
        };
      }
    }
    return {
      ok: false,
      errorCode: 'fetch_failed',
      message: 'Failed to reach /robots.txt on target host.',
    };
  }

  const robotsRes = robotsOutcome.value;
  const robotsContentType = robotsRes.headers.get('content-type');
  const robotsText =
    robotsRes.bytes.byteLength > 0
      ? new TextDecoder('utf-8', { fatal: false }).decode(robotsRes.bytes)
      : '';
  const looksHtml =
    (robotsContentType ?? '').toLowerCase().includes('text/html') ||
    /^\s*<!doctype html|^\s*<html\b/i.test(robotsText);
  const robotsFound = robotsRes.ok && !looksHtml;

  const parsedRobots = parseRobotsTxt(robotsFound ? robotsText : '');
  const verdicts = evaluateAllCrawlers(parsedRobots, testPath);

  const llmsBlocked =
    !evaluateRobotsAccess(parsedRobots, 'OAI-SearchBot', '/llms.txt').allowed ||
    !evaluateRobotsAccess(parsedRobots, 'Bingbot', '/llms.txt').allowed;

  let llmsTxt: LlmsTxtSummary;
  if (llmsOutcome.status === 'fulfilled') {
    const llmsRes = llmsOutcome.value;
    const llmsText =
      llmsRes.bytes.byteLength > 0
        ? new TextDecoder('utf-8', { fatal: false }).decode(llmsRes.bytes)
        : '';
    const llmsLooksHtml =
      (llmsRes.headers.get('content-type') ?? '')
        .toLowerCase()
        .includes('text/html') || /^\s*<!doctype html|^\s*<html\b/i.test(llmsText);
    llmsTxt = parseLlmsTxt(llmsText, {
      status: llmsRes.status,
      found: llmsRes.ok && !llmsLooksHtml && llmsText.trim().length > 0,
      blockedByRobots: llmsBlocked,
    });
  } else {
    llmsTxt = parseLlmsTxt('', {
      status: null,
      found: false,
      blockedByRobots: llmsBlocked,
    });
  }

  return {
    ok: true,
    origin: originUrl.origin,
    robotsUrl: robotsRes.finalUrl,
    robotsStatus: robotsRes.status,
    robotsFound,
    robotsContentType,
    robotsByteLength: robotsRes.bytes.byteLength,
    robotsPreview: robotsFound ? robotsText.slice(0, MAX_PREVIEW_CHARS) : '',
    robotsTruncated:
      robotsRes.truncated || (robotsFound && robotsText.length > MAX_PREVIEW_CHARS),
    testPath,
    sitemaps: parsedRobots.sitemaps,
    groupCount: parsedRobots.groups.length,
    verdicts,
    llmsTxtUrl: llmsTxtUrl.toString(),
    llmsTxt,
  };
}
