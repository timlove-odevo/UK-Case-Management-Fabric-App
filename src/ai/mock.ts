//-----------------------------------------------------------------------
// DEV sample data for the AI statistics tab.
//
// These are REAL figures exported from the PostHog verdict/proposal query
// (events: case_agent.case_processed / case_skipped for proposals,
// case_agent.feedback_received for verdicts), aggregated per domain × month:
//   accepted / edited / rejected = human verdicts on the AI's action proposals
//                                  (explicit + execution-inherited, latest wins)
//   handled_cases                = distinct cases the AI proposed on (actioned)
// The Rayfin Function (rayfin/functions/src/function_app.ts) returns this exact
// shape live; fetchAiRawStats() in ai-stats.ts picks sample vs live.
//-----------------------------------------------------------------------

/** One aggregated row per domain (organisation slug) × month, as the query emits. */
export interface AiStatRow {
    domain: string;
    /** ISO month start, "YYYY-MM-01". */
    month: string;
    accepted: number;
    edited: number;
    rejected: number;
    handled_cases: number;
}

/** Real export (2026-11-14) — used in the ?mock preview; live runs hit the Function. */
export const SAMPLE_AI_ROWS: AiStatRow[] = [
    { domain: "daunton", month: "2026-08-01", accepted: 0, edited: 0, rejected: 0, handled_cases: 10 },
    { domain: "daunton", month: "2026-09-01", accepted: 0, edited: 0, rejected: 0, handled_cases: 3 },
    { domain: "daunton", month: "2026-10-01", accepted: 0, edited: 0, rejected: 0, handled_cases: 24 },
    { domain: "daunton", month: "2026-11-01", accepted: 0, edited: 0, rejected: 0, handled_cases: 3 },
    { domain: "encore", month: "2026-10-01", accepted: 0, edited: 0, rejected: 0, handled_cases: 3036 },
    { domain: "encore", month: "2026-11-01", accepted: 1, edited: 13, rejected: 4, handled_cases: 1595 },
    { domain: "faraday", month: "2026-08-01", accepted: 0, edited: 0, rejected: 0, handled_cases: 112 },
    { domain: "faraday", month: "2026-09-01", accepted: 0, edited: 0, rejected: 0, handled_cases: 221 },
    { domain: "faraday", month: "2026-10-01", accepted: 0, edited: 0, rejected: 0, handled_cases: 606 },
    { domain: "faraday", month: "2026-11-01", accepted: 0, edited: 0, rejected: 0, handled_cases: 377 },
    { domain: "hml", month: "2026-08-01", accepted: 0, edited: 0, rejected: 0, handled_cases: 1319 },
    { domain: "hml", month: "2026-09-01", accepted: 0, edited: 0, rejected: 0, handled_cases: 2685 },
    { domain: "hml", month: "2026-10-01", accepted: 0, edited: 0, rejected: 0, handled_cases: 4692 },
    { domain: "hml", month: "2026-11-01", accepted: 0, edited: 0, rejected: 0, handled_cases: 2651 },
    { domain: "rr", month: "2026-05-01", accepted: 0, edited: 0, rejected: 0, handled_cases: 740 },
    { domain: "rr", month: "2026-06-01", accepted: 0, edited: 0, rejected: 0, handled_cases: 5091 },
    { domain: "rr", month: "2026-07-01", accepted: 102, edited: 0, rejected: 61, handled_cases: 9485 },
    { domain: "rr", month: "2026-08-01", accepted: 125, edited: 0, rejected: 59, handled_cases: 8886 },
    { domain: "rr", month: "2026-09-01", accepted: 145, edited: 0, rejected: 115, handled_cases: 8070 },
    { domain: "rr", month: "2026-10-01", accepted: 122, edited: 0, rejected: 306, handled_cases: 7633 },
    { domain: "rr", month: "2026-11-01", accepted: 125, edited: 0, rejected: 486, handled_cases: 5489 },
];
