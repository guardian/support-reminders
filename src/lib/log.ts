export function logInfo(rowCount: number): void {
	console.log(
		JSON.stringify({ event: 'database_query_completed', rowCount }),
	);
}
