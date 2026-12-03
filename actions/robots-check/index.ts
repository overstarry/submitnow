'use server';

import {
  evaluateAllCrawlers,
  evaluateRobotsAccess,
  parseLlmsTxt,
  parseRobotsTxt,
  type CrawlerAccessVerdict,
  type LlmsTxtSummary,
} from '@/lib/diagnostic-tools';
import { checkActionRateLimit } from '@/lib/rateLimit';
import {
  safeFetch,
  SafeFetchError,
  validatePublicHttpUrlSyntax,
} from '@/lib/safe-fetch';

export type RobotsCheckErrorCode =
  | 'rate_limited'
  | 'invalid_url'
  | 'blocked_url'
  | 'timeout'
  | 'fetch_failed';

export type RobotsCheckResult =
  | {
      success: true;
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
      success: false;
      errorCode: RobotsCheckErrorCode;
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

export async function checkRobotsAndAiCrawlers(
  formData: FormData
): Promise<RobotsCheckResult> {
  const rateLimit = await checkActionRateLimit('robots_check');
  if (!rateLimit.allowed) {
    return { success: false, errorCode: 'rate_limited' };
  }

  const parsedInput = parseTargetInput(
    String(formData.get('target') ?? ''),
    String(formData.get('testPath') ?? '')
  );
  if (!parsedInput) {
    return { success: false, errorCode: 'invalid_url' };
  }

  const { originUrl, testPath } = parsedInput;
  if (!validatePublicHttpUrlSyntax(originUrl)) {
    return { success: false, errorCode: 'blocked_url' };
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
        return { success: false, errorCode: 'blocked_url' };
      }
      if (err.code === 'timeout') {
        return { success: false, errorCode: 'timeout' };
      }
    }
    return { success: false, errorCode: 'fetch_failed' };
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
    success: true,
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
