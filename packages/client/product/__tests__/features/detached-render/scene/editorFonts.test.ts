import { expect, it } from 'vitest';
import { parse } from '@repo/crystal-format';
import { buildRasterScene } from '@repo/design-render/rasterScene';
import {
  createNativeSceneResourceBundle,
  encodeNativeSceneSnapshot,
  hashNativeSceneSnapshot,
} from '@repo/engine/serialization';
import { preflightSceneRasterizerRequest } from '@repo/renderer';
import { collectSceneFonts } from '@/features/detached-render/scene/editorFonts';
import { crystalPage } from '../../agent/local/editor-requests/_fixtures';

it('preserves both resident physical subsets that the same text tuple needs', async () => {
  const physicalFaces = ['latin', 'latin-ext'].map((subsetTag, index) => ({
    family: 'Anton',
    weight: 400,
    italic: false,
    subsetTag,
    bytes: new Uint8Array([index + 1]),
    hash: `face-${subsetTag}`,
  }));
  // v2 admits both physical faces of one family/weight/style. The canonical
  // editor loader makes latin-ext resident for the Polish characters in this text.
  const bundle = createNativeSceneResourceBundle({
    schemaVersion: 2,
    fonts: physicalFaces.map((face) => ({
      id: face.hash,
      family: face.family,
      weight: face.weight,
      style: 'normal' as const,
      subsetTag: face.subsetTag,
      bytes: Array.from(face.bytes),
    })),
    images: [],
    tokenSets: [],
    themes: [],
    themeGroups: [],
    activeThemes: [],
  });
  expect(bundle.fonts).toHaveLength(2);
  const built = await buildRasterScene(
    parse(
      crystalPage(
        '<Text id="text" w={600} h={80}><span family="Anton" weight={400}>SIŁA ZAŻÓŁĆ</span></Text>',
      ),
      { mode: 'strict' },
    ).doc,
    { rootIds: ['text'], maxNodes: 10 },
  );
  if (!built.ok) throw new Error(built.detail);
  try {
    const result = await collectSceneFonts(built.scene.graph, {
      ensureResident: async () => {},
      faces: (family, weight, italic) =>
        family === 'Anton' && weight === 400 && !italic ? physicalFaces : [],
      fallbacks: () => [],
    });
    expect(result.faces.map((face) => face.subsetTag)).toEqual([
      'latin',
      'latin-ext',
    ]);
    const snapshot = encodeNativeSceneSnapshot(built.scene.graph, ['text']);
    const admitted = preflightSceneRasterizerRequest({
      materialization: {
        snapshot,
        snapshotHash: hashNativeSceneSnapshot(snapshot),
        resources: bundle,
      },
      viewport: {
        width: 600,
        height: 80,
        scale: 1,
        contentsOnly: false,
        background: { kind: 'transparent' },
        maxOutputBytes: 1000000,
      },
    });
    expect(admitted.ok).toBe(true);
    if (!admitted.ok) throw new Error(JSON.stringify(admitted.error));
    expect(
      admitted.value.requiredResources
        .filter((resource) => resource.kind === 'font')
        .map((resource) => resource.subsetTag)
        .sort(),
    ).toEqual(['latin', 'latin-ext']);
  } finally {
    await built.scene.dispose();
  }
});

it('retains fallback subsets and marks only the matching physical face as fallback', async () => {
  const built = await buildRasterScene(
    parse(
      crystalPage(
        '<Text id="text" w={600} h={80}><span family="Anton" weight={400}>SIŁA ZAŻÓŁĆ</span></Text>',
      ),
      { mode: 'strict' },
    ).doc,
    { rootIds: ['text'], maxNodes: 10 },
  );
  if (!built.ok) throw new Error(built.detail);
  const base = { family: 'Anton', weight: 400, italic: false };
  const latin = {
    ...base,
    subsetTag: 'latin',
    bytes: new Uint8Array([1]),
    hash: 'latin',
  };
  const extended = {
    ...base,
    subsetTag: 'latin-ext',
    bytes: new Uint8Array([2]),
    hash: 'extended',
  };
  try {
    const result = await collectSceneFonts(built.scene.graph, {
      ensureResident: async () => {},
      faces: (family, weight, italic) =>
        family === 'Anton' && weight === 400 && !italic
          ? [latin, extended]
          : [],
      fallbacks: () => [{ ...extended, isFallback: true }],
    });
    expect(result.faces).toEqual([latin, { ...extended, isFallback: true }]);
  } finally {
    await built.scene.dispose();
  }
});
