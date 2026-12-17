import { createNode, type BaseNode } from '@repo/engine/nodes';
import type { LocalSceneView, OwnedLocalScene } from '@repo/engine/scene';
import { BLACK, solidFill } from '@repo/paint';
import type { PrototypeStageFrame, PrototypeStageRect } from './prototypeStage';
import type { PrototypeScene } from './prototypeTypes';

/** The LocalScene owner the player draws through. */
export const PROTOTYPE_PLAYER_OWNER = 'prototype-player';
/** The clipping frame the played layers are reparented into. */
export const PROTOTYPE_STAGE_ID = '__prototype-stage';
/**
 * The scrim's own strength. It is canvas content drawn over the design, not
 * editor chrome, so it is the classic black dim rather than a theme colour.
 */
export const PROTOTYPE_SCRIM_OPACITY = 0.4;

const scrimId = (key: string) => `__prototype-${key}`;
/** Sibling order inside the stage: fixed-width keys sort as their numbers. */
const orderKey = (index: number) => `p${String(index).padStart(4, '0')}`;

interface PlacedNode {
  readonly key: string;
  readonly patch: string;
}

/**
 * Draws a `PrototypeStageFrame` on the canvas WITHOUT writing the document:
 * one owned LocalScene layer hides every page root that is not being played,
 * reparents the played screens and overlays into a clipping ghost frame at
 * the stage, places each with a transform override and dims overlays with a
 * ghost scrim. Applying a frame diffs against the last one, so an idle frame
 * writes nothing and an animated one writes only what moved.
 *
 * `dispose` releases the owner: the canvas is exactly the document again.
 */
export class PrototypeStagePresenter {
  private readonly owned: OwnedLocalScene;
  private stage: PrototypeStageRect | null = null;
  private readonly hidden = new Set<string>();
  private readonly placed = new Map<string, PlacedNode>();
  private readonly scrims = new Map<string, string>();
  private disposed = false;

  private readonly localScene: LocalSceneView;
  private readonly scene: PrototypeScene;

  constructor(localScene: LocalSceneView, scene: PrototypeScene) {
    this.localScene = localScene;
    this.scene = scene;
    this.owned = localScene.forOwner(PROTOTYPE_PLAYER_OWNER);
  }

  present(frame: PrototypeStageFrame): void {
    if (this.disposed) return;
    this.owned.batch(() => {
      this.placeStage(frame.stage);
      const shown = new Set<string>();
      const shownScrims = new Set<string>();
      frame.layers.forEach((layer, index) => {
        const key = orderKey(index);
        if (layer.kind === 'scrim') {
          shownScrims.add(layer.key);
          this.placeScrim(layer.key, key, frame.stage, layer.opacity);
          return;
        }
        const node = this.scene.getNode(layer.id);
        if (!node) return;
        shown.add(layer.id);
        this.placeNode(node, key, layer.x, layer.y, layer.opacity);
      });
      for (const id of [...this.placed.keys()]) {
        if (shown.has(id)) continue;
        this.owned.releaseReparent(id);
        this.owned.releaseOverride(id);
        this.placed.delete(id);
      }
      for (const key of [...this.scrims.keys()]) {
        if (shownScrims.has(key)) continue;
        this.owned.remove(scrimId(key));
        this.scrims.delete(key);
      }
      this.hideOtherRoots(shown);
    });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.owned.clear();
    this.localScene.releaseOwner(PROTOTYPE_PLAYER_OWNER);
  }

  private placeStage(rect: PrototypeStageRect): void {
    const current = this.stage;
    if (
      current &&
      current.x === rect.x &&
      current.y === rect.y &&
      current.width === rect.width &&
      current.height === rect.height
    )
      return;
    const transform = { ...rect, rotation: 0 };
    if (current) {
      this.owned.overrideNode(PROTOTYPE_STAGE_ID, { transform });
    } else {
      const ghost: BaseNode = {
        ...createNode('frame', {
          transform,
          fills: { fills: [] },
          children: { clipContent: true },
        }),
        id: PROTOTYPE_STAGE_ID,
        name: 'Prototype',
        parentId: null,
      };
      this.owned.addGhost(ghost, null);
    }
    this.stage = rect;
  }

  private placeNode(
    node: BaseNode,
    key: string,
    x: number,
    y: number,
    opacity: number,
  ): void {
    const ownOpacity = node.components.appearance.opacity;
    const patch = {
      transform: { x, y },
      ...(opacity === 1
        ? {}
        : { appearance: { opacity: ownOpacity * opacity } }),
    };
    const signature = JSON.stringify(patch);
    const previous = this.placed.get(node.id);
    if (previous?.key !== key)
      this.owned.reparent(node.id, PROTOTYPE_STAGE_ID, key);
    if (previous?.patch !== signature)
      this.owned.replaceOverride(node.id, patch);
    this.placed.set(node.id, { key, patch: signature });
  }

  private placeScrim(
    scrimKey: string,
    key: string,
    stage: PrototypeStageRect,
    opacity: number,
  ): void {
    const id = scrimId(scrimKey);
    const signature = `${key}|${stage.width}|${stage.height}|${opacity}`;
    const previous = this.scrims.get(scrimKey);
    if (previous === signature) return;
    const transform = {
      x: 0,
      y: 0,
      width: stage.width,
      height: stage.height,
      rotation: 0,
    };
    if (previous === undefined) {
      const ghost: BaseNode = {
        ...createNode('rect', {
          transform,
          appearance: { opacity },
          fills: {
            fills: [solidFill(BLACK, { opacity: PROTOTYPE_SCRIM_OPACITY })],
          },
        }),
        id,
        name: 'Overlay scrim',
        parentId: PROTOTYPE_STAGE_ID,
      };
      this.owned.addGhost(ghost, PROTOTYPE_STAGE_ID, key);
    } else {
      this.owned.overrideNode(id, { transform, appearance: { opacity } });
      this.owned.reorder(id, key);
    }
    this.scrims.set(scrimKey, signature);
  }

  private hideOtherRoots(shown: ReadonlySet<string>): void {
    const roots = new Set(this.scene.getChildIds(null));
    for (const id of roots) {
      const hide = !shown.has(id);
      if (hide === this.hidden.has(id)) continue;
      this.owned.setHidden(id, hide);
      if (hide) this.hidden.add(id);
      else this.hidden.delete(id);
    }
    // A root that has left the page needs no hiding any more.
    for (const id of [...this.hidden]) {
      if (roots.has(id)) continue;
      this.owned.setHidden(id, false);
      this.hidden.delete(id);
    }
  }
}
