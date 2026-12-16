// Shared row shape for the case-data selectors. Rows are fetched from the live
// semantic models at runtime (see src/live/case-live.tsx) and installed into the
// selectors via setActiveRows(); nothing is bundled with the app.
// Grain: managing agent × month × task_source.

/** Sentinel source for model-sourced rows that have no per-source breakdown (R&R). */
export const SOURCE_TOTAL = "__total__";

export interface SnapshotRow {
    agent: string; month: string; source: string;
    openStart: number; opened: number; closed: number; reopened: number;
    /** Cases still open at the end of the month (from the model, not derived). */
    openEnd: number;
    complaints: number; fpoc: number; portal: number;
    /** avgRes × closed (precomputed weight); avg resolution days = resClosed / closed. */
    resClosed: number;
    /** 90-day-raised avg resolution days × closed (weight); 0 where the source has none. */
    res90Closed: number;
    /** Closed cases to divide res90Closed by: `closed` where the source has the 90d
     *  figure, 0 where it doesn't (R&R), so those rows don't dilute the average. */
    closed90: number;
    /** OpCo for this row. Live rows carry opco_name directly; when omitted it is
     *  derived from the agent via the AGENT_OPCO bridge. */
    opco?: string;
    /** True when `portal` is a real per-source figure (live rows) rather than a
     *  per-source count needing the portal-source override. */
    realPortal?: boolean;
}
