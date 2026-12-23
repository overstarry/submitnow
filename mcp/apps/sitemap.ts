import type { RuntimeSitemapInspectResult } from '../../lib/diagnostic-runtime.ts';
import type { RuntimeSitemapResult } from '../../lib/indexnow-runtime.ts';
import { analyzeSitemapHealth, extractPathBucket } from '../../lib/diagnostic-tools.ts';
import { DEFAULT_ENDPOINT_ID } from '../../lib/indexnow-endpoints.ts';
import { filterSitemapEntriesByLastMod } from '../../lib/seo-tools.ts';
import { canCall, find, messages, showStatus, text } from './shared.ts';
import { editSubmission } from './submission.ts';

const pageSize = 6;
const search = find<HTMLInputElement>('#filters input');
const age = find<HTMLSelectElement>('#filters select');
const prev = find<HTMLButtonElement>('#prev');
const next = find<HTMLButtonElement>('#next');
const selectAll = find<HTMLButtonElement>('#all');
const clear = find<HTMLButtonElement>('#clear');
const prepare = find<HTMLButtonElement>('#prepare');
const pageCheck = find<HTMLInputElement>('#page-check');
const selected = new Set<string>();
let t = messages.sitemapViewer;
let report: RuntimeSitemapInspectResult | undefined;
let section = '';
let page = 1;

function updateSelection() {
  const boxes = Array.from(document.querySelectorAll<HTMLInputElement>('#sitemap tbody input'));
  const checked = boxes.filter(box => box.checked).length;
  pageCheck.disabled = !boxes.length;
  pageCheck.checked = checked > 0 && checked === boxes.length;
  pageCheck.indeterminate = checked > 0 && checked < boxes.length;
  find('#selection span').textContent = messages.McpApps.selected.replace('{count}', String(selected.size));
  prepare.disabled = clear.disabled = !selected.size;
}

function renderTable() {
  if (!report?.ok) return;
  const query = search.value.trim().toLowerCase();
  const dated = age.value === 'missing'
    ? report.entries.filter(entry => !entry.lastModified)
    : filterSitemapEntriesByLastMod(report.entries, Number(age.value)).matched;
  const rows = dated.filter(({ url }) =>
    (!section || extractPathBucket(url) === section) && url.toLowerCase().includes(query)
  );
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  page = Math.min(page, pages);
  const body = find<HTMLTableSectionElement>('tbody');
  body.replaceChildren();
  const visible = rows.slice((page - 1) * pageSize, page * pageSize);
  for (const entry of visible) {
    const row = body.insertRow();
    const url = row.insertCell();
    if (canCall()) {
      const check = text('input');
      check.type = 'checkbox';
      check.checked = selected.has(entry.url);
      check.onchange = () => {
        if (check.checked) selected.add(entry.url);
        else selected.delete(entry.url);
        updateSelection();
      };
      const label = text('label');
      label.append(check, entry.url);
      url.append(label);
    } else url.textContent = entry.url;
    url.classList.toggle('warn', entry.url.startsWith('http:'));
    const date = row.insertCell();
    const modified = entry.lastModified;
    const timestamp = Date.parse(modified ?? '');
    date.title = modified ?? '';
    date.textContent = modified?.replace(/T00:00:00(?:\.000)?Z$/, '') || t.app.missing;
    date.classList.toggle('warn', Number.isNaN(timestamp) || timestamp > Date.now() + 86_400_000);
  }
  find('#empty').textContent = t.noMatches;
  find('#empty').hidden = rows.length > 0 || !report.returnedEntriesCount;
  find('#count').textContent = t.showingCount.replace('{shown}', String(rows.length))
    .replace('{total}', String(report.returnedEntriesCount));
  find('#page').textContent = t.pagination.replace('{page}', String(page)).replace('{totalPages}', String(pages));
  prev.disabled = page === 1;
  next.disabled = page === pages;
  prev.hidden = next.hidden = find('#page').hidden = pages === 1;
  pageCheck.hidden = find('#selection').hidden = !canCall() || !report.returnedEntriesCount;
  pageCheck.ariaLabel = find('#page').textContent;
  pageCheck.onchange = () => {
    for (const { url } of visible) {
      if (pageCheck.checked) selected.add(url);
      else selected.delete(url);
    }
    renderTable();
  };
  selectAll.disabled = !rows.length;
  selectAll.onclick = () => {
    for (const { url } of rows) selected.add(url);
    renderTable();
  };
  updateSelection();
}

function renderReport() {
  find('main').hidden = !report?.ok;
  if (!report) return;
  if (!report.ok) {
    showStatus(t.remoteErrors[report.errorCode].replace('{status}', String(report.status)), true);
    return;
  }
  const { health, returnedEntriesCount, totalMatchingEntriesCount } = report;
  find('h1').textContent = t.app.title;
  const format = new Intl.NumberFormat(document.documentElement.lang);
  const percent = new Intl.NumberFormat(document.documentElement.lang, { style: 'percent', maximumFractionDigits: 3 });
  const coverage = (n: number) => health.totalUrls ? percent.format(n / health.totalUrls) : '–';
  find('#source').textContent = find('#source').title = report.sourceUrl;
  const stats = [
    [t.stats.totalUrls, format.format(health.totalUrls)],
    [t.stats.hosts, format.format(health.uniqueHosts.length)],
    [t.stats.httpsCoverage, coverage(health.httpsCount)],
    [t.stats.withLastMod, coverage(health.withLastModCount)],
  ];
  find('dl').replaceChildren(...stats.map(([label, value]) => {
    const group = document.createElement('div');
    const number = text('dd', value);
    if (value.endsWith('%')) number.className = 'accent';
    group.append(text('dt', label), number);
    return group;
  }));
  find('#partial').hidden = !(report.failedSitemapsCount || report.truncatedBySitemapLimit || report.truncatedByUrlLimit);
  find('#partial').textContent = t.app.partial;
  find('details').hidden = !health.issues.length;
  find('summary').textContent = t.app.findings.replace('{count}', String(health.issues.length));
  const counts = {
    mixed_hosts: health.uniqueHosts.length,
    non_https_urls: health.httpCount,
    missing_lastmod: health.withoutLastModCount,
    invalid_lastmod: health.invalidLastModCount,
    future_lastmod: health.futureLastModCount,
    duplicate_urls: report.duplicateCount,
    invalid_locations: report.invalidLocationsCount,
    exceeds_10k_batch: health.totalUrls,
  };
  find('ul').replaceChildren(...health.issues.map(issue =>
    text('li', `${format.format(counts[issue])} · ${t.issues[issue]}`)
  ));
  find('h2').textContent = t.sectionsTitle;
  find('h2').hidden = !returnedEntriesCount;
  find('#sections').replaceChildren(...health.pathBuckets.map(({ key, count }) => {
    const button = document.createElement('button');
    button.append(text('span', key), text('b', format.format(count)));
    button.disabled = !returnedEntriesCount;
    button.ariaPressed = String(section === key);
    button.onclick = () => {
      section = section === key ? '' : key;
      for (const item of document.querySelectorAll('#sections button')) {
        item.ariaPressed = String(item === button && section === key);
      }
      resetPage();
    };
    return button;
  }));
  const sample = find('#sample');
  sample.hidden = returnedEntriesCount > 0 && returnedEntriesCount === totalMatchingEntriesCount;
  if (!returnedEntriesCount) {
    sample.textContent = totalMatchingEntriesCount ? t.app.summaryOnly : t.app.empty;
  } else {
    sample.textContent = t.app.sample
      .replace('{shown}', format.format(returnedEntriesCount))
      .replace('{total}', format.format(totalMatchingEntriesCount));
  }
  for (const selector of ['#filters', 'table', 'footer']) find(selector).hidden = !returnedEntriesCount;
  renderTable();
}

export function receiveSitemap(data: Record<string, unknown>) {
  const result = data as RuntimeSitemapInspectResult | RuntimeSitemapResult;
  report = result.ok && !('health' in result) ? {
    ...result,
    health: analyzeSitemapHealth(result.entries, result),
    returnedEntriesCount: result.entries.length,
    totalMatchingEntriesCount: result.entries.length,
  } : result;
  if (report.ok) {
    if (!report.health.pathBuckets.some(bucket => bucket.key === section)) section = '';
    const available = new Set(report.entries.map(entry => entry.url));
    for (const url of selected) if (!available.has(url)) selected.delete(url);
  }
  t = messages.sitemapViewer;
  selectAll.textContent = messages.McpApps.selectAll;
  clear.textContent = messages.McpApps.clear;
  prepare.textContent = messages.McpApps.prepare;
  search.placeholder = search.ariaLabel = t.searchPlaceholder;
  age.ariaLabel = t.lastModFilterLabel;
  const previous = age.value;
  const options = t.lastModOptions;
  age.replaceChildren(new Option(options.all, ''), new Option(options.last24h, '1'),
    new Option(options.last7d, '7'), new Option(options.last30d, '30'), new Option(t.app.missing, 'missing'));
  age.value = previous;
  prev.ariaLabel = prev.title = t.prev;
  next.ariaLabel = next.title = t.next;
  renderReport();
}

function resetPage() {
  page = 1;
  renderTable();
}
search.oninput = age.onchange = resetPage;
prev.onclick = () => { page--; renderTable(); };
next.onclick = () => { page++; renderTable(); };

clear.onclick = () => {
  selected.clear();
  renderTable();
};
prepare.onclick = () => {
  const refresh = find('#refresh');
  const wasHidden = refresh.hidden;
  find('h1').textContent = 'IndexNow';
  find('#sitemap').hidden = refresh.hidden = true;
  editSubmission({ urls: [...selected], key: '', endpointId: DEFAULT_ENDPOINT_ID }, (sent) => {
    if (sent) selected.clear();
    refresh.hidden = wasHidden;
    if (report) receiveSitemap(report);
  });
};
