/**
 * The compile-time half of "sync cannot run here".
 *
 * A `.web` variant that threw would still type-check at every call site, so the
 * mistake would reach a designer as a runtime error. `ClientHost.localBridge` is
 * an OPTIONAL property instead: a shell that cannot listen simply does not have
 * one, and reaching for it without checking does not compile.
 *
 * This file has no runtime assertions on purpose — it is checked by `tsc`
 * through vitest's typecheck project. Every `@ts-expect-error` below is an
 * assertion in both directions: if the property became required, the error it
 * expects would disappear and the directive itself would fail.
 */

import { describe, expectTypeOf, it } from 'vitest';
import type { SceneRasterizerHostFactoryV1 } from '@repo/renderer';
import type { SyncRecordStore } from '@repo/canvas-sync/record';
import type { SyncDocumentPort } from '@repo/canvas-sync/session';
import type { ClientHost, LocalBridgeHostV1 } from '@repo/product/platform';
import { createCanvasSyncBridge } from '@/features/canvas-sync/canvasSyncBridge';

const detachedRenderer = undefined as unknown as SceneRasterizerHostFactoryV1;
const document = undefined as unknown as SyncDocumentPort;
const records = undefined as unknown as SyncRecordStore;
const host = { name: 'Crystal', version: '1' } as const;

/**
 * Everything a shell must have, whatever it runs on. Deliberately written out
 * rather than imported from an app: this is the SHAPE both composition roots
 * satisfy, and the point is that one of them stops here.
 */
const requiredCapabilities = {
  navigation: {
    currentPath: () => '/',
    push: () => {},
    back: () => {},
    forward: () => {},
    subscribe: () => () => {},
  },
  files: { save: async () => 'saved' as const },
  renderer: { kind: 'wasm' as const, load: async () => undefined as never },
  detachedRenderer,
  configureViewport: () => () => {},
};

describe('canvas sync is unreachable from a shell that cannot listen', () => {
  it('models the local bridge as a capability a shell MAY have', () => {
    // Optional, not "present but throwing". The `| undefined` is the whole
    // mechanism: it is what forces every call site to answer for the absence.
    expectTypeOf<ClientHost['localBridge']>().toEqualTypeOf<LocalBridgeHostV1 | undefined>();
  });

  it('lets a shell omit it and still be a complete ClientHost', () => {
    // The browser composition root's exact shape: no local bridge, and no
    // complaint. If the property were required this would stop compiling, which
    // is the same guard read from the other side.
    const browserShell = { ...requiredCapabilities } satisfies ClientHost;
    expectTypeOf(browserShell).toMatchTypeOf<ClientHost>();
  });

  it('refuses to compile a call to the sync entry point that has not checked', () => {
    const shell: ClientHost = { ...requiredCapabilities };

    createCanvasSyncBridge({
      // @ts-expect-error the shell may have no local bridge, so this is
      // `LocalBridgeHostV1 | undefined` where a `LocalBridgeHostV1` is required.
      // THIS is what "calling sync from web code fails to compile" means.
      bridge: shell.localBridge,
      document,
      records,
      host,
    });
  });

  it('compiles once the absence has been answered for', () => {
    const shell: ClientHost = { ...requiredCapabilities };

    if (shell.localBridge !== undefined) {
      createCanvasSyncBridge({ bridge: shell.localBridge, document, records, host });
    }
  });
});
