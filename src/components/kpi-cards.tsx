//-----------------------------------------------------------------------
// Row of KPI cards. Each shows the current value vs target, a RAG status
// accent, and a trend indicator (improving / regressing / stable). Clicking a
// card selects it for the trend chart.
//-----------------------------------------------------------------------

import type { KeyboardEvent, ReactNode } from "react";
import { TrendingUp, TrendingDown, Minus, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import {
    KPIS,
    formatKpiValue,
    formatTarget,
    ragStatus,
    trendDirection,
    RAG_TEXT,
    type KpiMeta,
    type Rag,
    type TrendDir,
} from "@/lib/kpi";
import type { TrendPoint } from "@/queries/case-management";
import { Skeleton, ErrorState } from "@/components/ui";

interface KpiCardsProps {
    summary: Map<number, number | null> | undefined;
    /** Precomputed year-on-year deltas per KPI_ID (smoothed 3-month averages). */
    yoyByKpi: Map<number, number | null> | undefined;
    trend: TrendPoint[] | undefined;
    selectedKpiId: number;
    onSelect: (kpiId: number) => void;
    isLoading: boolean;
    error: Error | undefined;
    /** KPI ids whose value is still loading from a live source (per-card shimmer). */
    pendingKpiIds?: ReadonlySet<number>;
    /** KPI ids showing the last-loaded value after a live-source failure. */
    staleKpiIds?: ReadonlySet<number>;
    /** KPI ids re-fetching in the background (value shown, small spinner beside it). */
    refreshingKpiIds?: ReadonlySet<number>;
    /** KPI ids whose live value is unavailable (source failed, nothing cached). */
    unavailableKpiIds?: ReadonlySet<number>;
    /** Replacement values for specific KPIs (e.g. Complaints merged with Lovable). */
    valueOverrides?: ReadonlyMap<number, number | null>;
    /** Replacement trend series (for the direction arrow) for specific KPIs. */
    seriesOverrides?: ReadonlyMap<number, number[]>;
    /** Small footnotes shown on specific KPI cards (e.g. a scoping caveat). */
    notes?: ReadonlyMap<number, string>;
    /** Replacement metadata for specific cards (e.g. Avg Resolution Days in 90d mode). */
    metaOverrides?: ReadonlyMap<number, KpiMeta>;
    /** Extra controls rendered on specific cards (e.g. the All / 90d raised toggle). */
    controls?: ReadonlyMap<number, ReactNode>;
}

function YoyIndicator({ delta, meta }: { delta: number | null; meta: KpiMeta }) {
    if (delta == null) {
        return <span className="text-200 text-muted-foreground">no YoY data</span>;
    }
    const eps = meta.isPercent ? 0.0005 : 0.05;
    const flat = Math.abs(delta) < eps;
    const Icon = flat ? Minus : delta > 0 ? TrendingUp : TrendingDown;
    // Arrow shows the raw move; colour shows whether that's good or bad for this KPI.
    const good = meta.lowerIsBetter ? delta < 0 : delta > 0;
    const color = flat ? "text-muted-foreground" : good ? "text-success" : "text-destructive";
    return (
        <span className={cn("flex items-center gap-xs text-200 font-medium", color)}>
            <Icon className="icon-size-200" />
            {formatKpiValue(Math.abs(delta), meta)} YoY
        </span>
    );
}

const RAG_DOT: Record<Rag, string> = {
    good: "bg-success",
    warn: "bg-warning",
    bad: "bg-destructive",
};
const RAG_LABEL: Record<Rag, string> = {
    good: "On target",
    warn: "Near target",
    bad: "Off target",
};

// Status encoding for the trend direction — icon + label + colour (never colour alone).
const DIR_TEXT: Record<TrendDir, string> = {
    improving: "text-success",
    regressing: "text-destructive",
    stable: "text-muted-foreground",
};
const DIR_LABEL: Record<TrendDir, string> = {
    improving: "Improving",
    regressing: "Regressing",
    stable: "Stable",
};

function TrendIndicator({ direction, meta }: { direction: TrendDir | null; meta: KpiMeta }) {
    if (!direction) {
        return <span className="text-100 text-muted-foreground">—</span>;
    }
    // Arrow shows the raw value movement (down when the metric is falling); colour +
    // label show whether that movement is good (improving) or bad (regressing). So a
    // lower-is-better KPI that's falling reads as a green down-arrow "Improving".
    const Icon =
        direction === "stable"
            ? Minus
            : (direction === "improving") !== meta.lowerIsBetter
              ? TrendingUp
              : TrendingDown;
    return (
        <span className={cn("flex items-center gap-xs text-200 font-medium", DIR_TEXT[direction])}>
            <Icon className="icon-size-200" />
            {DIR_LABEL[direction]}
        </span>
    );
}

export function KpiCards({
    summary,
    yoyByKpi,
    trend,
    selectedKpiId,
    onSelect,
    isLoading,
    error,
    pendingKpiIds,
    staleKpiIds,
    refreshingKpiIds,
    unavailableKpiIds,
    valueOverrides,
    seriesOverrides,
    notes,
    metaOverrides,
    controls,
}: KpiCardsProps) {
    if (error) return <ErrorState error={error} />;

    return (
        <div className="grid grid-cols-1 gap-l sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
            {KPIS.map((base) => {
                const meta = metaOverrides?.get(base.id) ?? base;
                if (isLoading || !summary) {
                    return (
                        <div
                            key={meta.id}
                            className="rounded-3xl border border-border bg-card p-l"
                        >
                            <Skeleton className="h-3 w-24" />
                            <Skeleton className="mt-m h-8 w-20" />
                            <Skeleton className="mt-m h-8 w-full" />
                        </div>
                    );
                }
                const value = valueOverrides?.has(meta.id)
                    ? (valueOverrides.get(meta.id) ?? null)
                    : (summary.get(meta.id) ?? null);
                const pending = pendingKpiIds?.has(meta.id) ?? false;
                const stale = staleKpiIds?.has(meta.id) ?? false;
                const refreshing = refreshingKpiIds?.has(meta.id) ?? false;
                const unavailable = unavailableKpiIds?.has(meta.id) ?? false;
                const rag = ragStatus(value, meta);
                const series =
                    seriesOverrides?.get(meta.id) ??
                    (trend
                        ?.filter((p) => p.kpiId === meta.id && p.value != null)
                        .map((p) => p.value as number) ??
                        []);
                const yoy = yoyByKpi?.get(meta.id) ?? null;

                return (
                    <KpiCard
                        key={meta.id}
                        meta={meta}
                        value={value}
                        rag={rag}
                        series={series}
                        yoy={yoy}
                        pending={pending}
                        stale={stale}
                        refreshing={refreshing}
                        unavailable={unavailable}
                        note={notes?.get(meta.id)}
                        control={controls?.get(meta.id)}
                        selected={meta.id === selectedKpiId}
                        onSelect={() => onSelect(meta.id)}
                    />
                );
            })}
        </div>
    );
}

function KpiCard({
    meta,
    value,
    rag,
    series,
    yoy,
    pending,
    stale,
    refreshing,
    unavailable,
    note,
    control,
    selected,
    onSelect,
}: {
    meta: KpiMeta;
    value: number | null;
    rag: Rag;
    series: number[];
    yoy: number | null;
    pending: boolean;
    stale: boolean;
    refreshing: boolean;
    unavailable: boolean;
    note?: string;
    control?: ReactNode;
    selected: boolean;
    onSelect: () => void;
}) {
    // A div with button semantics (not a <button>) so a card can hold its own
    // controls, e.g. the All / 90d raised toggle — buttons can't nest.
    const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
        if (e.target !== e.currentTarget) return; // keys inside a nested control
        if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onSelect();
        }
    };
    return (
        <div
            role="button"
            tabIndex={0}
            onClick={onSelect}
            onKeyDown={onKeyDown}
            aria-pressed={selected}
            title={stale ? `${meta.description}\n\n(Live source unavailable — showing last loaded value.)` : meta.description}
            className={cn(
                "group relative flex cursor-pointer flex-col overflow-hidden rounded-3xl border bg-card p-l text-left",
                "transition-shadow hover:shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                selected ? "border-primary shadow-md" : "border-border",
            )}
        >
            {/* RAG accent rail (neutral when the value is unavailable) */}
            <span
                aria-hidden="true"
                className={cn("absolute inset-y-0 left-0 w-1", unavailable ? "bg-border" : RAG_DOT[rag])}
            />

            <div className="flex items-start justify-between gap-s">
                <span className="min-w-0 truncate text-200 font-medium leading-200 text-muted-foreground">
                    {meta.short}
                </span>
                {unavailable ? (
                    <span className="flex shrink-0 items-center gap-xs text-100 font-medium text-muted-foreground">
                        <span className="inline-block size-2 rounded-full bg-muted-foreground/40" />
                        Unavailable
                    </span>
                ) : (
                    <span className={cn("flex shrink-0 items-center gap-xs text-100 font-medium", RAG_TEXT[rag])}>
                        <span className={cn("inline-block size-2 rounded-full", RAG_DOT[rag])} />
                        {RAG_LABEL[rag]}
                    </span>
                )}
            </div>

            <div className="mt-s flex items-center gap-xs">
                <span className="rounded-full bg-muted px-s py-[1px] text-100 font-medium uppercase tracking-wide text-muted-foreground">
                    Target {formatTarget(meta)}
                </span>
                <span className="rounded-full bg-muted px-s py-[1px] text-100 font-medium uppercase tracking-wide text-muted-foreground">
                    {meta.indicator}
                </span>
                {control ? <span className="ml-auto flex">{control}</span> : null}
            </div>

            <div className="mt-m flex items-end justify-between gap-m">
                {pending ? (
                    <span className="flex items-center gap-xs">
                        <Loader2 className="icon-size-300 animate-spin text-primary" />
                        <span className="text-200 text-muted-foreground">updating…</span>
                    </span>
                ) : (
                    <span className="flex items-center gap-xs">
                        {stale ? (
                            <span
                                aria-hidden="true"
                                className="inline-block size-2 shrink-0 rounded-full bg-warning"
                            />
                        ) : null}
                        <span className="font-numeric text-hero-700 font-semibold leading-hero-700 tabular-nums text-foreground">
                            {formatKpiValue(value, meta)}
                        </span>
                        {refreshing ? (
                            <Loader2
                                aria-label="Refreshing"
                                className="icon-size-200 shrink-0 animate-spin text-muted-foreground"
                            />
                        ) : null}
                    </span>
                )}
                <div className="flex flex-col items-end gap-xs">
                    <TrendIndicator direction={trendDirection(series, meta)} meta={meta} />
                    <YoyIndicator delta={yoy} meta={meta} />
                </div>
            </div>

            {note ? (
                <p className="mt-m border-t border-border pt-s text-100 leading-200 text-muted-foreground">
                    {note}
                </p>
            ) : null}
        </div>
    );
}
