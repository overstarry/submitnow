"use client";

import { fetchRemoteSitemap } from "@/actions/sitemap-fetch";
import { Button } from "@/components/ui/button";
import { useRouter } from "@/i18n/routing";
import { trackEvent } from "@/lib/analytics";
import {
  analyzeSitemapHealth,
  extractPathBucket,
  serializeSitemapCsv,
} from "@/lib/diagnostic-tools";
import { stageUrlsForSubmission } from "@/lib/handoff";
import {
  copyText,
  downloadTextFile,
  filterSitemapEntriesByLastMod,
  parseSitemapXml,
  type SitemapEntry,
} from "@/lib/seo-tools";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  FileCode2,
  FileUp,
  Globe,
  Loader2,
  Search,
  Send,
  TriangleAlert,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useMemo, useState } from "react";

type LoadedSitemap = {
  sourceLabel: string;
  entries: SitemapEntry[];
  duplicateCount: number;
  invalidLocationsCount: number;
  fetchedSitemapsCount?: number;
  childSitemapsFound?: number;
  truncatedBySitemapLimit?: boolean;
  truncatedByUrlLimit?: boolean;
};

type InputTab = "remote" | "upload" | "paste";
type CopyState = "idle" | "copied" | "failed";

const LASTMOD_OPTIONS = [
  { value: "", key: "all" },
  { value: "1", key: "last24h" },
  { value: "7", key: "last7d" },
  { value: "30", key: "last30d" },
] as const;

const PAGE_SIZE = 100;

async function readPossiblyGzippedFile(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const isGzip = bytes.byteLength >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
  if (isGzip && typeof DecompressionStream !== "undefined") {
    const stream = new Blob([bytes])
      .stream()
      .pipeThrough(new DecompressionStream("gzip"));
    return new Response(stream).text();
  }
  return new TextDecoder("utf-8").decode(bytes);
}

export default function SitemapViewer() {
  const t = useTranslations("Tools.sitemapViewer");
  const tCommon = useTranslations("Tools.common");
  const router = useRouter();

  const [inputTab, setInputTab] = useState<InputTab>("remote");
  const [remoteUrl, setRemoteUrl] = useState("");
  const [rawXml, setRawXml] = useState("");
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [loaded, setLoaded] = useState<LoadedSitemap | null>(null);

  // Filters
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedHost, setSelectedHost] = useState("");
  const [selectedSection, setSelectedSection] = useState("");
  const [maxAgeDays, setMaxAgeDays] = useState("");
  const [page, setPage] = useState(1);
  const [copyState, setCopyState] = useState<CopyState>("idle");

  // Support deep-linking from Robots & AI Crawler Checker via ?url=
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const params = new URLSearchParams(window.location.search);
      const presetUrl = params.get("url")?.trim();
      if (presetUrl) {
        setRemoteUrl(presetUrl);
        setInputTab("remote");
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  const health = useMemo(() => {
    if (!loaded) return null;
    return analyzeSitemapHealth(loaded.entries, {
      duplicateCount: loaded.duplicateCount,
      invalidLocationsCount: loaded.invalidLocationsCount,
    });
  }, [loaded]);

  const filteredEntries = useMemo(() => {
    if (!loaded) return [];
    const days = maxAgeDays ? Number(maxAgeDays) : null;
    const afterLastMod = filterSitemapEntriesByLastMod(loaded.entries, days).matched;
    const needle = searchQuery.trim().toLowerCase();

    return afterLastMod.filter((entry) => {
      if (selectedHost) {
        try {
          if (new URL(entry.url).hostname !== selectedHost) return false;
        } catch {
          return false;
        }
      }
      if (selectedSection && extractPathBucket(entry.url) !== selectedSection) {
        return false;
      }
      if (needle && !entry.url.toLowerCase().includes(needle)) {
        return false;
      }
      return true;
    });
  }, [loaded, maxAgeDays, searchQuery, selectedHost, selectedSection]);

  const totalPages = Math.max(1, Math.ceil(filteredEntries.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageEntries = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredEntries.slice(start, start + PAGE_SIZE);
  }, [filteredEntries, safePage]);

  const resetFilters = () => {
    setSearchQuery("");
    setSelectedHost("");
    setSelectedSection("");
    setMaxAgeDays("");
    setPage(1);
    setCopyState("idle");
  };

  const handleRemoteFetch = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = remoteUrl.trim();
    if (!trimmed) return;

    setLoading(true);
    setErrorMessage("");

    const formData = new FormData();
    formData.set("url", trimmed);

    try {
      const response = await fetchRemoteSitemap(formData);
      if (!response.success) {
        setErrorMessage(
          t(`remoteErrors.${response.errorCode}`, {
            status: response.status ?? 0,
          })
        );
        trackEvent({ name: "tool_used", toolId: "sitemapViewer", action: "fetch_failed" });
        return;
      }

      setLoaded({
        sourceLabel: response.sourceUrl,
        entries: response.entries,
        duplicateCount: response.duplicateCount,
        invalidLocationsCount: response.invalidLocationsCount,
        fetchedSitemapsCount: response.fetchedSitemapsCount,
        childSitemapsFound: response.childSitemapsFound,
        truncatedBySitemapLimit: response.truncatedBySitemapLimit,
        truncatedByUrlLimit: response.truncatedByUrlLimit,
      });
      resetFilters();
      trackEvent({
        name: "tool_used",
        toolId: "sitemapViewer",
        action: "fetch_remote",
        value: response.entries.length,
      });
    } catch {
      setErrorMessage(t("remoteErrors.fetch_failed"));
    } finally {
      setLoading(false);
    }
  };

  const handleFileUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;

    setErrorMessage("");
    try {
      const xml = await readPossiblyGzippedFile(file);
      const parsed = parseSitemapXml(xml);
      if (parsed.type === "index") {
        setErrorMessage(t("errors.sitemapIndexUpload"));
        return;
      }
      if (parsed.error || parsed.type !== "urlset") {
        setErrorMessage(t("errors.invalidXml"));
        return;
      }
      setLoaded({
        sourceLabel: file.name,
        entries: parsed.entries,
        duplicateCount: parsed.duplicateCount,
        invalidLocationsCount: parsed.invalidLocations.length,
      });
      resetFilters();
      trackEvent({
        name: "tool_used",
        toolId: "sitemapViewer",
        action: "parse_upload",
        value: parsed.entries.length,
      });
    } catch {
      setErrorMessage(t("errors.invalidXml"));
    }
  };

  const handleParsePasted = () => {
    if (!rawXml.trim()) return;
    setErrorMessage("");
    const parsed = parseSitemapXml(rawXml);
    if (parsed.type === "index") {
      setErrorMessage(t("errors.sitemapIndexUpload"));
      return;
    }
    if (parsed.error || parsed.type !== "urlset") {
      setErrorMessage(t("errors.invalidXml"));
      return;
    }
    setLoaded({
      sourceLabel: t("pastedSourceLabel"),
      entries: parsed.entries,
      duplicateCount: parsed.duplicateCount,
      invalidLocationsCount: parsed.invalidLocations.length,
    });
    resetFilters();
    trackEvent({
      name: "tool_used",
      toolId: "sitemapViewer",
      action: "parse_paste",
      value: parsed.entries.length,
    });
  };

  const handleCopy = async () => {
    const text = filteredEntries.map((entry) => entry.url).join("\n");
    const ok = await copyText(text);
    setCopyState(ok ? "copied" : "failed");
    if (ok) {
      trackEvent({
        name: "tool_used",
        toolId: "sitemapViewer",
        action: "copy_urls",
        value: filteredEntries.length,
      });
    }
  };

  const handleDownloadTxt = () => {
    const text = filteredEntries.map((entry) => entry.url).join("\n");
    downloadTextFile("sitemap-urls.txt", text);
    trackEvent({
      name: "tool_used",
      toolId: "sitemapViewer",
      action: "download_txt",
      value: filteredEntries.length,
    });
  };

  const handleDownloadCsv = () => {
    const csv = serializeSitemapCsv(filteredEntries);
    downloadTextFile("sitemap-urls.csv", csv, "text/csv;charset=utf-8");
    trackEvent({
      name: "tool_used",
      toolId: "sitemapViewer",
      action: "download_csv",
      value: filteredEntries.length,
    });
  };

  const handleOpenInSubmitter = () => {
    const urls = filteredEntries.map((entry) => entry.url);
    if (stageUrlsForSubmission(urls)) {
      trackEvent({
        name: "tool_handoff",
        toolId: "sitemapViewer",
        action: "open_submitter",
        value: urls.length,
      });
      router.push("/");
    }
  };

  return (
    <div className="space-y-6">
      <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-950/80 sm:p-8">
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-4 dark:border-slate-800">
          {(
            [
              { id: "remote", icon: Globe, label: t("tabs.remote") },
              { id: "upload", icon: FileUp, label: t("tabs.upload") },
              { id: "paste", icon: FileCode2, label: t("tabs.paste") },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = inputTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setInputTab(tab.id);
                  setErrorMessage("");
                }}
                className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition-colors ${
                  active
                    ? "bg-blue-600 text-white shadow-sm"
                    : "bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
                }`}
              >
                <Icon className="size-4" aria-hidden="true" />
                {tab.label}
              </button>
            );
          })}
        </div>

        {inputTab === "remote" && (
          <form onSubmit={handleRemoteFetch} className="mt-6 space-y-4">
            <label
              htmlFor="sitemap-viewer-url"
              className="block text-sm font-medium text-slate-800 dark:text-slate-200"
            >
              {t("remoteLabel")}
            </label>
            <div className="flex flex-col gap-3 sm:flex-row">
              <input
                id="sitemap-viewer-url"
                type="text"
                value={remoteUrl}
                onChange={(event) => setRemoteUrl(event.target.value)}
                placeholder={t("remotePlaceholder")}
                disabled={loading}
                required
                className="flex-1 rounded-xl border border-slate-300 bg-white/90 px-4 py-3 font-mono text-sm text-slate-900 placeholder-slate-400 shadow-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-200/70 dark:border-slate-800 dark:bg-slate-950/80 dark:text-slate-100 dark:placeholder-slate-600 dark:focus:ring-blue-900/40"
              />
              <Button
                type="submit"
                disabled={loading}
                className="h-11 rounded-xl bg-blue-600 px-6 font-semibold text-white hover:bg-blue-700"
              >
                {loading ? (
                  <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Search className="size-4" aria-hidden="true" />
                )}
                {loading ? t("fetching") : t("fetchButton")}
              </Button>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {t("remoteHelp")}
            </p>
          </form>
        )}

        {inputTab === "upload" && (
          <div className="mt-6">
            <label className="flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-slate-300 bg-slate-50/70 px-6 py-10 text-center transition-colors hover:border-blue-400 hover:bg-blue-50/40 dark:border-slate-700 dark:bg-slate-900/50 dark:hover:border-blue-500/50">
              <FileUp
                className="size-8 text-blue-600 dark:text-blue-300"
                aria-hidden="true"
              />
              <span className="mt-3 text-sm font-semibold text-slate-900 dark:text-white">
                {t("uploadPrompt")}
              </span>
              <span className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                {t("uploadHelp")}
              </span>
              <input
                type="file"
                accept=".xml,.gz,application/xml,text/xml,application/gzip"
                onChange={handleFileUpload}
                className="sr-only"
              />
            </label>
          </div>
        )}

        {inputTab === "paste" && (
          <div className="mt-6 space-y-4">
            <label
              htmlFor="sitemap-viewer-xml"
              className="block text-sm font-medium text-slate-800 dark:text-slate-200"
            >
              {t("pasteLabel")}
            </label>
            <textarea
              id="sitemap-viewer-xml"
              rows={7}
              value={rawXml}
              onChange={(event) => setRawXml(event.target.value)}
              placeholder={t("pastePlaceholder")}
              className="w-full rounded-xl border border-slate-300 bg-white/90 px-4 py-3 font-mono text-xs text-slate-900 placeholder-slate-400 shadow-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-200/70 dark:border-slate-800 dark:bg-slate-950/80 dark:text-slate-100 dark:placeholder-slate-600"
            />
            <Button
              type="button"
              onClick={handleParsePasted}
              disabled={!rawXml.trim()}
              className="h-10 rounded-xl bg-blue-600 px-5 font-semibold text-white hover:bg-blue-700"
            >
              {t("parseButton")}
            </Button>
          </div>
        )}

        {errorMessage && (
          <p
            aria-live="polite"
            className="mt-4 rounded-2xl border border-red-200 bg-red-50/80 px-4 py-3 text-sm text-red-800 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200"
          >
            {errorMessage}
          </p>
        )}
      </section>

      {loaded && health && (
        <>
          <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-950/80">
              <p className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
                {t("stats.totalUrls")}
              </p>
              <p className="mt-2 font-heading text-3xl font-semibold text-slate-950 dark:text-white">
                {health.totalUrls.toLocaleString()}
              </p>
              {loaded.fetchedSitemapsCount !== undefined && (
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  {t("stats.fetchedFiles", { count: loaded.fetchedSitemapsCount })}
                </p>
              )}
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-950/80">
              <p className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
                {t("stats.hosts")}
              </p>
              <p className="mt-2 font-heading text-3xl font-semibold text-slate-950 dark:text-white">
                {health.uniqueHosts.length}
              </p>
              <p className="mt-1 truncate font-mono text-xs text-slate-500 dark:text-slate-400">
                {health.uniqueHosts[0]?.key ?? "-"}
              </p>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-950/80">
              <p className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
                {t("stats.withLastMod")}
              </p>
              <p className="mt-2 font-heading text-3xl font-semibold text-slate-950 dark:text-white">
                {health.totalUrls > 0
                  ? `${Math.round((health.withLastModCount / health.totalUrls) * 100)}%`
                  : "0%"}
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                {health.withLastModCount.toLocaleString()} /{" "}
                {health.totalUrls.toLocaleString()}
              </p>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-950/80">
              <p className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
                {t("stats.httpsCoverage")}
              </p>
              <p className="mt-2 font-heading text-3xl font-semibold text-slate-950 dark:text-white">
                {health.totalUrls > 0
                  ? `${Math.round((health.httpsCount / health.totalUrls) * 100)}%`
                  : "0%"}
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                {health.httpCount > 0
                  ? t("stats.httpFound", { count: health.httpCount })
                  : t("stats.allHttps")}
              </p>
            </div>
          </section>

          {(health.issues.length > 0 ||
            loaded.truncatedBySitemapLimit ||
            loaded.truncatedByUrlLimit) && (
            <section className="rounded-3xl border border-amber-200 bg-amber-50/70 p-5 dark:border-amber-500/30 dark:bg-amber-500/10">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-amber-950 dark:text-amber-200">
                <TriangleAlert className="size-4 shrink-0" aria-hidden="true" />
                {t("healthWarningsTitle")}
              </h2>
              <ul className="mt-3 list-disc space-y-1.5 pl-5 text-sm text-amber-900 dark:text-amber-100">
                {health.issues.map((issue) => (
                  <li key={issue}>{t(`issues.${issue}`)}</li>
                ))}
                {loaded.truncatedBySitemapLimit && (
                  <li>{t("truncatedSitemapLimit")}</li>
                )}
                {loaded.truncatedByUrlLimit && <li>{t("truncatedUrlLimit")}</li>}
              </ul>
            </section>
          )}

          {health.pathBuckets.length > 0 && (
            <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-950/80">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-heading text-base font-semibold text-slate-950 dark:text-white">
                  {t("sectionsTitle")}
                </h2>
                {selectedSection && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedSection("");
                      setPage(1);
                    }}
                    className="text-xs font-medium text-blue-600 hover:underline dark:text-blue-300"
                  >
                    {t("clearSectionFilter")}
                  </button>
                )}
              </div>
              <div className="mt-4 flex flex-wrap gap-2">
                {health.pathBuckets.map((bucket) => {
                  const active = selectedSection === bucket.key;
                  return (
                    <button
                      key={bucket.key}
                      type="button"
                      onClick={() => {
                        setSelectedSection(active ? "" : bucket.key);
                        setPage(1);
                      }}
                      className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 font-mono text-xs transition-colors ${
                        active
                          ? "border-blue-600 bg-blue-600 text-white"
                          : "border-slate-200 bg-slate-50 text-slate-700 hover:border-blue-300 hover:bg-blue-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                      }`}
                    >
                      <span>{bucket.key}</span>
                      <span
                        className={`rounded-full px-1.5 py-0.5 text-[11px] ${
                          active
                            ? "bg-white/20 text-white"
                            : "bg-slate-200/80 text-slate-700 dark:bg-slate-800 dark:text-slate-300"
                        }`}
                      >
                        {bucket.count.toLocaleString()}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-950/80">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex flex-1 flex-wrap items-center gap-3">
                <div className="relative min-w-[220px] flex-1">
                  <Search
                    className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-slate-400"
                    aria-hidden="true"
                  />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(event) => {
                      setSearchQuery(event.target.value);
                      setPage(1);
                    }}
                    placeholder={t("searchPlaceholder")}
                    className="w-full rounded-xl border border-slate-300 bg-white py-2 pl-10 pr-3 text-sm text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>

                {health.uniqueHosts.length > 1 && (
                  <select
                    value={selectedHost}
                    onChange={(event) => {
                      setSelectedHost(event.target.value);
                      setPage(1);
                    }}
                    aria-label={t("hostFilterLabel")}
                    className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  >
                    <option value="">{t("allHosts")}</option>
                    {health.uniqueHosts.map((host) => (
                      <option key={host.key} value={host.key}>
                        {host.key} ({host.count})
                      </option>
                    ))}
                  </select>
                )}

                <select
                  value={maxAgeDays}
                  onChange={(event) => {
                    setMaxAgeDays(event.target.value);
                    setPage(1);
                  }}
                  aria-label={t("lastModFilterLabel")}
                  className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                >
                  {LASTMOD_OPTIONS.map((opt) => (
                    <option key={opt.key} value={opt.value}>
                      {t(`lastModOptions.${opt.key}`)}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleCopy}
                  disabled={filteredEntries.length === 0}
                  className="rounded-xl"
                >
                  {copyState === "copied" ? (
                    <Check className="size-4 text-emerald-600" aria-hidden="true" />
                  ) : (
                    <Copy className="size-4" aria-hidden="true" />
                  )}
                  {copyState === "copied" ? tCommon("copied") : tCommon("copy")}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleDownloadTxt}
                  disabled={filteredEntries.length === 0}
                  className="rounded-xl"
                >
                  <Download className="size-4" aria-hidden="true" />
                  TXT
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleDownloadCsv}
                  disabled={filteredEntries.length === 0}
                  className="rounded-xl"
                >
                  <Download className="size-4" aria-hidden="true" />
                  CSV
                </Button>
                <Button
                  type="button"
                  onClick={handleOpenInSubmitter}
                  disabled={filteredEntries.length === 0}
                  className="rounded-xl bg-blue-600 font-semibold text-white hover:bg-blue-700"
                >
                  <Send className="size-4" aria-hidden="true" />
                  {t("sendToSubmitter", {
                    count: filteredEntries.length.toLocaleString(),
                  })}
                </Button>
              </div>
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span>
                {t("showingCount", {
                  shown: filteredEntries.length.toLocaleString(),
                  total: loaded.entries.length.toLocaleString(),
                })}
              </span>
              <span className="truncate font-mono">{loaded.sourceLabel}</span>
            </div>

            <div className="mt-4 overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-800">
              <table className="w-full min-w-[600px] border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/80 text-xs uppercase tracking-wide text-slate-600 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-300">
                    <th scope="col" className="w-14 px-4 py-3 font-semibold">
                      #
                    </th>
                    <th scope="col" className="px-4 py-3 font-semibold">
                      {t("table.url")}
                    </th>
                    <th scope="col" className="w-48 px-4 py-3 font-semibold">
                      {t("table.lastMod")}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {pageEntries.length === 0 ? (
                    <tr>
                      <td
                        colSpan={3}
                        className="px-4 py-8 text-center text-sm text-slate-500 dark:text-slate-400"
                      >
                        {t("noMatches")}
                      </td>
                    </tr>
                  ) : (
                    pageEntries.map((entry, idx) => (
                      <tr
                        key={entry.url}
                        className="hover:bg-slate-50/70 dark:hover:bg-slate-900/40"
                      >
                        <td className="px-4 py-2.5 font-mono text-xs text-slate-400">
                          {(safePage - 1) * PAGE_SIZE + idx + 1}
                        </td>
                        <td className="max-w-xl truncate px-4 py-2.5 font-mono text-xs text-slate-800 dark:text-slate-200">
                          <a
                            href={entry.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="hover:text-blue-600 hover:underline dark:hover:text-blue-300"
                          >
                            {entry.url}
                          </a>
                        </td>
                        <td className="px-4 py-2.5 font-mono text-xs text-slate-600 dark:text-slate-400">
                          {entry.lastModified ?? "-"}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {totalPages > 1 && (
              <div className="mt-4 flex items-center justify-between text-sm text-slate-600 dark:text-slate-300">
                <span>
                  {t("pagination", { page: safePage, totalPages })}
                </span>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={safePage <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="rounded-xl"
                  >
                    <ChevronLeft className="size-4" aria-hidden="true" />
                    {t("prev")}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={safePage >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    className="rounded-xl"
                  >
                    {t("next")}
                    <ChevronRight className="size-4" aria-hidden="true" />
                  </Button>
                </div>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
