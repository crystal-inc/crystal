import { describe, expect, it } from 'vitest';
import { fromWorkspaceRenderScope, parse, print } from '@repo/crystal-format';
import {
  encodeNativeSceneSnapshot,
  encodeRenderableNativeSceneSnapshot,
} from '@repo/engine/serialization';
import {
  buildRasterScene,
  materializeRasterScene,
  prepareRasterSceneScope,
} from '../src/rasterScene';

// The design an agent writes: Text typography bound to Tokens, one span coloured
// with a colour Token. The span's fill resolves after the typography marks.
const DESIGN = `<Crystal version="1">
  <Tokens id="mail" name="Mail">
    color color { ink: #0b0b0b; cobalt: #1336c4; }
    fontFamily font { body: "Inter"; }
    fontSize size { body: 16; }
    fontWeight weight { body: 400; }
    lineHeight leading { body: 150%; }
    letterSpacing tracking { body: 0%; }
    typography type { body: {"parts":{"fontFamily":"{font.body}","fontSize":"{size.body}","fontWeight":"{weight.body}","lineHeight":"{leading.body}","letterSpacing":"{tracking.body}"}}; }
  </Tokens>
  <Page id="p1" name="Mail">
    <Frame id="email" x={0} y={0} w={600} h={200}>
      <Text id="intro" x={0} y={0} w={400} h={40} typography="{type.body}" fill="{color.ink}">Open <span decoration="underline" fill="{color.cobalt}">your workspace</span> today</Text>
    </Frame>
    <Frame id="other" x={700} y={0} w={200} h={200} />
  </Page>
</Crystal>`;

async function scene(source: string) {
  const parsed = parse(source, { mode: 'strict' });
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.diagnostics));
  const built = await buildRasterScene(parsed.doc, {
    pageId: 'p1',
    rootIds: [],
    maxNodes: 100,
  });
  if (!built.ok) throw new Error(built.detail);
  return built.scene;
}

function spanFill(graph: { readTextBody(id: string): unknown }) {
  const doc = graph.readTextBody('intro') as {
    content: {
      content: {
        text: string;
        marks?: { type: string; attrs: { value: unknown } }[];
      }[];
    }[];
  };
  const run = doc.content[0]!.content.find(
    (node) => node.text === 'your workspace',
  );
  return run?.marks?.find((mark) => mark.type === 'fills')?.attrs.value;
}

describe('a text span coloured with a Token', () => {
  it('encodes into the render snapshot with the Token colour', async () => {
    const built = await scene(DESIGN);
    try {
      const snapshot = encodeNativeSceneSnapshot(built.graph, [
        'email',
        'other',
      ]);
      const intro = snapshot.nodes.find((node) => node.id === 'intro')!;
      const run = (
        intro.components.text!.doc.content![0]!.content as {
          text: string;
          marks?: { type: string; attrs: { value: unknown } }[];
        }[]
      ).find((node) => node.text === 'your workspace')!;
      expect(
        run.marks?.find((mark) => mark.type === 'fills')?.attrs.value,
      ).toEqual([
        expect.objectContaining({
          paint: {
            type: 'solid',
            color: { r: 0x13 / 255, g: 0x36 / 255, b: 0xc4 / 255, a: 1 },
          },
        }),
      ]);
    } finally {
      await built.dispose();
    }
  });

  it('encodes in an export, which carries the design as .crystal text', async () => {
    const first = await scene(DESIGN);
    const printed = print(
      fromWorkspaceRenderScope(first.workspace, { rootIds: ['email'] }),
    );
    await first.dispose();
    const parsed = parse(printed, { mode: 'lenient' });
    const built = await materializeRasterScene(
      prepareRasterSceneScope(parsed.doc, { rootIds: ['email'] }),
      100,
    );
    if (!built.ok) throw new Error(built.detail);
    const second = built.scene;
    try {
      expect(spanFill(second.graph)).toEqual([
        expect.objectContaining({
          paint: expect.objectContaining({ type: 'solid' }),
        }),
      ]);
      expect(() =>
        encodeNativeSceneSnapshot(second.graph, ['email']),
      ).not.toThrow();
    } finally {
      await second.dispose();
    }
  });
});

// A span line height written as a bare number is a value the snapshot contract
// refuses; it stands for any element the renderer cannot take.
const UNRENDERABLE = `<Crystal version="1">
  <Page id="p1" name="Mail">
    <Frame id="email" x={0} y={0} w={600} h={200}>
      <Text id="headline" x={0} y={0} w={400} h={40}>Welcome</Text>
      <Text id="broken" x={0} y={60} w={400} h={40}><span lineHeight={24}>Footer</span></Text>
    </Frame>
  </Page>
</Crystal>`;

describe('an element the renderer cannot take', () => {
  it('is named, and left out of the render instead of failing it', async () => {
    const built = await scene(UNRENDERABLE);
    try {
      expect(() => encodeNativeSceneSnapshot(built.graph, ['email'])).toThrow(
        /Node "broken" cannot be rendered/,
      );
      const { snapshot, omitted } = encodeRenderableNativeSceneSnapshot(
        built.graph,
        ['email'],
      );
      expect(omitted.map(({ id }) => id)).toEqual(['broken']);
      expect(snapshot.nodes.map(({ id }) => id)).toEqual(['email', 'headline']);
      expect(() =>
        encodeRenderableNativeSceneSnapshot(built.graph, ['broken']),
      ).toThrow(/Node "broken" cannot be rendered/);
    } finally {
      await built.dispose();
    }
  });

  it('names every element that repeats the mistake', async () => {
    const built = await scene(
      UNRENDERABLE.replace(
        '</Frame>',
        `  <Text id="again" x={0} y={120} w={400} h={40}><span lineHeight={18}>Legal</span></Text>
    </Frame>`,
      ),
    );
    try {
      const { snapshot, omitted } = encodeRenderableNativeSceneSnapshot(
        built.graph,
        ['email'],
      );
      expect(omitted.map(({ id }) => id).sort()).toEqual(['again', 'broken']);
      expect(snapshot.nodes.map(({ id }) => id)).toEqual(['email', 'headline']);
    } finally {
      await built.dispose();
    }
  });

  it('leaves out an instance whose component holds it, and keeps the rest', async () => {
    const built = await scene(`<Crystal version="1">
  <Page id="p1" name="Mail">
    <ComponentSet id="set" x={0} y={400} w={440} h={80} fill={[]} defaultVariant="v" axes={[]}>
      <Variant id="v" x={0} y={0} w={400} h={40} variant={{}}>
        <Text id="broken" x={0} y={0} w={400} h={40}><span lineHeight={24}>Footer</span></Text>
      </Variant>
    </ComponentSet>
    <Frame id="email" x={0} y={0} w={600} h={200}>
      <Text id="headline" x={0} y={0} w={400} h={40}>Welcome</Text>
      <Instance id="footer" x={0} y={60} w={400} h={40} of="v" ofSet="set" />
    </Frame>
  </Page>
</Crystal>`);
    try {
      const { snapshot, omitted } = encodeRenderableNativeSceneSnapshot(
        built.graph,
        ['email'],
      );
      expect(omitted.map(({ id }) => id)).toContain('broken');
      expect(snapshot.nodes.map(({ id }) => id)).toContain('headline');
      expect(snapshot.nodes.map(({ id }) => id)).not.toContain('broken');
    } finally {
      await built.dispose();
    }
  });
});
