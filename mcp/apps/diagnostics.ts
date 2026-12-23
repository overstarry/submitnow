import type { RuntimeRedirectCheckResult, RuntimeRobotsCheckResult } from '../../lib/diagnostic-runtime.ts';
import { evaluateAllCrawlers, parseRobotsTxt } from '../../lib/diagnostic-tools.ts';
import { canCall, field, find, messages, showStatus, text, tool } from './shared.ts';

const panel = find('#diagnostics');

export function renderDiagnostics(
  data: Record<string, unknown>, args: Record<string, unknown>, recheck: (path: string) => void
) {
  panel.replaceChildren();
  panel.hidden = false;
  if (tool === 'seo_check_robots') {
    const result = data as RuntimeRobotsCheckResult;
    if (!result.ok) return showStatus(messages.robotsTxtChecker.errors[result.errorCode], true);
    robots(result, args, recheck);
  } else {
    const result = data as RuntimeRedirectCheckResult;
    if (!result.ok) return showStatus(messages.redirectChecker.errors[result.errorCode], true);
    redirects(result);
  }
}

function robots(
  report: Extract<RuntimeRobotsCheckResult, { ok: true }>, args: Record<string, unknown>,
  recheck: (path: string) => void
) {
  const { robotsTxtChecker: t, McpApps: labels } = messages;
  const offline = report.origin.startsWith('offline:');
  const inline = offline && typeof args.robotsTxt === 'string' ? args.robotsTxt : undefined;
  const original = inline ?? report.robotsPreview;
  const partial = report.robotsTruncated && !inline;
  find('#source').textContent = offline ? labels.offline : `${report.robotsUrl} · HTTP ${report.robotsStatus}`;
  const path = text('input');
  path.value = report.testPath;
  const controls = text('div', '', 'fields');
  const apply = text('button', partial ? t.checkButton : labels.apply, 'primary');
  const reset = text('button', labels.reset);
  controls.append(field(t.pathLabel, path), apply, reset);
  const editor = text('details');
  const rules = text('textarea');
  rules.ariaLabel = 'robots.txt';
  rules.rows = 6;
  rules.spellcheck = false;
  rules.value = original;
  rules.readOnly = partial;
  editor.append(text('summary', 'robots.txt'), rules);
  panel.append(controls, editor);
  if (partial) {
    const readOnly = !canCall() || !args.target || offline;
    panel.append(text('p', readOnly ? labels.incomplete : labels.truncated, 'warning'));
    path.disabled = apply.disabled = reset.disabled = readOnly;
  }
  const output = text('div');
  panel.append(output);

  function matrix(verdicts: typeof report.verdicts, sitemaps: string[], tested: string, simulated: boolean) {
    const count = verdicts.filter(item => item.allowed).length;
    const summary = text('div', '', 'actions');
    summary.append(text('span', `${simulated ? labels.offline : 'robots.txt'} · ${tested}`),
      text('b', `${t.allowed} ${count}`, 'badge allowed'),
      text('b', `${t.blocked} ${verdicts.length - count}`, 'badge blocked'));
    const table = text('table');
    const head = table.createTHead().insertRow();
    for (const label of [t.table.crawler, t.table.status, t.table.matchedRule]) head.append(text('th', label));
    const body = table.createTBody();
    for (const { crawler, allowed, matchedRule, matchedUserAgent } of verdicts) {
      const row = body.insertRow();
      row.insertCell().append(text('strong', crawler.userAgent), text('small', t.categories[crawler.category]));
      row.insertCell().append(text('span', allowed ? t.allowed : t.blocked, `badge ${allowed ? 'allowed' : 'blocked'}`));
      row.insertCell().textContent = matchedRule
        ? `${matchedUserAgent} · ${matchedRule.type}: ${matchedRule.pattern}` : t.defaultAllow;
    }
    output.replaceChildren(summary, table);
    if (!simulated && !report.robotsFound) output.prepend(text('p', t.robotsDefaultAllow, 'warning'));
    const sources = text('div', '', 'panel');
    sources.append(text('strong', `${t.sitemapsDeclared} · ${sitemaps.length}`));
    for (const url of sitemaps) sources.append(text('p', url));
    if (!simulated) {
      const info = report.llmsTxt;
      sources.append(text('p', `llms.txt · ${info.found ? t.llmsFound : t.notFound} ${info.status ?? ''}`));
      if (info.found) sources.append(text('p', t.llmsMeta.replace('{sections}', String(info.sectionCount))
        .replace('{links}', String(info.linkCount)), 'muted'));
      if (info.blockedByRobots) sources.append(text('p', t.llmsBlockedWarning, 'warning'));
    }
    output.append(sources);
  }

  reset.onclick = () => {
    path.value = report.testPath;
    rules.value = original;
    matrix(report.verdicts, report.sitemaps, report.testPath, offline);
  };
  apply.onclick = () => {
    const raw = path.value.trim();
    const testPath = raw.startsWith('/') ? raw : `/${raw}`;
    path.value = testPath;
    // Never evaluate a truncated ruleset as if it were complete.
    if (partial) return recheck(testPath);
    const parsed = parseRobotsTxt(rules.value);
    matrix(evaluateAllCrawlers(parsed, testPath), parsed.sitemaps, testPath, offline || rules.value !== original);
  };
  path.onkeydown = event => { if (event.key === 'Enter') apply.click(); };
  matrix(report.verdicts, report.sitemaps, report.testPath, offline);
}

function redirects(report: Extract<RuntimeRedirectCheckResult, { ok: true }>) {
  const t = messages.redirectChecker;
  const { diagnostics, signals, hops } = report;
  const { issues, readyForIndexNow } = diagnostics;
  const verdict = !readyForIndexNow ? t.verdict.notReady : issues.length ? t.verdict.readyWithWarnings : t.verdict.clean;
  find('#source').textContent = report.initialUrl;
  const summary = text('div', '', issues.length ? 'warning' : 'good');
  summary.append(text('strong', verdict), text('p', t.summaryLine
    .replace('{status}', String(report.finalStatus)).replace('{redirects}', String(report.redirectCount))
    .replace('{ms}', String(hops.reduce((sum, hop) => sum + hop.durationMs, 0)))));
  if (issues.length) {
    const list = text('ul');
    for (const issue of issues) list.append(text('li', t.issues[issue]));
    summary.append(list);
  }
  panel.append(summary, text('h2', t.chainTitle.replace('{count}', String(hops.length))));
  for (const [index, hop] of hops.entries()) {
    const line = text('div', '', 'hop');
    if (index) line.append(text('span', '↳', 'muted'));
    line.append(text('span', String(hop.status), `badge ${hop.status === 200 ? 'allowed' : 'blocked'}`),
      text('strong', hop.url), text('small', `${hop.durationMs} ms`));
    panel.append(line);
  }
  if (report.loopDetected || report.maxRedirectsExceeded) {
    panel.append(text('p', `↳ ${report.finalUrl}`, 'warning'));
    return;
  }
  panel.append(text('h2', t.signalsTitle));
  const signalsBox = text('div', '', 'panel');
  const tags = [...signals.metaRobots, ...signals.metaBingbot, signals.xRobotsTag].filter(Boolean);
  const fields = [
    [t.signals.pageTitle, signals.title],
    [t.signals.effectiveCanonical, signals.effectiveCanonical],
    [t.signals.httpCanonical, signals.httpCanonical],
    [t.signals.indexability, signals.hasNoindex ? t.signals.noindexBlocked : tags.join(' · ') || t.signals.noRestrictions],
  ];
  for (const [label, value] of fields) {
    const line = text('div', '', 'signal');
    line.append(text('b', label ?? ''), value || t.signals.none);
    signalsBox.append(line);
  }
  panel.append(signalsBox);
}
