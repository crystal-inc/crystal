/**
 * Thrown by `doc.atomic` when `fn` throws (or its returned Promise rejects).
 * The original cause is preserved on `.cause` (ES2022). The `rolledBack` flag
 * tells the catch handler that document state was reverted — no need for the
 * caller to retry or compensate.
 */
export class AtomicError extends Error {
  readonly label: string;
  readonly cause: unknown;
  readonly rolledBack: boolean;
  readonly cleanupErrors: readonly unknown[];

  constructor(
    label: string,
    cause: unknown,
    rolledBack: boolean,
    cleanupErrors: readonly unknown[] = [],
  ) {
    const why = cause instanceof Error ? cause.message : String(cause);
    super(
      `Atomic action "${label}" failed${rolledBack ? ' (rolled back)' : ''}: ${why}`,
    );
    this.name = 'AtomicError';
    this.label = label;
    this.cause = cause;
    this.rolledBack = rolledBack;
    this.cleanupErrors = Object.freeze([...cleanupErrors]);
  }
}
