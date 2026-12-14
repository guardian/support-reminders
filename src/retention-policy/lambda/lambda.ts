import { SSMClient } from '@aws-sdk/client-ssm';
import { DatabaseError } from 'pg';
import { createDatabaseConnectionPool } from '../../lib/db';
import { getParamFromSSM, ssmStage } from '../../lib/ssm';
import { deleteExpiredSignups } from '../lib/db';

const ssm = new SSMClient({ region: 'eu-west-1' });
const configPath = `/support-reminders/retention-db-config/${ssmStage}`;

export const handler = async (): Promise<void> => {
	const [url, username, password] = await Promise.all([
		getParamFromSSM(ssm, `${configPath}/url`),
		getParamFromSSM(ssm, `${configPath}/username`),
		getParamFromSSM(ssm, `${configPath}/password`),
	]).catch(() => {
		throw new Error(
			'Could not load reminder retention database configuration',
		);
	});
	const pool = createDatabaseConnectionPool({ url, username, password });
	try {
		const counts = await deleteExpiredSignups(pool, new Date());
		console.info(
			JSON.stringify({
				event: 'reminder_retention_completed',
				...counts,
			}),
		);
	} catch (error) {
		console.error(
			JSON.stringify({
				event: 'reminder_retention_failed',
				sqlState:
					error instanceof DatabaseError ? error.code : undefined,
			}),
		);
		throw new Error('Scheduled reminder retention failed');
	} finally {
		await pool.end();
	}
};
