import { SQSEvent } from 'aws-lambda';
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
	getParamFromSSM: jest.fn(() => Promise.resolve('IDENTITY_TOKEN_SENTINEL')),
	ssmStage: 'CODE',
}));
jest.mock('../lib/db', () => ({
	writeOneOffSignup: jest.fn(() =>
		Promise.resolve({ rowCount: 1, rows: [] }),
	),
	writeRecurringSignup: jest.fn(() =>
		Promise.resolve({
			rowCount: 1,
			rows: [
				{
					reminder_code: 'REMINDER_CODE_SENTINEL',
					email: 'SIGNUP_EMAIL_SENTINEL@example.test',
				},
			],
		}),
	),
}));
jest.mock('../lib/identity', () => ({
	getOrCreateIdentityIdByEmail: jest.fn(() =>
		Promise.resolve({
			name: 'success',
			identityId: 'IDENTITY_ID_SENTINEL',
		}),
	),
}));

const makeEvent = (body: string, messageId: string): SQSEvent =>
	({
		Records: [
			{
				messageId,
				body,
				messageAttributes: {
					'X-GU-GeoIP-Country-Code': { stringValue: 'GB' },
					EventPath: { stringValue: '/create/recurring' },
				},
			},
		],
	}) as unknown as SQSEvent;

describe('signup logging', () => {
	afterEach(() => {
		jest.restoreAllMocks();
	});

	it('does not log signup event or persisted row data', async () => {
		const logSpy = jest.spyOn(console, 'log').mockImplementation();
		const warnSpy = jest.spyOn(console, 'warn').mockImplementation();
		const body = JSON.stringify({
			email: 'SIGNUP_EMAIL_SENTINEL@example.test',
			reminderFrequencyMonths: 6,
			reminderPlatform: 'WEB',
			reminderComponent: 'THANKYOU',
			reminderStage: 'PRE',
			reminderOption: 'SIGNUP_OPTION_SENTINEL',
		});

		const result = await run(makeEvent(body, 'SQS_MESSAGE_ID_SENTINEL'));

		expect(result.batchItemFailures).toEqual([]);
		const logs = JSON.stringify([
			...logSpy.mock.calls,
			...warnSpy.mock.calls,
		]);
		expect(logs).toContain('signup_batch_received');
		expect(logs).toContain('"recordCount":1');
		expect(logs).not.toContain('SIGNUP_EMAIL_SENTINEL@example.test');
		expect(logs).not.toContain('SIGNUP_OPTION_SENTINEL');
		expect(logs).not.toContain('REMINDER_CODE_SENTINEL');
		expect(logs).not.toContain('IDENTITY_ID_SENTINEL');
		expect(logs).not.toContain('IDENTITY_TOKEN_SENTINEL');
		expect(logs).not.toContain('SQS_MESSAGE_ID_SENTINEL');
		expect(logs).not.toContain(body);
	});

	it('does not log invalid request data on a validation failure', async () => {
		const logSpy = jest.spyOn(console, 'log').mockImplementation();
		const warnSpy = jest.spyOn(console, 'warn').mockImplementation();
		const body = JSON.stringify({
			email: 'INVALID_SIGNUP_EMAIL_SENTINEL@example.test',
			reminderFrequencyMonths: 0,
			reminderPlatform: 'WEB',
			reminderComponent: 'THANKYOU',
			reminderStage: 'PRE',
		});

		const result = await run(
			makeEvent(body, 'FAILED_SQS_MESSAGE_SENTINEL'),
		);

		expect(result.batchItemFailures).toEqual([
			{ itemIdentifier: 'FAILED_SQS_MESSAGE_SENTINEL' },
		]);
		const logs = JSON.stringify([
			...logSpy.mock.calls,
			...warnSpy.mock.calls,
		]);
		expect(logs).toContain('signup_validation_failed');
		expect(logs).toContain('signup_record_failed');
		expect(logs).not.toContain(
			'INVALID_SIGNUP_EMAIL_SENTINEL@example.test',
		);
		expect(logs).not.toContain('FAILED_SQS_MESSAGE_SENTINEL');
		expect(logs).not.toContain(body);
	});
});
