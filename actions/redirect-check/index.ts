'use server';

import {
  evaluateRedirectDiagnostics,
  extractPageIndexingSignals,
  type PageIndexingSignals,
  type RedirectDiagnosticSummary,
} from '@/lib/diagnostic-tools';
import { checkActionRateLimit } from '@/lib/rateLimit';
import {
  SafeFetchError,
  traceSafeFetch,
  validatePublicHttpUrlSyntax,
  type SafeFetchHop,
} from '@/lib/safe-fetch';

export type RedirectCheckErrorCode =
  | 'rate_limited'
  | 'invalid_url'
  | 'blocked_url'
  | 'timeout'
  | 'fetch_failed';

export type RedirectCheckResult =
  | {
      success: true;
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
      success: false;
      errorCode: RedirectCheckErrorCode;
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

export async function checkRedirectAndCanonical(
  formData: FormData
): Promise<RedirectCheckResult> {
  const rateLimit = await checkActionRateLimit('redirect_check');
  if (!rateLimit.allowed) {
    return { success: false, errorCode: 'rate_limited' };
  }

  const parsedUrl = normalizeTargetUrl(String(formData.get('url') ?? ''));
  if (!parsedUrl) {
    return { success: false, errorCode: 'invalid_url' };
  }

  if (!validatePublicHttpUrlSyntax(parsedUrl)) {
    return { success: false, errorCode: 'blocked_url' };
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
      success: true,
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
        return { success: false, errorCode: 'blocked_url' };
      }
      if (error.code === 'timeout') {
        return { success: false, errorCode: 'timeout' };
      }
    }
    return { success: false, errorCode: 'fetch_failed' };
  }
}
