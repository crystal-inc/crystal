import {
  devTrace,
  devTraceId,
  devTraceObjectId,
  generateId,
} from '@repo/shared';
import type { LocalOrigin } from '@repo/engine/scene';
import { AtomicError } from '../atomic/AtomicError';
import { runAttachedAtomic } from '../atomic/attachAtomic';
import type { WorkspaceDoc } from '../design-document/WorkspaceDoc';
import {
  createWorkspaceMutationContext,
  type WorkspaceMutationContext,
} from './WorkspaceMutationContext';
import {
  createWorkspaceActionScope,
  type WorkspaceActionScope,
} from './WorkspaceActionScope';

export interface WorkspaceActionOrigin extends LocalOrigin {
  readonly kind: 'local';
  readonly actionId: string;
  readonly ownerId: string;
  readonly sequence: number;
  readonly label: string;
}

export interface WorkspaceActionSuccess<T> {
  readonly ok: true;
  readonly value: T;
  readonly origin: WorkspaceActionOrigin;
}

export interface WorkspaceActionFailure {
  readonly ok: false;
  readonly error: {
    readonly code: 'WorkspaceActionFailed' | 'NestedWorkspaceAction';
    readonly message: string;
    readonly cause?: unknown;
    readonly rolledBack: boolean;
    readonly cleanupErrors?: readonly unknown[];
  };
}

export type WorkspaceCommandResult<T> =
  | WorkspaceActionSuccess<T>
  | WorkspaceActionFailure;

export interface WorkspaceActionCommitted<T = unknown> {
  readonly value: T;
  readonly origin: WorkspaceActionOrigin;
}

export interface WorkspaceActionRunnerOptions {
  readonly ownerId?: string;
}

type CommittedListener = (event: WorkspaceActionCommitted) => void;

const activeDocuments = new WeakSet<WorkspaceDoc>();
const runnerDocuments = new WeakMap<WorkspaceActionRunner, WorkspaceDoc>();

/** @internal Verifies both runtime provenance and exact document ownership. */
export function isCanonicalWorkspaceActionRunnerFor(
  runner: unknown,
  doc: WorkspaceDoc,
): runner is WorkspaceActionRunner {
  try {
    return (
      runner instanceof WorkspaceActionRunner &&
      Object.getPrototypeOf(runner) === WorkspaceActionRunner.prototype &&
      !Object.prototype.hasOwnProperty.call(runner, 'run') &&
      runnerDocuments.get(runner) === doc
    );
  } catch {
    return false;
  }
}

export class WorkspaceActionRunner {
  private readonly debugId = devTraceId('workspace-runner');
  private readonly doc: WorkspaceDoc;
  private readonly ownerId: string;
  private sequence = 0;
  private readonly committedListeners = new Set<CommittedListener>();

  constructor(doc: WorkspaceDoc, options: WorkspaceActionRunnerOptions = {}) {
    this.doc = doc;
    runnerDocuments.set(this, doc);
    this.ownerId = options.ownerId ?? `workspace-action-runner-${generateId()}`;
    devTrace('workspace-runner.created', () => ({
      runnerId: this.debugId,
      ownerId: this.ownerId,
      doc: devTraceObjectId(doc, 'doc'),
    }));
  }

  subscribeCommitted(listener: CommittedListener): () => void {
    this.committedListeners.add(listener);
    return () => this.committedListeners.delete(listener);
  }

  async run<T>(
    label: string,
    action: (
      mutation: WorkspaceMutationContext,
      scope: WorkspaceActionScope,
    ) => T | Promise<T>,
  ): Promise<WorkspaceCommandResult<T>> {
    devTrace('workspace-runner.run.requested', () => ({
      runnerId: this.debugId,
      label,
      doc: devTraceObjectId(this.doc, 'doc'),
      sequenceBefore: this.sequence,
      docAlreadyActive: activeDocuments.has(this.doc),
    }));
    if (activeDocuments.has(this.doc)) {
      devTrace('workspace-runner.run.rejected-nested', () => ({
        runnerId: this.debugId,
        label,
      }));
      return {
        ok: false,
        error: {
          code: 'NestedWorkspaceAction',
          message: `Workspace action "${label}" cannot run inside another workspace action`,
          rolledBack: false,
        },
      };
    }

    const origin: WorkspaceActionOrigin = Object.freeze({
      kind: 'local',
      actionId: generateId(),
      ownerId: this.ownerId,
      sequence: ++this.sequence,
      label,
    });
    const mutation = createWorkspaceMutationContext(this.doc);
    const actionScope = createWorkspaceActionScope(origin);
    devTrace('workspace-runner.run.opened', () => ({
      runnerId: this.debugId,
      label,
      actionId: origin.actionId,
      sequence: origin.sequence,
    }));
    activeDocuments.add(this.doc);
    let value: T;
    try {
      value = await runAttachedAtomic(
        this.doc,
        label,
        origin,
        () => {
          devTrace('workspace-runner.action.entered', () => ({
            runnerId: this.debugId,
            label,
            actionId: origin.actionId,
          }));
          try {
            const returned = action(mutation.context, actionScope.scope);
            if (
              returned !== null &&
              (typeof returned === 'object' ||
                typeof returned === 'function') &&
              typeof (returned as { then?: unknown }).then === 'function'
            ) {
              return Promise.resolve(returned).finally(() =>
                actionScope.closeRegistration(),
              );
            }
            actionScope.closeRegistration();
            return returned;
          } catch (cause) {
            actionScope.closeRegistration();
            throw cause;
          }
        },
        {
          beforeRollback: () => actionScope.runRollbackHandlers(),
        },
      );
    } catch (cause) {
      const atomicError = cause instanceof AtomicError ? cause : undefined;
      devTrace('workspace-runner.run.failed', () => ({
        runnerId: this.debugId,
        label,
        actionId: origin.actionId,
        rolledBack: atomicError?.rolledBack ?? false,
        cause,
      }));
      return {
        ok: false,
        error: {
          code: 'WorkspaceActionFailed',
          message:
            atomicError?.message ??
            (cause instanceof Error ? cause.message : String(cause)),
          cause: atomicError?.cause ?? cause,
          rolledBack: atomicError?.rolledBack ?? false,
          ...(atomicError?.cleanupErrors.length
            ? { cleanupErrors: atomicError.cleanupErrors }
            : {}),
        },
      };
    } finally {
      actionScope.discard();
      mutation.close();
      activeDocuments.delete(this.doc);
      devTrace('workspace-runner.run.closed', () => ({
        runnerId: this.debugId,
        label,
        actionId: origin.actionId,
      }));
    }

    const event: WorkspaceActionCommitted<T> = Object.freeze({ value, origin });
    devTrace('workspace-runner.run.committed', () => ({
      runnerId: this.debugId,
      label,
      actionId: origin.actionId,
      listenerCount: this.committedListeners.size,
    }));
    for (const listener of this.committedListeners) listener(event);
    return { ok: true, value, origin };
  }
}
