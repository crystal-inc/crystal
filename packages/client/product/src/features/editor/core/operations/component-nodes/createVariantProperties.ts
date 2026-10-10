import type { WorkspaceSceneContext } from '../../workspace/workspaceSceneContext';
import { hasComponent, type NodeId } from '@repo/engine/nodes';
import {
  establishVariantIdentityFromNames,
  type SceneGraphLike,
} from '@repo/engine/scene';
import type { OperationResult } from '@repo/workspace/operations';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';

export interface CreateVariantPropertiesInput {
  readonly pageId: string;
  readonly setId: NodeId;
}

function createVariantPropertiesInScene(
  scene: SceneGraphLike,
  setId: NodeId,
): OperationResult {
  const set = scene.getNode(setId);
  if (!set || !hasComponent(set, 'componentSet')) {
    return {
      ok: false,
      error: {
        code: 'not-component-set',
        message: 'node is not a component set',
      },
    };
  }
  if (set.components.componentSet.variantAxes.length > 0) {
    return {
      ok: false,
      error: {
        code: 'variant-properties-exist',
        message: 'component set already has variant properties',
      },
    };
  }

  const variants = scene.getChildIds(setId).flatMap((variantId) => {
    const variant = scene.getNode(variantId);
    return variant && hasComponent(variant, 'componentVariant')
      ? [{ id: variant.id, name: variant.name }]
      : [];
  });
  if (
    variants.length === 0 ||
    !variants.some(
      ({ id }) => id === set.components.componentSet.defaultVariantId,
    )
  ) {
    return {
      ok: false,
      error: {
        code: 'invalid-component-variants',
        message: 'component set has no valid default variant',
      },
    };
  }

  const identity = establishVariantIdentityFromNames(
    variants,
    set.components.componentSet.defaultVariantId,
  );
  if (identity.axes.length === 0) {
    return {
      ok: false,
      error: {
        code: 'no-variant-properties',
        message: 'variant names do not define any properties',
      },
    };
  }

  scene.updateComponent(setId, 'componentSet', {
    variantAxes: [...identity.axes],
  });
  for (const variant of variants) {
    scene.updateComponent(variant.id, 'componentVariant', {
      coordinates: identity.coordinatesByVariantId[variant.id] ?? {},
    });
  }
  return { ok: true };
}

/**
 * Establish stable variant-axis identity from presentation names exactly once.
 * Subsequent renames remain presentation-only and never re-key coordinates.
 */
export async function createVariantProperties(
  input: CreateVariantPropertiesInput,
  context?: WorkspaceSceneContext,
): Promise<OperationResult> {
  const doc = context?.doc ?? getCurrentDoc();
  if (!doc) {
    return {
      ok: false,
      error: { code: 'no-doc', message: 'No active workspace document' },
    };
  }

  try {
    return await runWorkspaceAction(
      doc,
      'Create variant properties',
      (mutation) =>
        createVariantPropertiesInScene(
          mutation.scene(input.pageId),
          input.setId,
        ),
      context?.captureSelection,
    );
  } catch (error) {
    return {
      ok: false,
      error: {
        code: 'create-variant-properties-failed',
        message: error instanceof Error ? error.message : String(error),
        cause: error,
      },
    };
  }
}
