import { z } from 'zod/v4';

const operationId = z.string().min(1).max(512);
const absolutePath = z.string().startsWith('/').max(4096);
export const RepositoryToolSchema = z.enum(['git', 'github']);
export type RepositoryTool = z.infer<typeof RepositoryToolSchema>;
export const RepositoryToolStatusSchema = z
  .object({
    available: z.boolean(),
    source: z.enum(['system', 'managed']).nullable(),
  })
  .strict();
export const RepositoryToolsStatusSchema = z
  .object({
    git: RepositoryToolStatusSchema,
    github: RepositoryToolStatusSchema,
  })
  .strict();
export type RepositoryToolsStatus = z.infer<typeof RepositoryToolsStatusSchema>;
export const RepositoryToolProgressSchema = z.discriminatedUnion('phase', [
  z
    .object({
      tool: RepositoryToolSchema,
      phase: z.literal('downloading'),
      receivedBytes: z.number().int().nonnegative().safe(),
      totalBytes: z.number().int().positive().safe(),
    })
    .strict(),
  z
    .object({ tool: RepositoryToolSchema, phase: z.literal('verifying') })
    .strict(),
  z.object({ tool: RepositoryToolSchema, phase: z.literal('ready') }).strict(),
]);
export type RepositoryToolProgress = z.infer<
  typeof RepositoryToolProgressSchema
>;
export const LocalGithubAccountSchema = z
  .object({
    id: z.number().int().positive().safe(),
    login: z.string().min(1).max(100),
  })
  .strict();
export type LocalGithubAccount = z.infer<typeof LocalGithubAccountSchema>;
export const LocalGithubRepositorySchema = z
  .object({
    id: z.number().int().positive().safe(),
    owner: z.string().min(1).max(100),
    name: z.string().min(1).max(100),
    fullName: z.string().min(1).max(256),
    private: z.boolean(),
    defaultBranch: z.string().max(1024),
    htmlUrl: z.string().url().max(2048),
  })
  .strict();
export type LocalGithubRepository = z.infer<typeof LocalGithubRepositorySchema>;
export const RepositoryAuthorizationSchema = z
  .object({
    id: operationId,
    userCode: z.string().min(1).max(64),
    verificationUri: z.literal('https://github.com/login/device'),
  })
  .strict();
export type RepositoryAuthorization = z.infer<
  typeof RepositoryAuthorizationSchema
>;
export const RepositoryErrorCodeSchema = z.enum([
  'REPOSITORY_UNAVAILABLE',
  'REPOSITORY_AUTH_REQUIRED',
  'REPOSITORY_AUTH_FAILED',
  'REPOSITORY_AUTH_TIMEOUT',
  'REPOSITORY_ACCESS_DENIED',
  'REPOSITORY_CANCELLED',
  'REPOSITORY_ACCOUNT_CHANGED',
  'REPOSITORY_RATE_LIMITED',
  'REPOSITORY_INVALID_SOURCE',
  'REPOSITORY_PROVIDER_UNAVAILABLE',
  'REPOSITORY_CLONE_FAILED',
  'REPOSITORY_TOOL_FAILED',
]);
export type RepositoryErrorCode = z.infer<typeof RepositoryErrorCodeSchema>;
/** Only app-native requests; these are never agent tools or hosted API inputs. */
export const RepositoryConnectionRequestSchema = z.discriminatedUnion(
  'action',
  [
    z.object({ action: z.literal('status') }).strict(),
    z.object({ action: z.literal('start'), operationId }).strict(),
    z.object({ action: z.literal('poll'), operationId }).strict(),
    z.object({ action: z.literal('cancel'), operationId }).strict(),
    z.object({ action: z.literal('repositories'), operationId }).strict(),
  ],
);
export type RepositoryConnectionRequest = z.infer<
  typeof RepositoryConnectionRequestSchema
>;
export const RepositoryConnectionResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('disconnected') }).strict(),
  z
    .object({
      status: z.literal('connected'),
      account: LocalGithubAccountSchema,
    })
    .strict(),
  z
    .object({
      status: z.literal('pending'),
      authorization: RepositoryAuthorizationSchema,
    })
    .strict(),
  z.object({ status: z.literal('cancelled') }).strict(),
  z
    .object({
      status: z.literal('repositories'),
      account: LocalGithubAccountSchema,
      repositories: z.array(LocalGithubRepositorySchema),
    })
    .strict(),
]);
export type RepositoryConnectionResult = z.infer<
  typeof RepositoryConnectionResultSchema
>;
export const RepositorySourceSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('github'),
      accountId: z.number().int().positive().safe(),
      repositoryId: z.number().int().positive().safe(),
      owner: z.string().min(1).max(100),
      name: z.string().min(1).max(100),
    })
    .strict(),
  z
    .object({ kind: z.literal('url'), url: z.string().trim().min(1).max(4096) })
    .strict(),
]);
export type RepositorySource = z.infer<typeof RepositorySourceSchema>;
/** Paths are supplied by the native verifier, never accepted from the webview. */
export const RepositoryRuntimeSchema = z
  .object({
    git: absolutePath.nullable(),
    github: absolutePath.nullable(),
    gitExecPath: absolutePath.optional(),
    gitTemplateDir: absolutePath.optional(),
    sshAuthSock: absolutePath.optional(),
  })
  .strict();
export type RepositoryRuntime = z.infer<typeof RepositoryRuntimeSchema>;
