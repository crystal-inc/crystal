import type { WorkspaceSceneContext } from '../../workspace/workspaceSceneContext';
import type {
  OperationResult,
  AddComponentPropertyInput,
  EditComponentPropertyInput,
  DeleteComponentPropertyInput,
} from '@repo/workspace/operations';
import {
  componentSourceWouldCreateCycle,
  hasComponent,
  type ComponentPropertyDef,
  type ComponentPropertyRefsComponent,
  type NodeComponents,
} from '@repo/engine/nodes';
import { removeInstancePropertyOverrideGroup } from '@repo/engine/scene';
import { generateId } from '@repo/shared';
import {
  useSceneStore,
  requireGraph,
} from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { executeOperationAction } from '@/features/editor/core/workspace/workspaceOperationContext';
import { findScenePage } from '@/features/editor/core/engine/scenePage';
import {
  settleComponentSourceWrites,
  type WorkspaceDoc,
  type WorkspaceMutationContext,
} from '@repo/workspace';
import { TOKEN_GEOMETRY_PROPAGATION } from '@/features/editor/core/tokens/tokenGeometryPropagation';

const REF_FIELDS = ['visible', 'characters', 'mainComponent'] as const;

/**
 * Settle what the set's slots render, when the edit of its definitions
 * changed it (a swap default, a removed swap property); the workspace decides.
 */
function settleSetSourceScope(
  doc: WorkspaceDoc,
  mutation: WorkspaceMutationContext,
  setId: string,
  before: NodeComponents | undefined,
  context?: WorkspaceSceneContext,
): void {
  const graph = context?.graph ?? requireGraph();
  const page = findScenePage(doc, graph);
  if (page)
    settleComponentSourceWrites(
      doc,
      mutation,
      [
        {
          pageId: page.id,
          nodeId: setId,
          component: 'componentPropertyDefs',
          before,
          after: graph.getNode(setId)?.components,
        },
      ],
      TOKEN_GEOMETRY_PROPAGATION,
    );
}

function readDefs(
  setId: string,
  context?: WorkspaceSceneContext,
): ComponentPropertyDef[] {
  const set = (context?.graph ?? requireGraph()).getNode(setId);
  return set && hasComponent(set, 'componentPropertyDefs')
    ? set.components.componentPropertyDefs.definitions
    : [];
}

const COMPONENT_CYCLE: OperationResult<never> = {
  ok: false,
  error: {
    code: 'component-cycle',
    message: 'a component cannot contain itself',
  },
};

/** Whether a slot of the set showing `defaultValue` would show the set inside itself. */
function swapDefaultWouldCreateCycle(
  doc: WorkspaceDoc,
  setId: string,
  type: ComponentPropertyDef['type'],
  defaultValue: string | boolean | undefined,
  context?: WorkspaceSceneContext,
): boolean {
  const page = findScenePage(doc, context?.graph ?? requireGraph());
  return (
    type === 'instanceSwap' &&
    typeof defaultValue === 'string' &&
    page !== undefined &&
    componentSourceWouldCreateCycle({
      enclosing: [{ pageId: page.id, nodeId: setId }],
      source: { pageId: page.id, nodeId: defaultValue },
      resolveComponentSet: (reference) =>
        doc.componentRegistry.resolveComponentSet(reference),
    })
  );
}

// ── add ──────────────────────────────────────────────────────────────────

/**
 * Internal logic for addComponentProperty: pure work, no atomic boundary.
 * Use `addComponentProperty` (without underscore) from external callers.
 */
async function _addComponentProperty(
  doc: WorkspaceDoc,
  input: AddComponentPropertyInput,
  context?: WorkspaceSceneContext,
): Promise<OperationResult<{ defId: string }>> {
  try {
    const scene = context?.graph ?? useSceneStore.getState();
    const graph = context?.graph ?? requireGraph();
    const set = graph.getNode(input.setId);
    if (!set || !hasComponent(set, 'componentSet')) {
      return {
        ok: false,
        error: {
          code: 'not-component-set',
          message: 'node is not a component set',
        },
      };
    }
    if (
      swapDefaultWouldCreateCycle(
        doc,
        input.setId,
        input.type,
        input.defaultValue,
        context,
      )
    )
      return COMPONENT_CYCLE;
    // Stable generated id: a rename edits `name` only, refs never re-key.
    const def: ComponentPropertyDef = {
      id: generateId(),
      name: input.name,
      type: input.type,
      defaultValue: input.defaultValue,
      // instanceSwap carries its candidate componentSet ids (shown first in the
      // instance picker); other types never set it.
      ...(input.type === 'instanceSwap' && input.preferredValues !== undefined
        ? { preferredValues: input.preferredValues }
        : {}),
    };

    const definitions = [...readDefs(input.setId, context), def];
    scene.updateComponent(input.setId, 'componentPropertyDefs', {
      definitions,
    });

    return { ok: true, data: { defId: def.id } };
  } catch (e) {
    return {
      ok: false,
      error: {
        code: 'add-component-property-failed',
        message: e instanceof Error ? e.message : String(e),
      },
    };
  }
}

export async function addComponentProperty(
  input: AddComponentPropertyInput,
  context?: WorkspaceSceneContext,
): Promise<OperationResult<{ defId: string }>> {
  const doc = context?.doc ?? getCurrentDoc();
  if (!doc)
    return {
      ok: false,
      error: { code: 'no-doc', message: 'No active workspace document' },
    };
  return executeOperationAction(
    doc,
    'Add component property',
    () => _addComponentProperty(doc, input, context),
    context,
  );
}

// ── edit ─────────────────────────────────────────────────────────────────

async function _editComponentProperty(
  doc: WorkspaceDoc,
  input: EditComponentPropertyInput,
  context?: WorkspaceSceneContext,
): Promise<OperationResult> {
  try {
    const scene = context?.graph ?? useSceneStore.getState();
    const defs = readDefs(input.setId, context);
    const idx = defs.findIndex((d) => d.id === input.defId);
    if (idx === -1) {
      return {
        ok: false,
        error: {
          code: 'def-not-found',
          message: 'component property not found',
        },
      };
    }
    if (
      swapDefaultWouldCreateCycle(
        doc,
        input.setId,
        defs[idx]!.type,
        input.patch.defaultValue,
        context,
      )
    )
      return COMPONENT_CYCLE;
    const next = defs.map((d) =>
      d.id === input.defId
        ? {
            ...d,
            ...(input.patch.name !== undefined
              ? { name: input.patch.name }
              : {}),
            ...(input.patch.defaultValue !== undefined
              ? { defaultValue: input.patch.defaultValue }
              : {}),
          }
        : d,
    );
    scene.updateComponent(input.setId, 'componentPropertyDefs', {
      definitions: next,
    });
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      error: {
        code: 'edit-component-property-failed',
        message: e instanceof Error ? e.message : String(e),
      },
    };
  }
}

export async function editComponentProperty(
  input: EditComponentPropertyInput,
  context?: WorkspaceSceneContext,
): Promise<OperationResult> {
  const doc = context?.doc ?? getCurrentDoc();
  if (!doc)
    return {
      ok: false,
      error: { code: 'no-doc', message: 'No active workspace document' },
    };
  return executeOperationAction(
    doc,
    'Edit component property',
    async (mutation) => {
      const before = (context?.graph ?? requireGraph()).getNode(
        input.setId,
      )?.components;
      const result = await _editComponentProperty(doc, input, context);
      if (result.ok)
        settleSetSourceScope(doc, mutation, input.setId, before, context);
      return result;
    },
    context,
  );
}

// ── delete (cascades) ──────────────────────────────────────────────────────

async function _deleteComponentProperty(
  input: DeleteComponentPropertyInput,
  context?: WorkspaceSceneContext,
): Promise<OperationResult> {
  try {
    const scene = context?.graph ?? useSceneStore.getState();
    const graph = context?.graph ?? requireGraph();
    const set = graph.getNode(input.setId);
    if (!set || !hasComponent(set, 'componentSet')) {
      return {
        ok: false,
        error: {
          code: 'not-component-set',
          message: 'node is not a component set',
        },
      };
    }

    graph.batchUpdate(() => {
      // 1. Drop the def from the set's blob.
      const remainingDefs = readDefs(input.setId, context).filter(
        (d) => d.id !== input.defId,
      );
      if (remainingDefs.length > 0) {
        scene.updateComponent(input.setId, 'componentPropertyDefs', {
          definitions: remainingDefs,
        });
      } else if (hasComponent(set, 'componentPropertyDefs')) {
        scene.removeComponent(input.setId, 'componentPropertyDefs');
      }

      // 2. CASCADE: strip the ref from every child in the set's subtree that
      //    points at this def (never leave a dangling ref). Preserve any other
      //    ref field on the same node.
      for (const desc of graph.getDescendants(input.setId)) {
        if (!hasComponent(desc, 'componentPropertyRefs')) continue;
        const refs = desc.components.componentPropertyRefs;
        const kept: ComponentPropertyRefsComponent = {};
        let touched = false;
        for (const field of REF_FIELDS) {
          const v = refs[field];
          if (v === undefined) continue;
          if (v === input.defId) {
            touched = true;
            continue;
          }
          kept[field] = v;
        }
        if (!touched) continue;
        scene.removeComponent(desc.id, 'componentPropertyRefs');
        if (Object.keys(kept).length > 0) {
          scene.updateComponent(desc.id, 'componentPropertyRefs', kept);
        }
      }

      // 3. CASCADE: remove this globally unique definition from both concrete
      //    nested-instance defaults and canonical overrides at every logical
      //    layer. Other definitions and override groups stay untouched.
      for (const node of graph.getAllNodes().values()) {
        if (hasComponent(node, 'instanceOverrides')) {
          const properties = node.components.instanceOverrides.properties;
          const next = removeInstancePropertyOverrideGroup(properties, {
            kind: 'component-property',
            definitionId: input.defId,
          });
          if (next.length !== properties.length) {
            scene.updateComponent(node.id, 'instanceOverrides', {
              properties: next,
            });
          }
        }
        if (
          hasComponent(node, 'instance') &&
          node.components.instance.componentSetId === input.setId &&
          hasComponent(node, 'componentProperties') &&
          Object.prototype.hasOwnProperty.call(
            node.components.componentProperties.values,
            input.defId,
          )
        ) {
          scene.removeComponentPropertyValue(node.id, input.defId);
        }
      }
    });

    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      error: {
        code: 'delete-component-property-failed',
        message: e instanceof Error ? e.message : String(e),
      },
    };
  }
}

export async function deleteComponentProperty(
  input: DeleteComponentPropertyInput,
  context?: WorkspaceSceneContext,
): Promise<OperationResult> {
  const doc = context?.doc ?? getCurrentDoc();
  if (!doc)
    return {
      ok: false,
      error: { code: 'no-doc', message: 'No active workspace document' },
    };
  return executeOperationAction(
    doc,
    'Delete component property',
    async (mutation) => {
      const before = (context?.graph ?? requireGraph()).getNode(
        input.setId,
      )?.components;
      const result = await _deleteComponentProperty(input, context);
      if (result.ok)
        settleSetSourceScope(doc, mutation, input.setId, before, context);
      return result;
    },
    context,
  );
}
