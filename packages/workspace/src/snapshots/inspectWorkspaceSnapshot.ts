import * as Y from 'yjs';
import { assertHydratedWorkspaceSchema } from '../design-document/hydratedWorkspaceSchema';
import {
  META,
  META_WORKSPACE_ID,
  inspectHydratedRootTypes,
} from '../design-document/workspaceRoots';
import {
  inspectUpdateAgainstAuthority,
  type RawWorkspaceUpdateProtectionResultV1,
} from '../operations/candidate/rawWorkspaceUpdateProtection';

export type WorkspaceSnapshotInspectionV1 =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly code:
        | 'INVALID_WORKSPACE_SNAPSHOT'
        | 'INCOMPLETE_WORKSPACE_SNAPSHOT'
        | 'INCOMPATIBLE_WORKSPACE_SCHEMA'
        | 'WORKSPACE_IDENTITY_MISMATCH'
        | Exclude<RawWorkspaceUpdateProtectionResultV1, { ok: true }>['code'];
    };

/**
 * Whether a complete document state may become a stored document: it decodes
 * on its own, names `workspaceId`, carries the schema a document opens with
 * ({@link assertHydratedWorkspaceSchema}), and writes no server-owned root —
 * the same protection a raw update gets, judged against an empty authority.
 *
 * It never builds the document: hydrating pages, scene graphs and indexes is
 * what opening does, and doing it here cost a 100k-node snapshot two resident
 * copies (~4.6 GB) and minutes of CPU. One plain Y.Doc holds the state while
 * its roots are read, and is released before the protection pass decodes it.
 */
export function inspectWorkspaceSnapshot(
  state: Uint8Array,
  options: { readonly workspaceId: string; readonly maxBytes: number },
): WorkspaceSnapshotInspectionV1 {
  const refuse = (
    code: Exclude<WorkspaceSnapshotInspectionV1, { ok: true }>['code'],
  ): WorkspaceSnapshotInspectionV1 => ({ ok: false, code });
  if (
    !(state instanceof Uint8Array) ||
    state.byteLength === 0 ||
    state.byteLength > options.maxBytes
  )
    return refuse('INVALID_WORKSPACE_SNAPSHOT');
  // The decoded document lives only inside this call, so it is garbage before
  // the protection pass allocates its own structs.
  const roots = inspectSnapshotRoots(state, options.workspaceId);
  if (roots !== null) return refuse(roots);
  const empty = new Y.Doc();
  try {
    const protection = inspectUpdateAgainstAuthority(
      empty,
      state,
      options.maxBytes,
    );
    return protection.ok ? { ok: true } : refuse(protection.code);
  } finally {
    empty.destroy();
  }
}

/** Decode the state once and read its roots; `null` when they are acceptable. */
function inspectSnapshotRoots(
  state: Uint8Array,
  workspaceId: string,
): Exclude<WorkspaceSnapshotInspectionV1, { ok: true }>['code'] | null {
  const raw = new Y.Doc();
  try {
    try {
      Y.applyUpdate(raw, state);
    } catch {
      return 'INVALID_WORKSPACE_SNAPSHOT';
    }
    if (raw.store.pendingStructs !== null || raw.store.pendingDs !== null)
      return 'INCOMPLETE_WORKSPACE_SNAPSHOT';
    try {
      if (inspectHydratedRootTypes(raw) === 'fresh')
        return 'INVALID_WORKSPACE_SNAPSHOT';
      assertHydratedWorkspaceSchema(raw);
    } catch {
      return 'INCOMPATIBLE_WORKSPACE_SCHEMA';
    }
    return raw.getMap<unknown>(META).get(META_WORKSPACE_ID) === workspaceId
      ? null
      : 'WORKSPACE_IDENTITY_MISMATCH';
  } finally {
    raw.destroy();
  }
}
