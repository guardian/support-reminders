import { SSMClient } from '@aws-sdk/client-ssm';
import { SQSBatchResponse, SQSEvent, SQSRecord } from 'aws-lambda';
import { Pool, QueryResult } from 'pg';
import { ZodSchema } from 'zod';
import { createDatabaseConnectionPool } from '../../lib/db';
import { getSQSHandler } from '../../lib/handler';
import { IdentityError, IdentityFailure } from '../../lib/identity';
import {
	getDatabaseParamsFromSSM,
	getParamFromSSM,
	ssmStage,
} from '../../lib/ssm';
import { writeOneOffSignup, writeRecurringSignup } from '../lib/db';
import { getOrCreateIdentityIdByEmail } from '../lib/identity';
import {
	BaseSignupRequest,
	oneOffSignupFromRequest,
	OneOffSignupRequest,
	oneOffSignupRequestSchema,
	recurringSignupFromRequest,
	RecurringSignupRequest,
	recurringSignupRequestSchema,
} from './models';

const ssm = new SSMClient({ region: 'eu-west-1' });

const dbConnectionPoolPromise: Promise<Pool> = getDatabaseParamsFromSSM(
	ssm,
).then(createDatabaseConnectionPool);
const identityAccessTokenPromise: Promise<string> = getParamFromSSM(
	ssm,
	`/support-reminders/idapi/${ssmStage}/accessToken`,
);

export const run = async (event: SQSEvent): Promise<SQSBatchResponse> => {
	console.log('signup_batch_received', { recordCount: event.Records.length });

	// SQS event source is configured with batchSize = 1
	const record = event.Records[0];

	// If there is an error, return the messageId to SQS
	return processRecord(record)
		.then(() => ({
			batchItemFailures: [],
		}))
		.catch(() => {
			console.warn('signup_record_failed');
			return {
				batchItemFailures: [{ itemIdentifier: record.messageId }],
			};
		});
};

const processRecord = (record: SQSRecord): Promise<void> => {
	const country =
		record.messageAttributes['X-GU-GeoIP-Country-Code'].stringValue;

	const eventPath = record.messageAttributes['EventPath'].stringValue;

	const signupRequest: unknown = {
		country,
		...JSON.parse(record.body),
	};

	if (eventPath === '/create/one-off') {
		return runOneOff(signupRequest);
	} else if (eventPath === '/create/recurring') {
		return runRecurring(signupRequest);
	} else {
		return Promise.reject(new Error(`Invalid path: ${String(eventPath)}`));
	}
};

const runOneOff = async (signupRequest: unknown): Promise<void> => {
	const persist = (
		signupRequest: OneOffSignupRequest,
		identityId: string,
		pool: Pool,
	) => {
		const signup = oneOffSignupFromRequest(identityId, signupRequest);
		return writeOneOffSignup(signup, pool, signupRequest.reminderCode);
	};

	return createSignup(signupRequest, oneOffSignupRequestSchema, persist);
};

const runRecurring = async (signupRequest: unknown): Promise<void> => {
	const persist = (
		signupRequest: RecurringSignupRequest,
		identityId: string,
		pool: Pool,
	) => {
		const signup = recurringSignupFromRequest(identityId, signupRequest);
		return writeRecurringSignup(signup, pool, signupRequest.reminderCode);
	};

	return createSignup(signupRequest, recurringSignupRequestSchema, persist);
};

/**
 * There are some validation errors that currently end up on the DLQ which we can't actually fix.  This checks for those.
 * https://github.com/guardian/identity/blob/0580155e9eac0fe52ef4772fa1ae72d91155f258/identity-model/src/main/scala/com/gu/identity/model/Errors.scala
 * The following validation failures should not be passed to the DQL for retry:
 * 	* blocked email providers
 * 	* invalid email addresses (based on Okta validation)
 * 	* incomplete accounts - user did not complete the email verification step on account creation
 * @param identityResult
 * @returns Promise<void>
 */
const ignoreSomeValidationErrors = async (
	identityResult: IdentityFailure,
): Promise<void> => {
	const shouldIgnoreError = (
		identityResult.errorMessage as IdentityError | undefined
	)?.errors.some(
		(error: { message: string; description: string }) =>
			error.message === 'Registration Error' ||
			error.description === 'Invalid email format' ||
			error.message === 'Invalid emailAddress:' ||
			error.message === 'Incomplete user',
	);

	if (!shouldIgnoreError) {
		return Promise.reject(new Error(identityResult.status.toString()));
	} else {
		return Promise.resolve();
	}
};

type Persist<T> = (
	signupRequest: T,
	identityId: string,
	pool: Pool,
) => Promise<QueryResult>;

const createSignup = async <T extends BaseSignupRequest>(
	signupRequest: unknown,
	schema: ZodSchema<T>,
	persist: Persist<T>,
): Promise<void> => {
	const parseResult = schema.safeParse(signupRequest);
	if (parseResult.success) {
		const signup = parseResult.data;
		const token = await identityAccessTokenPromise;
		const pool = await dbConnectionPoolPromise;

		const identityResult = await getOrCreateIdentityIdByEmail(
			signup.email,
			signup.reminderStage,
			token,
		);

		if (identityResult.name === 'success') {
			const dbResult = await persist(
				signup,
				identityResult.identityId,
				pool,
			);

			// A conflict without matching proof is final. Retrying cannot authorize it.
			if (dbResult.rowCount !== 0 && dbResult.rowCount !== 1) {
				return Promise.reject(
					new Error(
						`Unexpected row count in database response: ${dbResult.rowCount ?? 0}`,
					),
				);
			}
		} else {
			return ignoreSomeValidationErrors(identityResult);
		}
	} else {
		console.warn('signup_validation_failed');
		return Promise.reject(new Error('Validation of signup failed'));
	}
};

export const handler = getSQSHandler(run);
