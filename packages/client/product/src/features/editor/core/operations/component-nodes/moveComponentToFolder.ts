import type { WorkspaceDoc } from '@repo/workspace';
import type { OperationResult } from '@repo/workspace/operations';
import type { NodeId } from '@repo/engine/nodes';
import { splitComponentName } from '../../components/documentComponents';
import { renameComponentNode } from './renameComponentNode';

/**
 * File a component in a folder of the Components panel. A folder is the path
 * in a component's name, so this renames `Old/Path/Button` to
 * `New/Path/Button` — on whichever page the component lives — as one undo
 * step. `folder` '' is the file's root.
 */
export async function moveComponentToFolder(
  doc: WorkspaceDoc,
  component: { readonly pageId: string; readonly componentSetId: string },
  folder: string,
): Promise<OperationResult> {
  const page = doc.getPage(component.pageId);
  const node = page?.sceneGraph.getNode(component.componentSetId);
  if (!page || !node)
    return {
      ok: false,
      error: { code: 'no-node', message: 'component not found' },
    };
  const { label } = splitComponentName(node.name);
  const name = folder ? `${folder}/${label}` : label;
  if (name === node.name) return { ok: true };
  return renameComponentNode(
    { nodeId: component.componentSetId as NodeId, name },
    { doc, page, graph: page.sceneGraph },
  );
}
