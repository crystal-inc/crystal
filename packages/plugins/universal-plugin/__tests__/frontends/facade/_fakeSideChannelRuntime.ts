import type { FontFamilyStyles } from '../../../src/frontends/runtime/fonts';
import { createNotify } from '../../../src/frontends/runtime/notify';
import { createViewport } from '../../../src/frontends/runtime/viewport';
import { createImage } from '../../../src/frontends/runtime/image';
import { createClientStorage } from '../../../src/frontends/runtime/clientStorage';
import { createFonts } from '../../../src/frontends/runtime/fonts';
import { createExport } from '../../../src/frontends/runtime/export';
import {
  makeFakeNotifyPort,
  makeFakeViewportPort,
  makeFakeImageRegistryPort,
  makeFakeKVPort,
  makeFakeFontPort,
  makeFakeExportPort,
} from '../runtime/_fakeSideChannels';
import type { EventsHub } from '../../../src/frontends/runtime/events';
import type {
  PluginRuntime,
  PluginUI,
} from '../../../src/frontends/session/types';

/**
 * A {@link PluginRuntime} whose R5 side-channel slots are REAL capabilities
 * (`createNotify` / `createViewport` / `createImage` / `createClientStorage` /
 * `createFonts`) over the fake ports — the exact composition R5b's `pluginBackend`
 * performs, minus the concrete apps/web ports. Used by the figma / penpot façade
 * side-channel tests: the façade reads `runtime.*`, the capability drives the fake
 * port, the test asserts against the port. `ui` / `events` / `closeSession` are
 * inert (these tests never touch the UI bridge or the events hub).
 */
export function makeSideChannelRuntime(fontFamilies?: FontFamilyStyles[]) {
  const ports = {
    notify: makeFakeNotifyPort(),
    viewport: makeFakeViewportPort({ x: 10, y: 20, zoom: 1 }),
    image: makeFakeImageRegistryPort(),
    kv: makeFakeKVPort(),
    fonts: makeFakeFontPort(fontFamilies),
    export: makeFakeExportPort(),
  };
  const events: EventsHub = { on() {}, off() {}, dispose() {} };
  const ui: PluginUI = {
    show() {},
    postMessage() {},
    onMessage() {},
    resize() {},
    close() {},
  };
  const runtime: PluginRuntime = {
    ui,
    events,
    storage: createClientStorage(ports.kv),
    notify: createNotify(ports.notify),
    viewport: createViewport(ports.viewport),
    image: createImage(ports.image),
    fonts: createFonts(ports.fonts),
    export: createExport(ports.export),
    closeSession: () => {},
  };
  return { runtime, ports };
}
