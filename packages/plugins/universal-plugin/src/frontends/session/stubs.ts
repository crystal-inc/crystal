import { makeStrictProxy } from '../facade/unimplemented';
import type { HostId } from '../../host';
import type {
  PluginUI,
  PluginClientStorage,
  PluginNotify,
  PluginViewport,
  PluginImage,
  PluginFonts,
  PluginExport,
} from './types';

/**
 * A NEVER-SILENT capability stub: every access — `port.getAsync`, `port.center`,
 * `port.show` — throws `Unimplemented('<label>.<prop>', host)` at the exact
 * access site (via `makeStrictProxy`), not a silent `undefined` / no-op. R3
 * injects these for the R5 ports (`ui` / `storage` / `notify` / `viewport` /
 * `image` / `fonts`) so a session runs headless while R4 (ui) and R5 (the rest)
 * drop in real adapters WITHOUT changing the seam.
 */
const stub = <T extends object>(label: string, host: HostId): T =>
  makeStrictProxy({} as T, host, label);

/** The R5 port slice of a {@link import('./types').PluginRuntime}. */
export interface RuntimePorts {
  ui: PluginUI;
  storage: PluginClientStorage;
  notify: PluginNotify;
  viewport: PluginViewport;
  image: PluginImage;
  fonts: PluginFonts;
  export: PluginExport;
}

/**
 * Never-silent R5 port stubs for a host that hasn't wired the real adapters yet.
 * The label mirrors the plugin-facing capability path so the thrown
 * `Unimplemented` reads e.g. `clientStorage.getAsync` — the same string a plugin
 * author sees when they call `figma.clientStorage.getAsync`.
 */
export function unimplementedRuntimePorts(host: HostId): RuntimePorts {
  return {
    ui: stub<PluginUI>('ui', host),
    storage: stub<PluginClientStorage>('clientStorage', host),
    notify: stub<PluginNotify>('notify', host),
    viewport: stub<PluginViewport>('viewport', host),
    image: stub<PluginImage>('image', host),
    fonts: stub<PluginFonts>('fonts', host),
    export: stub<PluginExport>('export', host),
  };
}
