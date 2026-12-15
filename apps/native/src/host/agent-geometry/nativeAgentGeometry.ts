import { createSameOriginModuleWorker } from '@repo/product/platform';
import {
  captureNativeGeometryFonts,
  releaseSceneGeometryFonts,
} from '../render-core/nativeGeometryFonts';
import geometryWorkerUrl from './geometry.worker.ts?worker&url';
import { createGeometryWorkerClient } from './geometryWorkerClient';

const DEV_WORKER_MODULE = './geometry.worker.ts';
export function createNativeAgentGeometry() {
  return createGeometryWorkerClient(
    () =>
      createSameOriginModuleWorker(
        new URL(
          import.meta.env.DEV ? DEV_WORKER_MODULE : geometryWorkerUrl,
          import.meta.url,
        ),
        'agent-geometry',
      ),
    captureNativeGeometryFonts,
    undefined,
    releaseSceneGeometryFonts,
  );
}
