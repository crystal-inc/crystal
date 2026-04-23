import type { BindingTarget } from './targets';
import type { ResolvedValue } from '../types';
import type { BaseNode, NodeComponents } from '../../nodes/types';
import { hasComponent } from '../../nodes/guards';
import { narrowNumber, narrowBoolean, narrowRGBA } from '../narrowing';

/**
 * Minimal graph interface required to write resolved binding values back.
 * The structural shape is compatible with both the legacy engine
 * `SceneGraph` and the Y-backed `@repo/workspace` SceneGraph — they both
 * expose `getNode` + `updateComponent` with matching signatures.
 */
export interface WriteBackGraph {
  getNode(id: string): BaseNode | undefined;
  updateComponent<K extends keyof NodeComponents>(
    id: string,
    key: K,
    partial: Partial<NonNullable<NodeComponents[K]>>,
  ): void;
}

export function writeResolvedValue(
  graph: WriteBackGraph,
  nodeId: string,
  target: BindingTarget,
  value: ResolvedValue,
): void {
  const node = graph.getNode(nodeId);
  if (!node) return;

  switch (target.kind) {
    case 'transform':
      graph.updateComponent(nodeId, 'transform', { [target.field]: narrowNumber(value) });
      break;

    case 'appearance':
      graph.updateComponent(nodeId, 'appearance', { [target.field]: narrowNumber(value) });
      break;

    case 'appearance-visibility':
      graph.updateComponent(nodeId, 'appearance', { visible: narrowBoolean(value) });
      break;

    case 'fill': {
      if (!hasComponent(node, 'fills')) break;
      const fills = node.components.fills.fills.map(f => {
        if (f.referenceId !== target.fillKey) return f;
        if (target.field === 'paint') {
          return { ...f, paint: { type: 'solid' as const, color: narrowRGBA(value) } };
        }
        return { ...f, opacity: narrowNumber(value) };
      });
      graph.updateComponent(nodeId, 'fills', { fills });
      break;
    }

    case 'stroke': {
      if (!hasComponent(node, 'strokes')) break;
      const strokes = node.components.strokes.strokes.map(s => {
        if (s.referenceId !== target.strokeKey) return s;
        if (target.field === 'paint') return { ...s, paint: { type: 'solid' as const, color: narrowRGBA(value) } };
        if (target.field === 'width') return { ...s, width: narrowNumber(value) };
        return { ...s, opacity: narrowNumber(value) };
      });
      graph.updateComponent(nodeId, 'strokes', { strokes });
      break;
    }

    case 'effect': {
      if (!hasComponent(node, 'effects')) break;
      const effects = node.components.effects.effects.map(e => {
        if (e.referenceId !== target.effectKey) return e;
        switch (target.field) {
          case 'color': return { ...e, color: narrowRGBA(value) };
          case 'radius': return { ...e, radius: narrowNumber(value) };
          case 'offsetX': return { ...e, offset: { ...(e.offset ?? { x: 0, y: 0 }), x: narrowNumber(value) } };
          case 'offsetY': return { ...e, offset: { ...(e.offset ?? { x: 0, y: 0 }), y: narrowNumber(value) } };
          case 'spread': return { ...e, spread: narrowNumber(value) };
          default: return e;
        }
      });
      graph.updateComponent(nodeId, 'effects', { effects });
      break;
    }

    case 'cornerRadius': {
      if (target.field === 'all') {
        graph.updateComponent(nodeId, 'cornerRadius', { cornerRadius: narrowNumber(value) });
      } else {
        const existing = node.components.cornerRadius?.cornerRadius ?? 0;
        const tuple: [number, number, number, number] =
          typeof existing === 'number' ? [existing, existing, existing, existing] : [...existing];
        const idx = { topLeft: 0, topRight: 1, bottomRight: 2, bottomLeft: 3 }[target.field];
        tuple[idx] = narrowNumber(value);
        graph.updateComponent(nodeId, 'cornerRadius', { cornerRadius: tuple });
      }
      break;
    }

    case 'text': {
      if (!hasComponent(node, 'text')) break;
      const engineField = target.field === 'textCase' ? 'textTransform' : target.field;
      graph.updateComponent(nodeId, 'text', { [engineField]: value });
      break;
    }
  }
}
