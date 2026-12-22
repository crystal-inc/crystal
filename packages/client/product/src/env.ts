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
    // Local dry-run is the default. No telemetry network without an explicit opt-in.
    // Opt in only after every receiver accepts the expanded analytics schema.
    VITE_ANALYTICS_DESKTOP_PLATFORMS: z.enum(['true', 'false']).optional(),
    VITE_ANALYTICS_MODE: z.enum(['local', 'remote']).default('local'),
    // The environment Sentry and PostHog file this build's data under. Unset, a dev server says
    // `development` and a build `production` (see `analyticsEnvironment`).
    VITE_ANALYTICS_ENVIRONMENT: z
      .string()
      .regex(/^[a-z][a-z0-9-]{0,31}$/)
      .optional(),
    VITE_POSTHOG_KEY: z.string().optional(),
    VITE_POSTHOG_HOST: z.string().url().optional(),
    VITE_SENTRY_DSN: z.string().url().optional(),
    // Base URL of the `server` backend. The web-import capture client
    // points its oRPC RPCLink at `${VITE_API_URL}/rpc`.
    VITE_API_URL: z.string().url().default('http://localhost:3001'),
    VITE_LOCAL_DOCUMENT_CONNECTION: z.enum(['true', 'false']).optional(),
    VITE_MCP_RELAY_ORIGIN: z.string().url().optional(),
    // The document store new workspace documents open on. 'compact' is the
    // server-ordered property store, local-only until the batch protocol
    // ships (no document sync; a loopback sequences every batch). OFF ('yjs')
    // unless explicitly set.
    VITE_DOCUMENT_STORE: z.enum(['yjs', 'compact']).optional(),
  },
  runtimeEnv: import.meta.env,
  emptyStringAsUndefined: true,
});

export type Env = typeof env;

/** Where this build's analytics are filed: explicit, else `development` under a dev server. */
export const analyticsEnvironment: string =
  env.VITE_ANALYTICS_ENVIRONMENT ??
  (import.meta.env.DEV ? 'development' : 'production');
