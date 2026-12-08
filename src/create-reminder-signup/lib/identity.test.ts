import { getOrCreateIdentityIdByEmail } from './identity';

describe('Identity guest creation logging', () => {
	afterEach(() => {
		jest.restoreAllMocks();
	});

	it('omits email and response data when lookup and guest creation fail', async () => {
		const email = 'GUEST_EMAIL_SENTINEL@example.test';
		const accessToken = 'GUEST_ACCESS_TOKEN_SENTINEL';
		const lookupBody = {
			errors: [{ message: 'Not found', description: 'No user exists' }],
		};
		const guestBody = {
			marker: 'GUEST_RESPONSE_SENTINEL',
			description: 'GUEST_RESPONSE_DESCRIPTION_SENTINEL',
		};
		const fetchSpy = jest
			.spyOn(globalThis, 'fetch')
			.mockResolvedValueOnce(
				new Response(JSON.stringify(lookupBody), { status: 404 }),
			)
			.mockResolvedValueOnce(
				new Response(JSON.stringify(guestBody), { status: 500 }),
			)
			.mockResolvedValue(
				new Response(JSON.stringify(guestBody), { status: 500 }),
			);
		const warnSpy = jest.spyOn(console, 'warn').mockImplementation();

		const result = await getOrCreateIdentityIdByEmail(
			email,
			'PRE',
			accessToken,
		);

		expect(result).toMatchObject({ name: 'failure', status: 500 });
		expect(fetchSpy).toHaveBeenCalledTimes(3);
		expect(warnSpy).toHaveBeenCalledWith('identity_lookup_failed', {
			statusCode: 404,
		});
		expect(warnSpy).toHaveBeenCalledWith('identity_guest_creation_failed', {
			statusCode: 500,
		});
		const logs = JSON.stringify(warnSpy.mock.calls);
		expect(logs).not.toContain(email);
		expect(logs).not.toContain(accessToken);
		expect(logs).not.toContain('GUEST_RESPONSE_SENTINEL');
		expect(logs).not.toContain('GUEST_RESPONSE_DESCRIPTION_SENTINEL');
	});
});
