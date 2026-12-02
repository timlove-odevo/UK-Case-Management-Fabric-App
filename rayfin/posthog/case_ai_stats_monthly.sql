-- PostHog materialized view: case_ai_stats_monthly
--
-- Source of truth for the AI tab's numbers. Create it in PostHog (EU, project
-- 135596): SQL editor -> paste everything below this header -> Materialize ->
-- name it exactly `case_ai_stats_monthly` -> Save and materialize, with a
-- daily (or more frequent) refresh schedule.
--
-- Why a view: the PostHog query API caps execution at 10 s per query. This
-- query scans `events` four times over ~14 months, so it times out when run
-- live. The Rayfin function `caseAiStats` now just reads this view.
--
-- Model:
--   proposals  = case_agent.case_processed / case_skipped (actioned)
--   verdicts   = case_agent.feedback_received (explicit per-proposal + execution-
--                inherited, latest wins) -> accept / edit / reject
--   handled    = distinct cases the AI proposed on (Suggestion Rate numerator)
-- Monthly buckets, rolling 13 months (relative to the refresh time), UK domains
-- only. Combined with UNION ALL (not a FULL OUTER JOIN, which fills unmatched
-- Date with the 1970 default).
WITH
proposal_counts AS (
    SELECT domain, snapshot_id, action_type, count() AS n_proposals
    FROM (
        SELECT properties.domain AS domain,
            coalesce(nullIf(toString(properties.snapshot_id), ''), nullIf(toString(properties.agent_execution_id), ''), '') AS snapshot_id,
            splitByChar('/', replaceAll(arrayJoin(JSONExtractArrayRaw(coalesce(toString(properties.actions), '[]'))), '"', ''))[1] AS action_type
        FROM events
        WHERE event IN ('case_agent.case_processed', 'case_agent.case_skipped')
          AND properties.stage = 'prod'
          AND properties.domain IN ('rr','encore','daunton','faraday','hml')
          AND properties.actioned = true
          AND timestamp >= toStartOfMonth(now()) - INTERVAL 13 MONTH - INTERVAL 30 DAY
          AND timestamp <= now()
    )
    GROUP BY domain, snapshot_id, action_type
),
graded AS (
    SELECT properties.domain AS domain,
           coalesce(nullIf(toString(properties.snapshot_id), ''), nullIf(toString(properties.agent_execution_id), ''), '') AS snapshot_id,
           properties.action_proposal_type AS action_type,
           properties.agent_execution_id AS ex, properties.action_proposal_id AS pr,
           argMax(properties.value, timestamp) AS verdict, toStartOfMonth(max(timestamp)) AS month
    FROM events
    WHERE event = 'case_agent.feedback_received' AND properties.stage = 'prod'
      AND properties.domain IN ('rr','encore','daunton','faraday','hml') AND properties.scope = 'action'
      AND properties.feedback_type IN ('adoption', 'outcome') AND isNotNull(properties.value)
      AND timestamp >= toStartOfMonth(now()) - INTERVAL 13 MONTH AND timestamp <= now()
    GROUP BY domain, snapshot_id, action_type, ex, pr
),
explicit_counts AS (
    SELECT domain, snapshot_id, action_type, count() AS n_explicit FROM graded GROUP BY domain, snapshot_id, action_type
),
explicit_monthly AS (
    SELECT domain, month, toInt(countIf(verdict = 'accept')) AS a, toInt(countIf(verdict = 'edit')) AS e, toInt(countIf(verdict = 'reject')) AS r
    FROM graded GROUP BY domain, month
),
exec_verdict AS (
    SELECT properties.domain AS domain,
           coalesce(nullIf(toString(properties.snapshot_id), ''), nullIf(toString(properties.agent_execution_id), ''), '') AS snapshot_id,
           argMax(properties.value, timestamp) AS verdict, toStartOfMonth(max(timestamp)) AS month
    FROM events
    WHERE event = 'case_agent.feedback_received' AND properties.stage = 'prod'
      AND properties.domain IN ('rr','encore','daunton','faraday','hml') AND properties.scope = 'execution'
      AND properties.feedback_type IN ('adoption', 'outcome') AND isNotNull(properties.value)
      AND coalesce(nullIf(toString(properties.snapshot_id), ''), nullIf(toString(properties.agent_execution_id), ''), '') != ''
      AND timestamp >= toStartOfMonth(now()) - INTERVAL 13 MONTH AND timestamp <= now()
    GROUP BY domain, snapshot_id
),
inherited_monthly AS (
    SELECT v.domain AS domain, v.month AS month,
           toInt(sumIf(greatest(0, p.n_proposals - coalesce(e2.n_explicit, 0)), v.verdict = 'accept')) AS a,
           toInt(0) AS e,
           toInt(sumIf(greatest(0, p.n_proposals - coalesce(e2.n_explicit, 0)), v.verdict = 'reject')) AS r
    FROM proposal_counts AS p
    LEFT JOIN explicit_counts AS e2 ON p.snapshot_id = e2.snapshot_id AND p.action_type = e2.action_type AND p.domain = e2.domain
    INNER JOIN exec_verdict AS v ON p.snapshot_id = v.snapshot_id AND p.domain = v.domain
    GROUP BY v.domain, v.month
),
verdicts AS (
    SELECT domain, month, sum(a) AS accepted, sum(e) AS edited, sum(r) AS rejected
    FROM (SELECT domain, month, a, e, r FROM explicit_monthly
          UNION ALL SELECT domain, month, a, e, r FROM inherited_monthly)
    GROUP BY domain, month
),
handled AS (
    SELECT properties.domain AS domain, toStartOfMonth(timestamp) AS month,
           count(DISTINCT coalesce(nullIf(toString(properties.external_case_id), ''), nullIf(toString(properties.case_id), ''))) AS handled_cases
    FROM events
    WHERE event IN ('case_agent.case_processed', 'case_agent.case_skipped')
      AND properties.stage = 'prod'
      AND properties.domain IN ('rr','encore','daunton','faraday','hml')
      AND properties.actioned = true
      AND timestamp >= toStartOfMonth(now()) - INTERVAL 13 MONTH AND timestamp <= now()
    GROUP BY domain, month
)
SELECT domain, month,
       sum(accepted) AS accepted, sum(edited) AS edited, sum(rejected) AS rejected, sum(handled_cases) AS handled_cases
FROM (SELECT domain, month, accepted, edited, rejected, 0 AS handled_cases FROM verdicts
      UNION ALL SELECT domain, month, 0 AS accepted, 0 AS edited, 0 AS rejected, handled_cases FROM handled)
GROUP BY domain, month
ORDER BY domain, month
