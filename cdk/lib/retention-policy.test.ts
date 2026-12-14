import { App } from 'aws-cdk-lib';
import { Capture, Match, Template } from 'aws-cdk-lib/assertions';
import { codeProps, prodProps } from '../bin/cdk';
import { SupportReminders } from './support-reminders';

describe.each([codeProps, prodProps])(
	'Reminder retention in $stage',
	(props) => {
		it('keeps the purge schedule disabled and scopes permissions to its own stage and function', () => {
			const { stage } = props;
			const stackName = `SupportReminders-${stage}`;
			const template = Template.fromStack(
				new SupportReminders(new App(), stackName, props),
			);
			const functionName = `support-reminders-retention-policy-${stage}`;
			const functionId = template.getResourceId('AWS::Lambda::Function', {
				Properties: { FunctionName: functionName },
			});
			const role = new Capture();
			template.hasResourceProperties('AWS::Lambda::Function', {
				FunctionName: functionName,
				Handler: 'retention-policy/lambda/lambda.handler',
				Role: { 'Fn::GetAtt': [role, 'Arn'] },
			});

			const targets = Match.arrayWith([
				Match.objectLike({
					Arn: { 'Fn::GetAtt': [functionId, 'Arn'] },
				}),
			]);
			template.resourcePropertiesCountIs(
				'AWS::Events::Rule',
				{ Targets: targets },
				1,
			);
			template.hasResourceProperties('AWS::Events::Rule', {
				Targets: targets,
				ScheduleExpression: 'cron(30 23 * * ? *)',
				State: 'DISABLED',
				Tags: Match.arrayWith([
					{ Key: 'App', Value: 'support-reminders' },
				]),
			});

			const parameterArn = (path: string) => ({
				'Fn::Join': [
					'',
					[
						'arn:aws:ssm:',
						{ Ref: 'AWS::Region' },
						':',
						{ Ref: 'AWS::AccountId' },
						`:parameter${path}`,
					],
				],
			});
			const retentionPath = `/support-reminders/retention-db-config/${stage}`;
			const sharedPath = `/${stage}/${props.stack}/support-reminders`;
			const retentionAccess = {
				Action: 'ssm:GetParameter',
				Effect: 'Allow',
				Resource: Match.arrayEquals(
					['url', 'username', 'password'].map((name) =>
						parameterArn(`${retentionPath}/${name}`),
					),
				),
			};
			const retentionPolicy = {
				PolicyDocument: {
					Statement: Match.arrayWith([retentionAccess]),
				},
			};
			template.resourcePropertiesCountIs(
				'AWS::IAM::Policy',
				retentionPolicy,
				1,
			);
			template.hasResourceProperties('AWS::IAM::Policy', {
				Roles: Match.arrayEquals([{ Ref: role.asString() }]),
				PolicyDocument: {
					Statement: Match.arrayWith([
						retentionAccess,
						{
							Action: [
								'ssm:GetParameter',
								'ssm:GetParameters',
								'ssm:GetParametersByPath',
							],
							Effect: 'Deny',
							Resource: Match.arrayEquals([
								parameterArn(sharedPath),
								parameterArn(`${sharedPath}/*`),
							]),
						},
					]),
				},
			});

			template.hasResourceProperties('AWS::CloudWatch::Alarm', {
				ActionsEnabled: stage === 'PROD',
				Metrics: Match.arrayWith([
					Match.objectLike({
						MetricStat: {
							Metric: {
								Dimensions: [
									{
										Name: 'FunctionName',
										Value: { Ref: functionId },
									},
								],
								MetricName: 'Errors',
							},
						},
					}),
				]),
			});
		});
	},
);
