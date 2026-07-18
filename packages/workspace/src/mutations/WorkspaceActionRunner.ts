import { generateId } from '@repo/shared';
import type { LocalOrigin } from '@repo/engine/scene';
import { AtomicError } from '../atomic/AtomicError';
import { runAttachedAtomic } from '../atomic/attachAtomic';
import type { WorkspaceDoc } from '../doc/WorkspaceDoc';
import {
  createWorkspaceMutationContext,
  type WorkspaceMutationContext,
} from './WorkspaceMutationContext';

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
  };
}

export type WorkspaceCommandResult<T> = WorkspaceActionSuccess<T> | WorkspaceActionFailure;

export interface WorkspaceActionCommitted<T = unknown> {
  readonly value: T;
  readonly origin: WorkspaceActionOrigin;
}

export interface WorkspaceActionRunnerOptions {
  readonly ownerId?: string;
}

type CommittedListener = (event: WorkspaceActionCommitted) => void;

const activeDocuments = new WeakSet<WorkspaceDoc>();

export class WorkspaceActionRunner {
  private readonly doc: WorkspaceDoc;
  private readonly ownerId: string;
  private sequence = 0;
  private readonly committedListeners = new Set<CommittedListener>();

  constructor(
    doc: WorkspaceDoc,
    options: WorkspaceActionRunnerOptions = {},
  ) {
    this.doc = doc;
    this.ownerId = options.ownerId ?? `workspace-action-runner-${generateId()}`;
  }

  subscribeCommitted(listener: CommittedListener): () => void {
    this.committedListeners.add(listener);
    return () => this.committedListeners.delete(listener);
  }

  async run<T>(
    label: string,
    action: (mutation: WorkspaceMutationContext) => T | Promise<T>,
  ): Promise<WorkspaceCommandResult<T>> {
    if (activeDocuments.has(this.doc)) {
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
    activeDocuments.add(this.doc);
    let value: T;
    try {
      value = await runAttachedAtomic(this.doc, label, origin, () => action(mutation.context));
    } catch (cause) {
      const atomicError = cause instanceof AtomicError ? cause : undefined;
      return {
        ok: false,
        error: {
          code: 'WorkspaceActionFailed',
          message: atomicError?.message ?? (cause instanceof Error ? cause.message : String(cause)),
          cause: atomicError?.cause ?? cause,
          rolledBack: atomicError?.rolledBack ?? false,
        },
      };
    } finally {
      mutation.close();
      activeDocuments.delete(this.doc);
    }

    const event: WorkspaceActionCommitted<T> = Object.freeze({ value, origin });
    for (const listener of this.committedListeners) listener(event);
    return { ok: true, value, origin };
  }
}
