/**
 * The ONLY module in the repo that imports `@floating-ui/react`. Everything
 * else — ui-kit components AND apps/web features — imports overlay primitives
 * from here (via `@repo/ui-kit/overlays`), so the positioning engine has one
 * swap point. Curated (not `export *`) to keep this an intentional public API.
 */
export {
  useFloating,
  useInteractions,
  useDismiss,
  useRole,
  useClick,
  useListNavigation,
  useTypeahead,
  useHover,
  useFocus,
  safePolygon,
  useMergeRefs,
  FloatingPortal,
  FloatingFocusManager,
  FloatingList,
  useListItem,
  FloatingTree,
  FloatingNode,
  useFloatingTree,
  useFloatingNodeId,
  useFloatingParentNodeId,
  offset,
  flip,
  shift,
  size,
  autoUpdate,
} from '@floating-ui/react';
export type {
  Placement,
  Middleware,
  SizeOptions,
  FloatingContext,
  ReferenceType,
  UseFloatingReturn,
} from '@floating-ui/react';
