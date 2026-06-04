import { useSyncExternalStore } from 'react';
import {
  createPermissionQueue,
  type PendingPermission,
  type PermissionQueue,
} from '@repo/ai/features/llm/acp';

/**
 * The React/renderer binding for the framework-neutral ACP permission queue
 * (`@repo/ai`). The queue itself holds pending ACP permission requests and
 * resolves their promises when the UI responds; this module is the singleton +
 * `useSyncExternalStore` adapter the permission modal subscribes to.
 *
 * The reference (OpenPencil) used a Vue `shallowRef`; this is the React shape.
 */

/** ms before an unanswered permission auto-rejects (matches the reference). */
const ACP_PERMISSION_TIMEOUT_MS = 60_000;

let queue: PermissionQueue | null = null;

export function getAcpPermissionQueue(): PermissionQueue {
  queue ??= createPermissionQueue({ timeoutMs: ACP_PERMISSION_TIMEOUT_MS });
  return queue;
}

/** Reactive head permission (or null) for the modal. */
export function useAcpCurrentPermission(): PendingPermission | null {
  const q = getAcpPermissionQueue();
  return useSyncExternalStore(
    (cb) => q.subscribe(cb),
    () => q.getCurrent(),
    () => null,
  );
}

export function respondToAcpPermission(optionId: string): void {
  getAcpPermissionQueue().respond(optionId);
}

export function rejectAcpPermission(): void {
  getAcpPermissionQueue().rejectCurrent();
}
