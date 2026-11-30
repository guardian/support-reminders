import { Pool, QueryConfig, QueryResult } from 'pg';
import { logInfo } from './log';

export type DBConfig = {
	username: string;
	url: string;
	password: string;
};

export function createDatabaseConnectionPool(dbConfig: DBConfig): Pool {
	const match = /\/\/(.*)\/(.*)/.exec(dbConfig.url);
	if (match !== null) {
		const [, host, database] = match;
		return new Pool({
			host,
			database,
			user: dbConfig.username,
			password: dbConfig.password,

			port: 5432,
		});
	}

	throw new Error('Could not parse database URL');
}

export function runWithLogging(
	queryConfig: QueryConfig,
	pool: Pool,
): Promise<QueryResult> {
	return pool.query(queryConfig).then((result: QueryResult) => {
		logInfo('database_query_completed', result.rowCount ?? 0);
		return result;
	});
}
