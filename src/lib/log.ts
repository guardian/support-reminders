export function logInfo(
	event: 'database_query_completed',
	rowCount: number,
): void {
	console.log(JSON.stringify({ event, rowCount }));
}
