import { Pool } from 'pg';
import { cancelPendingSignups } from './db';

jest.mock('../../lib/db', () => ({
	runWithLogging: jest.fn(() => Promise.resolve({ rowCount: 0, rows: [] })),
}));

describe('cancellation database logging', () => {
	afterEach(() => {
		jest.restoreAllMocks();
	});

	it('does not log a missing reminder code', async () => {
		const warnSpy = jest.spyOn(console, 'warn').mockImplementation();
		const reminderCode = 'MISSING_REMINDER_CODE_SENTINEL';

		const result = await cancelPendingSignups(reminderCode, {} as Pool);

		expect(result).toBe(0);
		expect(warnSpy).toHaveBeenCalledWith('No reminder row found');
		expect(JSON.stringify(warnSpy.mock.calls)).not.toContain(reminderCode);
	});
});
