import { z } from 'zod/v4';
import {
  AgentChatActionCardSchema,
  AgentChatComponentSchema,
} from '../chat-components';

/** Read-only admission for cards saved before the Focus action was retired. */
const LegacyFocusActionSchema = z
  .object({
    type: z.literal('open-focus'),
    pageId: z.string().min(1).max(512),
    nodeId: z.string().min(1).max(512),
  })
  .strict();

/** Current tools use AgentChatComponentSchema; journal reads also preserve historic cards. */
export const PersistedAgentChatComponentSchema = z.union([
  AgentChatComponentSchema,
  AgentChatActionCardSchema.extend({ action: LegacyFocusActionSchema }),
]);
