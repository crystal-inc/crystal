/**
 * Typed oRPC client for the backend's capture endpoint.
 *
 * The client is derived from the `capture` SUB-contract (`{ renderWebLayers }`)
 * — NOT the full `apiContract` (`{ capture: { renderWebLayers } }`). oRPC builds
 * the wire path from the proc-key path, so typing the client off the sub-contract
 * keeps the proc key bare (`renderWebLayers`) and the request lands on
 * `POST ${VITE_API_URL}/rpc/renderWebLayers` — exactly the path the server mounts.
 * Threading the full router through would produce `/rpc/capture/renderWebLayers`,
 * which the server does not serve.
 *
 * Zero codegen: the client type is inferred from the contract via
 * `ContractRouterClient`, so a contract change surfaces here at compile time.
 */
import { createORPCClient } from '@orpc/client';
import { RPCLink } from '@orpc/client/fetch';
import type { ContractRouterClient } from '@orpc/contract';
import { apiContract, type CaptureResult } from '@repo/api-contracts';
import { env } from '@/env';
import { resolveOrpcErrorMessage } from '@/shared/api/orpcError';

type CaptureClient = ContractRouterClient<typeof apiContract.capture>;

const link = new RPCLink({ url: `${env.VITE_API_URL}/rpc` });

const client: CaptureClient = createORPCClient(link);

/**
 * Capture a live URL and return the FULL capture result — the normalized layer
 * tree plus the server's diagnostics (warnings + metrics). The caller threads
 * the warnings to the UI; metrics are observability-only. The viewport defaults
 * to a 1440px-wide full-height render (the contract's own defaults).
 */
export function renderWebLayers(url: string, width = 1440): Promise<CaptureResult> {
  return client.renderWebLayers({ url, viewport: { width, fullHeight: true } });
}

/**
 * The capture endpoint's `code → user message` policy. The shared
 * `resolveOrpcErrorMessage` owns the detect-code + fallback structure; this map
 * is the only capture-specific part (future server features bring their own).
 */
const CAPTURE_ERROR_MESSAGES: Readonly<Record<string, string>> = {
  UNSAFE_URL: "That URL can't be imported (blocked for safety).",
  CAPTURE_LIMIT_EXCEEDED: 'That page is too large to import.',
  CAPTURE_FAILED: "Couldn't capture that page — it may block automated browsers or be unreachable.",
};

/**
 * Map a thrown capture error to a user-facing message (unknown code / network
 * failure → a generic retry hint).
 */
export function captureErrorMessage(err: unknown): string {
  return resolveOrpcErrorMessage(err, CAPTURE_ERROR_MESSAGES, 'Import failed. Please try again.');
}
