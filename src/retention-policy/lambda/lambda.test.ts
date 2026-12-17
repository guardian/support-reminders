import { DatabaseError, Pool } from 'pg';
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

it('logs the deletion counts and closes the pool after a successful run', async () => {
	const pool = new Pool();
	const close = jest.spyOn(pool, 'end');
	jest.mocked(createDatabaseConnectionPool).mockReturnValue(pool);
	const [url, username, password] = ['test-url', 'test-username', ''];
	const getParam = jest.mocked(getParamFromSSM);
	getParam
		.mockResolvedValueOnce(url)
		.mockResolvedValueOnce(username)
		.mockResolvedValueOnce(password);
	const counts = { oneOffDeleted: 2, recurringDeleted: 1 };
	jest.mocked(deleteExpiredSignups).mockResolvedValue(counts);
	const log = jest.spyOn(console, 'info').mockImplementation(() => undefined);

	await handler();

	expect(getParam.mock.calls.map(([, path]) => path)).toEqual([
		'/support-reminders/retention-db-config/CODE/url',
		'/support-reminders/retention-db-config/CODE/username',
		'/support-reminders/retention-db-config/CODE/password',
	]);
	expect(createDatabaseConnectionPool).toHaveBeenCalledWith({
		url,
		username,
		password,
	});
	expect(deleteExpiredSignups).toHaveBeenCalledWith(pool, expect.any(Date));
	expect(log).toHaveBeenCalledWith(
		JSON.stringify({ event: 'reminder_retention_completed', ...counts }),
	);
	expect(close).toHaveBeenCalledTimes(1);
});

it('logs the SQLSTATE and closes the pool after a database failure', async () => {
	const pool = new Pool();
	const close = jest.spyOn(pool, 'end');
	jest.mocked(createDatabaseConnectionPool).mockReturnValue(pool);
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
