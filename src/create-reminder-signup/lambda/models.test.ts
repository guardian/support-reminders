import {
	oneOffSignupRequestSchema,
	recurringSignupRequestSchema,
} from './models';

const oneOffSignupRequest = {
	email: 'test-reminders10@theguardian.com',
	reminderPeriod: '2021-01-01',
	reminderPlatform: 'WEB',
	reminderComponent: 'EPIC',
	reminderStage: 'PRE',
	reminderOption: 'us-eoy-2020-both',
};

const recurringSignupRequest = {
	email: 'test-reminders10@theguardian.com',
	reminderFrequencyMonths: 6,
	reminderPlatform: 'WEB',
	reminderComponent: 'THANKYOU',
	reminderStage: 'POST',
	reminderOption: '6-months',
};

describe('request validation', () => {
	it('accepts a good OneOffSignupRequest', () => {
		const result = oneOffSignupRequestSchema.safeParse(oneOffSignupRequest);
		expect(result.success).toBe(true);
	});

	it('accepts a good OneOffSignupRequest with no reminderOption', () => {
		const result = oneOffSignupRequestSchema.safeParse({
			...oneOffSignupRequest,
			reminderOption: undefined,
		});
		expect(result.success).toBe(true);
	});

	it('rejects a OneOffSignupRequest with a really long email', () => {
		let email = '';
		for (let i = 0; i < 100; i++) {
			email += 'e';
		}
		email += '@gmail.com';

		const result = oneOffSignupRequestSchema.safeParse({
			...oneOffSignupRequest,
			email,
		});
		expect(result.success).toBe(false);
		expect(result.error?.issues[0].message).toEqual(
			'Too big: expected string to have <=100 characters',
		);
	});

	it('rejects a OneOffSignupRequest with invalid reminderPeriod', () => {
		const result = oneOffSignupRequestSchema.safeParse({
			...oneOffSignupRequest,
			reminderPeriod: 'a',
		});
		expect(result.success).toBe(false);
		expect(result.error?.issues[0].message).toEqual('Invalid ISO date');
	});

	it.each([1, 3, 6, 2_147_483_647])(
		'accepts a RecurringSignupRequest with frequency %i',
		(reminderFrequencyMonths) => {
			const result = recurringSignupRequestSchema.safeParse({
				...recurringSignupRequest,
				reminderFrequencyMonths,
			});
			expect(result.success).toBe(true);
		},
	);

	it.each([0, -1, 0.5, 2_147_483_648])(
		'rejects a RecurringSignupRequest with frequency %s',
		(reminderFrequencyMonths) => {
			const result = recurringSignupRequestSchema.safeParse({
				...recurringSignupRequest,
				reminderFrequencyMonths,
			});
			expect(result.success).toBe(false);
		},
	);

	it('rejects a RecurringSignupRequest with invalid reminderFrequencyMonths', () => {
		const result = recurringSignupRequestSchema.safeParse({
			...recurringSignupRequest,
			reminderFrequencyMonths: 'a',
		});
		expect(result.success).toBe(false);
		expect(result.error?.issues[0].message).toEqual(
			'Invalid input: expected number, received string',
		);
	});

	it('transforms an email address containing a space', () => {
		// Identity’s guest creation endpoint errors if the provided email address is more than 100 characters long
		// See baseSignupRequestSchema definition for details
		const email = 'test after plus@theguardian.com';
		const result = oneOffSignupRequestSchema.safeParse({
			...oneOffSignupRequest,
			email,
		});
		expect(result.success).toBe(true);
		expect(result.data?.email).toBe('test+after+plus@theguardian.com');
	});
});
