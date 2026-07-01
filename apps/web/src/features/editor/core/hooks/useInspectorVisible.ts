import { useInspectorContent } from './useInspectorContent';

/**
 * Whether the right properties panel should mount at all — read by the collapsed
 * chrome, which hides the panel when there's nothing to inspect. Derived from the
 * single source of truth (`useInspectorContent`): everything except the plain
 * document view (`'default'`) counts as "has content".
 */
export function useInspectorVisible(): boolean {
  return useInspectorContent() !== 'default';
}
