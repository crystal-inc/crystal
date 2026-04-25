import { Sprite, Texture, Container } from 'pixi.js';
import { hasComponent } from '@repo/engine/nodes';
import { BaseRenderer } from './RenderingLayer';
import type { NodeSyncRenderer } from './NodeSyncRenderer';
import type { DirtyFlags } from '../types';
import type { BaseShape } from '../shapes/BaseShape';

const ALL_SENTINEL = '__all__';

/**
 * Renders component instances by mirroring variant content as a texture snapshot.
 *
 * Textures are cached per variant and only regenerated when the variant or its
 * subtree is dirty. Drag gestures mutate the SceneGraph live (with an
 * ephemeral origin), so variants and their descendants naturally land in
 * `dirty.nodes` and their instance textures refresh every frame — no
 * presence-aware hookup needed in this renderer.
 *
 * Must be registered AFTER NodeSyncRenderer so variant shapes are up-to-date.
 */
export class InstanceRenderer extends BaseRenderer {
  readonly name = 'instance';

  /** Cached texture per variant — shared across all instances of the same variant */
  private variantTextures = new Map<string, Texture>();

  /** One sprite per instance */
  private instanceSprites = new Map<string, Sprite>();

  shouldUpdate(dirty: DirtyFlags): boolean {
    return dirty.nodes.size > 0;
  }

  update(dirty: DirtyFlags): void {
    this.syncInstances(dirty);
  }

  private getNodeSync(): NodeSyncRenderer | undefined {
    return this.context.getPlugin<NodeSyncRenderer>('nodeSync');
  }

  private getChildContainer(shape: BaseShape): Container | null {
    const asFrame = shape as unknown as { childContainer?: Container };
    return asFrame.childContainer ?? null;
  }

  private syncInstances(dirty: DirtyFlags): void {
    const graph = this.context.state.getGraph();
    const allNodes = graph.getAllNodes();
    const nodeSync = this.getNodeSync();
    if (!nodeSync) return;

    const activeInstanceIds = new Set<string>();
    const activeVariantIds = new Set<string>();
    const variantsToRegenerate = new Set<string>();
    const isFullSync = dirty.nodes.has(ALL_SENTINEL);

    // Collect active instances and determine which variants need regeneration
    for (const [, node] of allNodes) {
      if (!hasComponent(node, 'instance')) continue;
      activeInstanceIds.add(node.id);
      const variantId = node.components.instance.activeVariantId;
      activeVariantIds.add(variantId);

      // Regenerate if: new variant (no cached texture), full sync, or variant/instance is dirty
      if (!this.variantTextures.has(variantId) || isFullSync || dirty.nodes.has(variantId) || dirty.nodes.has(node.id)) {
        variantsToRegenerate.add(variantId);
      }
    }

    // Also check if any descendant of a variant is dirty
    if (!isFullSync) {
      for (const variantId of activeVariantIds) {
        if (variantsToRegenerate.has(variantId)) continue;
        const descendants = graph.getDescendants(variantId);
        if (descendants.some((d) => dirty.nodes.has(d.id))) {
          variantsToRegenerate.add(variantId);
        }
      }
    }

    // No instances — cleanup and bail
    if (activeInstanceIds.size === 0) {
      this.cleanup();
      return;
    }

    // Regenerate only dirty variant textures
    for (const variantId of variantsToRegenerate) {
      const variantShape = nodeSync.getShape(variantId);
      if (!variantShape) continue;

      const oldTexture = this.variantTextures.get(variantId);
      if (oldTexture) {
        oldTexture.destroy(true);
      }

      try {
        const texture = this.context.app.renderer.generateTexture({
          target: variantShape.container,
          resolution: 1,
        });
        this.variantTextures.set(variantId, texture);
      } catch {
        this.variantTextures.delete(variantId);
      }
    }

    // Update/create sprites for each instance
    for (const [, node] of allNodes) {
      if (!hasComponent(node, 'instance')) continue;

      const variantId = node.components.instance.activeVariantId;
      const texture = this.variantTextures.get(variantId);
      if (!texture) continue;

      const instanceShape = nodeSync.getShape(node.id);
      if (!instanceShape) continue;

      const childContainer = this.getChildContainer(instanceShape);
      if (!childContainer) continue;

      let sprite = this.instanceSprites.get(node.id);
      if (!sprite) {
        sprite = new Sprite(texture);
        childContainer.addChild(sprite);
        this.instanceSprites.set(node.id, sprite);
      } else {
        sprite.texture = texture;
        if (sprite.parent !== childContainer) {
          childContainer.addChild(sprite);
        }
      }
    }

    // Cleanup deleted instances
    for (const [instanceId, sprite] of this.instanceSprites) {
      if (!activeInstanceIds.has(instanceId)) {
        sprite.destroy();
        this.instanceSprites.delete(instanceId);
      }
    }

    // Cleanup unused variant textures
    for (const [variantId, texture] of this.variantTextures) {
      if (!activeVariantIds.has(variantId)) {
        texture.destroy(true);
        this.variantTextures.delete(variantId);
      }
    }
  }

  private cleanup(): void {
    for (const sprite of this.instanceSprites.values()) {
      sprite.destroy();
    }
    this.instanceSprites.clear();

    for (const texture of this.variantTextures.values()) {
      texture.destroy(true);
    }
    this.variantTextures.clear();
  }

  destroy(): void {
    this.cleanup();
  }
}
