import { Pool, QueryResult } from 'pg';
import { runWithLogging } from '../../lib/db';
import { handler } from '../lambda/lambda';
import { getCreatedOrCancelledRecurringSignupsFromYesterday } from './db';

jest.mock('@aws-sdk/client-ssm', () => ({
	SSMClient: jest.fn(),
}));
jest.mock('../../lib/db', () => {
	const database =
		jest.requireActual<typeof import('../../lib/db')>('../../lib/db');
	return {
		...database,
		createDatabaseConnectionPool: jest.fn(() => ({ query: jest.fn() })),
		runWithLogging: jest.fn(database.runWithLogging),
	};
});
jest.mock('../../lib/ssm', () => ({
	getDatabaseParamsFromSSM: jest.fn(() =>
		Promise.resolve({
			url: 'postgresql://localhost/reminders',
			username: 'DB_USERNAME_SENTINEL',
			password: 'DB_PASSWORD_SENTINEL',
		}),
	),
}));
jest.mock('../../lib/upload', () => ({
	uploadAsCsvToS3: jest.fn(() => Promise.resolve(0)),
}));
jest.mock('../lib/utils', () => ({
	getYesterday: jest.fn(() => '2026-11-29'),
}));

const emptyQueryResult = {
	command: 'SELECT',
	fields: [],
	rowCount: 0,
	rows: [],
	oid: 0,
} satisfies QueryResult;

describe('scheduled signup export logging', () => {
	afterEach(() => {
		jest.restoreAllMocks();
	});

	it('does not log exported row contents or SQL values', async () => {
		const pool = {
			query: jest.fn().mockResolvedValue({
				rowCount: 1,
				rows: [
					{
						identity_id: 'IDENTITY_ID_SENTINEL',
						reminder_code: 'REMINDER_CODE_SENTINEL',
						email: 'EXPORT_EMAIL_SENTINEL@example.test',
					},
				],
			}),
		} as unknown as Pool;
		const logSpy = jest.spyOn(console, 'log').mockImplementation();

		const result =
			await getCreatedOrCancelledRecurringSignupsFromYesterday(pool);

		expect(result.rowCount).toBe(1);
		const logs = logSpy.mock.calls.map(([line]) => String(line)).join('\n');
		expect(logs).toContain('database_query_completed');
		expect(logs).toContain('"rowCount":1');
		expect(logs).not.toContain('IDENTITY_ID_SENTINEL');
		expect(logs).not.toContain('REMINDER_CODE_SENTINEL');
		expect(logs).not.toContain('EXPORT_EMAIL_SENTINEL@example.test');
		expect(logs).not.toContain('SELECT');
	});

	it('does not log or rethrow sensitive scheduled export errors', async () => {
		const sensitiveError = new Error(
			'REMEDIATION_CODE_SENTINEL EXPORT_EMAIL_SENTINEL@example.test SELECT secret_value',
		);
		jest.mocked(runWithLogging)
			.mockResolvedValueOnce(emptyQueryResult)
			.mockRejectedValueOnce(sensitiveError);
		const errorSpy = jest.spyOn(console, 'error').mockImplementation();

		const rejected = handler().catch((error: unknown) => error);
		const error = await rejected;

		expect(error).toBeInstanceOf(Error);
		if (!(error instanceof Error)) {
			throw new Error(
				'Expected the export handler to reject with an Error',
			);
		}
		expect(error.message).toBe('Scheduled signup export failed');

		const logs = JSON.stringify(errorSpy.mock.calls);
		expect(errorSpy).toHaveBeenCalledWith('scheduled_signup_export_failed');
		expect(logs).not.toContain(sensitiveError.message);
		expect(logs).not.toContain('REMEDIATION_CODE_SENTINEL');
		expect(logs).not.toContain('EXPORT_EMAIL_SENTINEL@example.test');
		expect(logs).not.toContain('secret_value');
		expect(logs).not.toContain('SELECT');
	});
});
