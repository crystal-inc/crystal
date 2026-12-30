import { createContext } from 'react';
import type { LayerWindow } from '../layerWindow';

/**
 * The visible rows of the Layers tree, top to bottom, as of its last render.
 * A getter rather than the list itself, so a row reads the order only when it
 * is clicked and the memoized rows are not re-rendered on every tree change.
 * `null` outside a `Layers.Tree`.
 */
export const LayersRowOrderContext = createContext<(() => LayerWindow) | null>(
  null,
);
