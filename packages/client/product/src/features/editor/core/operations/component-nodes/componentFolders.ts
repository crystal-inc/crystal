import {
  applyEditIntents,
  AtomicError,
  type WorkspaceDoc,
} from '@repo/workspace';
import type { OperationResult } from '@repo/workspace/operations';
import type { NodeId } from '@repo/engine/nodes';
import {
  createSetPropertyIntent,
  EditIntentRejectedError,
  planEditIntents,
  type EditIntent,
} from '@repo/engine/operations';
import type { DocumentComponentEntry } from '../../components/documentComponents';
import { submitWorkspaceAction } from '../../workspace/workspaceActions';

/**
 * Folder operations of the Components panel. A folder is the path in its
 * components' names, so each of these renames components — every component
 * it touches in ONE undo step, on whichever pages they live.
 */

/** Join a folder path and a name; '' is the file's root. */
export function joinComponentPath(folder: string, name: string): string {
  return folder ? `${folder}/${name}` : name;
}

/** The folder holding `path` ('' for a top-level folder). */
export function parentComponentFolder(path: string): string {
  const cut = path.lastIndexOf('/');
  return cut === -1 ? '' : path.slice(0, cut);
}

/** Whether `folder` is `path` or lies inside it. */
export function isInComponentFolder(folder: string | null, path: string) {
  return folder !== null && (folder === path || folder.startsWith(`${path}/`));
}

/** Rename one component inside its folder. */
export function renameComponent(
  doc: WorkspaceDoc,
  entry: DocumentComponentEntry,
  label: string,
): Promise<OperationResult> {
  const name = label.trim();
  if (!name || name.includes('/'))
    return Promise.resolve(
      invalid('A component name cannot be empty or contain “/”.'),
    );
  return renameAll(doc, 'Rename component', [
    [entry, joinComponentPath(entry.folder ?? '', name)],
  ]);
}

/** Rename or move a folder: every component under `from` moves under `to`. */
export function renameComponentFolder(
  doc: WorkspaceDoc,
  entries: readonly DocumentComponentEntry[],
  from: string,
  to: string,
): Promise<OperationResult> {
  return renameAll(
    doc,
    'Rename folder',
    entries
      .filter((entry) => isInComponentFolder(entry.folder, from))
      .map((entry) => [
        entry,
        joinComponentPath(
          to + entry.folder!.slice(from.length),
          entry.label,
        ).replace(/^\//, ''),
      ]),
  );
}

/** Remove a folder, keeping its contents: they move up into its parent. */
export function removeComponentFolder(
  doc: WorkspaceDoc,
  entries: readonly DocumentComponentEntry[],
  path: string,
): Promise<OperationResult> {
  return renameComponentFolder(doc, entries, path, parentComponentFolder(path));
}

async function renameAll(
  doc: WorkspaceDoc,
  label: string,
  renames: readonly (readonly [DocumentComponentEntry, string])[],
): Promise<OperationResult> {
  const byPage = new Map<string, EditIntent[]>();
  for (const [entry, name] of renames) {
    if (entry.name === name) continue;
    const intents = byPage.get(entry.pageId) ?? [];
    intents.push(renameComponentIntent(entry.componentSetId as NodeId, name));
    byPage.set(entry.pageId, intents);
  }
  if (byPage.size === 0) return { ok: true };
  try {
    await submitWorkspaceAction(doc, label, (mutation) => {
      // Check every page before the first write, after earlier actions settle.
      const edits = [];
      for (const [pageId, intents] of byPage) {
        const page = doc.getPage(pageId);
        if (!page) continue;
        const planned = planEditIntents(
          { pageId, graph: page.sceneGraph, components: doc.componentIndex },
          intents,
        );
        if (!planned.ok)
          throw new EditIntentRejectedError(planned.intent, planned.decision);
        edits.push({ pageId, intents });
      }
      for (const edit of edits) applyEditIntents(doc, mutation, edit);
    });
    return { ok: true };
  } catch (error) {
    const cause =
      error instanceof AtomicError && error.cause instanceof EditIntentRejectedError
        ? error.cause
        : error;
    return failed(cause instanceof Error ? cause.message : String(cause));
  }
}

function invalid(message: string): OperationResult {
  return { ok: false, error: { code: 'invalid-name', message } };
}

function renameComponentIntent(nodeId: NodeId, name: string): EditIntent {
  return createSetPropertyIntent(
    { kind: 'node', nodeId },
    { kind: 'node-field', field: 'name' },
    name,
  );
}

function failed(message: string): OperationResult {
  return { ok: false, error: { code: 'update-node-failed', message } };
}
