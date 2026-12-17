BEGIN READ ONLY;
SET LOCAL statement_timeout = '30s';

WITH reference_time AS (
  SELECT CURRENT_TIMESTAMP AT TIME ZONE 'UTC' AS as_of_utc
),
one_off AS (
  SELECT COUNT(*) AS eligible
  FROM public.one_off_reminder_signups
  CROSS JOIN reference_time
  WHERE reminder_created_at + INTERVAL '7 years' <= as_of_utc
    AND updated_at <= as_of_utc - INTERVAL '2 days'
),
recurring AS (
  SELECT
    COUNT(*) FILTER (WHERE reminder_cancelled_at IS NULL) AS active_eligible,
    COUNT(*) FILTER (WHERE reminder_cancelled_at IS NOT NULL) AS cancelled_eligible
  FROM public.recurring_reminder_signups
  CROSS JOIN reference_time
  WHERE reminder_created_at + INTERVAL '7 years' <= as_of_utc
    AND updated_at <= as_of_utc - INTERVAL '2 days'
)
SELECT
  as_of_utc,
  one_off.eligible AS one_off_eligible,
  recurring.active_eligible AS recurring_active_eligible,
  recurring.cancelled_eligible AS recurring_cancelled_eligible
FROM reference_time
CROSS JOIN one_off
CROSS JOIN recurring;

COMMIT;
