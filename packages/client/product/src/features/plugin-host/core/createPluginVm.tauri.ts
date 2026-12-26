import {
  QuickJsWorkerVm,
  waitForPluginWorker,
  type PluginVm,
} from '@crystal/plugin-runtime';
import InlinePluginWorker from '@crystal/plugin-runtime/worker?worker&inline';
import pluginWorkerUrl from '@crystal/plugin-runtime/worker?worker&url';
import { createSameOriginModuleWorker } from '@/platform/createSameOriginModuleWorker';

// The webview and Vite can have different origins. Only the trusted worker
// module goes into the Blob. Plugin code stays inside the pinned QuickJS WASM.
export function createPluginVm(): PluginVm {
  return new QuickJsWorkerVm({
    createWorker(signal) {
      const worker = import.meta.env.DEV
        ? createSameOriginModuleWorker(
            new URL(pluginWorkerUrl, import.meta.url),
            'crystal-plugin-quickjs',
          )
        : new InlinePluginWorker({ name: 'crystal-plugin-quickjs' });
      return waitForPluginWorker(worker, signal);
    },
  });
}
