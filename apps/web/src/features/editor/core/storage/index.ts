export type { StorageAdapter } from '@repo/engine/workspace';
export { IndexedDBAdapter } from './IndexedDBAdapter';

import type { StorageAdapter } from '@repo/engine/workspace';
import { IndexedDBAdapter } from './IndexedDBAdapter';

export const storage: StorageAdapter = new IndexedDBAdapter();
