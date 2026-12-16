//-----------------------------------------------------------------------
// AI statistics data layer.
//
// Source: PostHog `events` — the AI's action proposals
// (case_agent.case_processed / case_skipped, actioned) and the human verdicts on
// them (case_agent.feedback_received). A server-side Rayfin Function runs the
// HogQL and returns per domain × month rows; the dev ?mock preview uses the
// embedded sample. See fetchAiRawStats().
//
// Keyed by managing agent (via the organisation slug → agent map) so the tab
// supports the same OpCo → Agent → Month hierarchy, filters and breakdown toggle
// as the Ticket tab. OpCo comes from the shared bridge mapping (AGENT_OPCO).
//
// Metric definitions (confirmed 2026-11-14):
//   AI Suggestion Rate   = distinct cases the AI proposed on that month
//                          ÷ cases opened that month (ticket source); capped 100%
//   Accepted             = accepted ÷ (accepted + edited + rejected)
//   Accepted With Edits  = edited   ÷ (accepted + edited + rejected)
//   Rejected             = rejected ÷ (accepted + edited + rejected)
// The in-progress current month is excluded (as the ticket side excludes
// incomplete months).
//-----------------------------------------------------------------------

import { useCallback, useEffect, useMemo, useState } from "react";
import type { RayfinClient } from "@microsoft/rayfin-client";
import { OPCOS, AGENT_OPCO } from "@/snapshot/mapping";
import { useTicketOpenedByAgentMonth, useTicketOpenedByOpcoMonth } from "@/data/case-data";
import { isMockMode } from "@/mock/config";
import { getRayfinClient } from "@/lib/rayfin-client";
import { SAMPLE_AI_ROWS, type AiStatRow } from "@/ai/mock";
import type { Filters, SeriesPoint } from "@/queries/case-management";
import type { AppFunctionsSchema } from "../../rayfin/functions/src/types";

export type { AiStatRow } from "@/ai/mock";

/**
 * organisation_slug → managing agent name (bridge agent names). Some slugs are
 * agent-level and roll up to their OpCo via AGENT_OPCO (daunton/faraday/hml →
 * Vegner). Slugs not listed are out of scope and dropped.
 */
export const SLUG_AGENT: Record<string, string> = {
    rr: "Rendall & Rittner",
    encore: "Encore",
    daunton: "Dauntons Soar",
    faraday: "Faraday Property Management Limited",
    hml: "HML PM Ltd",
};

/**
 * Raw AI stats rows. In the dev ?mock preview this returns the embedded sample;
 * deployed, it invokes the Rayfin Function (caseAiStats), which runs the HogQL
 * against PostHog server-side. The shapes are identical.
 */
async function fetchAiRawStats(): Promise<AiStatRow[]> {
    if (isMockMode()) return SAMPLE_AI_ROWS;
    const client = getRayfinClient() as RayfinClient<Record<string, never>, AppFunctionsSchema>;
    return client.functions.caseAiStats.invoke();
}

export type AiMetricId = "rate" | "accepted" | "edited" | "rejected";

export interface AiMetricMeta {
    id: AiMetricId;
    name: string;
    short: string;
    /** Preferred direction (drives the trend indicator colour); "neutral" = no judgement. */
    direction: "higher" | "lower" | "neutral";
    description: string;
}

/** The four AI cards, in display order. */
export const AI_METRICS: AiMetricMeta[] = [
    {
        id: "rate",
        name: "AI Suggestion Rate",
        short: "Suggestion Rate",
        direction: "higher",
        description:
            "Share of the month's cases that received an AI suggestion.\nCalculated as AI suggestions (accepted + edited + rejected) ÷ total cases opened that month.\nExpected to be low during early rollout.",
    },
    {
        id: "accepted",
        name: "Accepted",
        short: "Accepted",
        direction: "higher",
        description:
            "Share of reviewed AI suggestions accepted as-is.\nCalculated as accepted ÷ (accepted + edited + rejected).\nHigher is better.",
    },
    {
        id: "edited",
        name: "Accepted With Edits",
        short: "Accepted (edited)",
        direction: "higher",
        description:
            "Share of reviewed AI suggestions accepted after editing.\nCalculated as edited ÷ (accepted + edited + rejected).\nHigher is better.",
    },
    {
        id: "rejected",
        name: "Rejected",
        short: "Rejected",
        direction: "lower",
        description:
            "Share of reviewed AI suggestions rejected.\nCalculated as rejected ÷ (accepted + edited + rejected).\nLower is better.",
    },
];

/** Aggregated AI figures for one entity (agent/OpCo/all) in one month. */
export interface AiCell {
    /** Cases the AI polled/processed (informational — NOT where it offered a suggestion). */
    handledCases: number;
    accepted: number;
    edited: number;
    rejected: number;
    /** Cases opened that month (ticket source) — Suggestion Rate denominator; null if unknown. */
    opened: number | null;
    /** Suggestions (accepted+edited+rejected) counted only where opened is known — the rate numerator. */
    rateNum: number;
}

/** A metric's value for a cell, as a 0–1 fraction (or null when not computable). */
export function aiMetricValue(cell: AiCell | undefined, id: AiMetricId): number | null {
    if (!cell) return null;
    const reviewed = cell.accepted + cell.edited + cell.rejected;
    switch (id) {
        case "rate":
            // AI suggestions (accepted+edited+rejected) ÷ cases opened. Capped at 100%.
            return cell.opened && cell.opened > 0 ? Math.min(cell.rateNum / cell.opened, 1) : null;
        case "accepted":
            return reviewed > 0 ? cell.accepted / reviewed : null;
        case "edited":
            return reviewed > 0 ? cell.edited / reviewed : null;
        case "rejected":
            return reviewed > 0 ? cell.rejected / reviewed : null;
    }
}

/** Scope the metrics are computed over: all AI OpCos, one OpCo, or one agent. */
export type AiScope = { kind: "all" } | { kind: "opco"; opco: string } | { kind: "agent"; agent: string };

/** Verdict/proposal counts for one agent in one month (no denominator). */
interface AiCounts {
    handledCases: number;
    accepted: number;
    edited: number;
    rejected: number;
}

export interface AiModel {
    /** Sorted ISO months present in the data (excluding the current month). */
    months: string[];
    latestMonth: string | null;
    /** In-scope OpCos with tickets or AI data, in dashboard order (AI figures 0 where none). */
    opcos: string[];
    /** In-scope managing agents with tickets or AI data, ordered by OpCo then name. */
    agents: string[];
    /** Those agents grouped by OpCo. */
    agentsByOpco: Record<string, string[]>;
    /** Per-agent AI counts for a month. */
    cell: (agent: string, month: string) => AiCounts | undefined;
    /** Ticket cases opened — OpCo TOTAL (all agents), the Suggestion Rate denominator. */
    openedOpco: (opco: string, month: string) => number;
    /** Ticket cases opened for one managing agent. */
    openedAgent: (agent: string, month: string) => number;
}

/** Fold raw per-slug rows into per-(agent, month) counts; keep the ticket opened maps for denominators. */
export function buildModel(
    rows: AiStatRow[],
    openedByOpco: Record<string, Record<string, number>>,
    openedByAgent: Record<string, Record<string, number>>,
): AiModel {
    const byKey = new Map<string, AiCounts>();
    const monthSet = new Set<string>();
    const agentSet = new Set<string>();

    // Exclude the in-progress current month (partial), like the ticket side.
    const now = new Date();
    const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`;

    for (const r of rows) {
        const agent = SLUG_AGENT[r.domain];
        if (!agent || !AGENT_OPCO[agent]) continue; // out-of-scope org
        if (r.month >= currentMonth) continue; // drop the incomplete current month
        monthSet.add(r.month);
        agentSet.add(agent);
        const key = `${agent}|${r.month}`;
        const c = byKey.get(key) ?? { handledCases: 0, accepted: 0, edited: 0, rejected: 0 };
        c.handledCases += r.handled_cases;
        c.accepted += r.accepted;
        c.edited += r.edited;
        c.rejected += r.rejected;
        byKey.set(key, c);
    }

    const months = [...monthSet].sort();
    // Every in-scope OpCo and managing agent with ticket cases in the AI months is
    // listed, whether or not the AI has made suggestions there yet: their opened
    // counts come from the tickets and their AI figures are 0. That also makes the
    // Odevo-level Suggestion Rate a share of ALL OpCos' tickets.
    const hasOpened = (byMonth: Record<string, number> | undefined) => months.some((m) => (byMonth?.[m] ?? 0) > 0);
    for (const [agent, byMonth] of Object.entries(openedByAgent)) {
        if (AGENT_OPCO[agent] && hasOpened(byMonth)) agentSet.add(agent);
    }
    const agents = [...agentSet].sort(
        (a, b) => (AGENT_OPCO[a] ?? "").localeCompare(AGENT_OPCO[b] ?? "") || a.localeCompare(b),
    );
    const opcos = OPCOS.filter((o) => hasOpened(openedByOpco[o]) || agents.some((a) => AGENT_OPCO[a] === o));
    const agentsByOpco: Record<string, string[]> = {};
    for (const agent of agents) (agentsByOpco[AGENT_OPCO[agent]] ??= []).push(agent);

    return {
        months,
        latestMonth: months.length ? months[months.length - 1] : null,
        opcos,
        agents,
        agentsByOpco,
        cell: (agent, month) => byKey.get(`${agent}|${month}`),
        openedOpco: (opco, month) => openedByOpco[opco]?.[month] ?? 0,
        openedAgent: (agent, month) => openedByAgent[agent]?.[month] ?? 0,
    };
}

/** Scope for the current filters: agent → that agent; OpCo → that OpCo; else all. */
export function aiScope(filters: Filters): AiScope {
    if (filters.agent) return { kind: "agent", agent: filters.agent };
    if (filters.opco) return { kind: "opco", opco: filters.opco };
    return { kind: "all" };
}

function sumCounts(model: AiModel, agents: string[], month: string): AiCounts {
    const out: AiCounts = { handledCases: 0, accepted: 0, edited: 0, rejected: 0 };
    for (const a of agents) {
        const c = model.cell(a, month);
        if (!c) continue;
        out.handledCases += c.handledCases;
        out.accepted += c.accepted;
        out.edited += c.edited;
        out.rejected += c.rejected;
    }
    return out;
}

/**
 * Aggregate the AI figures for a scope in one month. The Suggestion Rate
 * denominator is the entity's TOTAL ticket cases opened:
 *   agent → that agent's opened; OpCo → the whole OpCo's opened (all agents,
 *   not just AI-covered ones); all → the sum across ALL listed OpCos, each
 *   counted only when it has a known opened that month (so an OpCo whose ticket
 *   month is missing — e.g. R&R after Sep — can't inflate the numerator).
 */
export function aiCell(model: AiModel, scope: AiScope, month: string): AiCell {
    if (scope.kind === "all") {
        const out: AiCell = { handledCases: 0, accepted: 0, edited: 0, rejected: 0, opened: null, rateNum: 0 };
        let anyOpened = false;
        for (const opco of model.opcos) {
            const counts = sumCounts(model, model.agentsByOpco[opco] ?? [], month);
            out.handledCases += counts.handledCases;
            out.accepted += counts.accepted;
            out.edited += counts.edited;
            out.rejected += counts.rejected;
            const opened = model.openedOpco(opco, month);
            if (opened > 0) {
                out.opened = (out.opened ?? 0) + opened;
                out.rateNum += counts.accepted + counts.edited + counts.rejected;
                anyOpened = true;
            }
        }
        if (!anyOpened) out.opened = null;
        return out;
    }
    const agents = scope.kind === "agent" ? [scope.agent] : model.agentsByOpco[scope.opco] ?? [];
    const counts = sumCounts(model, agents, month);
    const opened =
        scope.kind === "agent" ? model.openedAgent(scope.agent, month) : model.openedOpco(scope.opco, month);
    const reviewed = counts.accepted + counts.edited + counts.rejected;
    return { ...counts, opened: opened > 0 ? opened : null, rateNum: opened > 0 ? reviewed : 0 };
}

/** Monthly series of one metric for a scope (for the trend chart). */
export function aiTrendSeries(model: AiModel, scope: AiScope, metricId: AiMetricId): SeriesPoint[] {
    return model.months.map((m) => ({ date: m, value: aiMetricValue(aiCell(model, scope, m), metricId) }));
}

/** Shift an ISO "YYYY-MM-01" month string by `back` months (negative = forward). */
function shiftIsoMonth(month: string, back: number): string {
    const [y, m] = month.split("-").map(Number);
    const d = new Date(Date.UTC(y, m - 1 - back, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01`;
}

/**
 * Year-on-year change for a metric: the 3-month average ending at `anchor` minus
 * the same 3-month window a year earlier. Returns null when either window has no
 * data — e.g. during early rollout, where no history a year back exists yet — so
 * the card shows "no YoY data" rather than a bogus comparison. (Mirrors the
 * Ticket KPI cards' smoothed YoY.)
 */
export function aiYoy(model: AiModel, scope: AiScope, metricId: AiMetricId, anchor: string): number | null {
    const avg = (end: string): number | null => {
        let sum = 0;
        let n = 0;
        for (let k = 0; k < 3; k++) {
            const v = aiMetricValue(aiCell(model, scope, shiftIsoMonth(end, k)), metricId);
            if (v != null) {
                sum += v;
                n++;
            }
        }
        return n ? sum / n : null;
    };
    const cur = avg(anchor);
    const prior = avg(shiftIsoMonth(anchor, 12));
    return cur != null && prior != null ? cur - prior : null;
}

export interface UseAiStatsResult {
    model: AiModel | undefined;
    isLoading: boolean;
    error: Error | undefined;
    /** Re-fetch the AI data (e.g. after a transient Function/PostHog failure). */
    refresh: () => void;
}

// Keep the loading state visible for at least this long so a refresh always shows
// feedback, even when the data resolves in a few milliseconds.
const MIN_REFRESH_MS = 500;

/** AI statistics for the dashboard's AI tab. */
export function useAiStats(): UseAiStatsResult {
    const openedOpco = useTicketOpenedByOpcoMonth();
    const openedAgent = useTicketOpenedByAgentMonth();
    const [rows, setRows] = useState<AiStatRow[] | undefined>(undefined);
    const [error, setError] = useState<Error | undefined>(undefined);
    const [reloadKey, setReloadKey] = useState(0);

    useEffect(() => {
        let alive = true;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const started = Date.now();
        setRows(undefined); // back to the loading state while re-fetching
        setError(undefined);
        // Apply the result after the minimum spinner time, so refresh is visible.
        const finish = (apply: () => void) => {
            const wait = Math.max(0, MIN_REFRESH_MS - (Date.now() - started));
            timer = setTimeout(() => {
                if (alive) apply();
            }, wait);
        };
        fetchAiRawStats()
            .then((r) => finish(() => setRows(r)))
            .catch((e) => finish(() => setError(e instanceof Error ? e : new Error(String(e)))));
        return () => {
            alive = false;
            if (timer) clearTimeout(timer);
        };
    }, [reloadKey]);

    const refresh = useCallback(() => setReloadKey((k) => k + 1), []);

    const model = useMemo(
        () => (rows ? buildModel(rows, openedOpco.data ?? {}, openedAgent.data ?? {}) : undefined),
        [rows, openedOpco.data, openedAgent.data],
    );

    return { model, isLoading: rows === undefined && !error, error, refresh };
}
