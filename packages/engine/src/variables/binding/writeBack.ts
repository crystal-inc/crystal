import type { SceneGraphLike } from '../../scene/SceneGraphLike';
import type { BindingTarget } from './targets';
import type { ResolvedValue } from '../types';
import { hasComponent } from '../../nodes/guards';
import { narrowNumber, narrowBoolean, narrowRGBA, narrowPaint } from '../narrowing';

/**
 * Write a resolved variable value into the node property addressed by
 * `target`.
 *
 * Collection-item lookups (fill/stroke/effect) go through
 * `graph.findCollectionItemIndex`, which reads the live CRDT state instead
 * of the POJO shadow — correct even when called inside the same Yjs
 * transaction that just stamped a `referenceId` (the shadow hasn't rebuilt
 * yet at that point).
 */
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
      // Generic dispatch for x/y/width/height/rotation. Min/max width/height
      // are scaffolded — TransformComponent doesn't carry those fields yet,
      // so updateComponent silently drops unknown keys until the scene model
      // + auto-layout sizing constraints land.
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
      const idx = graph.findCollectionItemIndex(nodeId, 'fills', target.fillKey);
      if (idx < 0) break;
      if (target.field === 'paint') {
        graph.updateCollectionItem(nodeId, 'fills', idx, { paint: narrowPaint(value) });
      } else {
        graph.updateCollectionItem(nodeId, 'fills', idx, { opacity: narrowNumber(value) });
      }
      break;
    }

    case 'stroke': {
      if (!hasComponent(node, 'strokes')) break;
      const idx = graph.findCollectionItemIndex(nodeId, 'strokes', target.strokeKey);
      if (idx < 0) break;
      if (target.field === 'paint') {
        graph.updateCollectionItem(nodeId, 'strokes', idx, { paint: narrowPaint(value) });
      } else if (target.field === 'width') {
        graph.updateCollectionItem(nodeId, 'strokes', idx, { width: narrowNumber(value) });
      } else {
        graph.updateCollectionItem(nodeId, 'strokes', idx, { opacity: narrowNumber(value) });
      }
      break;
    }

    case 'effect': {
      if (!hasComponent(node, 'effects')) break;
      const idx = graph.findCollectionItemIndex(nodeId, 'effects', target.effectKey);
      if (idx < 0) break;
      // `cur.offset` is read from the shadow to preserve the untouched axis
      // on offsetX/offsetY writes. Safe here because this write only mutates
      // the effect's own fields — no other write in the same transaction
      // touches `offset`, so the shadow's value is still current.
      const cur = node.components.effects.effects[idx];
      if (!cur) break;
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

    case 'layout': {
      if (!hasComponent(node, 'children') || !node.components.children.layout) break;
      const cur = node.components.children.layout;
      graph.updateComponent(nodeId, 'children', {
        layout: { ...cur, [target.field]: narrowNumber(value) },
      });
      break;
    }

    case 'borderSide':
      // TODO: scene model has flat Stroke[] without per-side semantics. When
      // per-side stroke support lands (T/R/B/L colors and widths), wire here.
      // Until then this is a typed contract no-op so the contract exists for
      // future implementation without crashing existing flows.
      console.warn('borderSide binding not yet supported by scene model', target);
      break;
  }
}
