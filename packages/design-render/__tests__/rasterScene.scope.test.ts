import { expect, it } from 'vitest';
import { parse } from '@repo/crystal-format';
import {
  buildRasterScene,
  sceneImageKeys,
  paintedSceneNodes,
  partitionRasterRoots,
} from '../src/rasterScene';

it('materializes only the selected frame instead of unrelated page roots and their resources', async () => {
  const parsed = parse(
    `<Crystal><Page id="page">
    <Frame id="hero" w={300} h={200}><Image id="photo" src="selected-image" w={100} h={100}/></Frame>
    <Frame id="unrelated" w={300} h={200}>
      <Image id="other-photo" src="unrelated-image" w={100} h={100}/>
      <Text id="other-title">Other variant</Text>
    </Frame>
  </Page></Crystal>`,
    { mode: 'strict' },
  );
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.diagnostics));
  const built = await buildRasterScene(parsed.doc, {
    pageId: 'page',
    rootIds: ['hero'],
    maxNodes: 2,
  });
  expect(built.ok).toBe(true);
  if (!built.ok) throw new Error(built.detail);
  try {
    expect([...built.scene.graph.getAllNodes().keys()].sort()).toEqual([
      'hero',
      'photo',
    ]);
    expect(sceneImageKeys(built.scene.graph)).toEqual(['selected-image']);
  } finally {
    await built.scene.dispose();
  }
});

it('partitions named roots in order without losing a selected descendant', async () => {
  const parsed = parse(
    `<Crystal><Page id="p"><Frame id="parent" w={100} h={50}>
    <Rect id="empty" w={0} h={0}/><Rect id="child" w={30} h={30}/>
  </Frame><Rect id="other" w={0} h={0}/></Page></Crystal>`,
    { mode: 'strict' },
  );
  const built = await buildRasterScene(parsed.doc, {
    pageId: 'p',
    rootIds: ['parent', 'child', 'other', 'empty'],
    maxNodes: 4,
  });
  if (!built.ok) throw new Error(built.detail);
  try {
    expect(
      partitionRasterRoots(built.scene.graph, [
        'other',
        'parent',
        'empty',
        'child',
      ]),
    ).toEqual({
      paintedRoots: ['parent', 'child'],
      unpaintedRoots: ['other', 'empty'],
    });
  } finally {
    await built.scene.dispose();
  }
});

it('lists an active override image for agent rendering and skips the removed layer', async () => {
  const overrides = ['photo', 'removed'].map((layer) => ({
    layerPath: [layer],
    property: { kind: 'component-field', component: 'image', path: ['src'] },
    value: { kind: 'value', value: layer + '-override' },
  }));
  const parsed = parse(
    `<Crystal><Page id="page"><ComponentSet id="s" axes={[]} defaultVariant="v"><Variant id="v" variant={{}}>
    <Image id="original" layer="photo" src="image"/></Variant></ComponentSet><Instance id="inst" of="v" ofSet="s" overrides={${JSON.stringify(overrides)}}/></Page></Crystal>`,
    { mode: 'strict' },
  );
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.diagnostics));
  const built = await buildRasterScene(parsed.doc, {
    pageId: 'page',
    rootIds: ['inst'],
    maxNodes: 10,
  });
  if (!built.ok) throw new Error(built.detail);
  try {
    expect(
      sceneImageKeys(
        built.scene.graph,
        paintedSceneNodes(built.scene.graph, built.scene.roots),
      ),
    ).toEqual(['image', 'photo-override']);
  } finally {
    await built.scene.dispose();
  }
});
