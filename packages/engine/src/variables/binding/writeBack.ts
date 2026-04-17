import type { RGBA } from '@repo/paint';
import type { SceneGraph } from '../../scene/SceneGraph';
import type { BindingTarget } from './targets';
import type { ResolvedValue } from '../types';
import { hasComponent } from '../../nodes/guards';

export function writeResolvedValue(
  graph: SceneGraph,
  nodeId: string,
  target: BindingTarget,
  value: ResolvedValue,
): void {
  const node = graph.getNode(nodeId);
  if (!node) return;

  switch (target.kind) {
    case 'transform':
      graph.updateComponent(nodeId, 'transform', { [target.field]: value as number });
      break;

    case 'appearance':
      graph.updateComponent(nodeId, 'appearance', { [target.field]: value as number });
      break;

    case 'appearance-visibility':
      graph.updateComponent(nodeId, 'appearance', { visible: value as boolean });
      break;

    case 'fill': {
      if (!hasComponent(node, 'fills')) break;
      const fills = node.components.fills.fills.map(f => {
        if (f.referenceId !== target.fillKey) return f;
        if (target.field === 'paint') {
          return { ...f, paint: { type: 'solid' as const, color: value as RGBA } };
        }
        return { ...f, opacity: value as number };
      });
      graph.updateComponent(nodeId, 'fills', { fills });
      break;
    }

    case 'stroke': {
      if (!hasComponent(node, 'strokes')) break;
      const strokes = node.components.strokes.strokes.map(s => {
        if (s.referenceId !== target.strokeKey) return s;
        if (target.field === 'paint') return { ...s, paint: { type: 'solid' as const, color: value as RGBA } };
        if (target.field === 'width') return { ...s, width: value as number };
        return { ...s, opacity: value as number };
      });
      graph.updateComponent(nodeId, 'strokes', { strokes });
      break;
    }

    case 'effect': {
      if (!hasComponent(node, 'effects')) break;
      const effects = node.components.effects.effects.map(e => {
        if (e.referenceId !== target.effectKey) return e;
        switch (target.field) {
          case 'color': return { ...e, color: value as RGBA };
          case 'radius': return { ...e, radius: value as number };
          case 'offsetX': return { ...e, offset: { ...(e.offset ?? { x: 0, y: 0 }), x: value as number } };
          case 'offsetY': return { ...e, offset: { ...(e.offset ?? { x: 0, y: 0 }), y: value as number } };
          case 'spread': return { ...e, spread: value as number };
          default: return e;
        }
      });
      graph.updateComponent(nodeId, 'effects', { effects });
      break;
    }

    case 'cornerRadius': {
      if (target.field === 'all') {
        graph.updateComponent(nodeId, 'cornerRadius', { cornerRadius: value as number });
      } else {
        const existing = node.components.cornerRadius?.cornerRadius ?? 0;
        const tuple: [number, number, number, number] =
          typeof existing === 'number' ? [existing, existing, existing, existing] : [...existing];
        const idx = { topLeft: 0, topRight: 1, bottomRight: 2, bottomLeft: 3 }[target.field];
        tuple[idx] = value as number;
        graph.updateComponent(nodeId, 'cornerRadius', { cornerRadius: tuple });
      }
      break;
    }

    case 'text': {
      const engineField = target.field === 'textCase' ? 'textTransform' : target.field;
      graph.updateComponent(nodeId, 'text', { [engineField]: value });
      break;
    }
  }
}
