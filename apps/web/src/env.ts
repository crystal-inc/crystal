/**
 * Typed, validated environment access for apps/web.
 *
 * Built on @t3-oss/env-core:
 *   - `client` block lists every `VITE_`-prefixed var the app reads at runtime.
 *   - `shared` block exposes Vite's built-in MODE so consumers don't have to
 *     reach into `import.meta.env` directly.
 *   - `clientPrefix: 'VITE_'` enforces that anything bundled into the browser
 *     bundle MUST be `VITE_`-prefixed (Vite's safety convention).
 *   - `emptyStringAsUndefined` makes blank `.env` entries behave like absent
 *     ones, so `z.string().optional()` works as expected.
 *
 * AI provider keys live here as part of apps/web's env surface. They are
 * mapped to `@repo/ai`'s provider-key shape inside `useBootstrapWorkspace.ts`
 * — the library never sees Vite-specific names.
 *
 * Usage:
 *   import { env } from '@/env';
 *   env.VITE_MOONSHOT_API_KEY    //  string | undefined
 *   env.MODE !== 'production'    //  dev-only feature gates
 */
import { createEnv } from '@t3-oss/env-core';
import { z } from 'zod';

export const env = createEnv({
  clientPrefix: 'VITE_',
  client: {
    // Base URL of the `server` backend. The web-import capture client
    // points its oRPC RPCLink at `${VITE_API_URL}/rpc`.
    VITE_API_URL:           z.string().url().default('http://localhost:3001'),
    VITE_MOONSHOT_API_KEY:  z.string().min(1).optional(),
    VITE_ANTHROPIC_API_KEY: z.string().min(1).optional(),
    VITE_OPENAI_API_KEY:    z.string().min(1).optional(),
    VITE_GOOGLE_API_KEY:    z.string().min(1).optional(),
    // Vertex AI (Gemini via GCP Cloud Billing). NON-secret project id + region
    // — the browser needs them only to build the request URL. The SECRET part
    // (ADC OAuth Bearer) is minted server-side by the dev proxy, never bundled.
    VITE_GOOGLE_VERTEX_PROJECT:  z.string().min(1).optional(),
    VITE_GOOGLE_VERTEX_LOCATION: z.string().min(1).optional(),
    // Force the active model adapter by vendor: 'moonshot' | 'google' | 'vertex'.
    // Unset → first available wins (Vertex → Google → Moonshot).
    VITE_AI_PROVIDER:            z.string().min(1).optional(),
  },
  shared: {
    // Vite's built-in. 'development' under `vite dev`, 'production' under
    // `vite build`, or whatever `--mode <name>` was passed.
    MODE: z.string(),
  },
  runtimeEnv: import.meta.env,
  emptyStringAsUndefined: true,
});

export type Env = typeof env;
