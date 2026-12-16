//-----------------------------------------------------------------------
// KPI scorecard grid with drill navigation. Rows are OpCos, managing agents,
// or months depending on drill depth. One column per KPI, each cell
// RAG-colored against that KPI's target.
//
// When `onDrill` is set, clicking ANYWHERE on a row drills into it (the
// entity name is also styled as a link + chevron to signal it). `onBack`
// renders a button in the header to navigate up a level.
//-----------------------------------------------------------------------

import { useId, useMemo } from "react";
import { ChevronLeft } from "lucide-react";
import { DataGrid, type GridColumnDef } from "@microsoft/fabric-datagrid";
import { useCssTheme } from "@microsoft/fabric-visuals";
import type { DataTable, InteractionEvent } from "@microsoft/fabric-visuals-core";
import { cn } from "@/lib/utils";
import { downloadTableCsv } from "@/lib/export";
import { ExcelIcon } from "@/components/excel-icon";
import { KPIS, formatKpiValue, ragStatus, RAG_TEXT, type KpiMeta } from "@/lib/kpi";
import { FLOW_METRICS, type ScorecardRow } from "@/queries/case-management";
import { Card, Skeleton, EmptyState, ErrorState } from "@/components/ui";

// Grid sizing. DataGrid v5 only scrolls internally when VIRTUALIZED with a definite
// height — non-virtualized it just grows and the frame clips the overflow with no
// scrollbar (its rows also grow when text wraps, so even ~8 rows could be cut off).
// So always virtualize, with a fixed row height, and size the frame exactly: short
// tables shrink to fit, long ones cap at GRID_MAX_PX and scroll with a pinned header.
export const GRID_ROW_PX = 36;
const ROW_PX = GRID_ROW_PX;
// Fixed chrome above/below the rows: the grid's container (16px padding top + bottom
// + 1px borders = 34px) + the header row (38px) + 2px slack. Measured in v5.
const HEADER_PX = 74;
const GRID_MAX_PX = 448; // 28rem

/** Frame height for an always-virtualized DataGrid of `rowCount` rows (also used by ai-stats). */
export function gridFrameHeight(rowCount: number): number {
    return Math.min(GRID_MAX_PX, HEADER_PX + rowCount * ROW_PX);
}

interface ScorecardProps {
    rows: ScorecardRow[] | undefined;
    /** Header for the first column, e.g. "OpCo" / "Managing Agent" / "Month". */
    entityLabel: string;
    title: string;
    subtitle: string;
    /** When set, clicking a row drills into it (by its label). */
    onDrill?: (label: string) => void;
    /** When set, a back button is shown to navigate up a level. */
    onBack?: { label: string; onClick: () => void };
    /** DataGrid column id to sort by, e.g. "k2". */
    sortColumnId?: string;
    /** Sort direction for `sortColumnId` (default "desc"). */
    sortDirection?: "asc" | "desc";
    isLoading: boolean;
    error: Error | undefined;
    /** Replacement metadata (header, format, target) for specific KPI columns. */
    kpiOverrides?: ReadonlyMap<number, KpiMeta>;
    /**
     * Which figures the grid shows: the RAG-coloured KPIs (Ticket KPIs tab), or the
     * case-volume counts plus the net backlog change (Ticket volumes tab).
     */
    variant?: "kpis" | "volumes";
}

/** Net backlog movement in the period: open at end − open at start. */
const NET_KEY = "net";
const netChange = (r: ScorecardRow): number | null =>
    r.flow.openEnd != null && r.flow.openStart != null ? r.flow.openEnd - r.flow.openStart : null;

export function Scorecard({
    rows,
    entityLabel,
    title,
    subtitle,
    onDrill,
    onBack,
    sortColumnId,
    sortDirection = "desc",
    isLoading,
    error,
    kpiOverrides,
    variant = "kpis",
}: ScorecardProps) {
    const theme = useCssTheme();
    const volumes = variant === "volumes";
    const kpis = useMemo(
        () => (volumes ? [] : KPIS.map((k) => kpiOverrides?.get(k.id) ?? k)),
        [kpiOverrides, volumes],
    );
    const flows = volumes ? FLOW_METRICS : [];

    const data = useMemo<DataTable>(
        () => ({
            columns: [
                { name: "label", displayName: entityLabel },
                ...kpis.map((k) => ({ name: `k${k.id}`, displayName: k.short, format: k.format })),
                ...flows.map((fm) => ({ name: fm.key, displayName: fm.short, format: "#,0" })),
                ...(volumes ? [{ name: NET_KEY, displayName: "Net change", format: "+#,0;-#,0;0" }] : []),
            ],
            rows: (rows ?? []).map((r) => [
                r.label,
                ...kpis.map((k) => r.values[k.id]),
                ...flows.map((fm) => r.flow[fm.key]),
                ...(volumes ? [netChange(r)] : []),
            ]),
        }),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [rows, entityLabel, kpis, volumes],
    );

    const columns = useMemo<GridColumnDef[]>(
        () => [
            { id: "label", header: entityLabel, minWidth: 200 },
            ...kpis.map<GridColumnDef>((k) => ({
                id: `k${k.id}`,
                header: k.short,
                numeric: true,
                minWidth: 130,
                cellRenderer: (value) => {
                    const meta = k;
                    const num = typeof value === "number" ? value : null;
                    const rag = ragStatus(num, meta);
                    return (
                        <span className={cn("block w-full text-right font-numeric tabular-nums", RAG_TEXT[rag])}>
                            {formatKpiValue(num, meta)}
                        </span>
                    );
                },
            })),
            // Plain additive case-volume counts — no RAG colouring.
            ...flows.map<GridColumnDef>((fm) => ({
                id: fm.key,
                header: fm.short,
                numeric: true,
                minWidth: 120,
            })),
            // Backlog growth reads red, shrinkage green.
            ...(volumes
                ? [
                      {
                          id: NET_KEY,
                          header: "Net change",
                          numeric: true,
                          minWidth: 120,
                          cellRenderer: (value: unknown) => {
                              const v = typeof value === "number" ? value : null;
                              return (
                                  <span
                                      className={cn(
                                          "block w-full text-right font-numeric tabular-nums",
                                          v == null || v === 0
                                              ? "text-muted-foreground"
                                              : v > 0
                                                ? "text-destructive"
                                                : "text-success",
                                      )}
                                  >
                                      {v == null ? "—" : `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toLocaleString()}`}
                                  </span>
                              );
                          },
                      } as GridColumnDef,
                  ]
                : []),
        ],
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [entityLabel, kpis, volumes],
    );

    // DataGrid v5 puts each column's minWidth on the HEADER cells only; body cells are
    // bare `flex: 1 1 0`. Whenever the grid is narrower than (columns × largest
    // minWidth) the header cells stop shrinking but the body cells don't, so the
    // header drifts out of line with the data. Mirror the min-widths onto the body
    // cells (and give every row the summed minimum) so both lay out identically —
    // narrow screens then scroll horizontally instead of misaligning.
    const gridClass = `sc-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
    const alignCss = useMemo(() => {
        const total = columns.reduce((s, c) => s + (c.minWidth ?? 0), 0);
        return [
            `.${gridClass} tr { min-width: ${total}px; }`,
            ...columns.map((c, i) =>
                c.minWidth ? `.${gridClass} tbody td:nth-child(${i + 1}) { min-width: ${c.minWidth}px; }` : "",
            ),
        ].join("\n");
    }, [columns, gridClass]);

    // Whole-row click → drill. Match the clicked row's label against the
    // selection payload (robust to the exact predicate shape the grid emits);
    // longest-first so one label can't shadow another via substring.
    const labels = useMemo(
        () => (rows ?? []).map((r) => r.label).sort((a, b) => b.length - a.length),
        [rows],
    );
    const handleInteraction = (events: InteractionEvent[]) => {
        if (!onDrill) return;
        for (const e of events) {
            if (e.action === "select") {
                const payload = JSON.stringify(e.selections ?? e);
                const hit = labels.find((l) => payload.includes(l));
                if (hit) onDrill(hit);
            }
        }
    };

    return (
        <Card className="min-h-[320px]">
            <div className="mb-m flex items-start gap-m">
                {onBack ? (
                    <button
                        type="button"
                        onClick={onBack.onClick}
                        className="mt-0.5 flex items-center gap-xs rounded-xl border border-border bg-secondary px-s py-xs text-200 text-secondary-foreground hover:bg-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                        <ChevronLeft className="icon-size-100" />
                        {onBack.label}
                    </button>
                ) : null}
                <div className="min-w-0">
                    <h2 className="font-heading text-400 font-semibold leading-500 text-foreground">
                        {title}
                    </h2>
                    <p className="text-200 leading-200 text-muted-foreground">{subtitle}</p>
                </div>
                {!isLoading && !error && (rows?.length ?? 0) > 0 ? (
                    <button
                        type="button"
                        onClick={() =>
                            downloadTableCsv(data, `${title} ${new Date().toISOString().slice(0, 10)}`)
                        }
                        title="Download to Excel"
                        aria-label="Download grid to Excel"
                        className="ml-auto flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-border bg-secondary hover:bg-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                        <ExcelIcon className="h-[18px] w-[18px]" />
                    </button>
                ) : null}
            </div>

            {error ? (
                <ErrorState error={error} />
            ) : isLoading ? (
                <Skeleton className="h-[280px] w-full" />
            ) : data.rows.length === 0 ? (
                <EmptyState message="No rows match the current filters." />
            ) : (
                <div
                    className={cn("dg-sticky flex flex-col overflow-hidden", gridClass)}
                    style={{ height: gridFrameHeight(data.rows.length) }}
                >
                    <style>{alignCss}</style>
                    <DataGrid
                        key={`${entityLabel}-${sortColumnId ?? ""}-${sortDirection}`}
                        data={data}
                        columns={columns}
                        theme={theme}
                        rowHeight={ROW_PX}
                        capabilities={{ virtualization: true }}
                        defaultSort={
                            sortColumnId
                                ? [{ columnId: sortColumnId, direction: sortDirection }]
                                : undefined
                        }
                        onInteraction={onDrill ? handleInteraction : undefined}
                    />
                </div>
            )}
        </Card>
    );
}
