// packages/renderer/src/systems/SystemLayer.ts
import type { EnginePlugin } from '../core/EnginePlugin';
import type { DirtyFlags } from '../types';
import type { StageTiming } from '../core/frameTiming';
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
  /**
   * Run every registered system for this frame.
   *
   * Pass `timings` to bracket each system SEPARATELY. Per system, not as one
   * lump: a single "systems" number can only ever say that the systems pass is
   * slow, which is where the last investigation into this frame stopped. The
   * argument is absent on a production frame, so the untimed path takes no
   * clock reading and no branch per system.
   */
  update(dirty: DirtyFlags, timings?: StageTiming[]): void {
    if (!timings) {
      for (const plugin of this.plugins) {
        (plugin as EngineSystem).update(dirty);
      }
      return;
    }
    for (const plugin of this.plugins) {
      const start = performance.now();
      (plugin as EngineSystem).update(dirty);
      timings.push({ name: plugin.name, ms: performance.now() - start });
    }
  }
}
