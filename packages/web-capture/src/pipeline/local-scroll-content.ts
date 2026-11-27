import type { WebImportLayerNode } from '@repo/api-contracts';
import { IDENTITY_AFFINE } from '@repo/engine/geometry';
import { CaptureLimitError, type CaptureHost } from '../capture-host';
import { withinMs } from '../capture-deadline';
import {
  extractPageLayers,
  type ExtractPageLayersDeps,
  type PageLayerExtractionV1,
} from '../extract-page-layers';
import { countNodes, pruneViewport } from './clip-editable-layers';
import type { EditableScrollPlan } from './editable-scroll-states';
import { mergeLocalCaptureResources } from './local-capture-resources';
import { settleCaptureViewport } from './settle-viewport';
import { rekeyLocalComponent } from './local-component-keys';
import { attachLocalScrollFacts } from './attach-local-scroll-facts';
import { observeLocalScrollComponentScope } from './local-scroll-components';

const visit = (
  node: WebImportLayerNode,
  fn: (node: WebImportLayerNode) => void,
): void => {
  fn(node);
  if (node.kind === 'frame') node.children.forEach((child) => visit(child, fn));
};

/** Retain observed virtualized content inside its own scroll space, never on the main page. */
export async function captureLocalScrollContent(
  host: CaptureHost,
  base: PageLayerExtractionV1,
  deps: ExtractPageLayersDeps,
  plan: EditableScrollPlan,
): Promise<PageLayerExtractionV1> {
  for (const component of plan.nativeComponents ?? []) {
    if (!component.sampled || !component.rootKey) continue;
    let found: WebImportLayerNode[] = [];
    visit(base.layerTree.root, (node) => {
      if (node.interaction?.sourceKey === component.sourceKey) found.push(node);
    });
    const owner = found[0];
    found = [];
    if (!owner || owner.kind !== 'frame') continue;
    const frames: WebImportLayerNode[] = [];
    const ownedKeys = new Set<number>();
    owner.children.forEach((child) =>
      visit(child, (node) => {
        if (node.interaction?.sourceKey !== undefined)
          ownedKeys.add(node.interaction.sourceKey);
      }),
    );
    try {
      for (const [index, stop] of component.facts.stops.entries()) {
        await host.evaluate(
          ({ rootKey, stop }) => {
            const root = (globalThis as unknown as Record<string, unknown>)[
              rootKey
            ];
            if (!(root instanceof HTMLElement) || !root.isConnected)
              throw new Error('CRYSTAL_CAPTURE_ROOT_DETACHED');
            root.scrollTo({ ...stop, behavior: 'instant' });
          },
          { rootKey: component.rootKey, stop },
        );
        await settleCaptureViewport(host);
        const remaining =
          deps.limits.maxLayerNodes -
          countNodes(base.layerTree.root) -
          frames.reduce((sum, node) => sum + countNodes(node), 0) -
          1;
        if (remaining <= 0)
          throw new CaptureLimitError(
            'Local scroll content reached its aggregate node budget',
          );
        const scoped = await withinMs(
          observeLocalScrollComponentScope(
            host,
            plan.key,
            component.rootKey,
            true,
            deps.probeControls !== false,
          ),
          deps.limits.maxEvaluateMs,
          'observe nested native scroll controls',
        );
        const capture = await extractPageLayers(host, {
          ...deps,
          rootKey: component.rootKey,
          identityKey: `${plan.key}_identity`,
          retainSourceSubtrees: scoped.components.map(
            (nested) => nested.sourceKey,
          ),
          limits: { ...deps.limits, maxLayerNodes: remaining },
          viewport: {
            x: 0,
            y: 0,
            width: owner.rect.width,
            height: owner.rect.height,
          },
        });
        attachLocalScrollFacts(
          capture,
          scoped.components,
          scoped.discoveredCount,
        );
        if (scoped.components.some((nested) => nested.sampled))
          capture.warnings.push({
            code: 'EXTRACTOR_PARTIAL',
            severity: 'warning',
            message:
              'Nested virtualized scroll content retains its current editable view; additional states were not sampled',
          });
        // The outer sample clips this viewport, but a retained native scroller
        // still owns its complete independently scrollable contents.
        const nativeContents = new Map<
          WebImportLayerNode,
          WebImportLayerNode[]
        >();
        visit(capture.layerTree.root, (node) => {
          if (node.kind !== 'frame' || !node.interaction?.scrollContainer)
            return;
          nativeContents.set(node, node.children);
          node.children = [];
        });
        const root = pruneViewport(
          capture.layerTree.root,
          IDENTITY_AFFINE,
          owner.rect.width,
          owner.rect.height,
        );
        if (!root) continue;
        visit(root, (node) => {
          const children = nativeContents.get(node);
          if (node.kind === 'frame' && children) node.children = children;
        });
        const used = new Set<string>();
        visit(root, (node) => {
          if (node.kind === 'image') used.add(node.assetId);
          for (const fill of node.fills)
            if (fill.type === 'image') used.add(fill.assetId);
        });
        capture.layerTree.assets = capture.layerTree.assets.filter((asset) =>
          used.has(asset.id),
        );
        mergeLocalCaptureResources(base, capture, deps);
        await rekeyLocalComponent(host, root, `${plan.key}_identity`);
        visit(root, (node) => {
          if (node.interaction?.position) delete node.interaction.position;
        });
        root.rect.x = 0;
        root.rect.y = 0;
        root.fills = [];
        root.strokes = [];
        root.effects = [];
        root.cornerRadius = 0;
        if (root.interaction) delete root.interaction.scrollContainer;
        frames.push({
          kind: 'frame',
          name: `Scroll content ${index + 1}`,
          rect: {
            x: stop.left - component.facts.left,
            y: stop.top - component.facts.top,
            width: owner.rect.width,
            height: owner.rect.height,
          },
          fills: [],
          opacity: 1,
          cornerRadius: 0,
          clipsContent: true,
          children: [root],
          flow: {
            participation: 'absolute',
            sizing: { horizontal: 'fixed', vertical: 'fixed' },
          },
        });
      }
    } catch (error) {
      if (!(error instanceof CaptureLimitError)) throw error;
      base.warnings.push({
        code: 'CAPTURE_LIMIT_EXCEEDED',
        severity: 'warning',
        message:
          'Virtualized local scroll content was truncated at the aggregate capture budget',
      });
    } finally {
      await host.evaluate(
        ({ rootKey, left, top }) => {
          const root = (globalThis as unknown as Record<string, unknown>)[
            rootKey
          ];
          if (root instanceof HTMLElement)
            root.scrollTo({ left, top, behavior: 'instant' });
        },
        {
          rootKey: component.rootKey,
          left: component.facts.left,
          top: component.facts.top,
        },
      );
      await settleCaptureViewport(host);
    }
    if (frames.length) {
      owner.children = frames;
      delete owner.layout;
      if (owner.interaction?.scrollContainer?.selectionStyles)
        owner.interaction.scrollContainer.selectionStyles =
          owner.interaction.scrollContainer.selectionStyles.filter(
            (style) => !ownedKeys.has(style.sourceKey),
          );
      base.warnings.push({
        code: 'EXTRACTOR_PARTIAL',
        severity: 'warning',
        message:
          'Virtualized scroll content was retained as local editable samples; intermediate source transitions were not reconstructed',
      });
    }
  }
  return { ...base, nodeCount: countNodes(base.layerTree.root) };
}
