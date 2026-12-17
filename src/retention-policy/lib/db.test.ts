import { setTimeout as delay } from 'node:timers/promises';
import { createDatabaseConnectionPool } from '../../lib/db';
import { config } from '../../test/setup';
import { deleteExpiredSignups } from './db';

const pool = createDatabaseConnectionPool(config);

afterAll(async () => {
	await pool.end();
});

describe('deleteExpiredSignups', () => {
	it('deletes signups at seven years once the export window has passed', async () => {
		await pool.query(`
			INSERT INTO one_off_reminder_signups
				(identity_id, reminder_created_at, reminder_cancelled_at, updated_at, reminder_platform, reminder_component, reminder_stage, reminder_period)
			VALUES
				('expired-one-off', '2020-02-29 12:00:00', NULL, '2020-02-29 12:00:00', 'WEB', 'EPIC', 'PRE', '2020-03-01'),
				('recent-one-off', '2021-02-28 12:00:00', NULL, '2021-02-28 12:00:00', 'WEB', 'EPIC', 'PRE', '2021-03-01'),
				('recently-cancelled-one-off', '2020-01-01', '2027-02-26 12:00:00.001', '2027-02-26 12:00:00.001', 'WEB', 'EPIC', 'PRE', '2020-03-01')
		`);
		await pool.query(`
			INSERT INTO recurring_reminder_signups
				(identity_id, reminder_created_at, reminder_cancelled_at, updated_at, reminder_platform, reminder_component, reminder_stage, reminder_frequency_months)
			VALUES
				('expired-active', '2020-02-28 12:00:00', NULL, '2020-02-28 12:00:00', 'WEB', 'EPIC', 'PRE', 3),
				('expired-cancelled', '2020-02-28 11:59:59', '2027-02-26 12:00:00', '2027-02-26 12:00:00', 'WEB', 'EPIC', 'PRE', 3),
				('recent-recurring', '2020-02-28 12:00:00.001', NULL, '2020-02-28 12:00:00.001', 'WEB', 'EPIC', 'PRE', 3),
				('recently-cancelled-recurring', '2020-01-01', '2027-02-28 11:55:00', '2027-02-28 11:55:00', 'WEB', 'EPIC', 'PRE', 3)
		`);

		const asOf = new Date('2027-02-28T12:00:00Z');
		await expect(deleteExpiredSignups(pool, asOf)).resolves.toEqual({
			oneOffDeleted: 1,
			recurringDeleted: 2,
		});
		await expect(deleteExpiredSignups(pool, asOf)).resolves.toEqual({
			oneOffDeleted: 0,
			recurringDeleted: 0,
		});
		const oneOff = await pool.query(
			'SELECT identity_id FROM one_off_reminder_signups ORDER BY identity_id',
		);
		const recurring = await pool.query(
			'SELECT identity_id FROM recurring_reminder_signups ORDER BY identity_id',
		);
		expect(oneOff.rows).toEqual([
			{ identity_id: 'recent-one-off' },
			{ identity_id: 'recently-cancelled-one-off' },
		]);
		expect(recurring.rows).toEqual([
			{ identity_id: 'recent-recurring' },
			{ identity_id: 'recently-cancelled-recurring' },
		]);
		await expect(
			deleteExpiredSignups(pool, new Date('2027-03-02T11:55:00Z')),
		).resolves.toEqual({ oneOffDeleted: 1, recurringDeleted: 2 });
	});

	it('limits a run to the oldest 1000 signups in each table', async () => {
		await pool.query(`
			INSERT INTO one_off_reminder_signups
				(identity_id, reminder_created_at, updated_at, reminder_platform, reminder_component, reminder_stage, reminder_period)
			SELECT n, TIMESTAMP '2020-01-01' + n * INTERVAL '1 second', TIMESTAMP '2020-01-02', 'WEB', 'EPIC', 'PRE', DATE '2020-02-01'
			FROM generate_series(1, 1001) AS n
		`);
		await pool.query(`
			INSERT INTO recurring_reminder_signups
				(identity_id, reminder_created_at, updated_at, reminder_platform, reminder_component, reminder_stage, reminder_frequency_months)
			SELECT n, TIMESTAMP '2020-01-01' + n * INTERVAL '1 second', TIMESTAMP '2020-01-02', 'WEB', 'EPIC', 'PRE', 3
			FROM generate_series(1, 1001) AS n
		`);

		const asOf = new Date('2027-02-28T12:00:00Z');
		await expect(deleteExpiredSignups(pool, asOf)).resolves.toEqual({
			oneOffDeleted: 1000,
			recurringDeleted: 1000,
		});
		const oneOff = await pool.query(
			'SELECT identity_id FROM one_off_reminder_signups',
		);
		const recurring = await pool.query(
			'SELECT identity_id FROM recurring_reminder_signups',
		);
		expect(oneOff.rows).toEqual([{ identity_id: '1001' }]);
		expect(recurring.rows).toEqual([{ identity_id: '1001' }]);
	});

	it.each(['reminder_cancelled_at', 'reminder_created_at'] as const)(
		'preserves a signup when %s changes while retention waits for its row lock',
		async (column) => {
			await pool.query(`
				INSERT INTO recurring_reminder_signups
					(identity_id, reminder_created_at, updated_at, reminder_platform, reminder_component, reminder_stage, reminder_frequency_months)
				VALUES ('expired-recurring', '2000-01-01', '2000-01-01', 'WEB', 'EPIC', 'PRE', 3)
			`);

			const update = await pool.connect();
			let purge: ReturnType<typeof deleteExpiredSignups> | undefined;
			try {
				await update.query('BEGIN');
				const { rows } = await update.query<{ pid: number }>(
					`
					UPDATE recurring_reminder_signups
					SET ${column} = NOW()
					WHERE identity_id = 'expired-recurring'
					RETURNING pg_backend_pid() AS pid
					`,
				);
				purge = deleteExpiredSignups(pool, new Date());
				await Promise.race([
					waitForBlockedPurge(rows[0].pid),
					purge.then(() => {
						throw new Error(
							'Retention completed before the update committed',
						);
					}),
				]);

				await update.query('COMMIT');
				await expect(purge).resolves.toEqual({
					oneOffDeleted: 0,
					recurringDeleted: 0,
				});
				const remaining = await pool.query(
					'SELECT identity_id FROM recurring_reminder_signups',
				);
				expect(remaining.rows).toEqual([
					{ identity_id: 'expired-recurring' },
				]);
			} finally {
				await update.query('ROLLBACK');
				update.release();
				await purge?.catch(() => undefined);
			}
		},
	);
});

async function waitForBlockedPurge(blockingPid: number): Promise<void> {
	for (let attempt = 0; attempt < 100; attempt += 1) {
		const { rows } = await pool.query<{ blocked: boolean }>(
			`SELECT EXISTS (
				SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))
			) AS blocked`,
			[blockingPid],
		);
		if (rows[0].blocked) {
			return;
		}
		await delay(20);
	}
	throw new Error('Retention did not wait for the signup row lock');
}
