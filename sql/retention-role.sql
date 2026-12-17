BEGIN;

ALTER ROLE support_reminders_retention SET statement_timeout = '30s';

GRANT USAGE ON SCHEMA public TO support_reminders_retention;

GRANT SELECT (reminder_code, reminder_created_at, updated_at), DELETE
  ON public.one_off_reminder_signups TO support_reminders_retention;

GRANT SELECT (reminder_code, reminder_created_at, updated_at), DELETE
  ON public.recurring_reminder_signups TO support_reminders_retention;

COMMIT;
