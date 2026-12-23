import { resolveIndexNowEndpoint } from '../../lib/indexnow-endpoints.ts';
import type { RuntimeSubmitResult } from '../../lib/indexnow-runtime.ts';
import { analyzeUrlList, chunkUrls } from '../../lib/seo-tools.ts';

export type Draft = {
  urls: string[];
  key: string;
  keyLocation?: string;
  endpointId: string;
  host?: string;
};

// Match server normalization before displaying the exact list the user will approve.
export function reviewedDraft(input: Draft, preview: RuntimeSubmitResult): Draft | null {
  if (!preview.ok || preview.dryRun !== true || !input.key) return null;
  const endpoint = resolveIndexNowEndpoint(input.endpointId);
  const { validUrls, invalidInputs, hostGroups } = analyzeUrlList(input.urls.join('\n'));
  const chunks = chunkUrls(validUrls);
  if (
    invalidInputs.length || hostGroups.length !== 1 || hostGroups[0].host !== preview.host ||
    endpoint.id !== input.endpointId || endpoint.id !== preview.endpointId || endpoint.url !== preview.endpointUrl ||
    endpoint.name !== preview.endpointName || validUrls.length !== preview.submittedCount ||
    preview.batches.length !== chunks.length || preview.batches.some((batch, i) =>
      batch.index !== i + 1 || batch.count !== chunks[i].length || batch.status !== 0)
  ) return null;
  return { ...input, urls: validUrls, host: preview.host };
}

export function remainingUrls(urls: string[], batches: { count: number }[], failedBatch: unknown) {
  if (typeof failedBatch !== 'number' || !Number.isInteger(failedBatch) ||
    failedBatch < 1 || failedBatch > batches.length) return null;
  const accepted = batches.slice(0, failedBatch - 1).reduce((sum, batch) => sum + batch.count, 0);
  return urls.slice(accepted);
}
