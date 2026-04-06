export type { StorageAdapter } from './StorageAdapter';
export { IndexedDBAdapter } from './IndexedDBAdapter';

import type { StorageAdapter } from './StorageAdapter';
import { IndexedDBAdapter } from './IndexedDBAdapter';

export const storage: StorageAdapter = new IndexedDBAdapter();
