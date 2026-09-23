import { WorkspaceTesting } from '../../packages/workspace/src/testing';
import { createNode } from '../../packages/engine/src/nodes';
import { uniformValue } from '../../packages/shared/src';
import { createCanvasContextIndex } from '../../packages/client/product/src/features/canvas-autocomplete/contextIndex';
import { proposeSelectionSuggestions } from '../../packages/client/product/src/features/canvas-autocomplete/selectionCandidates';

// Synthetic only. The default prints candidate metadata without making network calls.
async function main() {
  const live = process.argv.includes('--live');
  const insertion = process.argv.includes('--insert');
  const transfer = process.argv.includes('--transfer');
  const effects = process.argv.includes('--effects');
  const doc = await WorkspaceTesting.open({
    workspaceId: 'synthetic-contextual-smoke',
  });
  const page = doc.getPages()[0]!;
  const frame = createNode('frame', {
    transform: { x: 0, y: 0, width: 1000, height: 400, rotation: 0 },
  });
  frame.id = 'metrics';
  frame.name = insertion ? 'Gallery' : 'Dashboard metrics';
  page.sceneGraph.addNode(frame);
  for (const [id, name, x, width, radius] of [
    ['orders', 'Orders card', 0, 160, 16],
    ['visitors', 'Visitors card', 184, 200, 16],
    ['revenue', 'Revenue card', 430, 120, 0],
  ] as const) {
    if (insertion && id === 'revenue') continue;
    const node = createNode(effects ? 'frame' : 'rect', {
      transform: { x, y: 0, width, height: 120, rotation: 0 },
      cornerRadius: {
        cornerRadius: uniformValue(
          effects ? 16 : transfer && id === 'orders' ? 24 : radius,
        ),
      },
      ...(effects && id !== 'revenue'
        ? {
            effects: {
              effects: [
                {
                  type: 'dropShadow' as const,
                  visible: true,
                  color: { r: 0, g: 0, b: 0, a: 0.15 },
                  offset: { x: 0, y: 4 },
                  radius: 12,
                  spread: 0,
                },
              ],
            },
          }
        : {}),
    });
    node.id = id;
    node.name = insertion ? 'Gallery tile' : name;
    page.sceneGraph.addNode(node, frame.id);
    if (effects && id === 'revenue')
      page.sceneGraph.addNode(
        { ...createNode('text'), id: 'caption', name: 'Revenue title' },
        node.id,
      );
  }
  const index = createCanvasContextIndex(page);
  try {
    const candidates = proposeSelectionSuggestions({
      doc,
      page,
      entries: index.entries(),
      selectedIds: [transfer ? 'orders' : insertion ? 'visitors' : 'revenue'],
      history: transfer
        ? [
            {
              kind: 'edited',
              nodeId: 'orders',
              name: 'Orders card',
              changes: { radius: { before: 16, after: 24 } },
            },
          ]
        : insertion
          ? ['visitors'].map((nodeId) => ({
              kind: 'created' as const,
              nodeId,
              name: 'Gallery tile',
              changes: { parentId: { before: null, after: frame.id } },
            }))
          : [
              {
                kind: 'created',
                nodeId: 'revenue',
                name: 'Revenue card',
                changes: { radius: { before: null, after: 0 } },
              },
            ],
      protectedProperties: new Set(transfer ? ['orders:cornerRadius'] : []),
      dismissed: new Set(),
    });
    console.log(
      JSON.stringify({
        candidates: candidates.map((c) => ({
          id: c.id,
          ...(c.kind === 'insert'
            ? { kind: c.kind, nodeCount: c.nodes.length }
            : { property: c.property, after: c.after }),
          evidenceIds: c.evidenceIds,
        })),
      }),
    );
    if (live && candidates.length) {
      const key = process.env.TYPESAFE_API_KEY;
      if (!key) throw new Error('TYPESAFE_API_KEY is not configured');
      const { createJevCanvasAutocompleteSelector } =
        await import('../../apps/server/src/features/canvas-autocomplete/adapters/outbound/jev-canvas-autocomplete-selector.adapter');
      const selector = createJevCanvasAutocompleteSelector({
        secrets: {
          get: (name) => (name === 'TYPESAFE_API_KEY' ? key : undefined),
          require: () => key,
        },
      });
      const decision = await selector.select(
        {
          workspaceId: doc.id,
          requestId: crypto.randomUUID(),
          contextual: true,
          context: candidates[0]!.context,
          candidates: candidates.map((c) => ({
            id: c.id,
            description: c.description ?? c.label,
          })),
        },
        new AbortController().signal,
      );
      console.log(JSON.stringify({ decision }));
    }
  } finally {
    index.dispose();
    await doc.destroy();
  }
}
void main().catch((error) => {
  console.error(
    error instanceof Error ? error.message : 'Contextual smoke failed',
  );
  process.exitCode = 1;
});
