import { z } from 'zod/v4';
import {
  AgentChatActionCardSchema,
  AgentChatComponentSchema,
} from '../chat-components';

const ConnectProjectRepositorySchema = z.strictObject({
  type: z.literal('connect-project'),
  repositoryUrl: z
    .string()
    .regex(
      /^https:\/\/github\.com\/[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?\/(?!\.{0,2}(?:\.git)?\/?$)[A-Za-z0-9_.-]{1,100}(?:\.git)?\/?$/,
    )
    .describe(
      'HTTPS GitHub repository URL, e.g. https://github.com/owner/repo.',
    ),
});

/** Read-only admission for cards saved before the Focus action was retired. */
const LegacyFocusActionSchema = z
  .object({
    type: z.literal('open-focus'),
    pageId: z.string().min(1).max(512),
    nodeId: z.string().min(1).max(512),
  })
  .strict();

const LegacyProjectActionSchema = z.union([
  z.strictObject({ type: z.literal('connect-project') }),
  ConnectProjectRepositorySchema,
  z
    .strictObject({
      type: z.literal('connect-repository'),
      owner: z.string().regex(/^[A-Za-z0-9-]+$/),
      name: z.string().regex(/^[A-Za-z0-9_.-]+$/),
    })
    .transform(({ owner, name }) => ({
      type: 'connect-project' as const,
      repositoryUrl: `https://github.com/${owner}/${name}`,
    }))
    .pipe(ConnectProjectRepositorySchema),
]);

/** Current tools use AgentChatComponentSchema; journal reads also preserve historic cards. */
export const PersistedAgentChatComponentSchema = z.union([
  AgentChatComponentSchema,
  AgentChatActionCardSchema.extend({
    action: z.union([LegacyFocusActionSchema, LegacyProjectActionSchema]),
  }),
]);
