'use server';

import {
  inspectRedirectAndCanonical,
  type RuntimeDiagnosticErrorCode,
} from '@/lib/diagnostic-runtime';
import type {
  PageIndexingSignals,
  RedirectDiagnosticSummary,
} from '@/lib/diagnostic-tools';
import { checkActionRateLimit } from '@/lib/rateLimit';
import type { SafeFetchHop } from '@/lib/safe-fetch';

export type RedirectCheckErrorCode = 'rate_limited' | RuntimeDiagnosticErrorCode;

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

export async function checkRedirectAndCanonical(
  formData: FormData
): Promise<RedirectCheckResult> {
  const rateLimit = await checkActionRateLimit('redirect_check');
  if (!rateLimit.allowed) {
    return { success: false, errorCode: 'rate_limited' };
  }

  const result = await inspectRedirectAndCanonical({
    url: String(formData.get('url') ?? ''),
  });

  if (!result.ok) {
    return { success: false, errorCode: result.errorCode };
  }

  return {
    success: true,
    initialUrl: result.initialUrl,
    finalUrl: result.finalUrl,
    hops: result.hops,
    redirectCount: result.redirectCount,
    loopDetected: result.loopDetected,
    maxRedirectsExceeded: result.maxRedirectsExceeded,
    finalStatus: result.finalStatus,
    signals: result.signals,
    diagnostics: result.diagnostics,
  };
}
