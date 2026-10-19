import { describe, expectTypeOf, it } from 'vitest';
import '../_setup/clientHost';
import './clientHostRegistry.test';
import './saveFile.test';
import './loadRenderCore.test';
import type {
  FrameMetricsSnapshot,
  RenderCoreHost,
  SceneRasterizerHostFactoryV1,
} from '@repo/renderer';
import type {
  ClientHost,
  LocalFileDragEvent,
  WebRenderCoreLoadCallbacksV1,
  WebRenderCoreHostV1,
} from '@repo/product/platform';

const webCore = undefined as unknown as WebRenderCoreHostV1;
const detachedRenderer = undefined as unknown as SceneRasterizerHostFactoryV1;
type WasmRendererHost = Extract<ClientHost['renderer'], { kind: 'wasm' }>;
type ExpectedWebRenderCoreLoadCallbacksV1 = {
  onContextLost?: () => void;
  onContextRestored?: (reinitOk: boolean) => void;
};
type ExpectedWebRenderCoreLoad = (
  canvas: HTMLCanvasElement,
  callbacks?: WebRenderCoreLoadCallbacksV1,
) => Promise<WebRenderCoreHostV1>;
const requiredCapabilities = {
  navigation: {
    currentPath: () => '/',
    currentQuery: () => '',
    currentHash: () => '',
    replace: (_path: string) => {},
    push: () => {},
    back: () => {},
    forward: () => {},
    subscribe: () => () => {},
  },
  files: {
    save: async () => 'saved' as const,
    pickFiles: async () => ({ status: 'cancelled' as const }),
  },
  configureViewport: () => () => {},
  sessionCarrier: { kind: 'cookie' as const },
};

describe('ClientHost render capability contracts', () => {
  it('exposes local file drag events in viewport coordinates', () => {
    type ExpectedLocalFileDragEvent =
      | {
          readonly type: 'enter' | 'over';
          readonly position: Readonly<{ x: number; y: number }>;
        }
      | {
          readonly type: 'drop';
          readonly position: Readonly<{ x: number; y: number }>;
          readonly files: readonly {
            readonly path: string;
            readonly name: string;
            readonly previewUrl?: string;
          }[];
          readonly picked?: readonly import('@/platform').PickedFile[];
        }
      | { readonly type: 'leave' };

    expectTypeOf<LocalFileDragEvent>().toEqualTypeOf<ExpectedLocalFileDragEvent>();
    expectTypeOf<ClientHost['files']['subscribeLocalFileDrag']>().toEqualTypeOf<
      | ((listener: (event: LocalFileDragEvent) => void) => Promise<() => void>)
      | undefined
    >();
  });

  it('requires detached rendering and a concrete web loader', async () => {
    expectTypeOf<
      ClientHost['detachedRenderer']
    >().toEqualTypeOf<SceneRasterizerHostFactoryV1>();
    expectTypeOf<WebRenderCoreLoadCallbacksV1>().toEqualTypeOf<ExpectedWebRenderCoreLoadCallbacksV1>();
    expectTypeOf<
      WasmRendererHost['load']
    >().toEqualTypeOf<ExpectedWebRenderCoreLoad>();

    const completeHost = {
      ...requiredCapabilities,
      renderer: { kind: 'wasm' as const, load: async () => webCore },
      detachedRenderer,
    } satisfies ClientHost;
    expectTypeOf(completeHost).toMatchTypeOf<ClientHost>();

    const localReference = {
      path: '/Users/example/mockup.png',
      name: 'mockup.png',
      previewUrl: 'asset://localhost/mockup.png',
    };
    const hostWithLocalReferences = {
      ...requiredCapabilities,
      files: {
        ...requiredCapabilities.files,
        exposesLocalFileReferences: true,
      },
      renderer: { kind: 'wasm' as const, load: async () => webCore },
      detachedRenderer,
    } satisfies ClientHost;

    expectTypeOf(
      hostWithLocalReferences.files.exposesLocalFileReferences,
    ).toEqualTypeOf<true>();
    expectTypeOf(localReference).toMatchTypeOf<{
      readonly path: string;
      readonly name: string;
      readonly previewUrl?: string;
    }>();

    // @ts-expect-error detachedRenderer is a required host capability
    const missingDetachedRenderer: ClientHost = {
      ...requiredCapabilities,
      renderer: { kind: 'wasm', load: async () => webCore },
    };
    void missingDetachedRenderer;

    const missingWebLoader: ClientHost = {
      ...requiredCapabilities,
      // @ts-expect-error the wasm renderer must provide its concrete loader
      renderer: { kind: 'wasm' },
      detachedRenderer,
    };
    void missingWebLoader;

    const wrongDetachedRenderer: ClientHost = {
      ...requiredCapabilities,
      renderer: { kind: 'wasm', load: async () => webCore },
      // @ts-expect-error detached rendering is exactly SceneRasterizerHostFactoryV1
      detachedRenderer: {},
    };
    void wrongDetachedRenderer;

    const aggregateReadinessAlternative = async (_readiness: {
      rendererReady: boolean;
      resourcesReady: boolean;
      layoutReady: boolean;
    }): Promise<void> => {};
    const aggregateReadinessHost: ClientHost = {
      ...requiredCapabilities,
      renderer: { kind: 'wasm', load: async () => webCore },
      // @ts-expect-error aggregate readiness is not a detached renderer factory
      detachedRenderer: aggregateReadinessAlternative,
    };
    void aggregateReadinessHost;

    const callbacksWithAggregateReadiness: WebRenderCoreLoadCallbacksV1 = {
      onContextLost: () => {},
      onContextRestored: () => {},
      // @ts-expect-error load callbacks expose only context loss/restoration
      onReady: () => {},
    };
    void callbacksWithAggregateReadiness;
  });

  it('narrows the web handle to required synchronous readbacks', () => {
    expectTypeOf<WebRenderCoreHostV1>().toMatchTypeOf<RenderCoreHost>();
    expectTypeOf<WebRenderCoreHostV1['readFrameMetrics']>().toEqualTypeOf<
      () => FrameMetricsSnapshot
    >();
    expectTypeOf<WebRenderCoreHostV1['samplePixel']>().toEqualTypeOf<
      (
        x: number,
        y: number,
      ) => Awaited<ReturnType<RenderCoreHost['samplePixel']>>
    >();
    expectTypeOf<
      Extract<
        ReturnType<WebRenderCoreHostV1['samplePixel']>,
        PromiseLike<unknown>
      >
    >().toEqualTypeOf<never>();
  });
});
