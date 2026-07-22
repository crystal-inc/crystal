import { useDragBounds, type UseDragBoundsOptions } from './useDragBounds';

/** Renderless drop-in wrapper over `useDragBounds`. Renders nothing. */
export function DragBounds(props: UseDragBoundsOptions): null {
  useDragBounds(props);
  return null;
}
