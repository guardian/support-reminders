import type { SQSEvent } from 'aws-lambda';
import { cancelPendingSignups } from '../../cancel-reminders/lib/db';
import * as db from '../../lib/db';
import { config } from '../../test/setup';

jest.mock('../../lib/ssm', () => ({
	getDatabaseParamsFromSSM: () => Promise.resolve(config),
	getParamFromSSM: () => Promise.resolve('test-token'),
}));
jest.mock('../lib/identity', () => ({
	getOrCreateIdentityIdByEmail: (email: string) =>
		Promise.resolve({
			name: 'success',
			identityId: email,
		}),
}));

const pool = db.createDatabaseConnectionPool(config);
beforeAll(() => {
	jest.spyOn(db, 'createDatabaseConnectionPool').mockReturnValue(pool);
});
afterAll(async () => {
	jest.restoreAllMocks();
	await pool.end();
});

describe.each([
	{
		path: '/create/one-off',
		table: 'one_off_reminder_signups',
		schedule: { reminderPeriod: '2027-01-01' },
		other: { reminderPeriod: '2027-02-01' },
	},
	{
		path: '/create/recurring',
		table: 'recurring_reminder_signups',
		schedule: { reminderFrequencyMonths: 3 },
		other: { email: 'other@example.test' },
	},
])('$path', ({ path, table, schedule, other }) => {
	const submit = async (changes: object = {}) => {
		const { run } = await import('./lambda');
		const body = JSON.stringify({
			email: 'owner@example.test',
			reminderPlatform: 'WEB',
			reminderComponent: 'EPIC',
			reminderStage: 'PRE',
			...schedule,
			...changes,
		});
		const result = await run({
			Records: [
				{
					messageId: 'signup',
					body,
					messageAttributes: {
						'X-GU-GeoIP-Country-Code': { stringValue: 'GB' },
						EventPath: { stringValue: path },
					},
				},
			],
		} as unknown as SQSEvent);
		expect(result.batchItemFailures).toEqual([]);
	};

	const read = async () =>
		(
			await pool.query<{
				reminder_code: string;
				reminder_cancelled_at: Date | null;
			}>(`SELECT * FROM ${table} ORDER BY reminder_code`)
		).rows;

	const update = { country: 'FR', reminderFrequencyMonths: 6 };

	it.each(['active', 'cancelled'])(
		'preserves the %s signup without its own code',
		async (state) => {
			await submit();
			const [original] = await read();
			expect(original.reminder_code).toEqual(expect.any(String));
			await submit(other);
			const rows = await read();
			expect(rows).toHaveLength(2);
			const otherCode = rows.find(
				(row) => row.reminder_code !== original.reminder_code,
			)?.reminder_code;
			expect(otherCode).toEqual(expect.any(String));
			if (state === 'cancelled') {
				await cancelPendingSignups(original.reminder_code, pool);
			}
			const before = await read();
			const target = before.find(
				(row) => row.reminder_code === original.reminder_code,
			);
			if (state === 'cancelled') {
				expect(target?.reminder_cancelled_at).toBeInstanceOf(Date);
			} else {
				expect(target?.reminder_cancelled_at).toBeNull();
			}
			await submit(update);
			expect(await read()).toEqual(before);
			await submit({ ...update, reminderCode: otherCode });
			expect(await read()).toEqual(before);
		},
	);

	it('reactivates and updates a signup with its own code', async () => {
		await submit();
		const [original] = await read();
		await cancelPendingSignups(original.reminder_code, pool);
		expect((await read())[0].reminder_cancelled_at).toBeInstanceOf(Date);
		await submit({ ...update, reminderCode: original.reminder_code });
		expect(await read()).toMatchObject([
			{
				reminder_code: original.reminder_code,
				reminder_cancelled_at: null,
				country: 'FR',
				...(path === '/create/recurring' && {
					reminder_frequency_months: 6,
				}),
			},
		]);
	});
});
