import { expect, it } from 'vitest';
import { convertDesign } from '@/features/html-import/core/importHtmlDesign';
import { paperFormat } from '@/features/html-import/paper/paperFormat';

const diamond = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="60" height="40"><path d="M30 0 60 20 30 40 0 20Z"/></svg>',
)}`;
const card = (name: string, image: string) =>
  paperFormat
    .read(
      `import { ${name} } from '@paper-design/shaders-react';
export default () => <div style={{ width: 200, height: 100 }}><${name} speed={1} image="${image}" style={{ backgroundColor: '#010203', width: 200, height: 100 }} /></div>`,
    )
    .then((design) =>
      convertDesign(design, 'Card', new AbortController().signal),
    );

it.each(['Heatmap', 'LiquidMetal', 'GemSmoke'])(
  'gives %s the picture it draws from',
  async (name) => {
    const { pages, programs } = await card(name, diamond);
    expect(programs).toMatchObject([{ role: 'effect' }]);
    const layer = pages[0]!.nodes.find(
      ({ components }) => components.effects?.effects.length,
    )!;
    expect(layer.components.transform).toMatchObject({
      width: 200,
      height: 100,
    });
    expect(layer.components.effects!.effects).toMatchObject([
      { type: 'program', programId: programs![0]!.id },
    ]);
    // Over the whole layer: the shader itself keeps the picture's proportions.
    expect(JSON.stringify(layer.components)).toMatch(
      /"(?:fit|scaleMode)":"(?:fill|stretch)"/,
    );
  },
  30_000,
);

it('leaves out a shader whose picture cannot be read, over its own background', async () => {
  const { pages, programs } = await card('Heatmap', 'data:image/png;base64,AA');
  expect(programs ?? []).toEqual([]);
  const layer = pages[0]!.nodes.find(({ name }) => name === 'Heatmap')!;
  expect(layer.components.fills!.fills[0]!.paint).toMatchObject({
    type: 'solid',
    color: { r: 1 / 255, g: 2 / 255, b: 3 / 255 },
  });
}, 30_000);
