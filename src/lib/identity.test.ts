import { getIdentityIdByEmail, IdentityFailure } from './identity';

describe('Identity response logging', () => {
	afterEach(() => {
		jest.restoreAllMocks();
	});

	it('logs only status when an identity lookup fails', async () => {
		const email = 'LOOKUP_EMAIL_SENTINEL@example.test';
		const accessToken = 'ACCESS_TOKEN_SENTINEL';
		const responseBody = {
			marker: 'IDENTITY_RESPONSE_SENTINEL',
			description: 'RESPONSE_DESCRIPTION_SENTINEL',
		};
		const fetchSpy = jest
			.spyOn(globalThis, 'fetch')
			.mockResolvedValue(
				new Response(JSON.stringify(responseBody), { status: 500 }),
			);
		const warnSpy = jest.spyOn(console, 'warn').mockImplementation();

		const result = await getIdentityIdByEmail(email, accessToken);

		expect(result).toMatchObject<Partial<IdentityFailure>>({
			name: 'failure',
			status: 500,
		});
		expect(warnSpy).toHaveBeenCalledWith('identity_lookup_failed', {
			statusCode: 500,
		});
		const logs = JSON.stringify(warnSpy.mock.calls);
		expect(logs).not.toContain(email);
		expect(logs).not.toContain(accessToken);
		expect(logs).not.toContain('IDENTITY_RESPONSE_SENTINEL');
		expect(logs).not.toContain('RESPONSE_DESCRIPTION_SENTINEL');
		expect(fetchSpy).toHaveBeenCalledTimes(1);
	});

	it('omits personal data when the identity response has an invalid shape', async () => {
		const email = 'INVALID_SHAPE_EMAIL_SENTINEL@example.test';
		const responseBody = { marker: 'INVALID_RESPONSE_SENTINEL' };
		jest.spyOn(globalThis, 'fetch').mockResolvedValue(
			new Response(JSON.stringify(responseBody), { status: 200 }),
		);
		const warnSpy = jest.spyOn(console, 'warn').mockImplementation();

		const result = await getIdentityIdByEmail(
			email,
			'ACCESS_TOKEN_SENTINEL',
		);

		expect(result).toMatchObject({ name: 'failure', status: 500 });
		expect(warnSpy).toHaveBeenCalledWith(
			'identity_lookup_response_invalid',
			{ statusCode: 200 },
		);
		const logs = JSON.stringify(warnSpy.mock.calls);
		expect(logs).not.toContain(email);
		expect(logs).not.toContain('ACCESS_TOKEN_SENTINEL');
		expect(logs).not.toContain('INVALID_RESPONSE_SENTINEL');
	});
});
