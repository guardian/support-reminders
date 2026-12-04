import { Pool, QueryConfig } from 'pg';
import { createDatabaseConnectionPool, runWithLogging } from './db';

describe('database logging', () => {
	afterEach(() => {
		jest.restoreAllMocks();
	});

	it('logs only the fixed event and row count', async () => {
		const row = {
			reminder_code: 'REMINDER_CODE_SENTINEL',
			email: 'PERSON_SENTINEL@example.test',
			payload: 'REQUEST_PAYLOAD_SENTINEL',
		};
		const pool = {
			query: jest.fn().mockResolvedValue({ rowCount: 1, rows: [row] }),
		} as unknown as Pool;
		const query: QueryConfig = {
			text: 'SELECT $1 AS reminder_code',
			values: ['QUERY_VALUE_SENTINEL'],
		};
		const logSpy = jest.spyOn(console, 'log').mockImplementation();

		const result = await runWithLogging(query, pool);

		expect(result.rows).toEqual([row]);
		const logs = logSpy.mock.calls.map(([line]) => String(line)).join('\n');
		expect(logs).toContain('database_query_completed');
		expect(logs).toContain('"rowCount":1');
		expect(logs).not.toContain('REMINDER_CODE_SENTINEL');
		expect(logs).not.toContain('PERSON_SENTINEL@example.test');
		expect(logs).not.toContain('REQUEST_PAYLOAD_SENTINEL');
		expect(logs).not.toContain('QUERY_VALUE_SENTINEL');
		expect(logs).not.toContain('SELECT');
	});

	it('does not include database credentials in a configuration error', () => {
		expect(() =>
			createDatabaseConnectionPool({
				url: 'INVALID_DATABASE_URL',
				username: 'DB_USERNAME_SENTINEL',
				password: 'DB_PASSWORD_SENTINEL',
			}),
		).toThrow('Could not parse database URL');
	});
});
