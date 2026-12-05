import { transact, type SceneGraphLike } from '@repo/engine/scene';
import type { WorkspaceDoc } from '@repo/workspace';
import { assertWorkspaceCanEdit } from '../workspace/workspaceEditAuthority';
import {
  runWorkspaceAction,
  submitWorkspaceCommand,
} from '../workspace/workspaceActions';

const pluginId = 'crystal.design';
const key = 'ready-for-dev';

export function isReadyForDev(document: WorkspaceDoc, id: string): boolean {
  return document.pluginData.readPrivate(id, pluginId, key) === 'true';
}

export function toggleReadyForDev(document: WorkspaceDoc, id: string): void {
  writeReadyForDev(document, id, !isReadyForDev(document, id));
}

function writeReadyForDev(document: WorkspaceDoc, id: string, ready: boolean) {
  const result = document.pluginData.writePrivate({
    targetId: id,
    pluginId,
    key,
    value: ready ? 'true' : '',
  });
  if (!result.ok) throw new Error(result.error.kind);
}

/** The same objects expose Ready for dev in Design and open a subtree in Code. */
export function readyForDevCandidates(graph: SceneGraphLike | null): string[] {
  if (!graph) return [];
  const ids: string[] = [];
  const visit = (children: readonly string[]) => {
    for (const id of children) {
      const node = graph.getNode(id);
      if (!node?.components.appearance.visible) continue;
      if (node.type === 'frame' || node.type === 'section') ids.push(id);
      if (node.type === 'section') visit(graph.getChildIds(id));
    }
  };
  visit(graph.getRootIds());
  return ids;
}

export class ReadyForDevTargetError extends Error {}

/** Sets the explicit state of eligible frames and sections on one page. */
export function setReadyForDev(
  document: WorkspaceDoc,
  input: { pageId: string; nodeIds: readonly string[]; readyForDev: boolean },
  signal: AbortSignal,
) {
  const { pageId, readyForDev } = input;
  const nodeIds = [...new Set(input.nodeIds)];
  const readTargets = () => {
    signal.throwIfAborted();
    assertWorkspaceCanEdit(document);
    const page = document.getPage(pageId);
    if (!page) throw new ReadyForDevTargetError('The page is unavailable.');
    const graph = page.sceneGraph;
    const candidates = new Set(readyForDevCandidates(graph));
    const frames = nodeIds.map((nodeId) => {
      const node = graph.getNode(nodeId);
      if (!node || !candidates.has(nodeId))
        throw new ReadyForDevTargetError(
          'Each target must be a visible frame or section eligible for Ready for dev on this page.',
        );
      return {
        nodeId,
        name: node.name,
        readyForDev,
        changed: isReadyForDev(document, nodeId) !== readyForDev,
      };
    });
    // Yjs allows page-local node IDs, but the Ready for dev plugin keys use document-wide IDs.
    if (
      document.backend === 'yjs' &&
      document
        .getPages()
        .some(
          (other) =>
            other.id !== pageId &&
            nodeIds.some((id) => other.sceneGraph.getNode(id)),
        )
    )
      throw new ReadyForDevTargetError(
        'A target ID is also used on another page.',
      );
    return frames;
  };

  return submitWorkspaceCommand(document, () => {
    const frames = readTargets();
    if (!frames.some((frame) => frame.changed)) return { pageId, frames };
    return runWorkspaceAction(
      document,
      readyForDev ? 'Mark as Ready for dev' : 'Remove Ready for dev',
      () => {
        // Revalidate after the action queue admits the write.
        const frames = readTargets();
        transact(document.ydoc, document, () => {
          for (const frame of frames)
            if (frame.changed)
              writeReadyForDev(document, frame.nodeId, readyForDev);
        });
        signal.throwIfAborted();
        return { pageId, frames };
      },
    );
  });
}

export interface ReadyForDevScope {
  readonly graph: SceneGraphLike | null;
  readonly ids: ReadonlySet<string>;
  readonly roots: readonly string[];
  readonly selectableIds: ReadonlySet<string>;
  readonly defaultSelectionIds: readonly string[];
  readonly hiddenBranches: ReadonlySet<string>;
  readonly supportingSections: ReadonlySet<string>;
  includes(id: string): boolean;
}

/** A mark includes its subtree. Unmarked ancestors only keep descendants in place. */
export function readyForDevScope(
  graph: SceneGraphLike | null,
  markedIds: readonly string[],
  candidates = readyForDevCandidates(graph),
): ReadyForDevScope {
  const ids = new Set(markedIds);
  const supportingSections = new Set<string>();
  const ancestors = new Set<string>();
  const hiddenBranches = new Set<string>();
  const roots: string[] = [];
  for (const id of ids) {
    const parents = graph?.getAncestors(id) ?? [];
    if (!parents.some((parent) => ids.has(parent.id))) roots.push(id);
    for (const parent of parents) ancestors.add(parent.id);
  }
  const visit = (children: readonly string[]) => {
    for (const id of children) {
      if (ids.has(id)) continue;
      if (ancestors.has(id)) {
        supportingSections.add(id);
        visit(graph?.getChildIds(id) ?? []);
      } else {
        hiddenBranches.add(id);
      }
    }
  };
  visit(graph?.getRootIds() ?? []);
  const selectableIds = new Set<string>();
  const containersWithChoices = new Set<string>();
  for (const id of candidates) {
    const parents = graph?.getAncestors(id) ?? [];
    if (!ids.has(id) && !parents.some((parent) => ids.has(parent.id))) continue;
    selectableIds.add(id);
    for (const parent of parents) containersWithChoices.add(parent.id);
  }
  return {
    graph,
    ids,
    roots,
    selectableIds,
    defaultSelectionIds: [...selectableIds].filter(
      (id) => !containersWithChoices.has(id),
    ),
    hiddenBranches,
    supportingSections,
    includes(id) {
      return (
        ids.has(id) ||
        (graph?.getAncestors(id).some((ancestor) => ids.has(ancestor.id)) ??
          false)
      );
    },
  };
}
