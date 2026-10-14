import type { Page } from 'playwright';
import { captureDomSnapshot } from '../src/dom-snapshot';
import { fetchAssetInPage } from '../src/in-page/fetch-asset';
import { rasterizeSvgFillInPage } from '../src/in-page/rasterize-svg-fill';
import { releaseCaptureState } from '../src/in-page/release-state';
import type { CaptureHost } from '../src/capture-host';
import { evaluateClosure } from './_chromium';

export function playwrightTestHost(page: Page): CaptureHost {
  let n = 0;
  return {
    newStateKey: () => `__t${n++}`,
    snapshot: (o) => evaluateClosure(page, captureDomSnapshot, o),
    release: (k) => evaluateClosure(page, releaseCaptureState, k),
    fetchAsset: (url, limits) =>
      evaluateClosure(page, fetchAssetInPage, { url, cap: limits.maxSingleResourceBytes, timeout: limits.maxEvaluateMs }),
    captureVisualRegion: async () => null,
    rasterizeSvgFill: (dataUrl, edge, timeoutMs) =>
      evaluateClosure(page, rasterizeSvgFillInPage, { dataUrl, edge, timeoutMs }),
    imageSize: async () => ({ width: 10, height: 10 }),
  };
}
