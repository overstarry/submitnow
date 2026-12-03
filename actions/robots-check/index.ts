'use server';

import {
  inspectRobotsAndAiCrawlers,
  type RuntimeDiagnosticErrorCode,
} from '@/lib/diagnostic-runtime';
import type {
  CrawlerAccessVerdict,
  LlmsTxtSummary,
} from '@/lib/diagnostic-tools';
import { checkActionRateLimit } from '@/lib/rateLimit';

export type RobotsCheckErrorCode = 'rate_limited' | RuntimeDiagnosticErrorCode;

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

export async function checkRobotsAndAiCrawlers(
  formData: FormData
): Promise<RobotsCheckResult> {
  const rateLimit = await checkActionRateLimit('robots_check');
  if (!rateLimit.allowed) {
    return { success: false, errorCode: 'rate_limited' };
  }

  const result = await inspectRobotsAndAiCrawlers({
    target: String(formData.get('target') ?? ''),
    testPath: String(formData.get('testPath') ?? ''),
  });

  if (!result.ok) {
    return { success: false, errorCode: result.errorCode };
  }

  return {
    success: true,
    origin: result.origin,
    robotsUrl: result.robotsUrl,
    robotsStatus: result.robotsStatus,
    robotsFound: result.robotsFound,
    robotsContentType: result.robotsContentType,
    robotsByteLength: result.robotsByteLength,
    robotsPreview: result.robotsPreview,
    robotsTruncated: result.robotsTruncated,
    testPath: result.testPath,
    sitemaps: result.sitemaps,
    groupCount: result.groupCount,
    verdicts: result.verdicts,
    llmsTxtUrl: result.llmsTxtUrl,
    llmsTxt: result.llmsTxt,
  };
}
