import type { WebImportLayerNode } from '@repo/api-contracts';
import type { CaptureHost } from '../capture-host';

const walk = (
  node: WebImportLayerNode,
  visit: (node: WebImportLayerNode) => void,
): void => {
  visit(node);
  if (node.kind === 'frame')
    node.children.forEach((child) => walk(child, visit));
};

/** Reserve keys in the same session as future DOM observations, so local copies cannot collide. */
export async function rekeyLocalComponent(
  host: CaptureHost,
  root: WebImportLayerNode,
  identityKey: string,
): Promise<Map<number, number>> {
  const sources = new Set<number>();
  walk(root, (node) => {
    if (node.interaction?.sourceKey !== undefined)
      sources.add(node.interaction.sourceKey);
  });
  const first = await host.evaluate(
    ({ identityKey, count }) => {
      const identity = (globalThis as unknown as Record<string, unknown>)[
        identityKey
      ] as { next: number };
      const first = identity.next;
      identity.next += count;
      return first;
    },
    { identityKey, count: sources.size },
  );
  const keys = new Map([...sources].map((key, index) => [key, first + index]));
  walk(root, (node) => {
    const interaction = node.interaction;
    if (!interaction) return;
    const mapped = (key: number) => keys.get(key) ?? key;
    if (interaction.sourceKey !== undefined) {
      interaction.originSourceKey ??= interaction.sourceKey;
      interaction.sourceKey = mapped(interaction.sourceKey);
    }
    if (interaction.position?.containerSourceKey !== undefined)
      interaction.position.containerSourceKey = mapped(
        interaction.position.containerSourceKey,
      );
    for (const control of interaction.scrollContainer?.controls ?? [])
      control.sourceKey = mapped(control.sourceKey);
    for (const style of interaction.scrollContainer?.selectionStyles ?? [])
      style.sourceKey = mapped(style.sourceKey);
    for (const state of interaction.scrollScene?.states ?? [])
      state.sourceKey = mapped(state.sourceKey);
    for (const control of interaction.scrollScene?.controls ?? [])
      control.sourceKey = mapped(control.sourceKey);
  });
  return keys;
}
