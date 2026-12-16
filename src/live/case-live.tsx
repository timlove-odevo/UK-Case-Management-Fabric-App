//-----------------------------------------------------------------------
// Live Ticket-tab data (DATA_SOURCE === "live").
//
// Two semantic models feed the same selectors as the snapshot:
//   • Dwellant OpCos  → SM_Dwellant.case_kpi_by_source  (connection "dwellant")
//   • Rendall & Rittner → SM_UK_CaseMgt.fact_incidents  (connection "casemgt")
//
// Each is pulled as a flat dump and mapped into the SnapshotRow shape, so all the
// existing OpCo/agent/source consolidation, breakdowns and the Lovable merge keep
// working unchanged. R&R rows from case_kpi_by_source are dropped (R&R is sourced
// from Dynamics / fact_incidents only).
//
// Normalisations (confirmed with the user 2026-11-27):
//   Trinity → TPG,  Pinnacle → Premier,  Rendall & Rittner → R&R,
//   "Altus Property Management (DO NOT MOVE)" → "Altus PM".
// New source types not in the Case Source mapping (CSite, ReportProblemForm,
// PlannedMaintenanceEvent, Contract) are left unmapped → ignored by the selectors.
//-----------------------------------------------------------------------

import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import type { QueryTable } from "@microsoft/fabric-app-data";
import { useSemanticModelQuery } from "@/hooks/use-semantic-model-query";
import { isMockMode } from "@/mock/config";
import { SOURCE_TOTAL, type SnapshotRow } from "@/snapshot/rows";
import { setActiveRows } from "@/snapshot/selectors";
import { ErrorState } from "@/components/ui";

// --- OpCo / managing-agent name normalisation ---------------------------------
const OPCO_RENAME: Record<string, string> = { Trinity: "TPG", Pinnacle: "Premier" };
const AGENT_RENAME: Record<string, string> = {
    "Altus Property Management (DO NOT MOVE)": "Altus PM",
};
const opcoName = (o: string): string => OPCO_RENAME[o] ?? o;
const agentName = (a: string): string => AGENT_RENAME[a] ?? a;

const n = (v: unknown): number => (v == null ? 0 : Number(v) || 0);
const isoMonth = (v: unknown): string => String(v).slice(0, 10);

// --- Dwellant OpCos: SM_Dwellant.case_kpi_by_source ---------------------------
// Column order matters (QueryTable rows are positional).
const DWELLANT_DUMP = `
EVALUATE
SELECTCOLUMNS(
    FILTER(case_kpi_by_source, case_kpi_by_source[opco_name] <> "R&R"),
    "opco", case_kpi_by_source[opco_name],
    "agent", case_kpi_by_source[managing_agent_name],
    "month", case_kpi_by_source[period_month],
    "source", case_kpi_by_source[source_or_type],
    "openStart", case_kpi_by_source[cases_open_at_start_of_period],
    "opened", case_kpi_by_source[cases_opened_in_period],
    "closed", case_kpi_by_source[cases_closed_in_period],
    "reopened", case_kpi_by_source[cases_reopened_in_period],
    "complaints", case_kpi_by_source[complaints_opened_in_period],
    "fpoc", case_kpi_by_source[first_point_of_contact_resolution_count],
    "portal", case_kpi_by_source[cases_opened_via_portal],
    "resClosed", case_kpi_by_source[resolution_days_x_closed],
    "openEnd", case_kpi_by_source[cases_open_at_end_of_period],
    "res90Closed", case_kpi_by_source[resolution_days_90d_x_closed]
)`;

export function parseDwellant(t: QueryTable): SnapshotRow[] {
    return t.rows.map((r) => {
        const closed = n(r[6]);
        const reopened = n(r[7]);
        return {
            opco: opcoName(String(r[0])),
            agent: agentName(String(r[1])),
            month: isoMonth(r[2]),
            source: String(r[3] ?? ""),
            openStart: n(r[4]),
            // Dwellant's opened count includes the reopened cases, so take them out to
            // leave newly opened cases only (R&R's opened already excludes them).
            opened: n(r[5]) - reopened,
            closed,
            reopened,
            complaints: n(r[8]),
            fpoc: n(r[9]),
            portal: n(r[10]),
            resClosed: n(r[11]),
            openEnd: n(r[12]),
            // A blank 90d figure means "not computed" (e.g. the partial Nov-2026 load),
            // not zero days: leave the row out of the 90d average instead of adding 0.
            res90Closed: n(r[13]),
            closed90: r[13] == null ? 0 : closed,
            realPortal: true,
        };
    });
}

// --- R&R: SM_UK_CaseMgt.fact_incidents (one SOURCE_TOTAL row per month) --------
const RNR_DUMP = `
EVALUATE
SELECTCOLUMNS(
    FILTER(fact_incidents, fact_incidents[opco_name] = "Rendall & Rittner"),
    "month", fact_incidents[report_start_date],
    "openStart", fact_incidents[cases_opened_start_period_count],
    "opened", fact_incidents[cases_opened_count],
    "closed", fact_incidents[cases_closed_count],
    "reopened", fact_incidents[cases_reopened_count],
    "complaints", fact_incidents[complaints_opened_count],
    "fpoc", fact_incidents[first_point_resolution_count],
    "portal", fact_incidents[portal_cases_opened_count],
    "avgRes", fact_incidents[average_case_resolution_days],
    "openEnd", fact_incidents[cases_open_end_period_count]
)`;

function parseRnr(t: QueryTable): SnapshotRow[] {
    return t.rows.map((r) => {
        const closed = n(r[3]);
        const avgRes = n(r[8]);
        return {
            opco: "R&R",
            agent: "Rendall & Rittner",
            month: isoMonth(r[0]),
            source: SOURCE_TOTAL,
            openStart: n(r[1]),
            opened: n(r[2]),
            closed,
            reopened: n(r[4]),
            complaints: n(r[5]),
            fpoc: n(r[6]),
            portal: n(r[7]),
            resClosed: avgRes * closed, // volume-weighted resolution weight
            openEnd: n(r[9]),
            // SM_UK_CaseMgt has no 90-day-raised resolution figure: contribute nothing.
            res90Closed: 0,
            closed90: 0,
            realPortal: true,
        };
    });
}

interface LiveRows {
    rows: SnapshotRow[] | undefined;
    isLoading: boolean;
    error: Error | undefined;
}

/** Fetch + combine the Dwellant and R&R rows (mock preview falls back to the snapshot). */
export function useLiveCaseRows(): LiveRows {
    const mock = isMockMode();

    const dwellant = useSemanticModelQuery({ connection: "dwellant", query: mock ? "" : DWELLANT_DUMP });
    const rnr = useSemanticModelQuery({ connection: "casemgt", query: mock ? "" : RNR_DUMP });

    return useMemo<LiveRows>(() => {
        // No bundled data: the mock preview renders the Ticket tab with empty
        // selectors (there is nothing to fall back to now the snapshot is gone).
        if (mock) return { rows: [], isLoading: false, error: undefined };

        const err =
            (dwellant.data?.status === "error" ? new Error(dwellant.data.error.message) : dwellant.error) ??
            (rnr.data?.status === "error" ? new Error(rnr.data.error.message) : rnr.error);
        if (err) return { rows: undefined, isLoading: false, error: err };

        if (dwellant.data?.status === "success" && rnr.data?.status === "success") {
            return {
                rows: [...parseDwellant(dwellant.data.table), ...parseRnr(rnr.data.table)],
                isLoading: false,
                error: undefined,
            };
        }
        return { rows: undefined, isLoading: true, error: undefined };
    }, [mock, dwellant.data, dwellant.error, rnr.data, rnr.error]);
}

/**
 * Loads the live rows and installs them into the selectors before rendering its
 * children, so every downstream hook computes from the live model. Shows a
 * loading state meanwhile and an error state if either model can't be reached.
 */
export function LiveDataGate({ children }: { children: ReactNode }) {
    const { rows, isLoading, error } = useLiveCaseRows();
    const applied = useRef<SnapshotRow[] | null>(null);

    if (rows && applied.current !== rows) {
        setActiveRows(rows);
        applied.current = rows;
    }

    // Keep the applied-rows ref honest if this gate ever unmounts/remounts.
    useEffect(() => () => void (applied.current = null), []);

    if (error) {
        return (
            <div className="mx-auto max-w-2xl p-xl">
                <ErrorState error={error} />
                <p className="mt-m text-200 text-muted-foreground">
                    Couldn't reach the case-management semantic models (SM_Dwellant / SM_UK_CaseMgt).
                    Check the app has read access to both.
                </p>
            </div>
        );
    }
    if (isLoading || !rows) {
        return (
            <div className="flex min-h-[60vh] flex-col items-center justify-center gap-s text-muted-foreground">
                <Loader2 className="icon-size-500 animate-spin text-primary" />
                <p className="text-200">Loading live case data…</p>
            </div>
        );
    }
    return <>{children}</>;
}
