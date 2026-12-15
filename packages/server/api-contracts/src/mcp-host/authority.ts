import { z } from 'zod';

const loopbackOrigin = z
  .string()
  .max(256)
  .refine((value) => {
    try {
      const url = new URL(value);
      return (
        url.protocol === 'http:' &&
        ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) &&
        value === url.origin &&
        url.port !== ''
      );
    } catch {
      return false;
    }
  }, 'Expected an exact loopback HTTP origin with a port');

/** Internal authenticated relay binding; never a model-visible tool argument. */
export const mcpHostBindingSchema = z
  .object({
    relayId: z.string().uuid(),
    hostId: z.string().uuid(),
    relayOrigin: loopbackOrigin,
  })
  .strict();
export const mcpHostGrantSchema = z
  .object({
    token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    expiresAt: z.number().int().positive(),
  })
  .strict();
export const verifiedMcpHostSchema = z
  .object({
    userId: z.string().min(1),
    sessionId: z.string().min(1),
    sessionGeneration: z.number().int().nonnegative(),
    expiresAt: z.number().int().positive(),
    binding: mcpHostBindingSchema,
  })
  .strict();
export type McpHostBinding = z.infer<typeof mcpHostBindingSchema>;
export type McpHostGrant = z.infer<typeof mcpHostGrantSchema>;
export type VerifiedMcpHost = z.infer<typeof verifiedMcpHostSchema>;

/**
 * Native-only admission; carries no hosted capability. A host is admitted for the account's
 * library: which file is open is the host's runtime state, never part of who it is, so an
 * agent's session outlives a file opening or closing.
 */
export const localMcpHostScopeSchema = z
  .object({
    userId: z.string().min(1).max(512),
    sessionId: z.string().min(1).max(512),
    libraryId: z.string().min(1).max(512),
  })
  .strict();
export const localMcpHostAuthorizationSchema = z
  .object({
    kind: z.literal('local'),
    claims: z
      .object({
        binding: mcpHostBindingSchema,
        scope: localMcpHostScopeSchema,
        expiresAt: z.number().int().positive(),
      })
      .strict(),
    proof: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  })
  .strict();
export type LocalMcpHostScope = Readonly<
  z.infer<typeof localMcpHostScopeSchema>
>;
export type LocalMcpHostAuthorization = Readonly<
  z.infer<typeof localMcpHostAuthorizationSchema>
>;
