"use client";

import {
  checkRobotsAndAiCrawlers,
  type RobotsCheckResult,
} from "@/actions/robots-check";
import { Button } from "@/components/ui/button";
import { Link as I18nLink } from "@/i18n/routing";
import { trackEvent } from "@/lib/analytics";
import {
  evaluateAllCrawlers,
  parseRobotsTxt,
  type CrawlerAccessVerdict,
} from "@/lib/diagnostic-tools";
import {
  loadIndexNowProfiles,
  type IndexNowProfile,
} from "@/lib/indexnow-profile";
import { copyText } from "@/lib/seo-tools";
import {
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  FileCode2,
  Globe,
  Loader2,
  Search,
  ShieldAlert,
  XCircle,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useMemo, useState } from "react";

type Mode = "live" | "paste";
type CheckState = "idle" | "loading" | "done" | "error";

const SAMPLE_ROBOTS = `User-agent: *
Allow: /
Disallow: /admin/

User-agent: OAI-SearchBot
Allow: /

User-agent: GPTBot
Disallow: /

Sitemap: https://www.example.com/sitemap.xml`;

export default function RobotsTxtChecker() {
  const t = useTranslations("Tools.robotsTxtChecker");
  const tCommon = useTranslations("Tools.common");

  const [mode, setMode] = useState<Mode>("live");
  const [target, setTarget] = useState("");
  const [testPath, setTestPath] = useState("/");
  const [pastedRobots, setPastedRobots] = useState("");
  const [savedProfiles, setSavedProfiles] = useState<IndexNowProfile[]>([]);
  const [state, setState] = useState<CheckState>("idle");
  const [result, setResult] = useState<Extract<
    RobotsCheckResult,
    { success: true }
  > | null>(null);
  const [errorMessage, setErrorMessage] = useState("");
  const [copiedRaw, setCopiedRaw] = useState(false);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const { profiles } = loadIndexNowProfiles();
      setSavedProfiles(profiles);
      const params = new URLSearchParams(window.location.search);
      const preset = params.get("url")?.trim();
      if (preset) {
        setTarget(preset);
        setMode("live");
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  // Re-evaluate path locally whenever testPath or pasted content changes
  const activeRobotsText =
    mode === "paste" ? pastedRobots : result?.robotsPreview ?? "";

  const liveParsed = useMemo(() => {
    if (mode === "paste") {
      return parseRobotsTxt(pastedRobots);
    }
    if (!result) return null;
    return parseRobotsTxt(result.robotsFound ? result.robotsPreview : "");
  }, [mode, pastedRobots, result]);

  const verdicts: CrawlerAccessVerdict[] = useMemo(() => {
    if (!liveParsed) return [];
    return evaluateAllCrawlers(liveParsed, testPath || "/");
  }, [liveParsed, testPath]);

  const sitemaps = useMemo(() => {
    if (mode === "paste") return liveParsed?.sitemaps ?? [];
    return result?.sitemaps ?? [];
  }, [liveParsed, mode, result]);

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = target.trim();
    if (!trimmed) return;

    setState("loading");
    setResult(null);
    setErrorMessage("");
    setCopiedRaw(false);

    const formData = new FormData();
    formData.set("target", trimmed);
    formData.set("testPath", testPath.trim());

    try {
      const response = await checkRobotsAndAiCrawlers(formData);
      if (!response.success) {
        setState("error");
        setErrorMessage(t(`errors.${response.errorCode}`));
        trackEvent({
          name: "tool_used",
          toolId: "robotsTxtChecker",
          action: "failed",
        });
        return;
      }

      setResult(response);
      setTestPath(response.testPath);
      setState("done");
      const blockedSearchCount = response.verdicts.filter(
        (v) => v.crawler.category !== "ai_training" && !v.allowed
      ).length;
      trackEvent({
        name: "tool_used",
        toolId: "robotsTxtChecker",
        action: blockedSearchCount > 0 ? "search_blocked" : "ready",
        value: blockedSearchCount,
      });
    } catch {
      setState("error");
      setErrorMessage(t("errors.fetch_failed"));
    }
  };

  const handleCopyRaw = async () => {
    if (!activeRobotsText) return;
    const ok = await copyText(activeRobotsText);
    if (ok) setCopiedRaw(true);
  };

  const showResults =
    (mode === "live" && state === "done" && result !== null) ||
    (mode === "paste" && pastedRobots.trim().length > 0);

  return (
    <div className="space-y-6">
      <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-950/80 sm:p-8">
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-4 dark:border-slate-800">
          <button
            type="button"
            onClick={() => {
              setMode("live");
              setErrorMessage("");
            }}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition-colors ${
              mode === "live"
                ? "bg-blue-600 text-white shadow-sm"
                : "bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
            }`}
          >
            <Globe className="size-4" aria-hidden="true" />
            {t("tabs.live")}
          </button>
          <button
            type="button"
            onClick={() => {
              setMode("paste");
              setErrorMessage("");
            }}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition-colors ${
              mode === "paste"
                ? "bg-blue-600 text-white shadow-sm"
                : "bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
            }`}
          >
            <FileCode2 className="size-4" aria-hidden="true" />
            {t("tabs.paste")}
          </button>
        </div>

        {mode === "live" ? (
          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            {savedProfiles.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                {savedProfiles.map((profile) => (
                  <button
                    key={profile.host}
                    type="button"
                    onClick={() => setTarget(`https://${profile.host}`)}
                    className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1 font-mono text-xs text-slate-700 transition-colors hover:border-blue-300 hover:bg-blue-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                  >
                    {profile.host}
                  </button>
                ))}
              </div>
            )}

            <div className="grid gap-4 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,0.8fr)]">
              <div>
                <label
                  htmlFor="robots-target"
                  className="mb-1.5 block text-sm font-medium text-slate-800 dark:text-slate-200"
                >
                  {t("targetLabel")}
                </label>
                <input
                  id="robots-target"
                  type="text"
                  value={target}
                  onChange={(event) => setTarget(event.target.value)}
                  placeholder={t("targetPlaceholder")}
                  required
                  disabled={state === "loading"}
                  className="w-full rounded-xl border border-slate-300 bg-white/90 px-4 py-3 font-mono text-sm text-slate-900 placeholder-slate-400 shadow-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-200/70 dark:border-slate-800 dark:bg-slate-950/80 dark:text-slate-100 dark:placeholder-slate-600"
                />
              </div>

              <div>
                <label
                  htmlFor="robots-test-path"
                  className="mb-1.5 block text-sm font-medium text-slate-800 dark:text-slate-200"
                >
                  {t("pathLabel")}
                </label>
                <input
                  id="robots-test-path"
                  type="text"
                  value={testPath}
                  onChange={(event) => setTestPath(event.target.value)}
                  placeholder="/blog/post"
                  disabled={state === "loading"}
                  className="w-full rounded-xl border border-slate-300 bg-white/90 px-4 py-3 font-mono text-sm text-slate-900 placeholder-slate-400 shadow-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-200/70 dark:border-slate-800 dark:bg-slate-950/80 dark:text-slate-100 dark:placeholder-slate-600"
                />
              </div>
            </div>

            <Button
              type="submit"
              disabled={state === "loading"}
              className="h-11 rounded-xl bg-blue-600 px-6 font-semibold text-white hover:bg-blue-700"
            >
              {state === "loading" ? (
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              ) : (
                <Search className="size-4" aria-hidden="true" />
              )}
              {state === "loading" ? t("checking") : t("checkButton")}
            </Button>
          </form>
        ) : (
          <div className="mt-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="robots-paste-textarea"
                className="text-sm font-medium text-slate-800 dark:text-slate-200"
              >
                {t("pasteLabel")}
              </label>
              <button
                type="button"
                onClick={() => setPastedRobots(SAMPLE_ROBOTS)}
                className="text-xs font-semibold text-blue-600 hover:underline dark:text-blue-300"
              >
                {t("loadSample")}
              </button>
            </div>
            <textarea
              id="robots-paste-textarea"
              rows={8}
              value={pastedRobots}
              onChange={(event) => setPastedRobots(event.target.value)}
              placeholder={SAMPLE_ROBOTS}
              className="w-full rounded-xl border border-slate-300 bg-white/90 px-4 py-3 font-mono text-xs text-slate-900 placeholder-slate-400 shadow-sm focus:border-blue-500 focus:outline-none dark:border-slate-800 dark:bg-slate-950/80 dark:text-slate-100"
            />
          </div>
        )}

        {state === "error" && (
          <p
            aria-live="polite"
            className="mt-4 rounded-2xl border border-red-200 bg-red-50/80 px-4 py-3 text-sm text-red-800 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200"
          >
            {errorMessage}
          </p>
        )}
      </section>

      {showResults && (
        <>
          {mode === "live" && result && (
            <section className="grid gap-4 sm:grid-cols-3">
              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-950/80">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  /robots.txt
                </p>
                <p className="mt-2 font-heading text-2xl font-semibold text-slate-950 dark:text-white">
                  {result.robotsFound
                    ? `HTTP ${result.robotsStatus}`
                    : t("notFound")}
                </p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  {result.robotsFound
                    ? t("robotsMeta", {
                        groups: result.groupCount,
                        bytes: result.robotsByteLength.toLocaleString(),
                      })
                    : t("robotsDefaultAllow")}
                </p>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-950/80">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  {t("sitemapsDeclared")}
                </p>
                <p className="mt-2 font-heading text-2xl font-semibold text-slate-950 dark:text-white">
                  {sitemaps.length}
                </p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  {sitemaps.length > 0
                    ? t("sitemapsReady")
                    : t("sitemapsMissing")}
                </p>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-950/80">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  /llms.txt
                </p>
                <p className="mt-2 font-heading text-2xl font-semibold text-slate-950 dark:text-white">
                  {result.llmsTxt.found ? t("llmsFound") : t("notFound")}
                </p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  {result.llmsTxt.found
                    ? t("llmsMeta", {
                        sections: result.llmsTxt.sectionCount,
                        links: result.llmsTxt.linkCount,
                      })
                    : t("llmsMissingHint")}
                </p>
                {result.llmsTxt.found && result.llmsTxt.blockedByRobots && (
                  <p className="mt-2 flex items-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-300">
                    <ShieldAlert className="size-3.5 shrink-0" aria-hidden="true" />
                    {t("llmsBlockedWarning")}
                  </p>
                )}
              </div>
            </section>
          )}

          <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-950/80">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="font-heading text-lg font-semibold text-slate-950 dark:text-white">
                  {t("matrixTitle")}
                </h2>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  {t("matrixSubtitle")}
                </p>
              </div>

              <div className="flex items-center gap-2">
                <label
                  htmlFor="robots-live-path"
                  className="text-xs font-medium text-slate-600 dark:text-slate-300"
                >
                  {t("testPathInline")}
                </label>
                <input
                  id="robots-live-path"
                  type="text"
                  value={testPath}
                  onChange={(event) => setTestPath(event.target.value)}
                  className="w-48 rounded-xl border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            <div className="mt-5 overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-800">
              <table className="w-full min-w-[640px] border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/80 text-xs uppercase tracking-wide text-slate-600 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-300">
                    <th scope="col" className="px-4 py-3 font-semibold">
                      {t("table.crawler")}
                    </th>
                    <th scope="col" className="px-4 py-3 font-semibold">
                      {t("table.purpose")}
                    </th>
                    <th scope="col" className="px-4 py-3 font-semibold">
                      {t("table.status")}
                    </th>
                    <th scope="col" className="px-4 py-3 font-semibold">
                      {t("table.matchedRule")}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {verdicts.map((item) => (
                    <tr
                      key={item.crawler.id}
                      className="hover:bg-slate-50/70 dark:hover:bg-slate-900/40"
                    >
                      <td className="px-4 py-3">
                        <span className="font-mono text-sm font-semibold text-slate-950 dark:text-white">
                          {item.crawler.userAgent}
                        </span>
                        <span className="block text-xs text-slate-500 dark:text-slate-400">
                          {item.crawler.operator}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <span className="inline-flex rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                          {t(`categories.${item.crawler.category}`)}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        {item.allowed ? (
                          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-200">
                            <CheckCircle2 className="size-3.5" aria-hidden="true" />
                            {t("allowed")}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 rounded-full border border-red-200 bg-red-50 px-2.5 py-0.5 text-xs font-semibold text-red-700 dark:border-red-500/30 dark:bg-red-500/15 dark:text-red-200">
                            <XCircle className="size-3.5" aria-hidden="true" />
                            {t("blocked")}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-600 dark:text-slate-300">
                        {item.matchedRule ? (
                          <span>
                            [{item.matchedUserAgent}]{" "}
                            {item.matchedRule.type === "allow"
                              ? "Allow"
                              : "Disallow"}
                            : {item.matchedRule.pattern}
                          </span>
                        ) : (
                          <span className="text-slate-400">
                            {item.matchedUserAgent
                              ? `[${item.matchedUserAgent}] ${t("defaultAllow")}`
                              : t("defaultAllow")}
                          </span>
                        )}
                        {item.crawlDelay !== null && (
                          <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-[11px] dark:bg-slate-800">
                            Crawl-delay: {item.crawlDelay}s
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {sitemaps.length > 0 && (
            <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-950/80">
              <h2 className="font-heading text-lg font-semibold text-slate-950 dark:text-white">
                {t("discoveredSitemapsTitle")}
              </h2>
              <ul className="mt-4 space-y-2.5">
                {sitemaps.map((sitemapUrl) => (
                  <li
                    key={sitemapUrl}
                    className="flex flex-col gap-2 rounded-2xl border border-slate-200 bg-slate-50/70 px-4 py-3 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800 dark:bg-slate-900/50"
                  >
                    <span className="break-all font-mono text-xs text-slate-800 dark:text-slate-200">
                      {sitemapUrl}
                    </span>
                    <I18nLink
                      href={`/tools/sitemap-viewer?url=${encodeURIComponent(sitemapUrl)}`}
                      onClick={() =>
                        trackEvent({
                          name: "tool_handoff",
                          toolId: "robotsTxtChecker",
                          action: "open_tool",
                          value: 1,
                        })
                      }
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-blue-700"
                    >
                      {t("inspectSitemap")}
                      <ArrowRight className="size-3.5" aria-hidden="true" />
                    </I18nLink>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {mode === "live" && result?.robotsFound && result.robotsPreview && (
            <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-950/80">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-heading text-base font-semibold text-slate-950 dark:text-white">
                  {t("rawRobotsTitle")}
                </h2>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleCopyRaw}
                  className="rounded-xl"
                >
                  {copiedRaw ? (
                    <Check className="size-4 text-emerald-600" aria-hidden="true" />
                  ) : (
                    <Copy className="size-4" aria-hidden="true" />
                  )}
                  {copiedRaw ? tCommon("copied") : tCommon("copy")}
                </Button>
              </div>
              <pre className="mt-4 max-h-80 overflow-auto rounded-2xl border border-slate-200 bg-slate-950 p-4 font-mono text-xs leading-relaxed text-slate-100 dark:border-slate-800">
                {result.robotsPreview}
              </pre>
            </section>
          )}
        </>
      )}
    </div>
  );
}
