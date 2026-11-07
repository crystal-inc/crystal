import { createContext } from 'react';
import {
  DEFAULT_COLLECTION_VIEW_MODE,
  type CollectionViewMode,
} from './collectionViewModeStore';

/**
 * The layout a collection container chose, handed to the items inside it so a
 * card renders as a card in a grid and as a row in a list. A card outside any
 * container stays a card.
 */
export const CollectionLayoutContext = createContext<CollectionViewMode>(
  DEFAULT_COLLECTION_VIEW_MODE,
);
