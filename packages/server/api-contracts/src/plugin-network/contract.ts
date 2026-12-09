import { z } from 'zod';

export const pluginNetworkClaimsSchema = z
  .object({
    version: z.literal(1),
    audience: z.literal('crystal-plugin-network'),
    userId: z.string().min(1).max(128),
    sessionId: z.string().min(1).max(128),
    pluginId: z.string().min(3).max(128),
    artifactDigest: z.string().regex(/^[a-f0-9]{64}$/),
    origins: z.array(z.string()).min(1).max(64),
    methods: z
      .array(z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']))
      .min(1)
      .max(5),
    requestHeaders: z.array(z.string().regex(/^[a-z0-9-]+$/)).max(32),
    maxRequestBytes: z
      .number()
      .int()
      .nonnegative()
      .max(10 * 1024 * 1024),
    maxResponseBytes: z
      .number()
      .int()
      .positive()
      .max(20 * 1024 * 1024),
    timeoutMs: z.number().int().min(100).max(30_000),
    expiresAt: z.number().int().positive(),
    nonce: z.string().regex(/^[A-Za-z0-9_-]{22,128}$/),
  })
  .strict();

export type PluginNetworkClaims = z.infer<typeof pluginNetworkClaimsSchema>;

export const pluginNetworkRequestSchema = z
  .object({
    token: z
      .string()
      .min(1)
      .max(16 * 1024),
    url: z
      .string()
      .min(1)
      .max(8 * 1024),
    method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']),
    headers: z.record(z.string(), z.string()).default({}),
    bodyBase64: z
      .string()
      .max(14 * 1024 * 1024)
      .optional(),
  })
  .strict();

export type PluginNetworkRequest = z.infer<typeof pluginNetworkRequestSchema>;

export const pluginNetworkResponseSchema = z
  .object({
    status: z.number().int().min(100).max(599),
    headers: z.record(z.string(), z.string()),
    bodyBase64: z.string(),
  })
  .strict();

export type PluginNetworkResponse = z.infer<typeof pluginNetworkResponseSchema>;
