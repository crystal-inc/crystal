import { z } from 'zod/v4';

const ConnectProjectDirectorySchema = z.strictObject({
  type: z.literal('connect-project'),
  directory: z
    .string()
    .min(1)
    .max(4096)
    .describe('Absolute path to the existing local project folder to connect.'),
});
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

/** Declarative user actions only: publishing a card never executes its action. */
export const AgentChatActionSchema = z.union([
  ConnectProjectDirectorySchema,
  z
    .object({
      type: z.literal('open-focus'),
      pageId: z.string().min(1).max(512),
      nodeId: z.string().min(1).max(512),
    })
    .strict(),
  z
    .object({
      type: z.literal('open-browser'),
      url: z
        .string()
        .url()
        .max(8192)
        .regex(/^[Hh][Tt][Tt][Pp][Ss]?:\/\//),
    })
    .strict(),
  z.strictObject({
    type: z.literal('open-code-mode'),
    projectId: z.string().min(1).max(200).optional(),
  }),
  z.strictObject({ type: z.literal('open-design-mode') }),
]);
export type AgentChatAction = z.infer<typeof AgentChatActionSchema>;
export const AgentChatActionCardSchema = z
  .object({
    component: z.literal('action-card'),
    title: z.string().trim().min(1).max(200),
    description: z.string().trim().min(1).max(2000).optional(),
    action: AgentChatActionSchema,
  })
  .strict();
export type AgentChatActionCard = z.infer<typeof AgentChatActionCardSchema>;

/** Only replay accepts earlier project cards. */
export const StoredAgentChatComponentSchema = AgentChatActionCardSchema.extend({
  action: z.union([
    AgentChatActionSchema,
    ConnectProjectDirectorySchema.omit({ directory: true }),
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
  ]),
});

/** Trusted, declarative components that the chat client can render. */
export const AGENT_CHAT_COMPONENTS = {
  'action-card': { schema: AgentChatActionCardSchema },
} as const satisfies Readonly<
  Record<string, { readonly schema: z.ZodType<{ component: string }> }>
>;

export const AgentChatComponentSchema =
  AGENT_CHAT_COMPONENTS['action-card'].schema;
export type AgentChatComponent = z.infer<typeof AgentChatComponentSchema>;
