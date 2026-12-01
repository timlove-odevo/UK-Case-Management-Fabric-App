//-----------------------------------------------------------------------
// A small, clickable metric chart — a horizontal bar comparison of a plain
// count across the current level's entities (OpCos / agents / months).
// Clicking it selects the metric for the monthly trend graph. Designed to sit
// in a row of ~⅓-width cards (more metrics can be added alongside).
//-----------------------------------------------------------------------

import { useMemo } from "react";
import { VegaVisual, useCssTheme } from "@microsoft/fabric-visuals";
import type { VisualizationSpec } from "@microsoft/fabric-visuals";
import type { DataTable } from "@microsoft/fabric-visuals-core";
import { cn } from "@/lib/utils";
import { Skeleton, EmptyState, ErrorState } from "@/components/ui";

export interface MiniChartRow {
    label: string;
    value: number | null;
}

interface MetricMiniChartProps {
    title: string;
    subtitle?: string;
    rows: MiniChartRow[] | undefined;
    valueFormat: string;
    /** Highlighted when this metric drives the trend graph. */
    selected: boolean;
    /** Selects this metric for the trend graph. */
    onSelect: () => void;
    /**
     * Sort bars largest-first (default). When false, the given row order is kept —
     * used at the month level so months read chronologically, not by size.
     */
    sortByValue?: boolean;
    isLoading: boolean;
    error: Error | undefined;
}

export function MetricMiniChart({
    title,
    subtitle,
    rows,
    valueFormat,
    selected,
    onSelect,
    sortByValue = true,
    isLoading,
    error,
}: MetricMiniChartProps) {
    const theme = useCssTheme();

    const data = useMemo<DataTable>(
        () => ({
            columns: [
                { name: "label", displayName: "Name" },
                { name: "value", displayName: title, format: valueFormat },
            ],
            rows: (rows ?? []).filter((r) => r.value != null).map((r) => [r.label, r.value]),
        }),
        [rows, title, valueFormat],
    );

    // Headroom on the x-axis so the value label on the longest bar isn't clipped.
    const maxValue = useMemo(
        () => data.rows.reduce((m, r) => Math.max(m, typeof r[1] === "number" ? r[1] : 0), 0),
        [data],
    );

    const spec = useMemo<VisualizationSpec>(
        () =>
            ({
                $schema: "https://vega.github.io/schema/vega-lite/v6.json",
                encoding: {
                    // "-x" ranks bars largest-first; null keeps the data's own
                    // order (chronological months at the drilled-in level).
                    y: { field: "label", type: "nominal", sort: sortByValue ? "-x" : null, axis: { title: null } },
                    x: {
                        field: "value",
                        type: "quantitative",
                        axis: { title: null },
                        scale: maxValue > 0 ? { domainMax: maxValue * 1.18, nice: false } : undefined,
                    },
                },
                layer: [
                    { mark: { type: "bar" } },
                    {
                        mark: { type: "text", style: "labelHorizontal" },
                        encoding: { text: { field: "value", type: "quantitative" } },
                    },
                ],
            }) as VisualizationSpec,
        [maxValue, sortByValue],
    );

    const height = Math.max(140, data.rows.length * 30 + 24);

    return (
        // A div (not a button): the v4 VegaVisual renders its own toolbar buttons,
        // which can't be nested inside a <button>. Keep it keyboard-activatable.
        <div
            role="button"
            tabIndex={0}
            onClick={onSelect}
            onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onSelect();
                }
            }}
            aria-pressed={selected}
            className={cn(
                "flex w-full cursor-pointer flex-col rounded-3xl border bg-card p-l text-left transition-shadow hover:shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                selected ? "border-primary shadow-md" : "border-border",
            )}
        >
            <div className="mb-m">
                <h2 className="font-heading text-400 font-semibold leading-500 text-foreground">
                    {title}
                </h2>
                {subtitle ? (
                    <p className="text-200 leading-200 text-muted-foreground">{subtitle}</p>
                ) : null}
            </div>
            {error ? (
                <ErrorState error={error} />
            ) : isLoading ? (
                <Skeleton className="h-[160px] w-full" />
            ) : data.rows.length === 0 ? (
                <EmptyState message="No data." />
            ) : (
                <VegaVisual spec={spec} data={data} theme={theme} style={{ height }} />
            )}
        </div>
    );
}
