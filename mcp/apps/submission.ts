import { INDEXNOW_ENDPOINTS, DEFAULT_ENDPOINT_ID } from '../../lib/indexnow-endpoints.ts';
import type { RuntimeSubmitResult } from '../../lib/indexnow-runtime.ts';
import { reviewedDraft, remainingUrls, type Draft } from './preview.ts';
import { app, canCall, field, find, messages, text } from './shared.ts';

type Success = Extract<RuntimeSubmitResult, { ok: true }>;
type Exit = (sent: boolean) => void;
const panel = find('#submission');

function actions(exit?: Exit, sent = false) {
  const row = text('div', '', 'actions');
  if (exit) {
    const back = text('button', messages.sitemapViewer.app.title);
    back.onclick = () => {
      panel.replaceChildren();
      panel.hidden = true;
      exit(sent);
    };
    row.append(back);
  }
  return row;
}

function failure(result: Extract<RuntimeSubmitResult, { ok: false }>) {
  const { IndexNow: t, McpApps: labels } = messages;
  const detail = result.details;
  const batch = detail?.failedBatch ? labels.failed.replace('{batch}', String(detail.failedBatch))
    .replace('{total}', String(detail.totalBatches)) : '';
  const uncertain = ['network_error', 'timeout'].includes(result.errorCode);
  const explanation = uncertain ? labels.uncertain : t.errors[result.errorCode]
    .replace('{status}', String(detail?.status)).replace('{prefix}', String(detail?.directoryPrefix));
  return text('p', [batch, explanation].filter(Boolean).join(' '), 'warning');
}

async function call(input: Draft, dryRun: boolean) {
  const reply = await app.callServerTool({ name: 'indexnow_submit_urls', arguments: { ...input, dryRun } });
  const result = reply.structuredContent as RuntimeSubmitResult | undefined;
  if (!result || (result.ok && (reply.isError || result.dryRun !== dryRun))) throw new Error();
  return result;
}

export function editSubmission(draft: Draft, exit?: Exit) {
  const { IndexNow: t, McpApps: labels } = messages;
  const urls = text('textarea');
  urls.value = draft.urls.join('\n');
  urls.rows = Math.min(6, Math.max(3, draft.urls.length));
  urls.spellcheck = false;
  const endpoint = text('select');
  for (const { id, name } of INDEXNOW_ENDPOINTS) endpoint.add(new Option(name, id));
  endpoint.value = draft.endpointId;
  const key = text('input');
  key.type = 'password';
  key.autocomplete = 'off';
  key.value = draft.key;
  const location = text('input');
  location.type = 'url';
  location.autocomplete = 'off';
  location.value = draft.keyLocation ?? '';
  const fields = text('div', '', 'fields');
  fields.append(field(t.endpointLabel, endpoint), field(t.keyLabel, key));
  const row = actions(exit);
  const preview = text('button', labels.preview, 'primary');
  const error = text('div');
  error.role = 'alert';
  row.append(preview);
  panel.hidden = false;
  panel.replaceChildren(text('h2', labels.prepare), field(t.urlsLabel, urls), fields,
    field(t.keyLocationLabel, location), text('p', labels.privacy, 'muted'), error, row);
  preview.onclick = async () => {
    const input: Draft = {
      urls: urls.value.split('\n'), key: key.value.trim(), endpointId: endpoint.value,
      keyLocation: location.value.trim() || undefined,
    };
    if (!input.key || !urls.value.trim()) {
      error.replaceChildren(text('p', t.preflight.missingInput, 'warning'));
      return;
    }
    const controls = panel.querySelectorAll<HTMLInputElement>('button, textarea, select, input');
    controls.forEach(control => { control.disabled = true; });
    preview.textContent = labels.checking;
    error.replaceChildren();
    try {
      const result = await call(input, true);
      if (!result.ok) error.append(failure(result));
      else review(result, input, exit);
    } catch {
      error.append(text('p', labels.unavailable, 'warning'));
    } finally {
      controls.forEach(control => { control.disabled = false; });
      preview.textContent = labels.preview;
    }
  };
}

function summary(result: Success) {
  const { McpApps: labels } = messages;
  const box = text('div', '', 'panel');
  box.append(text('strong', `${result.host} → ${result.endpointName}`),
    text('p', labels.batches.replace('{count}', String(result.submittedCount))
      .replace('{batches}', String(result.batches.length))));
  for (const batch of result.batches) {
    const line = text('div', '', 'hop');
    line.append(text('strong', `#${batch.index} · ${batch.count} URL`),
      text('span', result.dryRun ? labels.dryRun : `HTTP ${batch.status}`, 'badge allowed'));
    box.append(line);
  }
  return box;
}

function receipt(result: RuntimeSubmitResult, exit?: Exit) {
  const row = actions(exit, true);
  panel.replaceChildren(...(result.ok
    ? [text('p', messages.McpApps.accepted, 'good'), summary(result)]
    : [failure(result)]), row);
  return row;
}

function review(preview: Success, draft?: Draft, exit?: Exit) {
  const { McpApps: labels, IndexNow: t } = messages;
  const input = draft && reviewedDraft(draft, preview);
  panel.replaceChildren(text('p', input && canCall() ? labels.review : labels.readOnly, 'notice'), summary(preview));
  if (input) panel.append(text('pre', input.urls.join('\n')));
  if (!input || !canCall()) {
    panel.append(actions(exit));
    return;
  }
  const edit = text('button', labels.edit);
  edit.onclick = () => editSubmission(input, exit);
  const verified = text('input');
  verified.type = 'checkbox';
  const acknowledgment = text('label');
  acknowledgment.append(verified, labels.verified);
  const confirm = text('button', labels.confirm, 'primary');
  confirm.disabled = true;
  verified.onchange = () => { confirm.disabled = !verified.checked; };
  const row = actions(exit);
  row.append(edit, confirm);
  panel.append(acknowledgment, row);
  confirm.onclick = async () => {
    // Consume this approval before crossing the host boundary. Never auto-retry a write.
    confirm.disabled = true;
    panel.replaceChildren(text('p', t.submitting, 'notice'));
    try {
      const result = await call(input, false);
      const buttons = receipt(result, exit);
      if (!result.ok) {
        const urls = remainingUrls(input.urls, preview.batches, result.details?.failedBatch);
        if (urls) {
          const progress = text('div', '', 'panel');
          progress.append(text('strong', `${preview.host} → ${preview.endpointName}`),
            text('p', labels.progress.replace('{accepted}', String(input.urls.length - urls.length))
              .replace('{remaining}', String(urls.length))));
          buttons.before(progress);
          const retry = text('button', labels.remaining);
          retry.onclick = () => editSubmission({ ...input, urls }, exit && (() => exit(true)));
          buttons.append(retry);
        }
      }
    } catch {
      panel.replaceChildren(text('p', labels.uncertain, 'warning'), actions(exit, true));
    }
  };
}

export function receiveSubmission(data: Record<string, unknown>, args: Record<string, unknown>) {
  panel.hidden = false;
  const result = data as RuntimeSubmitResult;
  const draft = args.dryRun === true && Array.isArray(args.urls) && typeof args.key === 'string'
    ? {
      urls: args.urls.map(String), key: args.key,
      endpointId: String(args.endpointId ?? DEFAULT_ENDPOINT_ID),
      keyLocation: typeof args.keyLocation === 'string' ? args.keyLocation : undefined,
    } : undefined;
  // A normal tool invocation has already sent the request. It must only show the receipt.
  if (result.ok && result.dryRun) return review(result, draft);
  const row = receipt(result);
  if (!result.ok && draft && canCall()) {
    const edit = text('button', messages.McpApps.edit);
    edit.onclick = () => editSubmission(draft);
    row.append(edit);
  }
}
