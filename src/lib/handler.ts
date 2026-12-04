import type {
	APIGatewayProxyEvent,
	APIGatewayProxyHandler,
	APIGatewayProxyResult,
	Context,
	SQSBatchResponse,
	SQSEvent,
	SQSHandler,
} from 'aws-lambda';

const getHandler =
	<INPUT, OUTPUT>(run: (event: INPUT) => Promise<OUTPUT>) =>
	async (event: INPUT, context: Context): Promise<OUTPUT> => {
		// If we do not set this then the lambda will wait 10secs before completing.
		// This is because pg starts a 10sec timer for each new client (see idleTimeoutMillis in https://node-postgres.com/api/pool).
		// `callbackWaitsForEmptyEventLoop = false` ensures the invocation ends immediately (https://docs.aws.amazon.com/lambda/latest/dg/nodejs-context.html)
		context.callbackWaitsForEmptyEventLoop = false;

		// setTimeout is necessary because of a bug in the node lambda runtime which can break requests to ssm
		await new Promise((resolve) => setTimeout(resolve));

		try {
			const result = await run(event);
			if (
				typeof result === 'object' &&
				result !== null &&
				'statusCode' in result &&
				typeof result.statusCode === 'number'
			) {
				console.log('Invocation completed', {
					statusCode: result.statusCode,
				});
			} else if (
				typeof result === 'object' &&
				result !== null &&
				'batchItemFailures' in result &&
				Array.isArray(result.batchItemFailures)
			) {
				console.log('Invocation completed', {
					failureCount: result.batchItemFailures.length,
				});
			} else {
				console.log('Invocation completed');
			}
			return result;
		} catch (error) {
			const errorType =
				error instanceof SyntaxError
					? 'SyntaxError'
					: error instanceof TypeError
						? 'TypeError'
						: error instanceof RangeError
							? 'RangeError'
							: error instanceof Error
								? 'Error'
								: 'UnknownError';
			console.error('Invocation failed', { errorType });
			throw error;
		}
	};

export const getApiGatewayHandler = (
	run: (event: APIGatewayProxyEvent) => Promise<APIGatewayProxyResult>,
): APIGatewayProxyHandler => getHandler(run);

export const getSQSHandler = (
	run: (event: SQSEvent) => Promise<SQSBatchResponse>,
): SQSHandler => getHandler(run);
