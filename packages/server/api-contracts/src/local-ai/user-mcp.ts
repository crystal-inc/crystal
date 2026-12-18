import { z } from 'zod';

export const UserMcpServerIdSchema = z.string().regex(/^[0-9a-f]{1,64}$/);

export const UserMcpServerSchema = z
  .object({
    id: UserMcpServerIdSchema,
    name: z.string().min(1).max(128),
    transport: z.enum(['remote', 'command']),
    host: z.string().min(1).max(253).optional(),
    state: z.enum(['ready', 'setup-needed', 'signed-out']),
  })
  .strict();
export type UserMcpServer = z.infer<typeof UserMcpServerSchema>;

export const UserMcpServerListSchema = z
  .object({
    servers: z.array(UserMcpServerSchema).max(64),
  })
  .strict();
export type UserMcpServerList = z.infer<typeof UserMcpServerListSchema>;

const UserMcpServerStatusSchema = UserMcpServerSchema.extend({
  provider: z.enum(['claude', 'codex']).optional(),
  /** Shared preference target for this exact set of provider entries. Sign-in always uses id. */
  groupId: UserMcpServerIdSchema.optional(),
  disabledByProvider: z.literal(true).optional(),
  state: z.enum(['ready', 'setup-needed', 'signed-out', 'unavailable']),
});

export const UserMcpServerStatusListSchema = UserMcpServerListSchema.extend({
  servers: z.array(UserMcpServerStatusSchema).max(64),
});
export type UserMcpServerStatus = z.infer<typeof UserMcpServerStatusSchema>;
export type UserMcpServerStatusList = z.infer<
  typeof UserMcpServerStatusListSchema
>;

export const UserMcpPreferenceChangeSchema = z.strictObject({
  serverId: UserMcpServerIdSchema,
  enabled: z.boolean(),
});

export const UserMcpPreferencesSchema = z.strictObject({
  disabledIds: z.array(UserMcpServerIdSchema).max(1024),
});
export type UserMcpPreferences = z.infer<typeof UserMcpPreferencesSchema>;

export const UserMcpConnectionRequestSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('start') }).strict(),
  z.object({ action: z.literal('status'), attemptId: z.uuid() }).strict(),
  z.object({ action: z.literal('cancel'), attemptId: z.uuid() }).strict(),
]);
export type UserMcpConnectionRequest = z.infer<
  typeof UserMcpConnectionRequestSchema
>;

export const UserMcpConnectionResultSchema = z.discriminatedUnion('phase', [
  z
    .object({
      phase: z.literal('pending'),
      attemptId: z.uuid(),
      authorizationUrl: z.url({ protocol: /^https?$/ }),
    })
    .strict(),
  z.object({ phase: z.literal('connected') }).strict(),
  z.object({ phase: z.literal('failed') }).strict(),
  z.object({ phase: z.literal('cancelled') }).strict(),
]);
export type UserMcpConnectionResult = z.infer<
  typeof UserMcpConnectionResultSchema
>;
