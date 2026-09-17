/**
 * Typed, validated environment access for the shared client product.
 *
 * Built on @t3-oss/env-core:
 *   - `client` block lists every `VITE_`-prefixed var the app reads at runtime.
 *   - `clientPrefix: 'VITE_'` enforces that anything bundled into the browser
 *     bundle MUST be `VITE_`-prefixed (Vite's safety convention).
 *   - `emptyStringAsUndefined` makes blank `.env` entries behave like absent
 *     ones, so `z.string().optional()` works as expected.
 *
 * Usage:
 *   import { env } from '@/env';
 *   env.VITE_API_URL    //  string
 *
 * Build-kind gates use Vite's statically replaced `import.meta.env.DEV` and
 * `import.meta.env.PROD` booleans directly. Custom Vite modes select platform
 * modules only; they never decide whether a bundle is a development build.
 */
import { createEnv } from '@t3-oss/env-core';
import { z } from 'zod';

export const env = createEnv({
  clientPrefix: 'VITE_',
  client: {
    // Base URL of the `server` backend. The web-import capture client
    // points its oRPC RPCLink at `${VITE_API_URL}/rpc`.
    VITE_API_URL: z.string().url().default('http://localhost:3001'),
    // Exact identity-provider start URL supplied by the product host.
    VITE_AUTH_SIGN_IN_URL: z
      .string()
      .url()
      .refine((value) => {
        try {
          const url = new URL(value);
          return (
            url.protocol === 'https:' ||
            (url.protocol === 'http:' && url.hostname === 'localhost')
          );
        } catch {
          return false;
        }
      }, 'Sign-in requires HTTPS or the local identity provider')
      .optional(),
    // Opt-in query tooling. OFF unless explicitly set to 'true'.
    VITE_QUERY_DEVTOOLS: z.enum(['true', 'false']).optional(),
    VITE_LOCAL_DOCUMENT_CONNECTION: z.enum(['true', 'false']).optional(),
  },
  runtimeEnv: import.meta.env,
  emptyStringAsUndefined: true,
});

export type Env = typeof env;
