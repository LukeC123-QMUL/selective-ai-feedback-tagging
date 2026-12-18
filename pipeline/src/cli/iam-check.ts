import { BedrockRuntimeClient, ConverseCommand } from "@aws-sdk/client-bedrock-runtime";
import { AssumeRoleCommand, GetCallerIdentityCommand, STSClient } from "@aws-sdk/client-sts";
import { createNovaTagger } from "../nova.js";

/**
 * Security evidence for least privilege. Assumes the feedback-tagging-nova-invoker role, then:
 *   1. tags a comment with Nova Micro (expected: allowed)
 *   2. calls two other models (expected: AccessDeniedException)
 * The output is the screenshot for the report.
 *
 *   ROLE_ARN=arn:aws:iam::<account>:role/feedback-tagging-nova-invoker npm run iam-check
 */

const roleArn = process.env.ROLE_ARN;
if (!roleArn) throw new Error("Set ROLE_ARN to the feedback-tagging-nova-invoker role ARN");

const sts = new STSClient({ region: "us-east-1" });
const { Credentials } = await sts.send(
  new AssumeRoleCommand({ RoleArn: roleArn, RoleSessionName: "iam-least-privilege-check", DurationSeconds: 900 }),
);
if (!Credentials?.AccessKeyId || !Credentials.SecretAccessKey) throw new Error("AssumeRole returned no credentials");
const credentials = {
  accessKeyId: Credentials.AccessKeyId,
  secretAccessKey: Credentials.SecretAccessKey,
  sessionToken: Credentials.SessionToken,
};

const identity = await new STSClient({ region: "us-east-1", credentials }).send(new GetCallerIdentityCommand({}));
const mask = (text = "") => text.replaceAll(/\b\d{12}\b/g, "<account>");
console.log(`Running as ${mask(identity.Arn)}\n`);

const bedrock = new BedrockRuntimeClient({ region: "us-east-1", credentials, maxAttempts: 1 });

const tags = await createNovaTagger(bedrock)("The search keeps showing no results for films I know exist");
console.log(`ALLOWED  us.amazon.nova-micro-v1:0  -> ${JSON.stringify(tags.tags)}`);

for (const modelId of ["us.amazon.nova-pro-v1:0", "us.anthropic.claude-sonnet-5-5"]) {
  try {
    await bedrock.send(
      new ConverseCommand({ modelId, messages: [{ role: "user", content: [{ text: "Say hello" }] }] }),
    );
    console.log(`ALLOWED  ${modelId}  <- unexpected: the policy is too broad`);
    process.exitCode = 1;
  } catch (error) {
    const e = error as Error;
    console.log(`DENIED   ${modelId}  -> ${e.name}: ${mask(e.message)}`);
  }
}
