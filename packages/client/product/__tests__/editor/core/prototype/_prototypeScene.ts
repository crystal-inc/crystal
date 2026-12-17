import type {
  BaseNode,
  NodeComponents,
  NodeType,
  PrototypeComponent,
  PrototypeInteraction,
  PrototypeTransition,
} from '@repo/engine/nodes';
import { createTestNode } from '@repo/engine/testing';
import type { PrototypeScene } from '@/features/editor/core/prototype/prototypeTypes';

/**
 * A page of node VALUES for the player: no SceneGraph, so prototype data rides
 * on the values exactly as the contract declares it, whatever the engine's
 * storage of the component does.
 */
export class ValueScene implements PrototypeScene {
  private readonly nodes = new Map<string, BaseNode>();
  private readonly order: string[] = [];

  add(
    id: string,
    options: {
      type?: NodeType;
      parentId?: string | null;
      x?: number;
      y?: number;
      width?: number;
      height?: number;
      prototype?: PrototypeComponent;
      name?: string;
      /** Further components, e.g. an instance and its overrides. */
      components?: Partial<NodeComponents>;
    } = {},
  ): this {
    const base = createTestNode(options.type ?? 'frame', {
      transform: {
        x: options.x ?? 0,
        y: options.y ?? 0,
        width: options.width ?? 100,
        height: options.height ?? 100,
        rotation: 0,
      },
    });
    const node: BaseNode = {
      ...base,
      id,
      name: options.name ?? id,
      parentId: options.parentId ?? null,
      components: {
        ...base.components,
        ...(options.prototype ? { prototype: options.prototype } : {}),
        ...options.components,
      },
    };
    this.nodes.set(id, node);
    this.order.push(id);
    return this;
  }

  remove(id: string): this {
    this.nodes.delete(id);
    return this;
  }

  getNode(id: string): BaseNode | undefined {
    return this.nodes.get(id);
  }

  getChildIds(parentId: string | null): readonly string[] {
    return this.order.filter((id) => this.nodes.get(id)?.parentId === parentId);
  }
}

export const INSTANT: PrototypeTransition = {
  kind: 'instant',
  durationMs: 300,
  easing: 'ease-out',
};

let nextId = 0;
const id = () => `i${++nextId}`;

export const click = (
  action: PrototypeInteraction['action'],
): PrototypeInteraction => ({ id: id(), trigger: { kind: 'click' }, action });

export const afterDelay = (
  delayMs: number,
  action: PrototypeInteraction['action'],
): PrototypeInteraction => ({
  id: id(),
  trigger: { kind: 'after-delay', delayMs },
  action,
});

export const navigateTo = (
  frameId: string,
  transition: PrototypeTransition = INSTANT,
): PrototypeInteraction['action'] => ({
  kind: 'navigate',
  frameId,
  transition,
});

export const openOverlay = (
  frameId: string,
  options: {
    position?: 'center' | 'top' | 'bottom';
    closeOnOutsideClick?: boolean;
    transition?: PrototypeTransition;
  } = {},
): PrototypeInteraction['action'] => ({
  kind: 'open-overlay',
  frameId,
  position: options.position ?? 'center',
  closeOnOutsideClick: options.closeOnOutsideClick ?? true,
  transition: options.transition ?? INSTANT,
});

export const interactions = (
  ...list: PrototypeInteraction[]
): PrototypeComponent => ({ interactions: list });
