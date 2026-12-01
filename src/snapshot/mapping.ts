//-----------------------------------------------------------------------
// Managing agent → OpCo mapping, taken verbatim from the Dwellant AP
// dashboard's ma_opco_bridge table (queried 2026-10-01). Trinity is shown
// under its Dwellant display alias "TPG".
//-----------------------------------------------------------------------

/** OpCo display names, in dashboard order. Pinnacle merged into Premier (2026-11). */
export const OPCOS = ["R&R", "Encore", "Premier", "TPG", "Vegner"] as const;

/** managing_agent_name → OpCo display name (bridge mapping; Trinity → TPG).
 *  Pinnacle was retired (merged into Premier), so its agent is dropped. */
export const AGENT_OPCO: Record<string, string> = {
    // 1:1 OpCos
    Encore: "Encore",
    "Premier Estates": "Premier",
    "Rendall & Rittner": "R&R",
    // Trinity (→ TPG)
    Chaneys: "TPG",
    "EWS Ltd": "TPG",
    "Heritage Management Limited": "TPG",
    "Hillcrest Estates Management Ltd": "TPG",
    "Hobdens Property Management Ltd": "TPG",
    "PMS Managing Estates Ltd": "TPG",
    "Scanlans Property Management": "TPG",
    "Trinity Estates Property Management Ltd": "TPG",
    // Vegner
    "Altus PM": "Vegner",
    "Altus Property Management": "Vegner",
    "Dauntons Soar": "Vegner",
    "Faraday Property Management Limited": "Vegner",
    "HML PM Ltd": "Vegner",
};
