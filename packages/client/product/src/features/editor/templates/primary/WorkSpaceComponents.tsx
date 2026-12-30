import { useCallback, useMemo, useState, useSyncExternalStore } from 'react';
import { notify } from '@repo/ui-kit/feedback/notify';
import type { OperationResult } from '@repo/workspace/operations';
import { useWorkspaceDoc } from '../../core/workspace/WorkspaceDocContext';
import { useDocumentComponents } from '../../core/hooks/useDocumentComponents';
import { useWorkspaceName } from '../../core/hooks/useWorkspace';
import { buildComponentTree } from '../../core/components/documentComponents';
import { placeComponentInstance } from '../../core/operations/component-nodes/placeComponentInstance';
import { revealComponent } from '../../core/operations/component-nodes/revealComponent';
import { moveComponentToFolder } from '../../core/operations/component-nodes/moveComponentToFolder';
import {
  joinComponentPath,
  parentComponentFolder,
  removeComponentFolder,
  renameComponent,
  renameComponentFolder,
} from '../../core/operations/component-nodes/componentFolders';
import { useComponentFolders } from '../../core/hooks/useComponentFolders';
import {
  useCanvasPageStore,
  useCanvasSelectionStore,
} from '../../core/hooks/useCanvasState';
import { hasComponent } from '@repo/engine/nodes';
import { ComponentsBrowser } from '../../ui/components-panel/ComponentsBrowser';

/** Shown when a component is dropped on a shared folder, until sharing exists. */
export const SHARING_UNAVAILABLE_NOTICE =
  'Sharing components between files is not available yet.';

/**
 * The Components work-space region: the file's components as a folder tree,
 * the Tokens panel's sibling in the same left aside. Click previews a
 * component. Insert places the chosen variant. Dragging places an instance
 * on the canvas or files the component in a folder.
 */
export function WorkSpaceComponents({
  rootName,
  projectName = null,
}: {
  readonly rootName: string;
  readonly projectName?: string | null;
}) {
  const doc = useWorkspaceDoc();
  const entries = useDocumentComponents();
  const [query, setQuery] = useState('');
  const localFolders = useComponentFolders(doc.id);
  const tree = useMemo(
    () => buildComponentTree(entries, query, localFolders.folders),
    [entries, query, localFolders.folders],
  );
  const activeComponentIds = useActiveComponentIds();

  const report = (
    action: Promise<OperationResult<unknown> | null>,
    message: string,
  ) => {
    void action.then(
      (result) => {
        if (result && !result.ok) {
          console.error(`${message}:`, result.error);
          notify(message, { severity: 'error' });
        }
      },
      (error: unknown) => {
        console.error(`${message}:`, error);
        notify(message, { severity: 'error' });
      },
    );
  };

  return (
    <div className='flex min-h-0 flex-1 flex-col overflow-hidden'>
      <ComponentsBrowser
        tree={tree}
        rootName={rootName}
        projectName={projectName}
        total={entries.length}
        activeComponentIds={activeComponentIds}
        query={query}
        onQueryChange={setQuery}
        onReveal={(entry) => {
          if (!revealComponent(doc, entry.componentSetId))
            notify('This component no longer exists');
        }}
        onInsert={(entry, variantId) =>
          report(
            placeComponentInstance(entry.componentSetId, {
              kind: 'center',
              variantId,
            }),
            'Could not insert the component',
          )
        }
        onRename={(entry, label) =>
          report(
            renameComponent(doc, entry, label),
            'Could not rename the component',
          )
        }
        onCreateFolder={(parent) => {
          const taken = new Set([
            ...localFolders.folders,
            ...entries.flatMap((entry) => (entry.folder ? [entry.folder] : [])),
          ]);
          let path = joinComponentPath(parent, 'New folder');
          for (let n = 2; taken.has(path); n++)
            path = joinComponentPath(parent, `New folder ${n}`);
          localFolders.add(path);
          return path;
        }}
        onRenameFolder={(path, name) => {
          if (name.includes('/')) {
            notify('A folder name cannot contain “/”.');
            return;
          }
          const to = joinComponentPath(parentComponentFolder(path), name);
          localFolders.rename(path, to);
          report(
            renameComponentFolder(doc, entries, path, to),
            'Could not rename the folder',
          );
        }}
        onDeleteFolder={(path) => {
          localFolders.remove(path);
          report(
            removeComponentFolder(doc, entries, path),
            'Could not delete the folder',
          );
        }}
        onDrop={(entry, target) => {
          switch (target.kind) {
            case 'folder':
              report(
                moveComponentToFolder(doc, entry, target.path),
                'Could not move the component',
              );
              return;
            case 'shared':
              notify(SHARING_UNAVAILABLE_NOTICE);
              return;
            case 'elsewhere':
              report(
                placeComponentInstance(entry.componentSetId, {
                  kind: 'pointer',
                  clientX: target.clientX,
                  clientY: target.clientY,
                }),
                'Could not insert the component',
              );
          }
        }}
      />
    </div>
  );
}

/**
 * The component sets selected on the canvas: a selected set, or the set a
 * selected variant belongs to. A selected frame that is made a component stays
 * selected, so the components are followed as well as the selection.
 */
function useActiveComponentIds(): ReadonlySet<string> {
  const doc = useWorkspaceDoc();
  const targets = useCanvasSelectionStore((state) => state.selection.targets);
  const pageId = useCanvasPageStore((state) => state.activePageId);
  const read = (): string => {
    const graph = pageId ? doc.getPage(pageId)?.sceneGraph : undefined;
    const ids = new Set<string>();
    if (!graph) return '';
    for (const target of targets.values()) {
      if (target.kind !== 'node') continue;
      const node = graph.getNode(target.nodeId);
      if (!node) continue;
      if (hasComponent(node, 'componentSet')) ids.add(node.id);
      else if (hasComponent(node, 'componentVariant') && node.parentId)
        ids.add(node.parentId);
    }
    return [...ids].join('\n');
  };
  const active = useSyncExternalStore(
    useCallback(
      (changed: () => void) =>
        doc.componentRegistry.subscribeComponentIndex(changed),
      [doc],
    ),
    read,
  );
  return useMemo(() => new Set(active ? active.split('\n') : []), [active]);
}

/** The region as the editor mounts it: rooted at the open file and its project. */
export function WorkSpaceComponentsForFile() {
  const doc = useWorkspaceDoc();
  const { name, project } = useWorkspaceName(doc.id);
  return (
    <WorkSpaceComponents rootName={name} projectName={project?.name ?? null} />
  );
}
