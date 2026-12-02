# PostHog view: `case_ai_stats_monthly`

[`case_ai_stats_monthly.sql`](case_ai_stats_monthly.sql) is the source of truth
for the AI tab's numbers. The Rayfin function `caseAiStats` only runs
`SELECT … FROM case_ai_stats_monthly`, so the view must exist (materialized) in
PostHog EU, project 135596.

## Why a materialized view

The PostHog query API caps execution at 10 s per query. This query scans
`events` four times over ~14 months, so it times out when run live (504
`query_timeout`). A materialized view is computed by a PostHog background run
(10-minute limit) and stored as a table, which the function reads instantly.

## Create / update it

1. PostHog → **SQL editor** → paste the whole `.sql` file → run it once.
2. **Save as view** → name it exactly `case_ai_stats_monthly` → tick
   **Materialize this view** → save. (Save as view is greyed out if any output
   column is unaliased — keep the `AS` on every top-level column.)
3. Optional: **Models** → the view → **Materialization** tab → set
   **Refresh every** (default daily; the AI tab only shows completed months).

To change the logic: edit the `.sql` here, then open the view in the SQL
editor, paste, and use **Update and re-materialize view**.

## Model

- proposals = `case_agent.case_processed` / `case_skipped` (actioned)
- verdicts = `case_agent.feedback_received` (explicit per-proposal +
  execution-inherited, latest wins) → accept / edit / reject
- handled = distinct cases the AI proposed on (Suggestion Rate numerator)

Monthly buckets, rolling 13 months relative to the refresh time, UK domains
only. Combined with UNION ALL (not a FULL OUTER JOIN, which fills unmatched
Date with the 1970 default).
