import type { WebImportLayerNode } from '@repo/api-contracts';
import type { PageLayerExtractionV1 } from '../extract-page-layers';
import type { LocalScrollComponent } from './local-scroll-components';

/** Attach only facts whose owner survived this extraction, within its own local identity space. */
export function attachLocalScrollFacts(
  capture: PageLayerExtractionV1,
  components: readonly LocalScrollComponent[],
  discoveredCount = components.length,
): void {
  const byKey = new Map<number, WebImportLayerNode>();
  const index = (node: WebImportLayerNode) => {
    if (node.interaction?.sourceKey !== undefined)
      byKey.set(node.interaction.sourceKey, node);
    if (node.kind === 'frame') node.children.forEach(index);
  };
  index(capture.layerTree.root);
  const warn = (message: string) =>
    capture.warnings.push({
      code: 'EXTRACTOR_PARTIAL',
      severity: 'warning',
      message,
    });
  for (const component of components) {
    const owner = byKey.get(component.sourceKey);
    if (!owner || owner.kind !== 'frame') {
      warn(
        'An observed local scroll owner could not retain editable scroll behavior in this extraction',
      );
      continue;
    }
    owner.interaction = {
      ...owner.interaction,
      scrollContainer: structuredClone(component.facts),
    };
    if (component.unsupported) warn(component.unsupported);
  }
  if (discoveredCount > components.length)
    warn(
      `Local scroll behaviors were observed for ${components.length} of ${discoveredCount} containers; remaining containers retain their initial editable content`,
    );
}
