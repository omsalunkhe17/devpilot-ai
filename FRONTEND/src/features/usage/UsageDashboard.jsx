import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import api from "../../services/api.js";

const formatNumber = (value = 0) =>
  new Intl.NumberFormat().format(Math.round(value));

function UsageDashboard() {
  const [range, setRange] = useState("30d");
  const [workspaceId, setWorkspaceId] = useState("");
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const fetchUsage = useCallback(async () => {
    try {
      setLoading(true);
      setError("");

      const params = new URLSearchParams({ range });
      if (workspaceId) {
        params.set("workspaceId", workspaceId);
      }

      const response = await api.get(`/usage/summary?${params.toString()}`);
      setSummary(response.data);
    } catch (err) {
      setError(
        err.response?.data?.message || "Failed to load usage analytics.",
      );
    } finally {
      setLoading(false);
    }
  }, [range, workspaceId]);

  useEffect(() => {
    fetchUsage();
  }, [fetchUsage]);

  const maxDayTokens = Math.max(
    1,
    ...(summary?.byDay || []).map((item) => item.totalTokens || 0),
  );

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <Link
            to="/"
            className="text-sm text-violet-400 hover:text-violet-300"
          >
            ← Back to workspaces
          </Link>
          <h1 className="mt-2 text-2xl font-bold text-white sm:text-3xl">
            AI Usage & Tokens
          </h1>
          <p className="mt-1 text-sm text-zinc-400">
            Token consumption across your workspaces and models.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <select
            value={range}
            onChange={(event) => setRange(event.target.value)}
            aria-label="Date range filter"
            className="rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm text-zinc-200 outline-none focus:border-violet-500"
          >
            <option value="7d">Last 7 days</option>
            <option value="30d">Last 30 days</option>
            <option value="all">All time</option>
          </select>

          <select
            value={workspaceId}
            onChange={(event) => setWorkspaceId(event.target.value)}
            aria-label="Workspace filter"
            className="rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm text-zinc-200 outline-none focus:border-violet-500"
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

      {loading && (
        <div className="rounded-2xl border border-zinc-800 bg-zinc-900 p-8 text-center text-sm text-zinc-400">
          Loading usage metrics...
        </div>
      )}

      {!loading && error && (
        <div className="rounded-2xl border border-red-500/20 bg-red-500/10 p-5 text-sm text-red-400">
          {error}
        </div>
      )}

      {!loading && !error && summary && (
        <>
          {/* Summary KPI cards */}
          <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-2xl border border-zinc-800 bg-zinc-900 p-5">
              <p className="text-xs font-medium uppercase tracking-wider text-zinc-400">
                Total AI Requests
              </p>
              <p className="mt-2 text-2xl font-bold text-white">
                {formatNumber(summary.totals.totalRequests)}
              </p>
              <p className="mt-1 text-xs text-zinc-500">
                Avg latency {summary.totals.avgDurationMs} ms
              </p>
            </div>

            <div className="rounded-2xl border border-zinc-800 bg-zinc-900 p-5">
              <p className="text-xs font-medium uppercase tracking-wider text-zinc-400">
                Input Tokens
              </p>
              <p className="mt-2 text-2xl font-bold text-white">
                {formatNumber(summary.totals.totalPromptTokens)}
              </p>
              <p className="mt-1 text-xs text-zinc-500">
                Prompt & context tokens
              </p>
            </div>

            <div className="rounded-2xl border border-zinc-800 bg-zinc-900 p-5">
              <p className="text-xs font-medium uppercase tracking-wider text-zinc-400">
                Output Tokens
              </p>
              <p className="mt-2 text-2xl font-bold text-white">
                {formatNumber(summary.totals.totalCompletionTokens)}
              </p>
              <p className="mt-1 text-xs text-zinc-500">
                Generated completion tokens
              </p>
            </div>

            <div className="rounded-2xl border border-zinc-800 bg-zinc-900 p-5">
              <p className="text-xs font-medium uppercase tracking-wider text-zinc-400">
                Total Tokens
              </p>
              <p className="mt-2 text-2xl font-bold text-violet-300">
                {formatNumber(summary.totals.totalTokens)}
              </p>
              <p className="mt-1 text-xs text-zinc-500">
                {summary.pricingConfigured
                  ? `Estimated cost: $${summary.totals.estimatedCostUsd.toFixed(4)} (estimate only)`
                  : "Set AI_*_COST_PER_1M_TOKENS for cost estimates"}
              </p>
            </div>
          </section>

          {summary.totals.estimatedRequestCount > 0 && (
            <p className="rounded-xl border border-yellow-500/20 bg-yellow-500/10 px-4 py-2.5 text-xs text-yellow-300">
              Note: {summary.totals.estimatedRequestCount} request(s) used
              estimated token counts because exact provider usage was not
              returned on those streams.
            </p>
          )}

          {/* Usage over time */}
          <section className="rounded-2xl border border-zinc-800 bg-zinc-900 p-6">
            <h2 className="text-lg font-semibold text-white">
              Usage over time
            </h2>
            <p className="mt-1 text-xs text-zinc-400">
              Daily total tokens consumed.
            </p>

            {summary.byDay.length === 0 ? (
              <p className="mt-5 rounded-xl border border-dashed border-zinc-700 p-6 text-center text-sm text-zinc-400">
                No AI usage recorded for this period yet.
              </p>
            ) : (
              <div className="mt-5 space-y-3">
                {summary.byDay.map((day) => {
                  const pct = Math.max(
                    4,
                    Math.round((day.totalTokens / maxDayTokens) * 100),
                  );
                  return (
                    <div
                      key={day.date}
                      className="flex items-center gap-3 text-xs"
                    >
                      <span className="w-24 shrink-0 text-zinc-400">
                        {day.date}
                      </span>
                      <div className="h-3 flex-1 overflow-hidden rounded-full bg-zinc-800">
                        <div
                          className="h-full rounded-full bg-violet-500"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <span className="w-28 shrink-0 text-right font-medium text-zinc-200">
                        {formatNumber(day.totalTokens)} tok
                      </span>
                      <span className="w-16 shrink-0 text-right text-zinc-500">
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
            <div className="rounded-2xl border border-zinc-800 bg-zinc-900 p-6">
              <h2 className="text-lg font-semibold text-white">
                Usage by workspace
              </h2>

              {summary.byWorkspace.length === 0 ? (
                <p className="mt-4 text-sm text-zinc-400">
                  No workspace usage recorded yet.
                </p>
              ) : (
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-zinc-800 text-xs text-zinc-400">
                      <tr>
                        <th className="py-2 pr-3 font-medium">Workspace</th>
                        <th className="py-2 px-3 text-right font-medium">
                          Requests
                        </th>
                        <th className="py-2 pl-3 text-right font-medium">
                          Total Tokens
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-800/70">
                      {summary.byWorkspace.map((row) => (
                        <tr key={row.workspaceId}>
                          <td className="py-2.5 pr-3 text-zinc-200">
                            {row.workspaceName}
                          </td>
                          <td className="py-2.5 px-3 text-right text-zinc-400">
                            {formatNumber(row.requests)}
                          </td>
                          <td className="py-2.5 pl-3 text-right font-medium text-zinc-200">
                            {formatNumber(row.totalTokens)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="rounded-2xl border border-zinc-800 bg-zinc-900 p-6">
              <h2 className="text-lg font-semibold text-white">
                Usage by model
              </h2>

              {summary.byModel.length === 0 ? (
                <p className="mt-4 text-sm text-zinc-400">
                  No model usage recorded yet.
                </p>
              ) : (
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-zinc-800 text-xs text-zinc-400">
                      <tr>
                        <th className="py-2 pr-3 font-medium">Model</th>
                        <th className="py-2 px-3 text-right font-medium">
                          Input / Output
                        </th>
                        <th className="py-2 pl-3 text-right font-medium">
                          Total
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-800/70">
                      {summary.byModel.map((row) => (
                        <tr key={row.model}>
                          <td className="py-2.5 pr-3 font-mono text-xs text-zinc-200">
                            {row.model}
                          </td>
                          <td className="py-2.5 px-3 text-right text-xs text-zinc-400">
                            {formatNumber(row.promptTokens)} /{" "}
                            {formatNumber(row.completionTokens)}
                          </td>
                          <td className="py-2.5 pl-3 text-right font-medium text-zinc-200">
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
