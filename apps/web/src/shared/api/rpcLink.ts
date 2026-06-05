import { RPCLink } from '@orpc/client/fetch';
import { env } from '@/env';

/**
 * The single oRPC transport link to the backend's RPC endpoint
 * (`${VITE_API_URL}/rpc`). Every feature's typed client — `capture` today, and
 * future `ai` / `documents` clients — is created off THIS one link via
 * `createORPCClient(rpcLink)`, typed off its own (sub-)contract. The base URL +
 * transport live here once; each feature owns only its own procedures + error map.
 */
export const rpcLink = new RPCLink({ url: `${env.VITE_API_URL}/rpc` });
