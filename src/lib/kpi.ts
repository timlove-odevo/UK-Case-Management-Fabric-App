// KPI metadata and status/formatting helpers for the Case Management KPIs app.
// Each entry pairs a headline metric with its target, preferred direction, and
// presentation concerns (short label, number format).

export interface KpiMeta {
    /** KPI_ID in the model's 'KPI' table. */
    id: number;
    /** Full KPI name (matches 'KPI'[KPI] and the model measure name). */
    name: string;
    /** Short label used on cards, legends, and grid headers. */
    short: string;
    /** Percentage metrics render as `xx.x%`; others as a plain number. */
    isPercent: boolean;
    /** When true, a lower value is better (e.g. approval days, retro WOs). */
    lowerIsBetter: boolean;
    /** Target threshold from 'KPI'[Target] (fraction for percentages). */
    target: number;
    /** ECMA-376 format string for DataTable column metadata. */
    format: string;
    /** Indicator type, e.g. "Leading" or "Lagging". */
    indicator: string;
    /** Plain-language definition + how it's calculated (shown as card hover text). */
    description: string;
}

/** The official KPIs, in display order. */
export const KPIS: KpiMeta[] = [
    {
        id: 1, name: "Average Resolution Days", short: "Avg Resolution Days", isPercent: false, lowerIsBetter: true, target: 5, format: "0.0", indicator: "Lagging",
        description:
            "Average days taken to resolve a case, across all cases closed in the period.\nCalculated as the total resolution time of closed cases ÷ number of cases closed (volume-weighted).\nLower is better; target ≤ 5 days.",
    },
    {
        id: 2, name: "Complaint Cases", short: "Complaints", isPercent: true, lowerIsBetter: true, target: 0.01, format: "0.0%", indicator: "Lagging",
        description:
            "Share of newly opened cases logged as complaints.\nCalculated as complaint cases opened ÷ total cases opened in the period.\nLower is better; target ≤ 1%.",
    },
    {
        id: 3, name: "Cases Reopened", short: "Cases Reopened", isPercent: true, lowerIsBetter: true, target: 0.1, format: "0.0%", indicator: "Lagging",
        description:
            "Share of closed cases that had to be reopened — a proxy for first-time-fix quality.\nCalculated as cases reopened ÷ cases closed in the period.\nLower is better; target ≤ 10%.",
    },
    {
        id: 4, name: "First Point of Contact Resolution", short: "FPOC Resolution", isPercent: true, lowerIsBetter: false, target: 0.8, format: "0.0%", indicator: "Leading",
        description:
            "Share of closed cases resolved at first point of contact, without being escalated or passed on.\nCalculated as first-point-of-contact resolutions ÷ cases closed in the period.\nHigher is better; target ≥ 80%.",
    },
    {
        id: 5, name: "Cases Opened via Portal", short: "Portal Opened", isPercent: true, lowerIsBetter: false, target: 0.25, format: "0.0%", indicator: "Leading",
        description:
            "Share of new cases raised by customers through the self-service portal, rather than by phone or email.\nCalculated as portal cases opened ÷ total cases opened in the period.\nHigher is better; target ≥ 25%.",
    },
];

export const KPI_BY_ID: Record<number, KpiMeta> = Object.fromEntries(
    KPIS.map((k) => [k.id, k]),
);

/**
 * Selector-only KPI id for Average Resolution Days (90d raised). It is never a
 * card of its own: the Avg Resolution Days card (KPI 1) has an "All / 90d raised"
 * toggle that swaps these values in under id 1 (see dashboard.tsx).
 */
export const RES_90D_KPI_ID = 6;

/** KPI 1's metadata while its card is toggled to the 90-day-raised figure. */
export const KPI1_90D: KpiMeta = {
    ...KPIS[0],
    name: "Average Resolution Days (90d raised)",
    short: "Avg Res. Days (90d)",
    description:
        "Average days taken to resolve cases that were raised in the last 90 days, across cases closed in the period — excludes long-running older cases.\nCalculated from Dwellant's 90-day resolution figure, weighted by cases closed.\nNot available for R&R (Dynamics). Lower is better; target ≤ 5 days.",
};

export type Rag = "good" | "warn" | "bad";

/** Red/amber/green status of a value against its target, direction-aware. */
export function ragStatus(value: number | null | undefined, meta: KpiMeta): Rag {
    if (value == null || Number.isNaN(value)) return "warn";
    const onTarget = meta.lowerIsBetter ? value <= meta.target : value >= meta.target;
    if (onTarget) return "good";
    const near = meta.lowerIsBetter
        ? value <= meta.target * 1.1
        : value >= meta.target * 0.9;
    return near ? "warn" : "bad";
}

/** Format a KPI value for display (percent or one-decimal number). */
export function formatKpiValue(value: number | null | undefined, meta: KpiMeta): string {
    if (value == null || Number.isNaN(value)) return "—";
    return meta.isPercent ? `${(value * 100).toFixed(1)}%` : value.toFixed(1);
}

/** Human-readable target, e.g. "≥ 80%" or "≤ 7". */
export function formatTarget(meta: KpiMeta): string {
    const t = meta.isPercent
        ? `${(meta.target * 100).toFixed(0)}%`
        : `${meta.target}`;
    return `${meta.lowerIsBetter ? "≤" : "≥"} ${t}`;
}

export type TrendDir = "improving" | "regressing" | "stable";

/**
 * Overall trend over the last 3 months, judged against the KPI's preferred
 * direction. Fits a least-squares slope across the window (so every month in
 * it counts, not just the endpoints). The fitted change over the window,
 * relative to its mean level, must exceed ±2% to count as a move — otherwise
 * "stable". Falls back to a shorter window when fewer months exist; returns
 * null with fewer than 2 points.
 */
export function trendDirection(series: number[], meta: KpiMeta): TrendDir | null {
    if (series.length < 2) return null;
    const win = series.slice(Math.max(0, series.length - 3));
    const n = win.length;

    // Least-squares slope with x = 0..n-1.
    const xMean = (n - 1) / 2;
    const yMean = win.reduce((s, v) => s + v, 0) / n;
    let num = 0;
    let den = 0;
    for (let i = 0; i < n; i++) {
        num += (i - xMean) * (win[i] - yMean);
        den += (i - xMean) ** 2;
    }
    const slope = den !== 0 ? num / den : 0;

    // Fitted change across the window, relative to the mean level.
    const fittedChange = slope * (n - 1);
    const rel = yMean !== 0 ? Math.abs(fittedChange / yMean) : Math.abs(fittedChange);
    if (rel < 0.02) return "stable";

    const good = meta.lowerIsBetter ? slope < 0 : slope > 0;
    return good ? "improving" : "regressing";
}

/** Tailwind text/bg/border token fragments per RAG status. */
export const RAG_TEXT: Record<Rag, string> = {
    good: "text-success",
    warn: "text-warning",
    bad: "text-destructive",
};
export const RAG_BG: Record<Rag, string> = {
    good: "bg-success",
    warn: "bg-warning",
    bad: "bg-destructive",
};
