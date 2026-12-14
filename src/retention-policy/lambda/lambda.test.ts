import type { Pool } from 'pg';
import { DatabaseError } from 'pg';
import { createDatabaseConnectionPool } from '../../lib/db';
import { getParamFromSSM } from '../../lib/ssm';
import { deleteExpiredSignups } from '../lib/db';
import { handler } from './lambda';

jest.mock('../../lib/db');
jest.mock('../../lib/ssm', () => ({
	getParamFromSSM: jest.fn(),
	ssmStage: 'CODE',
}));
jest.mock('../lib/db');

afterEach(() => {
	jest.resetAllMocks();
	jest.restoreAllMocks();
});

it('logs the SQLSTATE and closes the pool after a database failure', async () => {
	const close = jest.fn().mockResolvedValue(undefined);
	jest.mocked(createDatabaseConnectionPool).mockReturnValue({
		end: close,
	} as unknown as Pool);
	jest.mocked(getParamFromSSM).mockResolvedValue('test-value');
	const error = new DatabaseError('Sensitive database detail', 0, 'error');
	error.code = '42501';
	jest.mocked(deleteExpiredSignups).mockRejectedValue(error);
	const log = jest
		.spyOn(console, 'error')
		.mockImplementation(() => undefined);

	await expect(handler()).rejects.toThrow(
		'Scheduled reminder retention failed',
	);
	expect(log).toHaveBeenCalledWith(
		JSON.stringify({
			event: 'reminder_retention_failed',
			sqlState: '42501',
		}),
	);
	expect(log).toHaveBeenCalledTimes(1);
	expect(close).toHaveBeenCalledTimes(1);
});

it('reports a configuration failure before opening a database connection', async () => {
	jest.mocked(getParamFromSSM).mockRejectedValue(
		new Error('Sensitive configuration detail'),
	);

	await expect(handler()).rejects.toThrow(
		'Could not load reminder retention database configuration',
	);
	expect(createDatabaseConnectionPool).not.toHaveBeenCalled();
});
