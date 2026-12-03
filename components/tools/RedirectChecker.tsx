"use client";

import {
  checkRedirectAndCanonical,
  type RedirectCheckResult,
} from "@/actions/redirect-check";
import { Button } from "@/components/ui/button";
import { Link as I18nLink, useRouter } from "@/i18n/routing";
import { trackEvent } from "@/lib/analytics";
import { stageUrlsForSubmission } from "@/lib/handoff";
import {
  loadIndexNowProfiles,
  type IndexNowProfile,
} from "@/lib/indexnow-profile";
import { copyText } from "@/lib/seo-tools";
import {
  ArrowDown,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  Loader2,
  Search,
  Send,
  TriangleAlert,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

type CheckState = "idle" | "loading" | "done" | "error";

function statusBadgeClass(status: number): string {
  if (status >= 200 && status < 300) {
    return "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-200";
  }
  if (status === 301 || status === 308) {
    return "border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-500/30 dark:bg-blue-500/15 dark:text-blue-200";
  }
  if (status >= 300 && status < 400) {
    return "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-200";
  }
  return "border-red-200 bg-red-50 text-red-700 dark:border-red-500/30 dark:bg-red-500/15 dark:text-red-200";
}

export default function RedirectChecker() {
  const t = useTranslations("Tools.redirectChecker");
  const tCommon = useTranslations("Tools.common");
  const router = useRouter();

  const [url, setUrl] = useState("");
  const [savedProfiles, setSavedProfiles] = useState<IndexNowProfile[]>([]);
  const [state, setState] = useState<CheckState>("idle");
  const [result, setResult] = useState<Extract<
    RedirectCheckResult,
    { success: true }
  > | null>(null);
  const [errorMessage, setErrorMessage] = useState("");
  const [copiedUrl, setCopiedUrl] = useState(false);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const { profiles } = loadIndexNowProfiles();
      setSavedProfiles(profiles);
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = url.trim();
    if (!trimmed) return;

    setState("loading");
    setResult(null);
    setErrorMessage("");
    setCopiedUrl(false);

    const formData = new FormData();
    formData.set("url", trimmed);

    try {
      const response = await checkRedirectAndCanonical(formData);
      if (!response.success) {
        setState("error");
        setErrorMessage(t(`errors.${response.errorCode}`));
        trackEvent({
          name: "tool_used",
          toolId: "redirectChecker",
          action: "failed",
        });
        return;
      }

      setResult(response);
      setState("done");
      trackEvent({
        name: "tool_used",
        toolId: "redirectChecker",
        action: response.diagnostics.readyForIndexNow ? "ready" : "issues_found",
        value: response.redirectCount,
      });
    } catch {
      setState("error");
      setErrorMessage(t("errors.fetch_failed"));
    }
  };

  const handleSendToSubmitter = () => {
    const target = result?.diagnostics.recommendedSubmitUrl;
    if (!target) return;
    if (stageUrlsForSubmission([target])) {
      trackEvent({
        name: "tool_handoff",
        toolId: "redirectChecker",
        action: "open_submitter",
        value: 1,
      });
      router.push("/");
    }
  };

  const handleCopyCanonical = async () => {
    const target =
      result?.diagnostics.recommendedSubmitUrl ?? result?.finalUrl ?? "";
    if (!target) return;
    const ok = await copyText(target);
    if (ok) setCopiedUrl(true);
  };

  const totalDurationMs =
    result?.hops.reduce((sum, hop) => sum + hop.durationMs, 0) ?? 0;

  return (
    <div className="space-y-6">
      <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-950/80 sm:p-8">
        <h2 className="font-heading text-xl font-semibold text-slate-950 dark:text-white">
          {t("formTitle")}
        </h2>
        <p className="mt-2 text-sm leading-6 text-slate-600 dark:text-slate-300">
          {t("formHelp")}
        </p>

        {savedProfiles.length > 0 && (
          <div className="mt-4 flex flex-wrap items-center gap-2">
            {savedProfiles.map((profile) => (
              <button
                key={profile.host}
                type="button"
                onClick={() => setUrl(`https://${profile.host}/`)}
                className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1 font-mono text-xs text-slate-700 transition-colors hover:border-blue-300 hover:bg-blue-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              >
                https://{profile.host}/
              </button>
            ))}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-5 space-y-3">
          <label
            htmlFor="redirect-check-url"
            className="block text-sm font-medium text-slate-800 dark:text-slate-200"
          >
            {t("urlLabel")}
          </label>
          <div className="flex flex-col gap-3 sm:flex-row">
            <input
              id="redirect-check-url"
              type="text"
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              placeholder={t("urlPlaceholder")}
              required
              disabled={state === "loading"}
              className="flex-1 rounded-xl border border-slate-300 bg-white/90 px-4 py-3 font-mono text-sm text-slate-900 placeholder-slate-400 shadow-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-200/70 dark:border-slate-800 dark:bg-slate-950/80 dark:text-slate-100 dark:placeholder-slate-600 dark:focus:ring-blue-900/40"
            />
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
          </div>
        </form>

        {state === "error" && (
          <p
            aria-live="polite"
            className="mt-4 rounded-2xl border border-red-200 bg-red-50/80 px-4 py-3 text-sm text-red-800 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200"
          >
            {errorMessage}
          </p>
        )}
      </section>

      {state === "done" && result && (
        <>
          <section
            className={`rounded-3xl border p-6 shadow-sm ${
              result.diagnostics.readyForIndexNow &&
              result.diagnostics.issues.length === 0
                ? "border-emerald-200 bg-emerald-50/70 dark:border-emerald-500/30 dark:bg-emerald-500/10"
                : result.diagnostics.readyForIndexNow
                ? "border-amber-200 bg-amber-50/70 dark:border-amber-500/30 dark:bg-amber-500/10"
                : "border-red-200 bg-red-50/70 dark:border-red-500/30 dark:bg-red-500/10"
            }`}
          >
            <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex items-start gap-3">
                {result.diagnostics.readyForIndexNow &&
                result.diagnostics.issues.length === 0 ? (
                  <CheckCircle2
                    className="mt-0.5 size-6 shrink-0 text-emerald-600 dark:text-emerald-300"
                    aria-hidden="true"
                  />
                ) : (
                  <TriangleAlert
                    className="mt-0.5 size-6 shrink-0 text-amber-600 dark:text-amber-300"
                    aria-hidden="true"
                  />
                )}
                <div>
                  <h2 className="font-heading text-lg font-semibold text-slate-950 dark:text-white">
                    {result.diagnostics.readyForIndexNow
                      ? result.diagnostics.issues.length === 0
                        ? t("verdict.clean")
                        : t("verdict.readyWithWarnings")
                      : t("verdict.notReady")}
                  </h2>
                  <p className="mt-1 text-sm text-slate-700 dark:text-slate-300">
                    {t("summaryLine", {
                      status: result.finalStatus,
                      redirects: result.redirectCount,
                      ms: totalDurationMs,
                    })}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleCopyCanonical}
                  className="rounded-xl bg-white/80 dark:bg-slate-900"
                >
                  {copiedUrl ? (
                    <Check className="size-4 text-emerald-600" aria-hidden="true" />
                  ) : (
                    <Copy className="size-4" aria-hidden="true" />
                  )}
                  {copiedUrl ? tCommon("copied") : t("copyFinalUrl")}
                </Button>
                {result.diagnostics.recommendedSubmitUrl && (
                  <Button
                    type="button"
                    onClick={handleSendToSubmitter}
                    className="rounded-xl bg-blue-600 font-semibold text-white hover:bg-blue-700"
                  >
                    <Send className="size-4" aria-hidden="true" />
                    {t("submitCanonical")}
                  </Button>
                )}
              </div>
            </div>

            {result.diagnostics.issues.length > 0 && (
              <ul className="mt-4 list-disc space-y-1.5 border-t border-black/10 pt-4 pl-5 text-sm text-slate-800 dark:border-white/10 dark:text-slate-200">
                {result.diagnostics.issues.map((issue) => (
                  <li key={issue}>{t(`issues.${issue}`)}</li>
                ))}
              </ul>
            )}
          </section>

          <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-950/80">
            <h2 className="font-heading text-lg font-semibold text-slate-950 dark:text-white">
              {t("chainTitle", { count: result.hops.length })}
            </h2>
            <ol className="mt-5 space-y-3">
              {result.hops.map((hop, index) => (
                <li key={`${hop.hop}-${hop.url}`}>
                  <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-900/50">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-slate-500 dark:text-slate-400">
                        #{hop.hop}
                      </span>
                      <span
                        className={`inline-flex items-center rounded-full border px-2.5 py-0.5 font-mono text-xs font-semibold ${statusBadgeClass(
                          hop.status
                        )}`}
                      >
                        HTTP {hop.status}
                      </span>
                      <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                        {hop.durationMs} ms
                      </span>
                      {hop.server && (
                        <span className="rounded-md bg-slate-200/70 px-2 py-0.5 font-mono text-[11px] text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                          {hop.server}
                        </span>
                      )}
                    </div>
                    <p className="mt-2 break-all font-mono text-sm text-slate-900 dark:text-slate-100">
                      {hop.url}
                    </p>
                    {hop.location && (
                      <p className="mt-1.5 break-all font-mono text-xs text-blue-700 dark:text-blue-300">
                        Location: {hop.location}
                      </p>
                    )}
                    <div className="mt-2 flex flex-wrap gap-3 text-xs text-slate-500 dark:text-slate-400">
                      {hop.contentType && <span>Content-Type: {hop.contentType}</span>}
                      {hop.xRobotsTag && (
                        <span className="font-semibold text-amber-700 dark:text-amber-300">
                          X-Robots-Tag: {hop.xRobotsTag}
                        </span>
                      )}
                      {hop.cacheControl && <span>Cache-Control: {hop.cacheControl}</span>}
                    </div>
                  </div>
                  {index < result.hops.length - 1 && (
                    <div className="flex justify-center py-1 text-slate-400">
                      <ArrowDown className="size-4" aria-hidden="true" />
                    </div>
                  )}
                </li>
              ))}
            </ol>
          </section>

          <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-950/80">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-heading text-lg font-semibold text-slate-950 dark:text-white">
                {t("signalsTitle")}
              </h2>
              <I18nLink
                href={`/tools/robots-txt-checker?url=${encodeURIComponent(result.finalUrl)}`}
                onClick={() =>
                  trackEvent({
                    name: "tool_handoff",
                    toolId: "redirectChecker",
                    action: "open_tool",
                    value: 1,
                  })
                }
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-600 hover:underline dark:text-blue-300"
              >
                {t("checkRobotsLink")}
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </I18nLink>
            </div>

            <dl className="mt-4 grid gap-4 sm:grid-cols-2">
              <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-900/50">
                <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  {t("signals.effectiveCanonical")}
                </dt>
                <dd className="mt-1.5 break-all font-mono text-xs text-slate-900 dark:text-slate-100">
                  {result.signals.effectiveCanonical ?? t("signals.none")}
                </dd>
                {result.signals.effectiveCanonical && (
                  <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-400">
                    {result.signals.canonicalMatchesFinal
                      ? t("signals.canonicalSelf")
                      : t("signals.canonicalDifferent")}
                  </p>
                )}
              </div>

              <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-900/50">
                <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  {t("signals.indexability")}
                </dt>
                <dd className="mt-1.5 text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {result.signals.hasNoindex
                    ? t("signals.noindexBlocked")
                    : t("signals.indexable")}
                </dd>
                <p className="mt-1 font-mono text-xs text-slate-600 dark:text-slate-400">
                  {result.signals.xRobotsTag
                    ? `X-Robots-Tag: ${result.signals.xRobotsTag}`
                    : result.signals.metaRobots.length > 0
                    ? `meta robots: ${result.signals.metaRobots.join(", ")}`
                    : t("signals.noRestrictions")}
                </p>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-900/50">
                <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  {t("signals.pageTitle")}
                </dt>
                <dd className="mt-1.5 text-sm text-slate-900 dark:text-slate-100">
                  {result.signals.title ?? t("signals.none")}
                </dd>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-900/50">
                <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  {t("signals.httpCanonical")}
                </dt>
                <dd className="mt-1.5 break-all font-mono text-xs text-slate-900 dark:text-slate-100">
                  {result.signals.httpCanonical ?? t("signals.none")}
                </dd>
              </div>
            </dl>
          </section>
        </>
      )}
    </div>
  );
}
