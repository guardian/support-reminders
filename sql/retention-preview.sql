BEGIN READ ONLY;
SET LOCAL statement_timeout = '30s';

WITH reference_time AS (
  SELECT CURRENT_TIMESTAMP AT TIME ZONE 'UTC' AS as_of_utc
),
one_off AS (
  SELECT COUNT(*) AS past_retention_age
  FROM public.one_off_reminder_signups
  CROSS JOIN reference_time
  WHERE reminder_created_at + INTERVAL '7 years' <= as_of_utc
),
recurring AS (
  SELECT
    COUNT(*) FILTER (WHERE reminder_cancelled_at IS NULL) AS active_past_retention_age,
    COUNT(*) FILTER (WHERE reminder_cancelled_at IS NOT NULL) AS cancelled_past_retention_age
  FROM public.recurring_reminder_signups
  CROSS JOIN reference_time
  WHERE reminder_created_at + INTERVAL '7 years' <= as_of_utc
)
SELECT
  as_of_utc,
  one_off.past_retention_age AS one_off_past_retention_age,
  recurring.active_past_retention_age AS recurring_active_past_retention_age,
  recurring.cancelled_past_retention_age AS recurring_cancelled_past_retention_age
FROM reference_time
CROSS JOIN one_off
CROSS JOIN recurring;

COMMIT;
