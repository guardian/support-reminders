import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { codeProps, prodProps } from '../bin/cdk';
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
		FunctionName?: string;
		Role?: { 'Fn::GetAtt'?: [string, string] };
		Roles?: Array<{ Ref: string }>;
		PolicyDocument?: unknown;
		DefaultAction?: Record<string, unknown>;
		Rules?: Array<Record<string, unknown>>;
		ResourceArn?: unknown;
		WebACLArn?: unknown;
		RestApiId?: { Ref: string };
	};
};

const createCodeStackResources = (): Record<string, SynthesizedResource> => {
	const app = new App();
	const stack = new SupportReminders(app, 'SupportReminders-CODE', codeProps);
	return Template.fromStack(stack).toJSON().Resources as Record<
		string,
		SynthesizedResource
	>;
};

const collectStrings = (value: unknown): string[] => {
	if (typeof value === 'string') {
		return [value];
	}
	if (Array.isArray(value)) {
		return value.flatMap(collectStrings);
	}
	if (typeof value === 'object' && value !== null) {
		return Object.values(value as Record<string, unknown>).flatMap(
			collectStrings,
		);
	}
	return [];
};

describe('SupportReminders security configuration', () => {
	it('validates recurring frequencies without changing the one-off model', () => {
		const resources = createCodeStackResources();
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

	it('limits Identity parameter access to signup and preserves database access', () => {
		const resources = createCodeStackResources();
		const functionNameByRole = new Map<string, string>();
		for (const resource of Object.values(resources)) {
			if (resource.Type !== 'AWS::Lambda::Function') {
				continue;
			}
			const roleRef = resource.Properties.Role?.['Fn::GetAtt']?.[0];
			if (roleRef && resource.Properties.FunctionName) {
				functionNameByRole.set(
					roleRef,
					resource.Properties.FunctionName,
				);
			}
		}

		const policies = Object.values(resources).filter(
			(resource) => resource.Type === 'AWS::IAM::Policy',
		);
		const identityPolicies = policies.filter((policy) =>
			collectStrings(policy.Properties.PolicyDocument).some(
				(value) =>
					value.includes(':parameter/support-reminders/idapi/') ||
					value.includes(
						':parameter/CODE/support/support-reminders/idapi/',
					),
			),
		);
		const databasePolicies = policies.filter((policy) =>
			collectStrings(policy.Properties.PolicyDocument).some(
				(value) =>
					value.includes(':parameter/support-reminders/db-config/') ||
					value.includes(
						':parameter/CODE/support/support-reminders/db-config',
					),
			),
		);
		const attachedFunctionNames = (policy: SynthesizedResource): string[] =>
			(policy.Properties.Roles ?? [])
				.map(({ Ref }) => functionNameByRole.get(Ref))
				.filter((name): name is string => name !== undefined)
				.sort();

		expect(identityPolicies).toHaveLength(1);
		expect(attachedFunctionNames(identityPolicies[0])).toEqual([
			'support-reminders-create-reminder-signup-CODE',
		]);
		expect(databasePolicies).toHaveLength(1);
		expect(attachedFunctionNames(databasePolicies[0])).toEqual([
			'support-reminders-cancel-reminders-CODE',
			'support-reminders-create-reminder-signup-CODE',
			'support-reminders-next-reminders-CODE',
			'support-reminders-reactivate-recurring-reminder-CODE',
			'support-reminders-signup-exports-CODE',
		]);
	});

	it('associates a regional WebACL with the CODE and PROD API stages', () => {
		const managedRule = (name: string) => ({
			Name: name,
			OverrideAction: { None: {} },
			Statement: {
				ManagedRuleGroupStatement: {
					Name: name,
					VendorName: 'AWS',
				},
			},
		});

		for (const [stage, props] of [
			['CODE', codeProps],
			['PROD', prodProps],
		] as const) {
			const app = new App();
			const stack = new SupportReminders(
				app,
				`SupportReminders-${stage}`,
				props,
			);
			const template = Template.fromStack(stack);
			template.resourceCountIs('AWS::WAFv2::WebACL', 1);
			template.resourceCountIs('AWS::WAFv2::WebACLAssociation', 1);
			template.hasResourceProperties('AWS::WAFv2::WebACL', {
				Scope: 'REGIONAL',
				DefaultAction: { Allow: {} },
				Rules: Match.arrayWith([
					Match.objectLike(
						managedRule('AWSManagedRulesCommonRuleSet'),
					),
					Match.objectLike(
						managedRule('AWSManagedRulesKnownBadInputsRuleSet'),
					),
				]),
			});

			const resources = template.toJSON().Resources as Record<
				string,
				SynthesizedResource
			>;
			const stageEntries = Object.entries(resources).filter(
				([, resource]) => resource.Type === 'AWS::ApiGateway::Stage',
			);
			const webAclEntries = Object.entries(resources).filter(
				([, resource]) => resource.Type === 'AWS::WAFv2::WebACL',
			);
			const associations = Object.values(resources).filter(
				(resource) => resource.Type === 'AWS::WAFv2::WebACLAssociation',
			);

			expect(stageEntries).toHaveLength(1);
			expect(webAclEntries).toHaveLength(1);
			expect(associations).toHaveLength(1);
			const [apiStageId, apiStageResource] = stageEntries[0];
			const apiStage = apiStageResource.Properties;
			const [webAclId] = webAclEntries[0];
			const associationResource = associations[0];
			const association = associationResource.Properties;
			const apiStageArn = collectStrings(association.ResourceArn).join(
				'',
			);

			expect(apiStage.RestApiId?.Ref).toBeDefined();
			expect(apiStageArn).toContain(apiStage.RestApiId?.Ref);
			expect(apiStageArn).toContain(`/stages/${apiStageId}`);
			expect(association.WebACLArn).toEqual({
				'Fn::GetAtt': [webAclId, 'Arn'],
			});
		}
	});
});
