import { APIGatewayProxyEvent } from 'aws-lambda';
import { Pool } from 'pg';
import { run } from './lambda';

jest.mock('../../lib/db', () => ({
	createDatabaseConnectionPool: jest.fn(() => ({}) as Pool),
}));
jest.mock('../../lib/ssm', () => ({
	getDatabaseParamsFromSSM: jest.fn(() =>
		Promise.resolve({
			url: 'postgresql://localhost/reminders',
			username: 'DB_USERNAME_SENTINEL',
			password: 'DB_PASSWORD_SENTINEL',
		}),
	),
}));
jest.mock('../lib/db', () => ({
	cancelPendingSignups: jest.fn(() => Promise.resolve(1)),
}));

describe('cancellation logging', () => {
	afterEach(() => {
		jest.restoreAllMocks();
	});

	it('does not log reminder codes or request bodies on success', async () => {
		const logSpy = jest.spyOn(console, 'log').mockImplementation();
		const warnSpy = jest.spyOn(console, 'warn').mockImplementation();
		const body = JSON.stringify({
			reminderCode: 'CANCEL_CODE_SENTINEL',
			email: 'CANCEL_EMAIL_SENTINEL@example.test',
			payload: 'CANCEL_BODY_SENTINEL',
		});

		const result = await run({ body } as APIGatewayProxyEvent);

		expect(result.statusCode).toBe(200);
		const logs = JSON.stringify([
			...logSpy.mock.calls,
			...warnSpy.mock.calls,
		]);
		expect(logs).not.toContain('CANCEL_CODE_SENTINEL');
		expect(logs).not.toContain('CANCEL_EMAIL_SENTINEL@example.test');
		expect(logs).not.toContain('CANCEL_BODY_SENTINEL');
		expect(logs).not.toContain(body);
	});

	it('does not log request data on validation failure', async () => {
		const warnSpy = jest.spyOn(console, 'warn').mockImplementation();
		const body = JSON.stringify({
			reminderCode: 123,
			email: 'INVALID_CANCEL_EMAIL_SENTINEL@example.test',
		});

		const result = await run({ body } as APIGatewayProxyEvent);

		expect(result.statusCode).toBe(400);
		expect(warnSpy).toHaveBeenCalledWith('cancellation_validation_failed');
		const logs = JSON.stringify(warnSpy.mock.calls);
		expect(logs).not.toContain(
			'INVALID_CANCEL_EMAIL_SENTINEL@example.test',
		);
		expect(logs).not.toContain(body);
	});
});
