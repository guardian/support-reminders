import type { Pool } from 'pg';

const batchSize = 1_000;

type DeletionCounts = {
	oneOffDeleted: number;
	recurringDeleted: number;
};

export async function deleteExpiredSignups(
	pool: Pool,
	asOf: Date,
): Promise<DeletionCounts> {
	const result = await pool.query<DeletionCounts>(
		`
		WITH deleted_one_off AS (
			DELETE FROM public.one_off_reminder_signups
			WHERE reminder_created_at + INTERVAL '7 years' <= $1::timestamp
				AND updated_at <= $1::timestamp - INTERVAL '2 days'
				AND reminder_code IN (
					SELECT reminder_code
					FROM public.one_off_reminder_signups
					WHERE reminder_created_at + INTERVAL '7 years' <= $1::timestamp
						AND updated_at <= $1::timestamp - INTERVAL '2 days'
					ORDER BY reminder_created_at, reminder_code
					LIMIT $2
				)
			RETURNING 1
		), deleted_recurring AS (
			DELETE FROM public.recurring_reminder_signups
			WHERE reminder_created_at + INTERVAL '7 years' <= $1::timestamp
				AND updated_at <= $1::timestamp - INTERVAL '2 days'
				AND reminder_code IN (
					SELECT reminder_code
					FROM public.recurring_reminder_signups
					WHERE reminder_created_at + INTERVAL '7 years' <= $1::timestamp
						AND updated_at <= $1::timestamp - INTERVAL '2 days'
					ORDER BY reminder_created_at, reminder_code
					LIMIT $2
				)
			RETURNING 1
		)
		SELECT
			(SELECT COUNT(*)::int FROM deleted_one_off) AS "oneOffDeleted",
			(SELECT COUNT(*)::int FROM deleted_recurring) AS "recurringDeleted"
		`,
		[asOf.toISOString(), batchSize],
	);
	return result.rows[0];
}
