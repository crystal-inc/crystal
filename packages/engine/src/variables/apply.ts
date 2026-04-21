import type { VariableType } from './types';
import type { BaseNode } from '../nodes/types';
import type { BindingTarget } from './binding/targets';

/**
 * Returns the best-match binding target on a node for a given variable type.
 * Returns undefined when no compatible target exists on this node.
 *
 * Heuristic: picks the first viable target in a canonical order. Color → fill
 * (else stroke); fontSize/lineHeight/etc. → text fields only; borderWidth →
 * stroke.width (requires a stroke to exist). This is intentionally simple —
 * multi-target ambiguity (color on a node with BOTH fill + stroke) gets
 * resolved to fill by default; a future popover can let users pick.
 */
export function defaultTargetForVariable(
  node: BaseNode,
  variableType: VariableType,
): BindingTarget | undefined {
  switch (variableType) {
    case 'color': {
      const fills = node.components.fills?.fills;
      if (fills && fills.length > 0 && fills[0]) {
        return { kind: 'fill', fillKey: fills[0].referenceId ?? '0', field: 'paint' };
      }
      const strokes = node.components.strokes?.strokes;
      if (strokes && strokes.length > 0 && strokes[0]) {
        return { kind: 'stroke', strokeKey: strokes[0].referenceId ?? '0', field: 'paint' };
      }
      return undefined;
    }
    case 'opacity':
      return { kind: 'appearance', field: 'opacity' };
    case 'borderRadius':
      return node.components.cornerRadius ? { kind: 'cornerRadius', field: 'all' } : undefined;
    case 'borderWidth': {
      const strokes = node.components.strokes?.strokes;
      if (strokes && strokes.length > 0 && strokes[0]) {
        return { kind: 'stroke', strokeKey: strokes[0].referenceId ?? '0', field: 'width' };
      }
      return undefined;
    }
    case 'fontSize':         return node.type === 'text' ? { kind: 'text', field: 'fontSize' } : undefined;
    case 'lineHeight':       return node.type === 'text' ? { kind: 'text', field: 'lineHeight' } : undefined;
    case 'letterSpacing':    return node.type === 'text' ? { kind: 'text', field: 'letterSpacing' } : undefined;
    case 'paragraphSpacing': return node.type === 'text' ? { kind: 'text', field: 'paragraphSpacing' } : undefined;
    case 'fontFamily':       return node.type === 'text' ? { kind: 'text', field: 'fontFamily' } : undefined;
    case 'fontWeight':       return node.type === 'text' ? { kind: 'text', field: 'fontWeight' } : undefined;
    case 'textCase':         return node.type === 'text' ? { kind: 'text', field: 'textCase' } : undefined;
    case 'textDecoration':   return node.type === 'text' ? { kind: 'text', field: 'textDecoration' } : undefined;
    default:
      return undefined;
  }
}
