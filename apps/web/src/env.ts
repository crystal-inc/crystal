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
 * Usage:
 *   import { env } from '@/env';
 *   env.VITE_API_URL             //  Glaze Server base URL
 *   env.MODE !== 'production'    //  dev-only feature gates
 */
import { createEnv } from '@t3-oss/env-core';
import { z } from 'zod';

export const env = createEnv({
  clientPrefix: 'VITE_',
  client: {
    // Base URL of the `server` backend. The web-import capture client
    // points its oRPC RPCLink at `${VITE_API_URL}/rpc`.
    VITE_API_URL: z.string().url().default('http://localhost:3001'),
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
