import type {
  ANALYTICS_FEATURES,
  AnalyticsData,
} from '@repo/api-contracts';
import { canCollectProduct, trackProduct } from './productAnalytics';

/**
 * Observers product code calls at a point it already reaches. Each one only records: it never
 * throws, awaits or changes what the caller does, and without permission it does nothing.
 */
export function observeProduct(data: AnalyticsData): void {
  try {
    trackProduct(data);
  } catch {
    /* Telemetry must not reach a product operation. */
  }
}

type Feature = (typeof ANALYTICS_FEATURES)[number];
const usedFeatures = new Set<Feature>();

/** A feature's first use in this app session: adoption, without counting every click. */
export function observeFeature(feature: Feature): void {
  if (usedFeatures.has(feature)) return;
  usedFeatures.add(feature);
  observeProduct({ type: 'feature.used', feature });
}

/** What a document size measurement reads: its pages, and the nodes of pages already loaded. */
interface MeasurableDocument {
  getPages(): readonly {
    readonly isSceneGraphLoaded: boolean;
    readonly sceneGraph: { getAllNodes(): ReadonlyMap<string, unknown> };
  }[];
}

const MAX_COUNT = 10_000_000;

/**
 * A just-opened document's size, measured once when the browser is idle so opening it costs
 * nothing. Only pages already loaded are counted: measuring never loads a lazy page.
 */
export function observeDocumentSize(doc: MeasurableDocument): void {
  try {
    if (!canCollectProduct()) return;
  } catch {
    return;
  }
  const measure = () => {
    try {
      const pages = doc.getPages();
      let measuredPages = 0;
      let nodes = 0;
      let maxPageNodes = 0;
      for (const page of pages) {
        if (!page.isSceneGraphLoaded) continue;
        const size = page.sceneGraph.getAllNodes().size;
        measuredPages += 1;
        nodes += size;
        maxPageNodes = Math.max(maxPageNodes, size);
      }
      observeProduct({
        type: 'document.size',
        pages: Math.min(pages.length, MAX_COUNT),
        measuredPages: Math.min(measuredPages, MAX_COUNT),
        nodes: Math.min(nodes, MAX_COUNT),
        maxPageNodes: Math.min(maxPageNodes, MAX_COUNT),
      });
    } catch {
      /* A closed document, or anything else: telemetry must not reach the editor. */
    }
  };
  try {
    if (typeof requestIdleCallback === 'function')
      requestIdleCallback(measure, { timeout: 10_000 });
    else setTimeout(measure, 2_000);
  } catch {
    /* Telemetry must not reach the editor. */
  }
}
