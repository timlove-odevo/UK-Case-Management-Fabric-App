//-----------------------------------------------------------------------
// TEMPORARY data-source switch.
//
// "live"     — Dwellant OpCos from SM_Dwellant (case_kpi_by_source) + R&R from
//              SM_UK_CaseMgt (fact_incidents), fetched at runtime and fed through
//              the same selectors as the snapshot (see src/live/case-live.tsx).
// "snapshot" — embedded Excel snapshot (src/snapshot/*); the pre-live fallback.
// "fabric"   — legacy single-model DAX path (SM_UK_CaseMgt only).
//
// The live path is built and verified, but held on "snapshot" until the backfill
// lands in SM_Dwellant.case_kpi_by_source (today it has only Nov 2026, so the
// Dwellant OpCos would show a single partial month). Flip to "live" + deploy once
// the months backfill and the app has read access to SM_Dwellant.
//-----------------------------------------------------------------------

export const DATA_SOURCE: "live" | "snapshot" | "fabric" = "snapshot";
