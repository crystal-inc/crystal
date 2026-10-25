import { cancelWorkspaceLocalEdits } from './collaboration/documentPresence';
import type { WorkspaceDoc } from '@repo/workspace';
import type { ResourceAccessResult } from '@repo/api-contracts';
import { LocalMutationDeniedError } from '@repo/engine/scene';

export type WorkspaceAccess = Pick<
  ResourceAccessResult,
  'authorizationVersion'
> & {
  readonly capabilities: Pick<
    ResourceAccessResult['capabilities'],
    'canView' | 'canEdit'
  >;
};
export interface WorkspaceEditSnapshot {
  readonly status: 'view' | 'edit' | 'revoked';
  readonly authorizationVersion: string;
}
export interface WorkspaceEditAuthority {
  getSnapshot(): WorkspaceEditSnapshot;
  assertCanEdit(): void;
  subscribe(listener: () => void): () => void;
  update(access: WorkspaceAccess): void;
}
export class WorkspaceEditDeniedError extends LocalMutationDeniedError {
  readonly code = 'WORKSPACE_EDIT_DENIED';
  constructor() {
    super('This workspace is currently read only.');
  }
}
/** Resource capabilities are supplied by a current server read, never inferred from a role or version. */
export function createWorkspaceEditAuthority(
  initial?: WorkspaceAccess,
): WorkspaceEditAuthority {
  let snapshot: WorkspaceEditSnapshot = {
    status: 'view',
    authorizationVersion: '',
  };
  const listeners = new Set<() => void>();
  const authority: WorkspaceEditAuthority = {
    getSnapshot: () => snapshot,
    assertCanEdit() {
      if (snapshot.status !== 'edit') throw new WorkspaceEditDeniedError();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    update(access) {
      const status = !access.capabilities.canView
        ? 'revoked'
        : access.capabilities.canEdit
          ? 'edit'
          : 'view';
      if (
        snapshot.status === status &&
        snapshot.authorizationVersion === access.authorizationVersion
      )
        return;
      snapshot = { status, authorizationVersion: access.authorizationVersion };
      for (const listener of [...listeners]) listener();
    },
  };
  if (initial) authority.update(initial);
  return authority;
}
const authorities = new WeakMap<WorkspaceDoc, WorkspaceEditAuthority>();
/** Bind only the acquired document; an old document never follows a new foreground identity. */
export function bindWorkspaceEditAuthority(
  doc: WorkspaceDoc,
  authority: WorkspaceEditAuthority,
): () => void {
  if (authorities.has(doc))
    throw new Error('Workspace authority is already bound.');
  authorities.set(doc, authority);
  let retired = false;
  const cancelDeniedDrafts = () => {
    if (authority.getSnapshot().status !== 'edit')
      cancelWorkspaceLocalEdits(doc);
  };
  const unsubscribe = authority.subscribe(cancelDeniedDrafts);
  cancelDeniedDrafts();
  doc.installLocalMutationGuard(() => {
    if (retired) throw new WorkspaceEditDeniedError();
    authority.assertCanEdit();
  });
  let unsubscribeDestroyed = () => {};
  const dispose = () => {
    retired = true;
    authority.update({
      capabilities: { canView: false, canEdit: false },
      authorizationVersion: authority.getSnapshot().authorizationVersion,
    });
    unsubscribe();
    // Weak bindings stay denied for callers still holding the retired doc.
    unsubscribeDestroyed();
  };
  unsubscribeDestroyed = doc.subscribeDestroyed(dispose);
  return dispose;
}
export function getWorkspaceEditAuthority(
  doc: WorkspaceDoc,
): WorkspaceEditAuthority | undefined {
  return authorities.get(doc);
}
/** Unbound documents belong to explicitly local runtime paths; hosted acquisition always binds before exposure. */
export function assertWorkspaceCanEdit(doc: WorkspaceDoc): void {
  authorities.get(doc)?.assertCanEdit();
}
export function isWorkspaceEditable(doc: WorkspaceDoc | null): boolean {
  return (
    doc !== null &&
    (authorities.get(doc)?.getSnapshot().status ?? 'edit') === 'edit'
  );
}

const localControls = new WeakMap<
  WorkspaceDoc,
  { retire(): void; resume(): void }
>();
export function retireLocalWorkspaceEditAuthority(doc: WorkspaceDoc): void {
  localControls.get(doc)?.retire();
}
export function resumeLocalWorkspaceEditAuthority(doc: WorkspaceDoc): void {
  localControls.get(doc)?.resume();
}
/** Local authoring follows its exact provider; retiring a borrower cannot re-enable stale callbacks. */
export function createLocalWorkspaceEditAuthority(
  doc: WorkspaceDoc,
): WorkspaceEditAuthority {
  const authority = createWorkspaceEditAuthority();
  let retired = false;
  const refresh = () =>
    authority.update({
      authorizationVersion: 'local-library',
      capabilities: {
        canView: true,
        canEdit: !retired && doc.getPersistenceSnapshot().phase !== 'blocked',
      },
    });
  const stop = doc.subscribePersistence(refresh);
  doc.ydoc.once('destroy', stop);
  localControls.set(doc, {
    retire() {
      retired = true;
      refresh();
    },
    resume() {
      retired = false;
      refresh();
    },
  });
  refresh();
  return authority;
}
