import type { Operation } from '@repo/ai/bridge';
import type { SceneGraphLike } from '@repo/engine';
import type { DraftScene } from '../DraftScene';

// Lock ops have no visual representation in v1. Function bodies exist so
// the exhaustive switch in interpreter/index.ts can call them and a future
// addition (e.g. lock indicator) has an obvious place to live.
export function applySetEscapeLock(_op: Extract<Operation, { kind: 'setEscapeLock' }>, _draft: DraftScene, _scene: SceneGraphLike): void { /* intentionally empty */ }
export function applySetEnterLock(_op: Extract<Operation, { kind: 'setEnterLock' }>, _draft: DraftScene, _scene: SceneGraphLike): void { /* intentionally empty */ }
export function applyClearLocks(_op: Extract<Operation, { kind: 'clearLocks' }>, _draft: DraftScene, _scene: SceneGraphLike): void { /* intentionally empty */ }
