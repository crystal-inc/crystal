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
import { apiContract, type WebImportLayerTree } from '@repo/api-contracts';
import { env } from '@/env';

type CaptureClient = ContractRouterClient<typeof apiContract.capture>;

const link = new RPCLink({ url: `${env.VITE_API_URL}/rpc` });

const client: CaptureClient = createORPCClient(link);

/**
 * Capture a live URL and return our normalized layer tree. The viewport
 * defaults to a 1440px-wide full-height render (the contract's own defaults).
 */
export function renderWebLayers(url: string, width = 1440): Promise<WebImportLayerTree> {
  return client
    .renderWebLayers({ url, viewport: { width, fullHeight: true } })
    .then((result) => result.layerTree);
}
