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
 * AI provider keys live here as part of the product's client environment. They are
 * mapped to `@repo/ai`'s provider-key shape inside `useBootstrapWorkspace.ts`
 * — the library never sees Vite-specific names.
 *
 * Usage:
 *   import { env } from '@/env';
 *   env.VITE_MOONSHOT_API_KEY    //  string | undefined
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
    VITE_API_URL:           z.string().url().default('http://localhost:3001'),
    // Opt-in dev surfaces. Both are OFF unless explicitly set to 'true', so a
    // dev build stays clean until someone asks for the panel.
    VITE_QUERY_DEVTOOLS:    z.enum(['true', 'false']).optional(),
    VITE_AI_DEV_PANEL:      z.enum(['true', 'false']).optional(),
    VITE_MOONSHOT_API_KEY:  z.string().min(1).optional(),
    VITE_ANTHROPIC_API_KEY: z.string().min(1).optional(),
    VITE_OPENAI_API_KEY:    z.string().min(1).optional(),
    VITE_GOOGLE_API_KEY:    z.string().min(1).optional(),
  },
  runtimeEnv: import.meta.env,
  emptyStringAsUndefined: true,
});

export type Env = typeof env;
