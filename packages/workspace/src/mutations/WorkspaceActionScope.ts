import type { WorkspaceActionOrigin } from './WorkspaceActionRunner';

const INACTIVE_SCOPE_ERROR = 'WorkspaceActionScope is no longer active';

export type WorkspaceActionRollbackHandler = () => void;

export interface WorkspaceActionScope {
  readonly origin: WorkspaceActionOrigin;
  onRollback(handler: WorkspaceActionRollbackHandler): void;
}

export interface WorkspaceActionScopeLifecycle {
  readonly scope: WorkspaceActionScope;
  closeRegistration(): void;
  runRollbackHandlers(): void;
  discard(): void;
}

function isPromiseLike(input: unknown): input is PromiseLike<unknown> {
  return (
    input !== null &&
    (typeof input === 'object' || typeof input === 'function') &&
    typeof (input as { then?: unknown }).then === 'function'
  );
}

/** @internal WorkspaceActionRunner owns and closes this lifecycle. */
export function createWorkspaceActionScope(
  origin: WorkspaceActionOrigin,
): WorkspaceActionScopeLifecycle {
  let acceptingRegistrations = true;
  const handlers: WorkspaceActionRollbackHandler[] = [];

  const scope: WorkspaceActionScope = Object.freeze({
    origin,
    onRollback(handler: WorkspaceActionRollbackHandler): void {
      if (!acceptingRegistrations) throw new Error(INACTIVE_SCOPE_ERROR);
      if (typeof handler !== 'function') {
        throw new TypeError('Workspace rollback handler must be a function');
      }
      handlers.push(handler);
    },
  });

  return {
    scope,
    closeRegistration(): void {
      acceptingRegistrations = false;
    },
    runRollbackHandlers(): void {
      acceptingRegistrations = false;
      const errors: unknown[] = [];
      while (handlers.length > 0) {
        const handler = handlers.pop()!;
        try {
          const returned = handler();
          if (isPromiseLike(returned)) {
            void Promise.resolve(returned).catch(() => undefined);
            throw new Error(
              'Workspace rollback handlers must complete synchronously',
            );
          }
        } catch (cause) {
          errors.push(cause);
        }
      }
      if (errors.length > 0) {
        throw new AggregateError(errors, 'Workspace rollback handlers failed');
      }
    },
    discard(): void {
      acceptingRegistrations = false;
      handlers.length = 0;
    },
  };
}
