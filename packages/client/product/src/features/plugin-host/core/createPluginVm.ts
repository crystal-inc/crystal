import { QuickJsWorkerVm, type PluginVm } from '@crystal/plugin-runtime';

export function createPluginVm(): PluginVm {
  return new QuickJsWorkerVm();
}
