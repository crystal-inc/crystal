import type { SceneGraphLike } from '../../scene/SceneGraphLike';
import type { BindingTarget } from './targets';
import type { ResolvedValue } from '../types';
import { hasComponent } from '../../nodes/guards';
import { narrowNumber, narrowBoolean, narrowRGBA } from '../narrowing';

export function writeResolvedValue(
  graph: SceneGraphLike,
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
      const idx = node.components.fills.fills.findIndex((f) => f.referenceId === target.fillKey);
      if (idx < 0) break;
      if (target.field === 'paint') {
        graph.updateCollectionItem(nodeId, 'fills', idx, {
          paint: { type: 'solid', color: narrowRGBA(value) },
        });
      } else {
        graph.updateCollectionItem(nodeId, 'fills', idx, { opacity: narrowNumber(value) });
      }
      break;
    }

    case 'stroke': {
      if (!hasComponent(node, 'strokes')) break;
      const idx = node.components.strokes.strokes.findIndex((s) => s.referenceId === target.strokeKey);
      if (idx < 0) break;
      if (target.field === 'paint') {
        graph.updateCollectionItem(nodeId, 'strokes', idx, {
          paint: { type: 'solid', color: narrowRGBA(value) },
        });
      } else if (target.field === 'width') {
        graph.updateCollectionItem(nodeId, 'strokes', idx, { width: narrowNumber(value) });
      } else {
        graph.updateCollectionItem(nodeId, 'strokes', idx, { opacity: narrowNumber(value) });
      }
      break;
    }

    case 'effect': {
      if (!hasComponent(node, 'effects')) break;
      const idx = node.components.effects.effects.findIndex((e) => e.referenceId === target.effectKey);
      if (idx < 0) break;
      const cur = node.components.effects.effects[idx]!;
      switch (target.field) {
        case 'color':
          graph.updateCollectionItem(nodeId, 'effects', idx, { color: narrowRGBA(value) });
          break;
        case 'radius':
          graph.updateCollectionItem(nodeId, 'effects', idx, { radius: narrowNumber(value) });
          break;
        case 'offsetX':
          graph.updateCollectionItem(nodeId, 'effects', idx, {
            offset: { ...(cur.offset ?? { x: 0, y: 0 }), x: narrowNumber(value) },
          });
          break;
        case 'offsetY':
          graph.updateCollectionItem(nodeId, 'effects', idx, {
            offset: { ...(cur.offset ?? { x: 0, y: 0 }), y: narrowNumber(value) },
          });
          break;
        case 'spread':
          graph.updateCollectionItem(nodeId, 'effects', idx, { spread: narrowNumber(value) });
          break;
      }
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
