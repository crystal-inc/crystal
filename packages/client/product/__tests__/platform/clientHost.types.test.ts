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
  WebRenderCoreHostV1,
} from '@repo/product/platform';

const webCore = undefined as unknown as WebRenderCoreHostV1;
const detachedRenderer = undefined as unknown as SceneRasterizerHostFactoryV1;
const requiredCapabilities = {
  navigation: {
    currentPath: () => '/',
    push: () => {},
    back: () => {},
    forward: () => {},
    subscribe: () => () => {},
  },
  files: { save: async () => 'saved' as const },
  configureViewport: () => () => {},
};

describe('ClientHost render capability contracts', () => {
  it('requires detached rendering and a concrete web loader', () => {
    const completeHost = {
      ...requiredCapabilities,
      renderer: { kind: 'wasm' as const, load: async () => webCore },
      detachedRenderer,
    } satisfies ClientHost;
    expectTypeOf(completeHost).toMatchTypeOf<ClientHost>();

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
      Extract<ReturnType<WebRenderCoreHostV1['samplePixel']>, PromiseLike<unknown>>
    >().toEqualTypeOf<never>();
  });
});
