/**
 * Session rollback infrastructure — collects inverse operations during a session
 * so rollback() can replay them in reverse order.
 *
 * MVP1: skeleton only — actual inverse generation per operation type deferred to MVP2
 * when first experiment needs it. Today, rollback() is a no-op marker; abort/error
 * leaves partial state (default B behavior from spec).
 */
import type { Operation } from '@repo/ai/bridge';

export interface SessionRollback {
  recordOp(op: Operation): void;
  apply(): Promise<void>;
}

export function createSessionRollback(): SessionRollback {
  const recorded: Operation[] = [];
  return {
    recordOp(op: Operation) {
      recorded.push(op);
    },
    async apply() {
      console.warn(`[ai-bridge] rollback requested for ${recorded.length} op(s) — inverse generation deferred to MVP2`);
    },
  };
}
