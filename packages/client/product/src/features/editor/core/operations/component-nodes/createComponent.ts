import type {
  CreateComponentInput,
  OperationResult,
} from '@repo/workspace/operations';
import type { NodeId } from '@repo/engine/nodes';
import type { SceneGraph } from '@repo/engine/scene';
import type { WorkspaceSceneContext } from '../../workspace/workspaceSceneContext';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import {
  getComponentSystemConfig,
  getNodeDefaultsDefinition,
  hasComponent,
} from '@repo/engine/nodes';
import {
  filterToTopLevel,
  generateComponentLayerId,
  isInsideComponent,
} from '@repo/engine/scene';
import { wrapInContainer, convertNodeType } from '@repo/engine/operations';
import { applyComponentSetWrapFlags } from '@/features/editor/core/operations/component-nodes/wrapVariantInComponentSet';

/**
 * Internal logic for createComponent — pure work, no atomic boundary.
 * Use `createComponent` (without underscore) from external callers.
 */
async function _createComponent(
  input: CreateComponentInput,
  graph: SceneGraph,
): Promise<OperationResult<{ setId: NodeId; variantIds: NodeId[] }>> {
  try {
    const scene = graph;

    const selectedIds = [...input.nodeIds];
    if (selectedIds.length === 0) {
      return {
        ok: false,
        error: { code: 'no-selection', message: 'no nodes selected' },
      };
    }

    // Atomic gating: reject the WHOLE op if ANY selected node is ineligible.
    // Partial component creation (some nodes wrapped, others skipped) would
    // produce surprising results — better to fail upfront with a clear code.
    for (const id of selectedIds) {
      const node = graph.getNode(id);
      if (!node) continue;
      if (!getComponentSystemConfig(node).componentable) {
        return {
          ok: false,
          error: {
            code: 'not-componentable',
            message: `Node of type '${node.type}' cannot be a component`,
          },
        };
      }
      if (
        hasComponent(node, 'componentVariant') ||
        hasComponent(node, 'componentSet')
      ) {
        return {
          ok: false,
          error: {
            code: 'already-component',
            message: 'selection contains an existing component node',
          },
        };
      }
      if (hasComponent(node, 'instance')) {
        return {
          ok: false,
          error: {
            code: 'is-instance',
            message: 'selection contains an instance',
          },
        };
      }
      if (isInsideComponent(graph, id)) {
        return {
          ok: false,
          error: {
            code: 'inside-component',
            message: 'selection contains nodes inside a component',
          },
        };
      }
    }

    const topLevel = filterToTopLevel(graph, selectedIds);

    // A single container (frame / group) becomes a component in place — no extra
    // wrapping. Everything else (primitives, multi-selection) is wrapped in a frame.
    const singleContainer =
      topLevel.length === 1 &&
      hasComponent(graph.getNode(topLevel[0]!)!, 'children');

    // Capture the container's type BEFORE any conversion — `convertNodeType`
    // flips the type but leaves the name untouched, so naming the set below
    // compares the name against the ORIGINAL type's default (see the naming
    // note below).
    const originalContainerType = singleContainer
      ? graph.getNode(topLevel[0]!)!.type
      : 'frame';

    // A componentSet variant must be a FRAME — the set wrapper + instance
    // snapshot/resize assume frame bounds, and a group is box-less (auto-fit, no
    // explicit box). So a single group is converted to a frame in place FIRST
    // (convertNodeType preserves every component, incl. `children.clipContent:false`,
    // so the resulting component doesn't clip). The Group defaults definition gives a
    // group `children.clipContent:false`; a frame keeps whatever it's converted from.
    //
    // The conversion is a precondition, not a best-effort: if the container's
    // parent rejects a frame, we cannot legally build a variant from it — bail
    // out with a typed error rather than proceeding to violate the "a variant
    // must be a frame" invariant asserted a few lines down.
    if (singleContainer && graph.getNode(topLevel[0]!)!.type !== 'frame') {
      if (!convertNodeType(graph, topLevel[0]!, 'frame')) {
        return {
          ok: false,
          error: {
            code: 'convert-failed',
            message:
              'could not convert the container to a frame (parent rejects a frame child)',
          },
        };
      }
    }

    const componentNodeId = singleContainer
      ? topLevel[0]!
      : wrapInContainer(graph, topLevel, 'frame')!;
    const containerName = graph.getNode(componentNodeId)!.name;

    // Name the set from the container ONLY when the user gave it a real name.
    // A container still carrying its auto-generated default name ('Frame',
    // 'Group', …) conveys no user intent, so the set gets the neutral
    // 'Component' — never the raw container name. (Comparing against the
    // ORIGINAL type's default matters for a converted group: it's now a frame
    // but still named 'Group'.)
    const componentName =
      containerName === getNodeDefaultsDefinition(originalContainerType).name
        ? 'Component'
        : containerName;

    // Wrap in a plain frame FIRST. Marking the inner frame as a variant before
    // the wrapper has its ComponentSet role would make the intermediate move
    // violate the rule that variants are direct children of a ComponentSet.
    const setId = wrapInContainer(graph, [componentNodeId], 'frame')!;
    applyComponentSetWrapFlags(scene, setId, componentNodeId);
    for (const descendant of graph.getDescendants(componentNodeId)) {
      if (!hasComponent(descendant, 'componentLayer')) {
        scene.updateComponent(descendant.id, 'componentLayer', {
          id: generateComponentLayerId(),
        });
      }
    }

    scene.updateNode(componentNodeId, { name: 'Default' });
    scene.updateNode(setId, { name: componentName });

    const variantIds = [...graph.getChildIds(setId)] as NodeId[];
    return { ok: true, data: { setId: setId as NodeId, variantIds } };
  } catch (e) {
    return {
      ok: false,
      error: {
        code: 'create-component-failed',
        message: e instanceof Error ? e.message : String(e),
      },
    };
  }
}

export async function createComponent(
  input: CreateComponentInput,
  context?: WorkspaceSceneContext,
): Promise<OperationResult<{ setId: NodeId; variantIds: NodeId[] }>> {
  const doc = context?.doc ?? getCurrentDoc();
  if (!doc) {
    return {
      ok: false,
      error: { code: 'no-doc', message: 'No active workspace document' },
    };
  }
  let graph: SceneGraph;
  try {
    graph = context?.graph ?? requireGraph();
  } catch (e) {
    return {
      ok: false,
      error: {
        code: 'create-component-failed',
        message: e instanceof Error ? e.message : String(e),
      },
    };
  }
  return runWorkspaceAction(
    doc,
    'Create component',
    () => _createComponent(input, graph),
    context?.captureSelection,
  );
}
