//-----------------------------------------------------------------------
// Data-source switch.
//
// "live"   — the dashboard reads from the semantic models at runtime:
//            Dwellant OpCos from SM_Dwellant (case_kpi_by_source) + R&R from
//            SM_UK_CaseMgt (fact_incidents), parsed into rows and fed through the
//            selectors (see src/live/case-live.tsx). Until those models are
//            populated the dashboard simply shows empty / loading states.
// "fabric" — legacy single-model DAX path (SM_UK_CaseMgt only); incomplete
//            (no managing-agent or per-source dimension) and kept only as a
//            fallback reference.
//
// The embedded Excel snapshot has been removed — there is no longer any bundled
// data; all figures come from the live models.
//-----------------------------------------------------------------------

export const DATA_SOURCE: "live" | "fabric" = "live";
