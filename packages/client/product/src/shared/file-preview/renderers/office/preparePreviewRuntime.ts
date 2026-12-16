import type { PreviewRuntime } from '@/platform/ClientHost';
import { getOptionalClientHost } from '@/platform/clientHostRegistry';

/**
 * Parsers given to their viewer, by URL. In-flight work and one-time configuration, not a
 * cache: a viewer accepts its source once, before its first parse, and keeps it.
 */
const prepared = new Map<string, Promise<void>>();

/**
 * Give an Office viewer its parser when its first preview opens: nothing is fetched before.
 * The shell's store answers when it has one (the macOS app: downloaded once, then offline);
 * otherwise the browser fetches the pinned CDN copy, checked against its build-time digest.
 * A failure (offline on the first open) is not remembered: the next preview tries again.
 */
export function preparePreviewRuntime(
  runtime: PreviewRuntime,
  configure: (source: WebAssembly.Module) => void,
): Promise<void> {
  let preparing = prepared.get(runtime.url);
  if (!preparing) {
    preparing = compile(runtime).then(configure);
    preparing.catch(() => prepared.delete(runtime.url));
    prepared.set(runtime.url, preparing);
  }
  return preparing;
}

async function compile(runtime: PreviewRuntime): Promise<WebAssembly.Module> {
  const host = getOptionalClientHost()?.previewRuntimes;
  if (host) return WebAssembly.compile(await host.load(runtime));
  const response = await fetch(runtime.url, {
    integrity: `sha256-${hexToBase64(runtime.sha256)}`,
  });
  if (!response.ok)
    throw new Error(`Preview parser unavailable (${response.status})`);
  return WebAssembly.compile(await response.arrayBuffer());
}

function hexToBase64(hex: string): string {
  const bytes = new Uint8Array(hex.length / 2);
  for (let index = 0; index < bytes.length; index++)
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  return btoa(String.fromCharCode(...bytes));
}
