import type { AppToolResult } from '@modelcontextprotocol/ext-apps';
import { app, applyContext, canCall, find, messages, showStatus, tool } from './shared.ts';
import { renderDiagnostics } from './diagnostics.ts';
import { receiveSitemap } from './sitemap.ts';
import { receiveSubmission } from './submission.ts';

const refresh = find<HTMLButtonElement>('#refresh');
let args: Record<string, unknown> = {};
let latest: AppToolResult | undefined;

function render(result: AppToolResult) {
  latest = result;
  showStatus('');
  find('#submission').replaceChildren();
  find('#submission').hidden = true;
  refresh.hidden = tool === 'indexnow_submit_urls' || !canCall() || !Object.keys(args).length;
  const data = result.structuredContent;
  if (!data) {
    find('#sitemap').hidden = find('#diagnostics').hidden = find('#submission').hidden = true;
    return showStatus(messages.McpApps.unavailable, true);
  }
  switch (tool) {
    case 'seo_check_robots':
    case 'seo_check_redirects':
      renderDiagnostics(data, args, testPath => refreshResult({ ...args, testPath }));
      break;
    case 'indexnow_submit_urls':
      receiveSubmission(data, args);
      break;
    default:
      receiveSitemap(data);
  }
}

function localize() {
  applyContext();
  const { McpApps: labels, sitemapViewer: viewer } = messages;
  const titles: Record<string, string> = {
    seo_check_robots: labels.robots,
    seo_check_redirects: labels.redirects,
    indexnow_submit_urls: 'IndexNow',
  };
  find('h1').textContent = find('#submission').hidden ? titles[tool] ?? viewer.app.title : 'IndexNow';
  find('#refresh span').textContent = viewer.app.refresh;
  if (!latest) showStatus('…');
}

async function refreshResult(input: Record<string, unknown>) {
  refresh.disabled = true;
  find('#sitemap').inert = find('#diagnostics').inert = true;
  showStatus('…');
  try {
    const result = await app.callServerTool({ name: tool, arguments: input });
    args = input;
    render(result);
  } catch {
    showStatus(messages.McpApps.unavailable, true);
  } finally {
    find('#sitemap').inert = find('#diagnostics').inert = false;
    refresh.disabled = false;
  }
}
if (tool !== 'indexnow_submit_urls') refresh.onclick = () => refreshResult(args);

app.onhostcontextchanged = () => {
  const previous = messages;
  localize();
  if (previous !== messages && latest && find('#submission').hidden) render(latest);
};
app.ontoolinput = input => {
  args = input.arguments ?? {};
  find('#source').textContent = String(args.url ?? args.target ?? '');
};
app.ontoolresult = render;
app.ontoolcancelled = () => showStatus(messages.sitemapViewer.app.cancelled);
app.connect().then(localize).catch(() => showStatus(messages.McpApps.unavailable, true));
