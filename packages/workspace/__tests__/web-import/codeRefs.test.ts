// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { WebImportLayerTreeSchema } from '@repo/api-contracts';
import { convertWebLayersToSourceIR } from '../../src/web-import/convertToSourceIR';

const rect = { x: 0, y: 0, width: 300, height: 40 };

it('carries the place each element is written in code onto its imported node', async () => {
  const ir = await convertWebLayersToSourceIR(
    WebImportLayerTreeSchema.parse({
      root: {
        kind: 'frame',
        name: 'page',
        rect: { ...rect, height: 400 },
        interaction: { sourceKey: 0, codeRef: 'src/routes/home.tsx:120' },
        children: [
          {
            kind: 'rect',
            name: 'card',
            rect,
            interaction: { sourceKey: 1, codeRef: 'src/ui/Card.tsx:48' },
          },
          { kind: 'rect', name: 'plain', rect: { ...rect, y: 100 } },
        ],
      },
    }),
  );
  const page = ir.pages[0]!;
  const id = (name: string) =>
    page.nodes.find((node) => node.name === name)!.id;
  expect(page.codeRefs?.get(id('page'))).toBe('src/routes/home.tsx:120');
  expect(page.codeRefs?.get(id('card'))).toBe('src/ui/Card.tsx:48');
  expect(page.codeRefs?.has(id('plain'))).toBe(false);
});

it('leaves a capture without code locations exactly as before', async () => {
  const ir = await convertWebLayersToSourceIR(
    WebImportLayerTreeSchema.parse({
      root: { kind: 'frame', name: 'page', rect, children: [] },
    }),
  );
  expect(ir.pages[0]!.codeRefs).toBeUndefined();
});
