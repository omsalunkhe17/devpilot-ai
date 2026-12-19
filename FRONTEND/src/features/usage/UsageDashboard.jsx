import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import api from "../../services/api.js";
import { Alert, Badge, EmptyState, Skeleton } from "../../components/UI.jsx";
import {
  IconArrowLeft,
  IconBarChart,
  IconClock,
  IconCpu,
  IconLayers,
  IconZap,
} from "../../components/Icons.jsx";

const formatNumber = (value = 0) =>
  new Intl.NumberFormat().format(Math.round(value));

const selectClasses =
  "h-9 rounded-lg border border-line bg-surface px-3 text-sm font-medium text-ink shadow-dp-xs outline-none transition hover:border-line-strong focus:border-[#4F46E5] focus:ring-2 focus:ring-[#4F46E5]/15";

function UsageDashboard() {
  const [range, setRange] = useState("30d");
  const [workspaceId, setWorkspaceId] = useState("");
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;

    const loadUsage = async () => {
      try {
        setLoading(true);
        setError("");

        const params = new URLSearchParams({ range });
        if (workspaceId) {
          params.set("workspaceId", workspaceId);
        }

        const response = await api.get(`/usage/summary?${params.toString()}`);

        if (!cancelled) {
          setSummary(response.data);
        }
      } catch (err) {
        if (!cancelled) {
          setError(
            err.response?.data?.message || "Failed to load usage analytics.",
          );
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    loadUsage();

    return () => {
      cancelled = true;
    };
  }, [range, workspaceId]);

  const maxDayTokens = Math.max(
    1,
    ...(summary?.byDay || []).map((item) => item.totalTokens || 0),
  );

  return (
    <div className="space-y-6 animate-dp-fade">
      {/* Header */}
      <div className="flex flex-col gap-4 border-b border-line pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-ink-secondary transition hover:text-ink"
          >
            <IconArrowLeft className="h-3.5 w-3.5" />
            <span>Back to workspaces</span>
          </Link>

          <h1 className="mt-2.5 text-2xl font-bold tracking-tight text-ink sm:text-3xl">
            AI Usage &amp; Tokens
          </h1>
          <p className="mt-1 text-sm text-ink-secondary">
            Track request volume, latency, and token consumption across your
            workspaces and models.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <select
            value={range}
            onChange={(event) => setRange(event.target.value)}
            aria-label="Date range filter"
            className={selectClasses}
          >
            <option value="7d">Last 7 days</option>
            <option value="30d">Last 30 days</option>
            <option value="all">All time</option>
          </select>

          <select
            value={workspaceId}
            onChange={(event) => setWorkspaceId(event.target.value)}
            aria-label="Workspace filter"
            className={selectClasses}
          >
            <option value="">All workspaces</option>
            {(summary?.workspaces || []).map((ws) => (
              <option key={ws._id} value={ws._id}>
                {ws.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Loading skeletons */}
      {loading && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[1, 2, 3, 4].map((i) => (
              <div
                key={i}
                className="rounded-2xl border border-line bg-surface p-5"
              >
                <Skeleton className="h-3.5 w-24" />
                <Skeleton className="mt-3 h-8 w-28" />
                <Skeleton className="mt-2 h-3 w-36" />
              </div>
            ))}
          </div>
          <div className="rounded-2xl border border-line bg-surface p-6">
            <Skeleton className="h-5 w-40" />
            <div className="mt-5 space-y-3">
              {[1, 2, 3, 4].map((i) => (
                <Skeleton key={i} className="h-4 w-full" />
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Error */}
      {!loading && error && <Alert variant="error">{error}</Alert>}

      {/* Content */}
      {!loading && !error && summary && (
        <>
          {/* Summary KPI cards */}
          <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-2xl border border-line bg-surface p-5 shadow-dp-xs">
              <div className="flex items-center justify-between">
                <p className="text-xs font-medium text-ink-secondary">
                  Total AI Requests
                </p>
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-subtle text-ink-secondary">
                  <IconZap className="h-4 w-4" />
                </span>
              </div>
              <p className="mt-3 text-2xl font-bold tracking-tight text-ink tabular-nums">
                {formatNumber(summary.totals.totalRequests)}
              </p>
              <p className="mt-1.5 inline-flex items-center gap-1 text-xs text-ink-muted">
                <IconClock className="h-3 w-3" />
                Avg latency {summary.totals.avgDurationMs} ms
              </p>
            </div>

            <div className="rounded-2xl border border-line bg-surface p-5 shadow-dp-xs">
              <div className="flex items-center justify-between">
                <p className="text-xs font-medium text-ink-secondary">
                  Input Tokens
                </p>
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--blue-soft)] text-[var(--blue-text)]">
                  <IconLayers className="h-4 w-4" />
                </span>
              </div>
              <p className="mt-3 text-2xl font-bold tracking-tight text-ink tabular-nums">
                {formatNumber(summary.totals.totalPromptTokens)}
              </p>
              <p className="mt-1.5 text-xs text-ink-muted">
                Prompt &amp; RAG context tokens
              </p>
            </div>

            <div className="rounded-2xl border border-line bg-surface p-5 shadow-dp-xs">
              <div className="flex items-center justify-between">
                <p className="text-xs font-medium text-ink-secondary">
                  Output Tokens
                </p>
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--teal-soft)] text-[var(--teal-text)]">
                  <IconCpu className="h-4 w-4" />
                </span>
              </div>
              <p className="mt-3 text-2xl font-bold tracking-tight text-ink tabular-nums">
                {formatNumber(summary.totals.totalCompletionTokens)}
              </p>
              <p className="mt-1.5 text-xs text-ink-muted">
                Generated completion tokens
              </p>
            </div>

            <div className="rounded-2xl border border-line bg-surface p-5 shadow-dp-xs">
              <div className="flex items-center justify-between">
                <p className="text-xs font-medium text-ink-secondary">
                  Total Tokens
                </p>
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--brand-soft)] text-[var(--brand-text)]">
                  <IconBarChart className="h-4 w-4" />
                </span>
              </div>
              <p className="mt-3 text-2xl font-bold tracking-tight text-[#4F46E5] tabular-nums dark:text-[#818CF8]">
                {formatNumber(summary.totals.totalTokens)}
              </p>
              <p className="mt-1.5 text-xs text-ink-muted">
                {summary.pricingConfigured
                  ? `Est. cost: $${summary.totals.estimatedCostUsd.toFixed(4)} (estimate)`
                  : "Configure AI_*_COST_PER_1M_TOKENS for cost"}
              </p>
            </div>
          </section>

          {summary.totals.estimatedRequestCount > 0 && (
            <Alert variant="warning">
              <span className="text-xs">
                <strong>Note:</strong> {summary.totals.estimatedRequestCount}{" "}
                request(s) used estimated token counts because exact provider
                usage was not returned on those streams.
              </span>
            </Alert>
          )}

          {/* Usage over time */}
          <section className="rounded-2xl border border-line bg-surface p-6 shadow-dp-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-ink">
                  Usage over time
                </h2>
                <p className="mt-0.5 text-xs text-ink-secondary">
                  Daily total tokens consumed during the selected period.
                </p>
              </div>
              {summary.byDay.length > 0 && (
                <Badge variant="neutral">
                  {summary.byDay.length} active{" "}
                  {summary.byDay.length === 1 ? "day" : "days"}
                </Badge>
              )}
            </div>

            {summary.byDay.length === 0 ? (
              <EmptyState
                className="mt-5"
                icon={<IconBarChart className="h-5 w-5" />}
                title="No usage recorded yet"
                description="Ask questions in any workspace to start tracking token consumption here."
              />
            ) : (
              <div className="mt-5 space-y-3">
                {summary.byDay.map((day) => {
                  const pct = Math.max(
                    3,
                    Math.round((day.totalTokens / maxDayTokens) * 100),
                  );
                  return (
                    <div
                      key={day.date}
                      className="group flex items-center gap-2 text-xs sm:gap-3"
                    >
                      <span className="w-20 shrink-0 font-mono text-[11px] text-ink-secondary sm:w-24">
                        {day.date}
                      </span>
                      <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-subtle">
                        <div
                          className="h-full rounded-full bg-[#2563EB] transition-all duration-300 group-hover:bg-[#4F46E5] dark:bg-[#3B82F6] dark:group-hover:bg-[#6366F1]"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <span className="w-20 shrink-0 text-right font-medium text-ink tabular-nums sm:w-28">
                        {formatNumber(day.totalTokens)} tok
                      </span>
                      <span className="hidden w-16 shrink-0 text-right text-ink-muted tabular-nums sm:inline">
                        {day.requests} req
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Breakdown tables */}
          <section className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <div className="rounded-2xl border border-line bg-surface p-6 shadow-dp-xs">
              <h2 className="text-base font-semibold text-ink">
                Usage by workspace
              </h2>
              <p className="mt-0.5 text-xs text-ink-secondary">
                Breakdown of requests and tokens per project workspace.
              </p>

              {summary.byWorkspace.length === 0 ? (
                <p className="mt-5 rounded-xl border border-dashed border-line-strong p-5 text-center text-sm text-ink-secondary">
                  No workspace usage recorded yet.
                </p>
              ) : (
                <div className="dp-scroll mt-4 overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-line text-xs font-medium uppercase tracking-wide text-ink-secondary">
                      <tr>
                        <th className="py-2.5 pr-3">Workspace</th>
                        <th className="px-3 py-2.5 text-right">Requests</th>
                        <th className="py-2.5 pl-3 text-right">Total Tokens</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {summary.byWorkspace.map((row) => (
                        <tr
                          key={row.workspaceId}
                          className="transition-colors hover:bg-subtle/50"
                        >
                          <td className="py-3 pr-3 font-medium text-ink">
                            {row.workspaceName}
                          </td>
                          <td className="px-3 py-3 text-right text-ink-secondary tabular-nums">
                            {formatNumber(row.requests)}
                          </td>
                          <td className="py-3 pl-3 text-right font-semibold text-ink tabular-nums">
                            {formatNumber(row.totalTokens)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="rounded-2xl border border-line bg-surface p-6 shadow-dp-xs">
              <h2 className="text-base font-semibold text-ink">
                Usage by model
              </h2>
              <p className="mt-0.5 text-xs text-ink-secondary">
                Token split across input and output per LLM model.
              </p>

              {summary.byModel.length === 0 ? (
                <p className="mt-5 rounded-xl border border-dashed border-line-strong p-5 text-center text-sm text-ink-secondary">
                  No model usage recorded yet.
                </p>
              ) : (
                <div className="dp-scroll mt-4 overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-line text-xs font-medium uppercase tracking-wide text-ink-secondary">
                      <tr>
                        <th className="py-2.5 pr-3">Model</th>
                        <th className="px-3 py-2.5 text-right">
                          Input / Output
                        </th>
                        <th className="py-2.5 pl-3 text-right">Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {summary.byModel.map((row) => (
                        <tr
                          key={row.model}
                          className="transition-colors hover:bg-subtle/50"
                        >
                          <td className="py-3 pr-3">
                            <span className="rounded-md border border-line bg-subtle px-2 py-0.5 font-mono text-xs text-ink">
                              {row.model}
                            </span>
                          </td>
                          <td className="px-3 py-3 text-right text-xs text-ink-secondary tabular-nums">
                            {formatNumber(row.promptTokens)} /{" "}
                            {formatNumber(row.completionTokens)}
                          </td>
                          <td className="py-3 pl-3 text-right font-semibold text-ink tabular-nums">
                            {formatNumber(row.totalTokens)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </section>
        </>
      )}
    </div>
  );
}

export default UsageDashboard;
