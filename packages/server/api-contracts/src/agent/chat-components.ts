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
export const AgentChatActionSchema = z.discriminatedUnion('type', [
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
  z.strictObject({
    type: z.literal('open-code-mode'),
    projectId: z.string().min(1).max(200).optional(),
    previewAttemptId: z
      .string()
      .min(1)
      .max(200)
      .optional()
      .describe(
        'Use with projectId for the current ready web preview. Copy runtime.attemptId.',
      ),
  }),
  z.strictObject({ type: z.literal('open-design-mode') }),
]);
export type AgentChatAction = z.infer<typeof AgentChatActionSchema>;

const CODE_PROJECT_REFERENCE = 'code-project:';

/** An existing action card can carry project identity in its artifact references. */
export function codeProjectPreviewReference(projectId: string): string {
  return `${CODE_PROJECT_REFERENCE}${encodeURIComponent(projectId)}`;
}

export function readCodeProjectPreviewReference(
  references: readonly string[],
): string | undefined {
  const reference = references.find((value) =>
    value.startsWith(CODE_PROJECT_REFERENCE),
  );
  if (!reference) return undefined;
  try {
    const id = decodeURIComponent(
      reference.slice(CODE_PROJECT_REFERENCE.length),
    );
    return id.length > 0 && id.length <= 200 ? id : undefined;
  } catch {
    return undefined;
  }
}

export const AgentChatActionCardSchema = z
  .object({
    component: z.literal('action-card'),
    title: z.string().trim().min(1).max(200),
    description: z.string().trim().min(1).max(2000).optional(),
    action: AgentChatActionSchema,
  })
  .strict();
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
