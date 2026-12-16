import { setTimeout as delay } from 'node:timers/promises';
import react from '@vitejs/plugin-react';
import { currentDevStack } from '../../../../scripts/dev-stack.ts';

export const nativeDevServer = {
  host: 'localhost',
  port: currentDevStack().nativePort,
  strictPort: true,
} as const;
export const nativeDevOrigin = `http://${nativeDevServer.host}:${nativeDevServer.port}`;

/** Keep the document on tauri://, while Vite owns its modules and React refresh. */
export function createNativeDevHtml(
  indexHtml: string,
  devOrigin = nativeDevOrigin,
): string {
  const entry = '<script type="module" src="/src/main.tsx"></script>';
  if (!indexHtml.includes(entry)) {
    throw new Error('Native index.html is missing its main.tsx module entry');
  }
  return indexHtml.replace(
    entry,
    `<script type="module">
${react.preambleCode.replace('__BASE__', `${devOrigin}/`)}
</script>
    <script type="module" src="${devOrigin}/@vite/client"></script>
    <script type="module" src="${devOrigin}/src/main.tsx"></script>`,
  );
}

/** The root launcher starts Vite concurrently with this app's native build. */
export async function waitForNativeDevServer(
  fetchRequest: typeof fetch = globalThis.fetch,
  timeoutMs = 180_000,
  devOrigin = nativeDevOrigin,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  do {
    try {
      const response = await fetchRequest(devOrigin, {
        signal: AbortSignal.timeout(15_000),
      });
      const html = await response.text();
      if (
        response.ok &&
        html.includes('/@vite/client') &&
        html.includes('/src/main.tsx')
      ) {
        return;
      }
    } catch {
      // Vite may still be preparing WASM or starting its listener.
    }
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    await delay(Math.min(250, remaining));
  } while (Date.now() < deadline);
  throw new Error(
    `Native Vite frontend is not ready at ${devOrigin}. Start from the repository root with pnpm native:dev.`,
  );
}
