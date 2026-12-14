import { setTimeout as delay } from 'node:timers/promises';
import {
	writeOneOffSignup,
	writeRecurringSignup,
} from '../../create-reminder-signup/lib/db';
import { createDatabaseConnectionPool } from '../../lib/db';
import {
	createOneOffReminder,
	createRecurringReminder,
} from '../../test/helpers';
import { config } from '../../test/setup';
import { deleteExpiredSignups } from './db';

const pool = createDatabaseConnectionPool(config);

afterAll(async () => {
	await pool.end();
});

describe('deleteExpiredSignups', () => {
	it('deletes signups at seven years and preserves younger signups', async () => {
		await writeOneOffSignup(
			createOneOffReminder({
				identity_id: 'expired-one-off',
				reminder_created_at: '2020-02-29T12:00:00Z',
			}),
			pool,
		);
		await writeOneOffSignup(
			createOneOffReminder({
				identity_id: 'recent-one-off',
				reminder_created_at: '2021-02-28T12:00:00Z',
			}),
			pool,
		);
		for (const [identity_id, reminder_created_at] of [
			['expired-active', '2020-02-28T12:00:00Z'],
			['expired-cancelled', '2020-02-28T11:59:59Z'],
			['recent-recurring', '2020-02-28T12:00:00.001Z'],
		]) {
			await writeRecurringSignup(
				createRecurringReminder({ identity_id, reminder_created_at }),
				pool,
			);
		}
		await pool.query(`
			UPDATE recurring_reminder_signups
			SET reminder_cancelled_at = '2026-03-01'
			WHERE identity_id = 'expired-cancelled'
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
			'SELECT identity_id FROM one_off_reminder_signups',
		);
		const recurring = await pool.query(
			'SELECT identity_id FROM recurring_reminder_signups',
		);
		expect(oneOff.rows).toEqual([{ identity_id: 'recent-one-off' }]);
		expect(recurring.rows).toEqual([{ identity_id: 'recent-recurring' }]);
	});

	it('limits a run to the oldest 1000 signups in each table', async () => {
		await pool.query(`
			INSERT INTO one_off_reminder_signups
				(identity_id, reminder_created_at, reminder_platform, reminder_component, reminder_stage, reminder_period)
			SELECT n, TIMESTAMP '2020-01-01' + n * INTERVAL '1 second', 'WEB', 'EPIC', 'PRE', DATE '2020-02-01'
			FROM generate_series(1, 1001) AS n
		`);
		await pool.query(`
			INSERT INTO recurring_reminder_signups
				(identity_id, reminder_created_at, reminder_platform, reminder_component, reminder_stage, reminder_frequency_months)
			SELECT n, TIMESTAMP '2020-01-01' + n * INTERVAL '1 second', 'WEB', 'EPIC', 'PRE', 3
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

	it('preserves a signup renewed while retention is waiting for its row lock', async () => {
		const identityId = 'renewed-recurring';
		await writeRecurringSignup(
			createRecurringReminder({
				identity_id: identityId,
				reminder_created_at: '2020-01-01T12:00:00Z',
			}),
			pool,
		);

		const renewal = await pool.connect();
		let purge: ReturnType<typeof deleteExpiredSignups> | undefined;
		try {
			await renewal.query('BEGIN');
			const { rows } = await renewal.query<{ pid: number }>(
				`UPDATE recurring_reminder_signups
				 SET reminder_created_at = '2027-01-01T12:00:00Z'
				 WHERE identity_id = $1
				 RETURNING pg_backend_pid() AS pid`,
				[identityId],
			);
			purge = deleteExpiredSignups(
				pool,
				new Date('2027-02-28T12:00:00Z'),
			);
			await Promise.race([
				waitForBlockedPurge(rows[0].pid),
				purge.then(() => {
					throw new Error(
						'Retention completed before the renewal committed',
					);
				}),
			]);

			await renewal.query('COMMIT');
			await expect(purge).resolves.toEqual({
				oneOffDeleted: 0,
				recurringDeleted: 0,
			});
			const remaining = await pool.query(
				'SELECT identity_id FROM recurring_reminder_signups',
			);
			expect(remaining.rows).toEqual([{ identity_id: identityId }]);
		} finally {
			await renewal.query('ROLLBACK');
			renewal.release();
			await purge?.catch(() => undefined);
		}
	});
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
	throw new Error('Retention did not wait for the renewal row lock');
}
