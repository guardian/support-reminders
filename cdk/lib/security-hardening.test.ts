import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { codeProps } from '../bin/cdk';
import { SupportReminders } from './support-reminders';

type SynthesizedResource = {
	Type: string;
	Properties: {
		Name?: string;
		Schema?: {
			required?: string[];
			properties?: Record<string, unknown>;
		};
		PathPart?: string;
		HttpMethod?: string;
		ResourceId?: { Ref: string };
		RequestModels?: Record<string, { Ref: string }>;
	};
};

describe('SupportReminders security configuration', () => {
	it('validates recurring frequencies without changing the one-off model', () => {
		const app = new App();
		const stack = new SupportReminders(
			app,
			'SupportReminders-CODE',
			codeProps,
		);
		const resources = Template.fromStack(stack).toJSON()
			.Resources as Record<string, SynthesizedResource>;
		const models = Object.entries(resources).filter(
			([, resource]) => resource.Type === 'AWS::ApiGateway::Model',
		);
		const oneOffModel = models.find(
			([, resource]) =>
				resource.Properties.Name === 'CreateReminderRequestModel',
		);
		const recurringModel = models.find(
			([, resource]) =>
				resource.Properties.Name ===
				'CreateRecurringReminderRequestModel',
		);

		expect(oneOffModel).toBeDefined();
		expect(recurringModel).toBeDefined();
		expect(oneOffModel?.[1].Properties.Schema?.required).toEqual(['email']);
		expect(
			oneOffModel?.[1].Properties.Schema?.properties
				?.reminderFrequencyMonths,
		).toBeUndefined();
		expect(recurringModel?.[1].Properties.Schema?.required).toEqual([
			'email',
			'reminderFrequencyMonths',
		]);
		expect(
			recurringModel?.[1].Properties.Schema?.properties
				?.reminderFrequencyMonths,
		).toEqual({
			type: 'integer',
			minimum: 1,
			maximum: 2_147_483_647,
		});

		const modelByName = new Map(
			models.map(([logicalId, resource]) => [
				resource.Properties.Name,
				logicalId,
			]),
		);
		const pathByResourceId = new Map(
			Object.entries(resources)
				.filter(
					([, resource]) =>
						resource.Type === 'AWS::ApiGateway::Resource',
				)
				.map(([logicalId, resource]) => [
					logicalId,
					resource.Properties.PathPart,
				]),
		);
		const requestModelByPath = Object.values(resources)
			.filter(
				(resource) =>
					resource.Type === 'AWS::ApiGateway::Method' &&
					resource.Properties.HttpMethod === 'POST',
			)
			.reduce<Record<string, string>>((result, resource) => {
				const pathPart = pathByResourceId.get(
					resource.Properties.ResourceId?.Ref ?? '',
				);
				const modelRef =
					resource.Properties.RequestModels?.['application/json']
						?.Ref;
				if (pathPart && modelRef) {
					result[pathPart] = modelRef;
				}
				return result;
			}, {});

		expect(requestModelByPath['one-off']).toBe(
			modelByName.get('CreateReminderRequestModel'),
		);
		expect(requestModelByPath['recurring']).toBe(
			modelByName.get('CreateRecurringReminderRequestModel'),
		);
	});
});
