// packages/renderer/src/systems/SystemLayer.ts
import type { EnginePlugin } from '../core/EnginePlugin';
import type { DirtyFlags } from '../types';
import { EngineLayer } from '../core/EngineLayer';

export interface EngineSystem extends EnginePlugin {
  /**
   * Per-frame update. `dirty` is the flushed `DirtyFlags` for this frame —
   * systems that only care about specific changes (e.g. the spatial index
   * needs the dirty node set) read it; systems that recompute unconditionally
   * (auto-layout, viewport) ignore the argument.
   */
  update(dirty?: DirtyFlags): void;
}

export class SystemLayer extends EngineLayer {
  update(dirty: DirtyFlags): void {
    for (const plugin of this.plugins) {
      (plugin as EngineSystem).update(dirty);
    }
  }
}
