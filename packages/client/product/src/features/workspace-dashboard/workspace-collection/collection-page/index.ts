import { CollectionPageContent } from './Content';
import { CollectionPageEmpty } from './Empty';
import { CollectionPageFrame } from './Frame';
import { CollectionPageToolbar } from './Toolbar';

export const CollectionPage = {
  Frame: CollectionPageFrame,
  Toolbar: CollectionPageToolbar,
  Content: CollectionPageContent,
  Empty: CollectionPageEmpty,
} as const;
