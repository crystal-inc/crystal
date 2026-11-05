import { z } from 'zod';

const Id = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
export const GithubAccountSchema = z
  .object({
    id: Id,
    login: z.string().min(1),
    avatarUrl: z.string().url(),
    htmlUrl: z.string().url(),
  })
  .strict();
export const GithubConnectionStatusSchema = z
  .object({
    configured: z.boolean(),
    account: GithubAccountSchema.nullable(),
    installationUrl: z.string().url().nullable(),
  })
  .strict();
export const GithubConnectionStartInputSchema = z
  .object({
    codeChallenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    client: z.enum(['native', 'browser']).default('native'),
  })
  .strict();
export const GithubConnectionStartResultSchema = z
  .object({ startUrl: z.string().url() })
  .strict();
export const GithubConnectionCompleteInputSchema = z
  .object({
    code: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    codeVerifier: z.string().regex(/^[A-Za-z0-9._~-]{43,128}$/),
  })
  .strict();
export const GithubInstallationSchema = z
  .object({
    id: Id,
    accountLogin: z.string().min(1),
    manageUrl: z.string().url(),
  })
  .strict();
export const GithubInstallationsResultSchema = z
  .object({ installations: z.array(GithubInstallationSchema) })
  .strict();
export const GithubRepositorySchema = z
  .object({
    id: Id,
    installationId: Id,
    owner: z.string().regex(/^[A-Za-z0-9-]+$/),
    name: z.string().regex(/^[A-Za-z0-9_.-]+$/),
    fullName: z.string().min(1),
    private: z.boolean(),
    defaultBranch: z.string().min(1),
    htmlUrl: z.string().url(),
  })
  .strict();
/** Opaque cursor pages the full accessible catalogue; search is client-side after loading pages. */
export const GithubRepositoriesInputSchema = z
  .object({
    installationId: z.coerce
      .number()
      .int()
      .positive()
      .max(Number.MAX_SAFE_INTEGER)
      .optional(),
    cursor: z.string().max(256).optional(),
  })
  .strict();
export const GithubRepositoriesResultSchema = z
  .object({
    repositories: z.array(GithubRepositorySchema),
    nextCursor: z.string().nullable(),
  })
  .strict();
export const GithubCloneCredentialInputSchema = z
  .object({ repositoryId: Id, installationId: Id })
  .strict();
/** Sensitive, transient response: never persist or log; pass only to the local clone operation. */
export const GithubCloneCredentialResultSchema = z
  .object({
    repository: GithubRepositorySchema,
    accessToken: z.string().min(1),
    expiresAt: z.number().int().positive(),
  })
  .strict();
export type GithubAccount = z.infer<typeof GithubAccountSchema>;
export type GithubConnectionStatus = z.infer<
  typeof GithubConnectionStatusSchema
>;
export type GithubConnectionStartInput = z.infer<
  typeof GithubConnectionStartInputSchema
>;
export type GithubConnectionStartResult = z.infer<
  typeof GithubConnectionStartResultSchema
>;
export type GithubConnectionCompleteInput = z.infer<
  typeof GithubConnectionCompleteInputSchema
>;
export type GithubInstallation = z.infer<typeof GithubInstallationSchema>;
export type GithubInstallationsResult = z.infer<
  typeof GithubInstallationsResultSchema
>;
export type GithubRepository = z.infer<typeof GithubRepositorySchema>;
export type GithubRepositoriesInput = z.infer<
  typeof GithubRepositoriesInputSchema
>;
export type GithubRepositoriesResult = z.infer<
  typeof GithubRepositoriesResultSchema
>;
export type GithubCloneCredentialInput = z.infer<
  typeof GithubCloneCredentialInputSchema
>;
export type GithubCloneCredentialResult = z.infer<
  typeof GithubCloneCredentialResultSchema
>;
