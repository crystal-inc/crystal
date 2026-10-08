/**
 * Shared client-side handling for oRPC transport failures — the STRUCTURAL half
 * of error handling that every server-calling feature otherwise repeats.
 *
 * The server maps each domain `AppError` to an `ORPCError` carrying a stable
 * `code` (its AppError → ORPCError seam); on the client we read that code and
 * turn it into a user-facing message. This module owns the detect-code + fallback
 * structure ONCE — mirroring the server's single mapping seam — while each
 * feature supplies only its own `code → message` policy (capture, and later ai /
 * documents / exports, each with different codes + copy).
 */
import { ORPCError } from '@orpc/client';
import { messageForCode } from '../messageForCode';

/**
 * The stable error code carried by an oRPC failure, or `undefined` for a network
 * failure / non-oRPC throw. Useful when a caller wants to branch or log on the
 * code itself rather than render a message.
 */
export function orpcErrorCode(err: unknown): string | undefined {
  return err instanceof ORPCError ? err.code : undefined;
}

/**
 * Resolve a thrown error to a user-facing message via a feature-supplied
 * `code → message` map, falling back to `fallback` for unknown codes, network
 * failures, and non-oRPC throws.
 */
export function resolveOrpcErrorMessage(
  err: unknown,
  messages: Readonly<Record<string, string>>,
  fallback: string,
): string {
  return messageForCode(messages, orpcErrorCode(err), fallback);
}
