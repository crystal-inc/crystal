/**
 * Yjs workspace → compact document state: the protocol migration step of
 * stage S4 (a stored Yjs document becomes a `CompactDocumentState` when it is
 * loaded), shared by the client and the server.
 *
 * Hierarchy comes from each page's `SceneGraph` — the projected forest every
 * engine read sees, so a cycle or a missing parent arrives already repaired
 * (and is reported) — and nodes are written parents first. A node's
 * properties come from the engine's node codec (`compactPropsOfYNode`, the
 * same one the compact scene graph builds new nodes with), so a body carrier
 * becomes the node's `text` updates byte for byte and a legacy nested body is
 * converted exactly as the engine converts it on first write.
 *
 * Every entity passes through `applyOps`, so a converted document obeys the
 * same placement and ownership rules as any later batch.
 *
 * Not carried: images, fonts, font bodies, plugin data and the server
 * ledgers (resource stores), and the legacy `editingSessions` root.
 */
import * as Y from 'yjs';
import {
  applyOps,
  CompactDocumentState,
  DOCUMENT_OPS_LIMITS,
  encodeBase64,
  SYS_PLACEMENT,
  type DocumentOp,
  type DocumentOpsPolicy,
  type JsonValue,
  type Placement,
  type Rejection,
} from '@repo/document-ops';
import { compactPropsOfYNode, entryKey } from '@repo/engine/compact';
import {
  NODES,
  readHierarchyIndex,
  SYS_ID,
  SYS_INDEX,
  SYS_PARENT_ID,
} from '@repo/engine/scene';
import { SET_TOKENS, TOKEN_SET_ID, TOKENS_ROOT } from '@repo/engine/tokens';
import type { WorkspaceDoc } from '../design-document/WorkspaceDoc';
import {
  ACTIVE_MODES,
  COLLECTIONS,
  META,
  MODES,
  PAGE_GROUPS,
  PAGES,
  PROGRAMS,
  SET_STATUSES,
  SETS,
} from '../design-document/workspaceRoots';

/** The one `meta` entity of a converted document. */
export const COMPACT_META_ID = 'meta';

export interface CompactConversionDiagnostic {
  readonly code: 'projected-root' | 'missing-index' | 'token-id-conflict';
  readonly entityId: string;
}

export class CompactConversionError extends Error {
  override readonly name = 'CompactConversionError';
  readonly rejection?: Rejection;

  constructor(message: string, rejection?: Rejection) {
    super(message);
    this.rejection = rejection;
  }
}

export interface CompactConversion {
  readonly state: CompactDocumentState;
  readonly diagnostics: readonly CompactConversionDiagnostic[];
}

function plainRecord(
  record: Y.Map<unknown>,
  id: string,
  skip: ReadonlySet<string>,
): Record<string, JsonValue> {
  const props: Record<string, JsonValue> = {};
  for (const [key, value] of record) {
    if (skip.has(key)) continue;
    if (value instanceof Y.AbstractType || value instanceof Uint8Array)
      throw new CompactConversionError(
        `${id} ${key} holds a ${value.constructor.name}`,
      );
    props[key] = value as JsonValue;
  }
  return props;
}

function indexOf(
  record: Y.Map<unknown>,
  id: string,
  diagnostics: CompactConversionDiagnostic[],
): string {
  const index = readHierarchyIndex(record);
  if (typeof index === 'string' && index.length > 0) return index;
  diagnostics.push({ code: 'missing-index', entityId: id });
  return 'a0';
}

/** The compact state of `workspace`, settled at `seq`. */
export function compactFromWorkspaceDoc(
  workspace: WorkspaceDoc,
  seq = 0,
  policy?: DocumentOpsPolicy,
): CompactConversion {
  const ydoc = workspace.ydoc;
  const diagnostics: CompactConversionDiagnostic[] = [];
  const ops: DocumentOp[] = [];
  const recordSkip = new Set([SYS_ID]);

  const meta = plainRecord(ydoc.getMap(META), COMPACT_META_ID, new Set());
  for (const [group, theme] of ydoc.getMap<string>(ACTIVE_MODES))
    meta[entryKey(ACTIVE_MODES, group)] = theme;
  for (const [set, status] of ydoc.getMap<string>(SET_STATUSES))
    meta[entryKey(SET_STATUSES, set)] = status;
  ops.push({ op: 'create', id: COMPACT_META_ID, kind: 'meta', props: meta });

  const yGroups = ydoc.getMap<Y.Map<unknown>>(PAGE_GROUPS);
  for (const [id, yGroup] of yGroups) {
    const props = plainRecord(
      yGroup,
      id,
      new Set([SYS_ID, SYS_INDEX, SYS_PARENT_ID, SYS_PLACEMENT]),
    );
    props[SYS_PLACEMENT] = {
      parentId: null,
      index: indexOf(yGroup, id, diagnostics),
    };
    ops.push({ op: 'create', id, kind: 'pageGroup', props });
  }

  const yPages = ydoc.getMap<Y.Map<unknown>>(PAGES);
  for (const page of workspace.getPages()) {
    const yPage = yPages.get(page.id);
    if (!yPage)
      throw new CompactConversionError(`page ${page.id} has no record`);
    const props = plainRecord(
      yPage,
      page.id,
      new Set([SYS_ID, SYS_INDEX, SYS_PARENT_ID, SYS_PLACEMENT, NODES]),
    );
    const group = yPage.get(SYS_PARENT_ID);
    props[SYS_PLACEMENT] = {
      parentId: typeof group === 'string' && yGroups.has(group) ? group : null,
      index: indexOf(yPage, page.id, diagnostics),
    };
    ops.push({ op: 'create', id: page.id, kind: 'page', props });
  }

  for (const page of workspace.getPages()) {
    const yNodes = yPages.get(page.id)!.get(NODES) as Y.Map<Y.Map<unknown>>;
    const graph = page.sceneGraph;
    const queue: string[] = [...graph.getRootIds()];
    for (let at = 0; at < queue.length; at++) {
      const id = queue[at]!;
      const yNode = yNodes.get(id);
      const node = graph.getNode(id);
      if (!yNode || !node) continue;
      const rawParent =
        yNode.get(SYS_PARENT_ID) ??
        (yNode.get(SYS_PLACEMENT) as { parentId?: unknown } | undefined)
          ?.parentId;
      if ((rawParent ?? null) !== node.parentId)
        diagnostics.push({ code: 'projected-root', entityId: id });
      const { props, text } = compactPropsOfYNode(yNode, id);
      const placement: Placement =
        node.parentId === null
          ? {
              parentId: page.id,
              parentKind: 'page',
              index: indexOf(yNode, id, diagnostics),
            }
          : { parentId: node.parentId, index: indexOf(yNode, id, diagnostics) };
      props[SYS_PLACEMENT] = placement as unknown as JsonValue;
      ops.push({ op: 'create', id, kind: 'node', props });
      for (const update of text)
        ops.push({ op: 'text', id, update: encodeBase64(update) });
      queue.push(...graph.getChildIds(id));
    }
  }

  // Token Sets, then every token flat (legacy nested ones included), then themes, then program definitions.
  const ySets = ydoc.getMap<Y.Map<unknown>>(SETS);
  const tokens = new Map<string, Record<string, JsonValue>>();
  for (const [id, ySet] of ySets) {
    ops.push({
      op: 'create',
      id,
      kind: 'tokenSet',
      props: plainRecord(ySet, id, new Set([SYS_ID, SET_TOKENS])),
    });
    const nested = ySet.get(SET_TOKENS);
    if (nested instanceof Y.Map) {
      for (const [tokenId, yToken] of nested as Y.Map<Y.Map<unknown>>)
        tokens.set(tokenId, {
          ...plainRecord(yToken, tokenId, recordSkip),
          [TOKEN_SET_ID]: id,
        });
    }
  }
  for (const [tokenId, yToken] of ydoc.getMap<Y.Map<unknown>>(TOKENS_ROOT)) {
    if (tokens.has(tokenId))
      diagnostics.push({ code: 'token-id-conflict', entityId: tokenId });
    tokens.set(tokenId, plainRecord(yToken, tokenId, recordSkip));
  }
  for (const [tokenId, props] of tokens)
    ops.push({ op: 'create', id: tokenId, kind: 'token', props });
  for (const [id, yGroup] of ydoc.getMap<Y.Map<unknown>>(COLLECTIONS))
    ops.push({
      op: 'create',
      id,
      kind: 'themeGroup',
      props: plainRecord(yGroup, id, recordSkip),
    });
  for (const [id, yTheme] of ydoc.getMap<Y.Map<unknown>>(MODES))
    ops.push({
      op: 'create',
      id,
      kind: 'theme',
      props: plainRecord(yTheme, id, recordSkip),
    });
  for (const [id, yProgram] of ydoc.getMap<Y.Map<unknown>>(PROGRAMS))
    ops.push({
      op: 'create',
      id,
      kind: 'program',
      props: plainRecord(yProgram, id, recordSkip),
    });

  const state = new CompactDocumentState();
  const chunk = DOCUMENT_OPS_LIMITS.maxOpsPerBatch;
  for (let at = 0, batch = 1; at < ops.length; at += chunk, batch++) {
    const result = applyOps(
      state,
      {
        opId: `migration-${batch}`,
        baseSeq: state.headSeq,
        ops: ops.slice(at, at + chunk),
      },
      batch,
      policy,
    );
    if (result.status === 'rejected') {
      const { rejection } = result;
      throw new CompactConversionError(
        `document violates the compact model: ${rejection.code} ${rejection.entityId ?? ''} ${rejection.message}`,
        rejection,
      );
    }
  }
  state.settle(seq);
  return { state, diagnostics };
}
