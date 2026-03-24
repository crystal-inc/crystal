// packages/canvas-renderer/src/systems/SystemLayer.ts
import type { EnginePlugin, EngineContext } from '../core/EnginePlugin';
import { EngineLayer } from '../core/EngineLayer';

export interface EngineSystem extends EnginePlugin {
  update(): void;
}

export class SystemLayer extends EngineLayer {
  update(): void {
    for (const plugin of this.plugins) {
      (plugin as EngineSystem).update();
    }
  }
}
