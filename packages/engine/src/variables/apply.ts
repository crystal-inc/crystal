import { generateId } from '@repo/shared/utils/id';
import type { VariableType } from './types';
import type { BaseNode } from '../nodes/types';
import type { BindingTarget } from './binding/targets';

/**
 * Returns the best-match binding target on a node for a given variable type.
 * Returns undefined when no compatible target exists on this node.
 *
 * Heuristic: picks the first viable target in a canonical order. Color → fill
 * (else stroke); fontSize/lineHeight/etc. → text fields only; borderWidth →
 * stroke.width (requires a stroke to exist). Equivalent to the first element
 * of `compatibleTargetsForVariable(node, type)`.
 */
export function defaultTargetForVariable(
  node: BaseNode,
  variableType: VariableType,
): BindingTarget | undefined {
  return compatibleTargetsForVariable(node, variableType)[0];
}

/**
 * All binding targets on a node compatible with the given variable type.
 * Returned as an ordered array — the first element matches what
 * `defaultTargetForVariable` returns, i.e. the best-match heuristic target.
 *
 * Callers (e.g. right-click "Apply as..." submenu) walk the list when the
 * user wants to pick an explicit target instead of the default.
 */
export function compatibleTargetsForVariable(
  node: BaseNode,
  variableType: VariableType,
): BindingTarget[] {
  const results: BindingTarget[] = [];

  switch (variableType) {
    case 'color': {
      const fills = node.components.fills?.fills;
      if (fills) {
        for (const f of fills) {
          results.push({ kind: 'fill', fillKey: f.referenceId ?? generateId(), field: 'paint' });
        }
      }
      const strokes = node.components.strokes?.strokes;
      if (strokes) {
        for (const s of strokes) {
          results.push({ kind: 'stroke', strokeKey: s.referenceId ?? generateId(), field: 'paint' });
        }
      }
      return results;
    }
    case 'opacity':
      return [{ kind: 'appearance', field: 'opacity' }];
    case 'borderRadius':
      return node.components.cornerRadius ? [{ kind: 'cornerRadius', field: 'all' }] : [];
    case 'borderWidth': {
      const strokes = node.components.strokes?.strokes;
      if (!strokes) return [];
      return strokes.map((s) => ({
        kind: 'stroke' as const,
        strokeKey: s.referenceId ?? generateId(),
        field: 'width' as const,
      }));
    }
    case 'fontSize':         return node.type === 'text' ? [{ kind: 'text', field: 'fontSize' }] : [];
    case 'lineHeight':       return node.type === 'text' ? [{ kind: 'text', field: 'lineHeight' }] : [];
    case 'letterSpacing':    return node.type === 'text' ? [{ kind: 'text', field: 'letterSpacing' }] : [];
    case 'paragraphSpacing': return node.type === 'text' ? [{ kind: 'text', field: 'paragraphSpacing' }] : [];
    case 'fontFamily':       return node.type === 'text' ? [{ kind: 'text', field: 'fontFamily' }] : [];
    case 'fontWeight':       return node.type === 'text' ? [{ kind: 'text', field: 'fontWeight' }] : [];
    case 'textCase':         return node.type === 'text' ? [{ kind: 'text', field: 'textCase' }] : [];
    case 'textDecoration':   return node.type === 'text' ? [{ kind: 'text', field: 'textDecoration' }] : [];
    default:
      return [];
  }
}
