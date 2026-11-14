import { z } from 'zod/v4';

const ConnectProjectDirectorySchema = z.strictObject({
  type: z.literal('connect-project'),
  directory: z
    .string()
    .min(1)
    .max(4096)
    .describe('Absolute path to the existing local project folder to connect.'),
});

/** Declarative user actions only: publishing a card never executes its action. */
const designActions = [
  ConnectProjectDirectorySchema,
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
] as const;

export const AgentChatActionSchema = z.discriminatedUnion('type', [
  ...designActions,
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
export const AgentChatComponentWithoutCodeModeSchema =
  AgentChatActionCardSchema.extend({
    action: z.discriminatedUnion('type', designActions),
  });
export type AgentChatActionCard = z.infer<typeof AgentChatActionCardSchema>;

/** Trusted, declarative components that the chat client can render. */
export const AGENT_CHAT_COMPONENTS = {
  'action-card': { schema: AgentChatActionCardSchema },
} as const satisfies Readonly<
  Record<string, { readonly schema: z.ZodType<{ component: string }> }>
>;

export const AgentChatComponentSchema =
  AGENT_CHAT_COMPONENTS['action-card'].schema;
export type AgentChatComponent = z.infer<typeof AgentChatComponentSchema>;
