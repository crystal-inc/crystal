import type { WebImportLayerNode } from '@repo/api-contracts';
import { IDENTITY_AFFINE } from '@repo/engine/geometry';
import { countNodes, pruneViewport } from './clip-editable-layers';
import {
  composeScrollDesign,
  type EditableScrollState,
} from './compose-scroll-design';
import { CaptureLimitError, type CaptureHost } from '../capture-host';
import { withinMs } from '../capture-deadline';
import {
  extractPageLayers,
  type ExtractPageLayersDeps,
  type PageLayerExtractionV1,
} from '../extract-page-layers';
import {
  captureScrollStops,
  discoverCaptureScrollRegions,
  restoreCaptureScrollRegions,
  seekCaptureScrollRegion,
} from './scroll-regions';
import {
  installCaptureScrollPolicy,
  restoreCaptureScrollPolicy,
} from './scroll-policy';
import { settleCaptureViewport } from './settle-viewport';

const MAX_SCROLL_STATES = 24;
/** Unfold browser-driven scroll states into the source page as editable sections. */
export async function captureEditableScrollStates(
  host: CaptureHost,
  base: PageLayerExtractionV1,
  deps: ExtractPageLayersDeps,
): Promise<PageLayerExtractionV1> {
  const key = host.newStateKey();
  const step = <T>(label: string, work: Promise<T>) =>
    withinMs(work, deps.limits.maxEvaluateMs, label);
  const initial = await step(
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
  const states: EditableScrollState[] = [];
  const assetByData = new Map(
    base.layerTree.assets.map((asset) => [asset.dataUrl, asset.id]),
  );
  let assetBytes = base.layerTree.assets.reduce(
      (sum, asset) => sum + asset.dataUrl.length,
      0,
    ),
    nodes = base.nodeCount + 1;
  const warn = () => {
    if (base.warnings.length < 100)
      base.warnings.push({
        code: 'CAPTURE_LIMIT_EXCEEDED',
        severity: 'warning',
        message:
          'Additional scroll states were truncated at the capture design/resource budget',
      });
  };
  try {
    await step(
      'disable scroll snap',
      installCaptureScrollPolicy(host, `${key}_policy`),
    );
    const regions = await step(
      'discover scroll regions',
      discoverCaptureScrollRegions(host, key, deps.limits.maxLayerNodes),
    );
    outer: for (const region of regions) {
      for (const top of captureScrollStops(
        Math.min(
          region.document && !region.pinnedRanges?.length ? 0 : region.maxTop,
          deps.limits.maxPageHeight,
        ),
        region.strideY,
        // Sample inside each 100vh interval: its boundary may still show the
        // collapsed hero or a transition, rather than the first pinned scene.
        region.document ? region.strideY / 2 : region.strideY,
      )) {
        for (const left of captureScrollStops(region.maxLeft, region.strideX)) {
          if (top === 0 && left === 0) continue;
          const pinned = region.pinnedRanges?.find(
            (range) => top > range.start && top < range.activeEnd,
          );
          // Ordinary vertical sections already exist in the source tree.
          if (region.document && top > 0 && !pinned) continue;
          if (
            states.length >= MAX_SCROLL_STATES ||
            nodes + 2 >= deps.limits.maxLayerNodes
          ) {
            warn();
            break outer;
          }
          await step(
            'seek editable scroll state',
            seekCaptureScrollRegion(
              host,
              key,
              region,
              left * region.direction,
              top,
            ),
          );
          const position = await step(
            'settle editable scroll state',
            settleCaptureViewport(host),
          );
          let capture: PageLayerExtractionV1;
          try {
            capture = await extractPageLayers(host, {
              ...deps,
              limits: {
                ...deps.limits,
                maxLayerNodes: deps.limits.maxLayerNodes - nodes - 1,
              },
              // Only this viewport of the state is kept (`pruneViewport` below), so a region
              // or image wholly outside it is never photographed or read.
              viewport: {
                x: position.x,
                y: position.y,
                width: initial.width,
                height: initial.height,
              },
            });
          } catch (error) {
            if (error instanceof CaptureLimitError) {
              warn();
              break outer;
            }
            throw error;
          }
          const source = capture.layerTree.root;
          source.rect.x -= position.x;
          source.rect.y -= position.y;
          const visible = pruneViewport(
            source,
            IDENTITY_AFFINE,
            initial.width,
            initial.height,
          );
          if (!visible) continue;
          const state: WebImportLayerNode = {
            kind: 'frame',
            name: `${region.name} · scroll ${left}, ${top}`,
            rect: {
              x: 0,
              y: 0,
              width: initial.width,
              height: initial.height,
            },
            fills: [],
            opacity: 1,
            cornerRadius: 0,
            clipsContent: true,
            children: [visible],
          };
          // Only what the kept state still draws: pruning drops leaves whose assets the
          // extraction had already read (a frame's background is photographed in any case).
          const used = new Set<string>();
          const collect = (node: WebImportLayerNode) => {
            if (node.kind === 'image') used.add(node.assetId);
            for (const fill of node.fills)
              if (fill.type === 'image') used.add(fill.assetId);
            if (node.kind === 'frame') node.children.forEach(collect);
          };
          collect(state);
          const refs = new Map<string, string>();
          for (const asset of capture.layerTree.assets) {
            if (!used.has(asset.id)) continue;
            let id = assetByData.get(asset.dataUrl);
            if (!id) {
              if (
                assetBytes + asset.dataUrl.length >
                deps.limits.maxTotalAssetBytes
              ) {
                warn();
                break outer;
              }
              id = `asset:${base.layerTree.assets.length}`;
              base.layerTree.assets.push({ ...asset, id });
              assetByData.set(asset.dataUrl, id);
              assetBytes += asset.dataUrl.length;
            }
            refs.set(asset.id, id);
          }
          const rewrite = (node: WebImportLayerNode) => {
            if (node.kind === 'image')
              node.assetId = refs.get(node.assetId) ?? node.assetId;
            for (const fill of node.fills)
              if (fill.type === 'image')
                fill.assetId = refs.get(fill.assetId) ?? fill.assetId;
            if (node.kind === 'frame') node.children.forEach(rewrite);
          };
          rewrite(state);
          nodes += countNodes(state);
          states.push({
            frame: state,
            range: pinned ?? {
              start: region.documentTop,
              end: Math.min(
                base.layerTree.root.rect.height,
                region.documentTop + initial.height,
              ),
              activeEnd: 0,
            },
          });
          base.warnings.push(
            ...capture.warnings.slice(
              0,
              Math.max(0, 100 - base.warnings.length),
            ),
          );
        }
      }
      // The next region starts from the source state rather than a combination of prior seeks.
      await step(
        'restore scroll region',
        restoreCaptureScrollRegions(host, key, true),
      );
      await step(
        'restore inter-region viewport',
        settleCaptureViewport(host, { left: initial.x, top: initial.y }),
      );
    }
  } finally {
    await step(
      'restore all scroll regions',
      restoreCaptureScrollRegions(host, key),
    );
    await step(
      'restore scroll policy',
      restoreCaptureScrollPolicy(host, `${key}_policy`),
    );
    await step(
      'restore source viewport',
      settleCaptureViewport(host, { left: initial.x, top: initial.y }),
    );
  }
  if (!states.length) return base;
  const original = base.layerTree.root;
  base.layerTree.root = composeScrollDesign(original, states, initial.height);
  while (
    countNodes(base.layerTree.root) > deps.limits.maxLayerNodes &&
    states.length
  ) {
    states.pop();
    warn();
    base.layerTree.root = composeScrollDesign(original, states, initial.height);
  }
  return { ...base, nodeCount: countNodes(base.layerTree.root) };
}
