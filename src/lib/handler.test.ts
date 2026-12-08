import { APIGatewayProxyEvent, Context, SQSEvent } from 'aws-lambda';
import { getApiGatewayHandler, getSQSHandler } from './handler';

const context = { callbackWaitsForEmptyEventLoop: true } as Context;

describe('handler logging', () => {
	afterEach(() => {
		jest.restoreAllMocks();
	});

	it('logs the API status without logging its response body', async () => {
		const logSpy = jest.spyOn(console, 'log').mockImplementation();
		const handler = getApiGatewayHandler(() =>
			Promise.resolve({
				statusCode: 200,
				body: JSON.stringify({
					reminderCode: 'REMINDER_CODE_SENTINEL',
					email: 'PERSON_SENTINEL@example.test',
				}),
			}),
		);

		const result = await handler(
			{} as APIGatewayProxyEvent,
			context,
			jest.fn(),
		);

		expect(result).toBeDefined();
		if (!result) {
			throw new Error('Expected API Gateway response');
		}
		expect(result.statusCode).toBe(200);
		expect(logSpy).toHaveBeenCalledWith('Invocation completed', {
			statusCode: 200,
		});
		const logs = JSON.stringify(logSpy.mock.calls);
		expect(logs).not.toContain('REMINDER_CODE_SENTINEL');
		expect(logs).not.toContain('PERSON_SENTINEL@example.test');
	});

	it('logs a safe error type without the raw error message', async () => {
		const errorSpy = jest.spyOn(console, 'error').mockImplementation();
		const handler = getApiGatewayHandler(() =>
			Promise.reject(new Error('ERROR_EMAIL_SENTINEL@example.test')),
		);

		await expect(
			handler({} as APIGatewayProxyEvent, context, jest.fn()),
		).rejects.toThrow('ERROR_EMAIL_SENTINEL@example.test');

		expect(errorSpy).toHaveBeenCalledWith('Invocation failed', {
			errorType: 'Error',
		});
		expect(JSON.stringify(errorSpy.mock.calls)).not.toContain(
			'ERROR_EMAIL_SENTINEL@example.test',
		);
	});

	it('logs an SQS failure count without the message identifier', async () => {
		const logSpy = jest.spyOn(console, 'log').mockImplementation();
		const handler = getSQSHandler(() =>
			Promise.resolve({
				batchItemFailures: [
					{ itemIdentifier: 'SQS_MESSAGE_ID_SENTINEL' },
				],
			}),
		);

		const result = await handler({} as SQSEvent, context, jest.fn());

		expect(result).toBeDefined();
		if (!result) {
			throw new Error('Expected SQS batch response');
		}
		expect(result.batchItemFailures).toHaveLength(1);
		expect(logSpy).toHaveBeenCalledWith('Invocation completed', {
			failureCount: 1,
		});
		expect(JSON.stringify(logSpy.mock.calls)).not.toContain(
			'SQS_MESSAGE_ID_SENTINEL',
		);
	});
});
