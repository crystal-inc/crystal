import { Sprite, Texture, Container } from 'pixi.js';
import { hasComponent } from '@repo/engine/nodes';
import { BaseRenderer } from './RenderingLayer';
import type { NodeSyncRenderer } from './NodeSyncRenderer';
import type { DirtyFlags } from '../types';
import type { BaseShape } from '../shapes/BaseShape';

/**
 * Renders component instances by mirroring variant content as a texture snapshot.
 *
 * Each variant is rendered to a Texture once via generateTexture().
 * Each instance displays that texture as a Sprite in its childContainer.
 * Edits to the variant trigger texture regeneration — all instances update.
 *
 * Must be registered AFTER NodeSyncRenderer so variant shapes are up-to-date.
 */
export class InstanceRenderer extends BaseRenderer {
  readonly name = 'instance';

  /** One texture per variant — shared across all instances of the same variant */
  private variantTextures = new Map<string, Texture>();

  /** One sprite per instance */
  private instanceSprites = new Map<string, Sprite>();

  /** Defer generateTexture to after the render cycle to avoid GPU conflicts */
  private pendingUpdates = false;

  shouldUpdate(dirty: DirtyFlags): boolean {
    return dirty.nodes.size > 0;
  }

  update(_dirty: DirtyFlags): void {
    this.syncInstances();
  }

  private getNodeSync(): NodeSyncRenderer | undefined {
    return this.context.getPlugin<NodeSyncRenderer>('nodeSync');
  }

  private getChildContainer(shape: BaseShape): Container | null {
    const asFrame = shape as unknown as { childContainer?: Container };
    return asFrame.childContainer ?? null;
  }

  private syncInstances(): void {
    const graph = this.context.state.getGraph();
    const allNodes = graph.getAllNodes();
    const nodeSync = this.getNodeSync();
    if (!nodeSync) return;

    const activeInstanceIds = new Set<string>();
    const dirtyVariantIds = new Set<string>();

    // Collect active instances and their variant IDs
    for (const [, node] of allNodes) {
      if (!hasComponent(node, 'instance')) continue;
      activeInstanceIds.add(node.id);
      dirtyVariantIds.add(node.components.instance.activeVariantId);
    }

    // No instances — cleanup and bail
    if (activeInstanceIds.size === 0) {
      this.cleanup();
      return;
    }

    // Regenerate textures for dirty variants
    for (const variantId of dirtyVariantIds) {
      const variantShape = nodeSync.getShape(variantId);
      if (!variantShape) continue;

      // Destroy old texture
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
        // generateTexture can fail if container has no renderable content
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
      if (!dirtyVariantIds.has(variantId)) {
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
