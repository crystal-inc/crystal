import { z } from 'zod';
import { AgentLocalFileSchema, LocalFileRequestSchema } from './files';
import { BrowserCallSchema, BrowserExecutionWireSchema } from './browser-wire';
import { LocalAiAssignmentFenceSchema } from './execution';
import { CodeProjectLocalWireResultSchema } from './code-project-wire';
import {
  CodeProjectLocalInputSchema,
  type CodeProjectLocalInput,
} from './code-project';
import { ManagedProviderSchema } from './providers/identity';
import {
  RepositoryConnectionRequestSchema,
  RepositoryConnectionResultSchema,
  RepositoryErrorCodeSchema,
  RepositoryRuntimeSchema,
  type RepositoryConnectionRequest,
  type RepositoryConnectionResult,
  type RepositoryRuntime,
} from './repositories';
import { LOCAL_AI_LIMITS, LocalAiEnvelopeSchema } from './execution';
import { LocalAiIdSchema } from './id';
import {
  ProviderConnectionRequestSchema,
  ProviderConnectionResultSchema,
} from './provider-connection';

import {
  LocalProjectErrorCodeSchema,
  LocalProjectRequestSchema,
  LocalProjectSchema,
} from './projects';

export * from './provider-connection';
export * from './projects';
export * from './code-project';

/** Local webview/Rust/helper IPC only. Never mount this schema on a server route. */
const ProviderControlEnvelopeSchema = z
  .object({
    version: z.literal(1),
    requestId: LocalAiIdSchema,
    sequence: z.number().int().nonnegative().safe(),
    payload: z.discriminatedUnion('kind', [
      z
        .object({
          kind: z.literal('local-file'),
          request: LocalFileRequestSchema,
        })
        .strict(),
      z
        .object({
          kind: z.literal('local-file-result'),
          file: AgentLocalFileSchema.nullable(),
        })
        .strict(),
      BrowserCallSchema.extend({
        kind: z.literal('browser-request'),
        requestToken: LocalAiIdSchema,
        fence: LocalAiAssignmentFenceSchema,
      }),
      z
        .object({
          kind: z.literal('browser-response'),
          requestToken: LocalAiIdSchema,
          result: BrowserExecutionWireSchema.nullable(),
          error: z.string().max(2000).nullable(),
        })
        .strict(),
      z
        .object({
          kind: z.literal('code-project'),
          workspaceId: z.string().min(1).max(512),
          operationId: LocalAiIdSchema,
          input: z.custom<CodeProjectLocalInput>(
            (value) => CodeProjectLocalInputSchema.safeParse(value).success,
          ),
          runtime: z
            .custom<RepositoryRuntime>(
              (value) => RepositoryRuntimeSchema.safeParse(value).success,
            )
            .optional(),
        })
        .strict(),
      z
        .object({
          kind: z.literal('repository-connection'),
          request: z.custom<RepositoryConnectionRequest>(
            (value) =>
              RepositoryConnectionRequestSchema.safeParse(value).success,
          ),
          runtime: z.custom<RepositoryRuntime>(
            (value) => RepositoryRuntimeSchema.safeParse(value).success,
          ),
        })
        .strict(),
      z
        .object({
          kind: z.literal('repository-connection-result'),
          result: z.custom<RepositoryConnectionResult>(
            (value) =>
              RepositoryConnectionResultSchema.safeParse(value).success,
          ),
        })
        .strict(),
      z
        .object({
          kind: z.literal('repository-connection-error'),
          code: z.custom<string>(
            (value) => RepositoryErrorCodeSchema.safeParse(value).success,
          ),
        })
        .strict(),
      z
        .object({
          kind: z.literal('code-project-result'),
          result: CodeProjectLocalWireResultSchema,
        })
        .strict(),
      z
        .object({
          kind: z.literal('code-project-error'),
          message: z.string().max(2000),
        })
        .strict(),
      LocalProjectRequestSchema.extend({
        kind: z.literal('local-project-create'),
      }),
      z
        .object({
          kind: z.literal('local-project-created'),
          project: LocalProjectSchema,
        })
        .strict(),
      z
        .object({
          kind: z.literal('local-project-error'),
          code: LocalProjectErrorCodeSchema,
        })
        .strict(),
      z
        .object({
          kind: z.literal('provider-connect'),
          provider: ManagedProviderSchema,
          request: ProviderConnectionRequestSchema,
        })
        .strict(),
      z
        .object({
          kind: z.literal('provider-connection'),
          result: ProviderConnectionResultSchema,
        })
        .strict(),
      // Internal native/helper binding; paths come only from the native verifier.
      z.object({ kind: z.literal('provider-auth-startup') }).strict(),
      z
        .object({
          kind: z.literal('provider-binaries'),
          codex: z.string().startsWith('/').max(4096).optional(),
          claude: z.string().startsWith('/').max(4096).optional(),
        })
        .strict(),
    ]),
  })
  .strict()
  .refine(
    (value) =>
      value.payload.kind !== 'provider-binaries' ||
      value.payload.codex !== undefined ||
      value.payload.claude !== undefined,
    'At least one verified provider binding is required',
  )
  .refine(
    (value) =>
      new TextEncoder().encode(JSON.stringify(value)).byteLength <=
      LOCAL_AI_LIMITS.envelopeBytes,
    'Local AI envelope exceeds byte limit',
  );

export const LocalAiHelperEnvelopeSchema = z.union([
  LocalAiEnvelopeSchema,
  ProviderControlEnvelopeSchema,
]);
export type LocalAiHelperEnvelope = z.infer<typeof LocalAiHelperEnvelopeSchema>;
