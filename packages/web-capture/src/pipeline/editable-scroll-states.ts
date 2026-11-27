import type { CaptureHost } from '../capture-host';
import { withinMs } from '../capture-deadline';
import {
  type ExtractPageLayersDeps,
  type PageLayerExtractionV1,
} from '../extract-page-layers';
import {
  captureScrollStops,
  discoverCaptureScrollRegions,
  restoreCaptureScrollRegions,
  type CaptureScrollRegion,
} from './scroll-regions';
import { restoreCaptureScrollState } from './restore-scroll-state';
import {
  observeLocalScrollComponents,
  type LocalScrollComponent,
} from './local-scroll-components';
import {
  captureLocalScrollScenes,
  planLocalScrollScenes,
  type PlannedLocalScenes,
} from './local-scroll-scenes';
import { captureLocalScrollContent } from './local-scroll-content';
import { attachLocalScrollFacts } from './attach-local-scroll-facts';

export interface EditableScrollPlan {
  readonly key: string;
  readonly initial: { x: number; y: number; width: number; height: number };
  /** Only regions with a state the capture actually samples. */
  readonly regions: readonly CaptureScrollRegion[];
  readonly nextViewport?: { x: number; y: number };
  readonly nativeComponents?: readonly LocalScrollComponent[];
  readonly warnings?: readonly string[];
  /** The sticky stories that get states; only they may give up their distance. */
  readonly scenes?: PlannedLocalScenes;
  /** Releases the registry and restores any scroll movement; idempotent. */
  dispose(): Promise<void>;
}

/** Discover source state before raster isolation; empty plans finish all their page work here. */
export async function planEditableScrollStates(
  host: CaptureHost,
  deps: ExtractPageLayersDeps,
): Promise<EditableScrollPlan> {
  const key = host.newStateKey();
  const step = <T>(label: string, work: Promise<T>) =>
    withinMs(work, deps.limits.maxEvaluateMs, label);
  let disposal: Promise<void> | undefined;
  let initial: EditableScrollPlan['initial'] | undefined;
  const dispose = () =>
    (disposal ??= step(
      'release scroll plan',
      initial
        ? host.evaluate(restoreCaptureScrollState, { stateKey: key, initial })
        : restoreCaptureScrollRegions(host, key),
    ));
  try {
    initial = await step(
      'read capture scroll',
      host.evaluate(
        () => ({
          x: scrollX,
          y: scrollY,
          width: innerWidth,
          height: innerHeight,
        }),
        undefined,
      ),
    );
    const discovered = await step(
      'discover scroll regions',
      discoverCaptureScrollRegions(host, key, deps.limits.maxLayerNodes),
    );
    const regions = discovered.filter((region) => {
      if (!region.document) return region.maxLeft > 0 || region.maxTop > 0;
      if (region.maxLeft > 0) return true;
      for (const top of captureScrollStops(
        Math.min(
          region.pinnedRanges?.length ? region.maxTop : 0,
          deps.limits.maxPageHeight,
        ),
        region.strideY,
        region.strideY / 2,
      ))
        if (
          top > 0 &&
          region.pinnedRanges?.some(
            (range) => top > range.start && top < range.activeEnd,
          )
        )
          return true;
      return false;
    });
    const nativeComponents = regions.some((region) => !region.document)
      ? await step(
          'observe local scroll controls',
          observeLocalScrollComponents(
            host,
            key,
            undefined,
            deps.probeControls !== false,
          ),
        )
      : [];
    let nextViewport: { x: number; y: number } | undefined;
    const first = regions.find((region) => region.document);
    if (first) {
      outer: for (const top of captureScrollStops(
        Math.min(
          first.document && !first.pinnedRanges?.length ? 0 : first.maxTop,
          deps.limits.maxPageHeight,
        ),
        first.strideY,
        first.document ? first.strideY / 2 : first.strideY,
      )) {
        if (
          first.document &&
          top > 0 &&
          !first.pinnedRanges?.some(
            (range) => top > range.start && top < range.activeEnd,
          )
        )
          continue;
        for (const left of captureScrollStops(first.maxLeft, first.strideX)) {
          if (top === 0 && left === 0) continue;
          nextViewport = {
            x: first.document ? left * first.direction : initial.x,
            y: first.document ? first.documentTop + top : first.documentTop,
          };
          break outer;
        }
      }
    }
    const scenes = regions.some((region) => region.pinnedRanges?.length)
      ? await planLocalScrollScenes(
          host,
          { key, initial, regions, nativeComponents },
          deps,
        )
      : undefined;
    if (!regions.length) await dispose();
    const nativeCount = regions.filter((region) => !region.document).length;
    const warnings =
      nativeCount > nativeComponents.length
        ? [
            `Local scroll behaviors were observed for ${nativeComponents.length} of ${nativeCount} containers; remaining containers retain their initial editable content`,
          ]
        : [];
    return {
      key,
      initial,
      regions,
      nextViewport,
      nativeComponents,
      warnings,
      ...(scenes ? { scenes } : {}),
      dispose,
    };
  } catch (error) {
    await dispose().catch(() => undefined);
    throw error;
  }
}

/** Attach local scroll facts and collect pinned alternatives without changing document flow. */
export async function captureEditableScrollStates(
  host: CaptureHost,
  base: PageLayerExtractionV1,
  deps: ExtractPageLayersDeps,
  planned?: EditableScrollPlan,
): Promise<PageLayerExtractionV1> {
  const plan = planned ?? (await planEditableScrollStates(host, deps));
  if (!plan.regions.length) return base;
  for (const message of plan.warnings ?? [])
    base.warnings.push({
      code: 'EXTRACTOR_PARTIAL',
      severity: 'warning',
      message,
    });
  attachLocalScrollFacts(base, plan.nativeComponents ?? []);
  try {
    const content = await captureLocalScrollContent(host, base, deps, plan);
    return await captureLocalScrollScenes(host, content, deps, plan);
  } finally {
    // A caller-owned plan may be captured again; its owner disposes it.
    if (!planned) await plan.dispose();
  }
}
